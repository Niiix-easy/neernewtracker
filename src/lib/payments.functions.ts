import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { createStripeClient, getStripeErrorMessage, type StripeEnv } from "@/lib/stripe.server";

const envSchema = z.enum(["sandbox", "live"]);

type CheckoutResult = { clientSecret: string } | { error: string };
type PortalResult = { url: string } | { error: string };

async function resolveOrCreateCustomer(
  stripe: ReturnType<typeof createStripeClient>,
  options: { email?: string; userId: string },
): Promise<string> {
  if (!/^[a-zA-Z0-9_-]+$/.test(options.userId)) throw new Error("Invalid userId");
  const found = await stripe.customers.search({
    query: `metadata['userId']:'${options.userId}'`,
    limit: 1,
  });
  if (found.data.length) return found.data[0].id;
  if (options.email) {
    const existing = await stripe.customers.list({ email: options.email, limit: 1 });
    if (existing.data.length) {
      const customer = existing.data[0];
      if (customer.metadata?.userId !== options.userId) {
        await stripe.customers.update(customer.id, {
          metadata: { ...customer.metadata, userId: options.userId },
        });
      }
      return customer.id;
    }
  }
  const created = await stripe.customers.create({
    ...(options.email && { email: options.email }),
    metadata: { userId: options.userId },
  });
  return created.id;
}

export const createCheckoutSession = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: { priceId: string; returnUrl: string; environment: StripeEnv }) => {
    if (!/^[a-zA-Z0-9_-]+$/.test(data.priceId)) throw new Error("Invalid priceId");
    envSchema.parse(data.environment);
    return data;
  })
  .handler(async ({ data, context }): Promise<CheckoutResult> => {
    try {
      const stripe = createStripeClient(data.environment);
      const { data: userData } = await context.supabase.auth.getUser();
      const email = userData.user?.email ?? undefined;

      const prices = await stripe.prices.list({ lookup_keys: [data.priceId] });
      if (!prices.data.length) throw new Error("Price not found");
      const stripePrice = prices.data[0];
      const isRecurring = stripePrice.type === "recurring";

      const customerId = await resolveOrCreateCustomer(stripe, {
        email,
        userId: context.userId,
      });

      const session = await stripe.checkout.sessions.create({
        line_items: [{ price: stripePrice.id, quantity: 1 }],
        mode: isRecurring ? "subscription" : "payment",
        ui_mode: "embedded_page",
        return_url: data.returnUrl,
        customer: customerId,
        metadata: { userId: context.userId },
        ...(isRecurring && {
          subscription_data: { metadata: { userId: context.userId } },
        }),
      });

      return { clientSecret: session.client_secret ?? "" };
    } catch (error) {
      return { error: getStripeErrorMessage(error) };
    }
  });

export const createPortalSession = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: { returnUrl?: string; environment: StripeEnv }) => {
    envSchema.parse(data.environment);
    return data;
  })
  .handler(async ({ data, context }): Promise<PortalResult> => {
    try {
      const { data: sub, error: subError } = await context.supabase
        .from("user_subscriptions")
        .select("stripe_customer_id")
        .eq("user_id", context.userId)
        .eq("environment", data.environment)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (subError) throw new Error(subError.message);
      if (!sub?.stripe_customer_id) throw new Error("Nenhuma assinatura encontrada");

      const stripe = createStripeClient(data.environment);
      const portal = await stripe.billingPortal.sessions.create({
        customer: sub.stripe_customer_id,
        ...(data.returnUrl && { return_url: data.returnUrl }),
      });
      return { url: portal.url };
    } catch (error) {
      return { error: getStripeErrorMessage(error) };
    }
  });

export const getMySubscription = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data, error } = await context.supabase
      .from("user_subscriptions")
      .select("*")
      .eq("user_id", context.userId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return data;
  });

const eventFiltersSchema = z.object({
  eventType: z.string().max(64).optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  limit: z.number().int().min(1).max(1000).default(200),
});

export const getMySubscriptionEvents = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => eventFiltersSchema.parse(input ?? {}))
  .handler(async ({ data, context }) => {
    let q = context.supabase
      .from("subscription_events")
      .select("*")
      .eq("user_id", context.userId)
      .order("created_at", { ascending: false })
      .limit(data.limit);
    if (data.eventType) q = q.eq("event_type", data.eventType);
    if (data.from) q = q.gte("created_at", data.from);
    if (data.to) q = q.lte("created_at", data.to);
    const { data: rows, error } = await q;
    if (error) throw new Error(error.message);
    return rows ?? [];
  });

/**
 * Admin: lista subscription_events por usuário / tipo / período.
 * Também retorna email do usuário via auth.admin.getUserById para exibição.
 */
const adminEventsSchema = z.object({
  userId: z.string().uuid().optional(),
  email: z.string().max(200).optional(),
  eventType: z.string().max(64).optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  limit: z.number().int().min(1).max(500).default(100),
});

export const listAdminSubscriptionEvents = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => adminEventsSchema.parse(input ?? {}))
  .handler(async ({ data, context }) => {
    const { data: isAdmin } = await context.supabase.rpc("has_role", {
      _user_id: context.userId,
      _role: "admin",
    });
    if (!isAdmin) throw new Error("Forbidden");

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    // Resolve email -> userId se necessário
    let userIdFilter = data.userId ?? null;
    if (!userIdFilter && data.email) {
      const { data: usersData } = await supabaseAdmin.auth.admin.listUsers({ page: 1, perPage: 200 });
      const match = usersData?.users?.find((u) => u.email?.toLowerCase() === data.email!.toLowerCase());
      if (match) userIdFilter = match.id;
      else return { items: [], users: {} as Record<string, { email: string | null }> };
    }

    let q = supabaseAdmin
      .from("subscription_events")
      .select("id, user_id, stripe_event_id, stripe_subscription_id, event_type, status, plan_slug, amount_cents, currency, reason, created_at")
      .order("created_at", { ascending: false })
      .limit(data.limit);
    if (userIdFilter) q = q.eq("user_id", userIdFilter);
    if (data.eventType) q = q.eq("event_type", data.eventType);
    if (data.from) q = q.gte("created_at", data.from);
    if (data.to) q = q.lte("created_at", data.to);
    const { data: rows, error } = await q;
    if (error) throw new Error(error.message);

    // Enriquecer com emails
    const ids = Array.from(
      new Set((rows ?? []).map((r) => r.user_id).filter((v): v is string => !!v)),
    );
    const users: Record<string, { email: string | null }> = {};
    for (const id of ids) {
      try {
        const { data: u } = await supabaseAdmin.auth.admin.getUserById(id);
        users[id] = { email: u?.user?.email ?? null };
      } catch {
        users[id] = { email: null };
      }
    }
    return { items: rows ?? [], users };
  });

/**
 * Timeline detalhada do usuário. Sem `userId`, retorna o próprio
 * (RLS via context.supabase). Com `userId` diferente do caller, exige admin.
 * Admin também pode buscar por `email` (resolvido via auth.admin.listUsers).
 * Suporta filtros por tipo/período e paginação por cursor (created_at + id).
 */
const timelineSchema = z.object({
  userId: z.string().uuid().optional(),
  email: z.string().max(200).optional(),
  eventType: z.string().max(64).optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  cursor: z
    .object({ createdAt: z.string().datetime(), id: z.string().uuid() })
    .optional(),
  limit: z.number().int().min(1).max(200).default(50),
});

type TimelineRow = {
  id: string;
  user_id: string | null;
  stripe_event_id: string | null;
  stripe_subscription_id: string | null;
  event_type: string;
  status: string | null;
  plan_slug: string | null;
  amount_cents: number | null;
  currency: string | null;
  reason: string | null;
  created_at: string;
};

export const getSubscriptionTimeline = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => timelineSchema.parse(input ?? {}))
  .handler(async ({ data, context }) => {
    let target = data.userId ?? context.userId;
    const wantsOther = !!data.userId || !!data.email;

    if (wantsOther) {
      const { isAdmin } = await import("@/lib/admin-check");
      const ok = await isAdmin(context.supabase, context.userId);
      if (!ok) throw new Error("Forbidden");
    }

    const useAdmin = wantsOther && target !== context.userId;
    const { supabaseAdmin } = useAdmin
      ? await import("@/integrations/supabase/client.server")
      : { supabaseAdmin: null as never };

    // Resolve email -> userId (admin only)
    if (data.email && !data.userId) {
      const admin = await import("@/integrations/supabase/client.server");
      const { data: usersData } = await admin.supabaseAdmin.auth.admin.listUsers({
        page: 1, perPage: 200,
      });
      const match = usersData?.users?.find(
        (u) => u.email?.toLowerCase() === data.email!.toLowerCase(),
      );
      if (!match) {
        return {
          userId: null, email: data.email, subscription: null,
          events: [] as TimelineRow[], nextCursor: null,
        };
      }
      target = match.id;
    }

    const db = useAdmin || (data.email && !data.userId)
      ? (await import("@/integrations/supabase/client.server")).supabaseAdmin
      : context.supabase;

    const selectCols =
      "id, user_id, stripe_event_id, stripe_subscription_id, event_type, status, plan_slug, amount_cents, currency, reason, created_at";

    let q = db
      .from("subscription_events")
      .select(selectCols)
      .eq("user_id", target)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(data.limit + 1);
    if (data.eventType) q = q.eq("event_type", data.eventType);
    if (data.from) q = q.gte("created_at", data.from);
    if (data.to) q = q.lte("created_at", data.to);
    if (data.cursor) {
      // keyset: (created_at, id) < cursor
      q = q.or(
        `created_at.lt.${data.cursor.createdAt},and(created_at.eq.${data.cursor.createdAt},id.lt.${data.cursor.id})`,
      );
    }

    const { data: rowsRaw, error } = await q;
    if (error) throw new Error(error.message);
    const rows = (rowsRaw ?? []) as TimelineRow[];
    const hasMore = rows.length > data.limit;
    const page = hasMore ? rows.slice(0, data.limit) : rows;
    const last = page[page.length - 1];
    const nextCursor =
      hasMore && last ? { createdAt: last.created_at, id: last.id } : null;

    const { data: sub } = await db
      .from("user_subscriptions")
      .select("*")
      .eq("user_id", target)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    let email: string | null = null;
    if (useAdmin || (data.email && !data.userId)) {
      try {
        const { supabaseAdmin: sa } = await import("@/integrations/supabase/client.server");
        const { data: u } = await sa.auth.admin.getUserById(target);
        email = u?.user?.email ?? null;
      } catch { email = null; }
    } else {
      const { data: userData } = await context.supabase.auth.getUser();
      email = userData.user?.email ?? null;
    }

    return {
      userId: target,
      email,
      subscription: sub ?? null,
      events: page,
      nextCursor,
    };
  });


/**
 * Admin: edições diretas em user_subscriptions do usuário-alvo.
 * Ações suportadas:
 *  - cancel_at_period_end: agenda cancelamento ao final do período (Stripe + DB).
 *  - reactivate: reverte cancelamento agendado (cancel_at_period_end=false).
 *  - cancel_now: cancela imediatamente no Stripe e marca no DB.
 *  - change_plan: troca o price no Stripe (prorata "create_prorations").
 *
 * Toda ação é auditada em `admin_sensitive_audit`.
 */
const adminSubEditSchema = z.object({
  userId: z.string().uuid(),
  action: z.enum(["cancel_at_period_end", "reactivate", "cancel_now", "change_plan"]),
  newPriceId: z.string().max(200).optional(),
  environment: envSchema,
});

export const adminUpdateUserSubscription = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => adminSubEditSchema.parse(input))
  .handler(async ({ data, context }) => {
    const { isAdmin } = await import("@/lib/admin-check");
    if (!(await isAdmin(context.supabase, context.userId))) throw new Error("Forbidden");

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data: sub, error: subErr } = await supabaseAdmin
      .from("user_subscriptions")
      .select("*")
      .eq("user_id", data.userId)
      .eq("environment", data.environment)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (subErr) throw new Error(subErr.message);
    if (!sub?.stripe_subscription_id) throw new Error("Assinatura Stripe não encontrada");

    const stripe = createStripeClient(data.environment);
    const previous = {
      status: sub.status,
      cancel_at_period_end: sub.cancel_at_period_end,
      stripe_price_id: sub.stripe_price_id,
      plan_slug: sub.plan_slug,
    };
    let details = "";
    try {
      if (data.action === "cancel_at_period_end") {
        await stripe.subscriptions.update(sub.stripe_subscription_id, {
          cancel_at_period_end: true,
        });
        await supabaseAdmin
          .from("user_subscriptions")
          .update({ cancel_at_period_end: true, updated_at: new Date().toISOString() })
          .eq("id", sub.id);
        details = "cancel_at_period_end=true";
      } else if (data.action === "reactivate") {
        await stripe.subscriptions.update(sub.stripe_subscription_id, {
          cancel_at_period_end: false,
        });
        await supabaseAdmin
          .from("user_subscriptions")
          .update({ cancel_at_period_end: false, updated_at: new Date().toISOString() })
          .eq("id", sub.id);
        details = "cancel_at_period_end=false";
      } else if (data.action === "cancel_now") {
        await stripe.subscriptions.cancel(sub.stripe_subscription_id);
        await supabaseAdmin
          .from("user_subscriptions")
          .update({ status: "canceled", updated_at: new Date().toISOString() })
          .eq("id", sub.id);
        details = "status=canceled";
      } else if (data.action === "change_plan") {
        if (!data.newPriceId) throw new Error("newPriceId obrigatório");
        const stripeSub = await stripe.subscriptions.retrieve(sub.stripe_subscription_id);
        const itemId = stripeSub.items.data[0]?.id;
        if (!itemId) throw new Error("Item Stripe não encontrado");
        await stripe.subscriptions.update(sub.stripe_subscription_id, {
          items: [{ id: itemId, price: data.newPriceId }],
          proration_behavior: "create_prorations",
        });
        await supabaseAdmin
          .from("user_subscriptions")
          .update({ stripe_price_id: data.newPriceId, updated_at: new Date().toISOString() })
          .eq("id", sub.id);
        details = `stripe_price_id=${data.newPriceId}`;
      }
    } catch (e) {
      throw new Error(getStripeErrorMessage(e));
    }

    await supabaseAdmin.from("admin_sensitive_audit").insert({
      actor_id: context.userId,
      action: `admin.subscription.${data.action}`,
      route: "/admin/assinaturas",
      target: data.userId,
      details,
      payload: { previous, next: { action: data.action, newPriceId: data.newPriceId ?? null } } as never,
    });

    return { ok: true };
  });

/**
 * Admin: lista user_subscriptions com email do usuário para o painel de gestão.
 */
export const adminListUserSubscriptions = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        email: z.string().max(200).optional(),
        status: z.string().max(32).optional(),
        limit: z.number().int().min(1).max(500).default(100),
      })
      .parse(input ?? {}),
  )
  .handler(async ({ data, context }) => {
    const { isAdmin } = await import("@/lib/admin-check");
    if (!(await isAdmin(context.supabase, context.userId))) throw new Error("Forbidden");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    let userIdFilter: string | null = null;
    if (data.email) {
      const { data: usersData } = await supabaseAdmin.auth.admin.listUsers({ page: 1, perPage: 200 });
      const match = usersData?.users?.find(
        (u) => u.email?.toLowerCase() === data.email!.toLowerCase(),
      );
      if (!match) return { items: [], users: {} as Record<string, { email: string | null }> };
      userIdFilter = match.id;
    }

    let q = supabaseAdmin
      .from("user_subscriptions")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(data.limit);
    if (userIdFilter) q = q.eq("user_id", userIdFilter);
    if (data.status) q = q.eq("status", data.status);
    const { data: rows, error } = await q;
    if (error) throw new Error(error.message);

    const ids = Array.from(new Set((rows ?? []).map((r) => r.user_id).filter((v): v is string => !!v)));
    const users: Record<string, { email: string | null }> = {};
    for (const id of ids) {
      try {
        const { data: u } = await supabaseAdmin.auth.admin.getUserById(id);
        users[id] = { email: u?.user?.email ?? null };
      } catch {
        users[id] = { email: null };
      }
    }
    return { items: rows ?? [], users };
  });
