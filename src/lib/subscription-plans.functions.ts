import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";

function publicClient() {
  const key = process.env.SUPABASE_PUBLISHABLE_KEY!;
  return createClient<Database>(process.env.SUPABASE_URL!, key, {
    auth: { persistSession: false, autoRefreshToken: false, storage: undefined },
    global: {
      fetch: (input, init) => {
        const h = new Headers(init?.headers);
        if (key.startsWith("sb_") && h.get("Authorization") === `Bearer ${key}`) h.delete("Authorization");
        h.set("apikey", key);
        return fetch(input, { ...init, headers: h });
      },
    },
  });
}

const planSchema = z.object({
  id: z.string().uuid().optional(),
  slug: z.string().min(1).max(64),
  name: z.string().min(1).max(120),
  description: z.string().max(500).nullable().optional(),
  price_cents: z.number().int().min(0),
  currency: z.string().length(3).default("BRL"),
  interval: z.enum(["month", "year"]).default("month"),
  features: z.array(z.string()).default([]),
  highlight: z.boolean().default(false),
  active: z.boolean().default(true),
  sort_order: z.number().int().default(0),
});

type PlanRow = Database["public"]["Tables"]["subscription_plans"]["Row"];

async function logBlockedAttempt(
  ctx: { supabase: any; userId: string },
  reason: "locked" | "forbidden" | "drift",
  endpoint: string,
  extra: Record<string, unknown> = {}
) {
  try {
    await (ctx.supabase as any).from("plan_change_history").insert({
      plan_id: (extra.plan_id as string) ?? null,
      plan_slug: (extra.plan_slug as string) ?? endpoint,
      actor_user_id: ctx.userId,
      action: "blocked_attempt",
      field: reason,
      old_value: null,
      new_value: { endpoint, reason, ...extra },
      delta_cents: null,
    });
  } catch {
    // best-effort
  }
}

async function assertAdmin(ctx: { supabase: any; userId: string }, endpoint = "unknown") {
  const { data: isAdmin } = await ctx.supabase.rpc("has_role", {
    _user_id: ctx.userId,
    _role: "admin",
  });
  if (!isAdmin) {
    await logBlockedAttempt(ctx, "forbidden", endpoint);
    throw new Error("Forbidden");
  }
}

async function assertNotLocked(
  ctx: { supabase: any; userId: string },
  endpoint = "unknown",
  extra: Record<string, unknown> = {}
) {
  const { data } = await (ctx.supabase as any)
    .from("plan_sync_state")
    .select("status, locked_at")
    .eq("id", 1)
    .maybeSingle();
  if (data?.status === "running") {
    await logBlockedAttempt(ctx, "locked", endpoint, extra);
    throw new Error(
      "Edições bloqueadas: sincronização de preços com Stripe em andamento. Aguarde a conclusão."
    );
  }
}


async function logAudit(
  ctx: { supabase: any; userId: string },
  action:
    | "plan_activated"
    | "plan_deactivated"
    | "plan_updated"
    | "plan_created"
    | "plan_deleted"
    | "plan_sync_started"
    | "plan_sync_finished"
    | "plan_manual_single_sync"
    | "plan_manual_single_sync_blocked",
  targetId: string | null,
  details: Record<string, unknown>
) {
  try {
    await (ctx.supabase as any).from("admin_sensitive_audit").insert({
      actor_user_id: ctx.userId,
      action,
      target_type: "subscription_plan",
      target_id: targetId,
      details,
    });
  } catch {
    // audit best-effort
  }
}


async function logHistory(
  ctx: { supabase: any; userId: string },
  planId: string,
  planSlug: string,
  action: string,
  field: string | null,
  oldValue: unknown,
  newValue: unknown,
  deltaCents: number | null
) {
  try {
    await (ctx.supabase as any).from("plan_change_history").insert({
      plan_id: planId,
      plan_slug: planSlug,
      actor_user_id: ctx.userId,
      action,
      field,
      old_value: oldValue,
      new_value: newValue,
      delta_cents: deltaCents,
    });
  } catch {
    // history best-effort
  }
}

export const listPublicPlans = createServerFn({ method: "GET" }).handler(async () => {
  const supa = publicClient();
  const nowIso = new Date().toISOString();
  const [{ data: plans, error: planErr }, { data: windows, error: winErr }] = await Promise.all([
    supa.from("subscription_plans").select("*").eq("active", true).order("sort_order", { ascending: true }),
    supa
      .from("promotional_free_windows")
      .select("id, plan_slug, starts_at, ends_at, public_label")
      .eq("active", true)
      .lte("starts_at", nowIso)
      .gte("ends_at", nowIso),
  ]);
  if (planErr) throw new Error(planErr.message);
  if (winErr) throw new Error(winErr.message);

  // Somente planos pagos por padrão. Se houver janela ativa para um slug,
  // reinclui o plano correspondente (mesmo com price_cents=0 ou inactive).
  const paid = (plans ?? []).filter((p: any) => (p.price_cents ?? 0) > 0);
  const activeWindows = windows ?? [];
  if (activeWindows.length > 0) {
    const slugs = new Set(activeWindows.map((w: any) => w.plan_slug));
    // Busca planos free correspondentes (inclusive inactive) para reintroduzir na lista.
    const { data: freePlans } = await supa
      .from("subscription_plans")
      .select("*")
      .in("slug", Array.from(slugs));
    for (const fp of freePlans ?? []) {
      const win = activeWindows.find((w: any) => w.plan_slug === fp.slug);
      paid.unshift({ ...fp, __promo_window: win } as any);
    }
  }
  return paid;
});

export const listAllPlans = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context, "listAllPlans");
    const { data, error } = await context.supabase
      .from("subscription_plans")
      .select("*")
      .order("sort_order", { ascending: true });
    if (error) throw new Error(error.message);
    return data ?? [];
  });


export const upsertPlan = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => planSchema.parse(input))
  .handler(async ({ data, context }) => {
    await assertAdmin(context, "upsertPlan");
    await assertNotLocked(context, "upsertPlan", { plan_id: data.id ?? null, plan_slug: data.slug });
    const payload = { ...data, features: data.features as unknown as never };


    if (data.id) {
      const { data: before } = await context.supabase
        .from("subscription_plans")
        .select("*")
        .eq("id", data.id)
        .maybeSingle();
      const { error } = await context.supabase
        .from("subscription_plans")
        .update(payload)
        .eq("id", data.id);
      if (error) throw new Error(error.message);

      if (before) {
        const b = before as PlanRow;
        const changed: string[] = [];
        for (const k of ["slug", "name", "description", "price_cents", "currency", "interval", "highlight", "active", "sort_order"] as const) {
          if ((b as any)[k] !== (data as any)[k]) changed.push(k);
        }
        if (b.price_cents !== data.price_cents) {
          await logHistory(context, data.id, data.slug, "price_updated", "price_cents", b.price_cents, data.price_cents, data.price_cents - b.price_cents);
        }
        for (const f of changed.filter((c) => c !== "price_cents")) {
          await logHistory(context, data.id, data.slug, "field_updated", f, (b as any)[f], (data as any)[f], null);
        }
        await logAudit(context, "plan_updated", data.id, { slug: data.slug, changed });
      }
      return { ok: true, id: data.id };
    }

    const { data: inserted, error } = await context.supabase
      .from("subscription_plans")
      .insert(payload)
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    await logHistory(context, inserted.id, data.slug, "created", null, null, { ...data }, data.price_cents);
    await logAudit(context, "plan_created", inserted.id, { slug: data.slug, price_cents: data.price_cents });
    return { ok: true, id: inserted.id };
  });

export const togglePlanActive = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({
      id: z.string().uuid(),
      active: z.boolean(),
      reason: z.string().max(500).optional(),
    }).parse(input)
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context, "togglePlanActive");
    await assertNotLocked(context, "togglePlanActive", { plan_id: data.id });
    const { data: before } = await context.supabase
      .from("subscription_plans")
      .select("slug, active")
      .eq("id", data.id)
      .maybeSingle();
    const { error } = await context.supabase
      .from("subscription_plans")
      .update({ active: data.active })
      .eq("id", data.id);
    if (error) throw new Error(error.message);
    const slug = (before as any)?.slug ?? "";
    await logHistory(context, data.id, slug, data.active ? "activated" : "deactivated", "active", (before as any)?.active, { to: data.active, reason: data.reason ?? null }, null);
    await logAudit(context, data.active ? "plan_activated" : "plan_deactivated", data.id, { slug, reason: data.reason ?? null });
    return { ok: true };
  });

export const deletePlan = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ id: z.string().uuid(), reason: z.string().max(500).optional() }).parse(input)
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context, "deletePlan");
    await assertNotLocked(context, "deletePlan", { plan_id: data.id });
    const { data: before } = await context.supabase
      .from("subscription_plans")
      .select("slug")
      .eq("id", data.id)
      .maybeSingle();
    const { error } = await context.supabase.from("subscription_plans").delete().eq("id", data.id);
    if (error) throw new Error(error.message);
    await logHistory(context, data.id, (before as any)?.slug ?? "", "deleted", null, null, { reason: data.reason ?? null }, null);
    await logAudit(context, "plan_deleted", data.id, { slug: (before as any)?.slug, reason: data.reason ?? null });
    return { ok: true };
  });


// Categoria de action → tipos filtráveis na UI
const TYPE_FILTERS: Record<string, string[]> = {
  drift: ["drift_detected"],
  stripe: ["stripe_price_synced", "webhook_run_summary", "stripe_single_sync", "manual_single_sync"],
  cron: ["cron_run_summary"],
  webhook: ["webhook_run_summary"],
  blocked: ["blocked_attempt", "manual_single_sync_blocked"],
  edit: ["price_updated", "field_updated", "created", "deleted", "activated", "deactivated"],
};


const historyFilterSchema = z.object({
  planId: z.string().uuid().optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  limit: z.number().int().min(1).max(5000).default(50),
  offset: z.number().int().min(0).default(0),
  search: z.string().max(200).optional(),
  types: z.array(z.enum(["drift", "stripe", "cron", "webhook", "blocked", "edit"])).optional(),
  env: z.enum(["sandbox", "live"]).optional(),
  slug: z.string().max(120).optional(),
});

function applyHistoryFilters(query: any, data: z.infer<typeof historyFilterSchema>) {
  let q = query;
  if (data.planId) q = q.eq("plan_id", data.planId);
  if (data.from) q = q.gte("created_at", data.from);
  if (data.to) q = q.lte("created_at", data.to);
  if (data.slug) q = q.eq("plan_slug", data.slug);
  if (data.search) {
    // Escape % _ for ILIKE
    const s = data.search.replace(/[%_]/g, "\\$&");
    q = q.or(`plan_slug.ilike.%${s}%,field.ilike.%${s}%,action.ilike.%${s}%`);
  }
  if (data.types && data.types.length > 0) {
    const actions = Array.from(new Set(data.types.flatMap((t) => TYPE_FILTERS[t] ?? [])));
    if (actions.length > 0) q = q.in("action", actions);
  }
  if (data.env) {
    // env vive dentro de new_value/old_value (jsonb) — usa filtro server-side em ambos os campos.
    q = q.or(`new_value->>env.eq.${data.env},old_value->>env.eq.${data.env}`);
  }
  return q;
}


export const listPlanHistory = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => historyFilterSchema.parse(input ?? {}))
  .handler(async ({ data, context }) => {
    await assertAdmin(context, "listPlanHistory");
    let q = (context.supabase as any)
      .from("plan_change_history")
      .select("*", { count: "exact" })
      .order("created_at", { ascending: false })
      .range(data.offset, data.offset + data.limit - 1);
    q = applyHistoryFilters(q, data);
    const { data: rows, error, count } = await q;
    if (error) throw new Error(error.message);
    return { rows: rows ?? [], total: count ?? 0, offset: data.offset, limit: data.limit };
  });

export const exportPlanHistory = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    historyFilterSchema.extend({
      format: z.enum(["csv", "json"]).default("csv"),
    }).parse(input ?? {})
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context, "exportPlanHistory");
    let q = (context.supabase as any)
      .from("plan_change_history")
      .select("id,created_at,plan_id,plan_slug,actor_user_id,action,field,old_value,new_value,delta_cents")
      .order("created_at", { ascending: false })
      .limit(data.limit);
    q = applyHistoryFilters(q, data);
    const { data: rows, error } = await q;
    if (error) throw new Error(error.message);

    const items = (rows ?? []) as Array<Record<string, unknown>>;

    if (data.format === "json") {
      return {
        format: "json" as const,
        filename: `plan-change-history-${new Date().toISOString().slice(0, 10)}.json`,
        content: JSON.stringify(items, null, 2),
        rowCount: items.length,
      };
    }

    const header = [
      "created_at",
      "plan_id",
      "plan_slug",
      "actor_user_id",
      "action",
      "field",
      "old_value",
      "new_value",
      "delta_cents",
    ];
    const esc = (v: unknown): string => {
      if (v === null || v === undefined) return "";
      let s = typeof v === "object" ? JSON.stringify(v) : String(v);
      if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
      if (/[",\n\r]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
      return s;
    };
    const lines = [header.join(",")];
    for (const r of items) {
      lines.push(header.map((h) => esc(r[h])).join(","));
    }
    return {
      format: "csv" as const,
      filename: `plan-change-history-${new Date().toISOString().slice(0, 10)}.csv`,
      content: lines.join("\n"),
      rowCount: items.length,
    };
  });

export const getPlanSyncState = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context, "getPlanSyncState");
    const { data } = await (context.supabase as any)
      .from("plan_sync_state")
      .select("*")
      .eq("id", 1)
      .maybeSingle();
    return data ?? { id: 1, status: "idle" };
  });


export const getPlansSystemConfig = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context, "getPlansSystemConfig");
    const monitorSecretConfigured = !!process.env.MONITOR_SHARED_SECRET;
    const stripeSandboxConfigured = !!process.env.STRIPE_SANDBOX_API_KEY;
    const stripeLiveConfigured = !!process.env.STRIPE_LIVE_API_KEY;

    // Detect recent cron auth failures by looking at last_result/last_error patterns.
    const { data: state } = await (context.supabase as any)
      .from("plan_sync_state")
      .select("last_error, last_run_at")
      .eq("id", 1)
      .maybeSingle();

    return {
      monitorSecretConfigured,
      stripeSandboxConfigured,
      stripeLiveConfigured,
      lastError: state?.last_error ?? null,
      lastRunAt: state?.last_run_at ?? null,
    };
  });



export const syncPlansWithStripe = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ env: z.enum(["sandbox", "live"]).default("sandbox") }).parse(input ?? {})
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context, "syncPlansWithStripe");

    // Acquire lock: only if idle
    const { data: state } = await (context.supabase as any)
      .from("plan_sync_state")
      .select("status")
      .eq("id", 1)
      .maybeSingle();
    if (state?.status === "running") {
      throw new Error("Sincronização já está em andamento.");
    }

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    await (supabaseAdmin as any)
      .from("plan_sync_state")
      .update({ status: "running", locked_by: context.userId, locked_at: new Date().toISOString(), last_error: null })
      .eq("id", 1);
    await logAudit(context, "plan_sync_started", null, { env: data.env });

    const results: Array<{ slug: string; stripe_price_id: string | null; status: string; error?: string }> = [];
    try {
      const { createStripeClient, getStripeErrorMessage } = await import("@/lib/stripe.server");
      const stripe = createStripeClient(data.env);

      const { data: plans } = await context.supabase
        .from("subscription_plans")
        .select("*")
        .order("sort_order", { ascending: true });

      for (const p of (plans ?? []) as PlanRow[]) {
        try {
          // Ensure product exists (by slug metadata)
          let productId: string | null = null;
          const found = await stripe.products.search({ query: `metadata["plan_slug"]:"${p.slug}"`, limit: 1 });
          if (found.data.length > 0) {
            productId = found.data[0].id;
            await stripe.products.update(productId, {
              name: p.name,
              description: p.description ?? undefined,
              active: p.active,
            });
          } else {
            const created = await stripe.products.create({
              name: p.name,
              description: p.description ?? undefined,
              active: p.active,
              metadata: { plan_slug: p.slug },
              tax_code: "txcd_10103001",
            });
            productId = created.id;
          }

          // Skip free plans
          if (p.price_cents <= 0) {
            results.push({ slug: p.slug, stripe_price_id: null, status: "skipped_free" });
            continue;
          }

          // Check current price
          let priceId = (p as any).stripe_price_id as string | null;
          let needsNew = true;
          if (priceId) {
            try {
              const existing = await stripe.prices.retrieve(priceId);
              if (
                existing.unit_amount === p.price_cents &&
                existing.currency?.toLowerCase() === p.currency.toLowerCase() &&
                existing.recurring?.interval === p.interval &&
                existing.active
              ) {
                needsNew = false;
              } else {
                // Deactivate old price (Stripe prices are immutable)
                await stripe.prices.update(priceId, { active: false });
              }
            } catch {
              needsNew = true;
            }
          }

          if (needsNew) {
            const newPrice = await stripe.prices.create({
              product: productId!,
              unit_amount: p.price_cents,
              currency: p.currency.toLowerCase(),
              recurring: { interval: p.interval as "month" | "year" },
              metadata: { plan_slug: p.slug },
            });
            priceId = newPrice.id;
            await (supabaseAdmin as any)
              .from("subscription_plans")
              .update({ stripe_price_id: priceId })
              .eq("id", p.id);
            await logHistory(context, p.id, p.slug, "stripe_price_synced", "stripe_price_id", (p as any).stripe_price_id, priceId, null);
          }

          results.push({ slug: p.slug, stripe_price_id: priceId, status: needsNew ? "created" : "unchanged" });
        } catch (e) {
          results.push({ slug: p.slug, stripe_price_id: null, status: "error", error: getStripeErrorMessage(e) });
        }
      }

      const summary = {
        env: data.env,
        total: results.length,
        created: results.filter((r) => r.status === "created").length,
        unchanged: results.filter((r) => r.status === "unchanged").length,
        skipped: results.filter((r) => r.status === "skipped_free").length,
        errors: results.filter((r) => r.status === "error").length,
        results,
      };
      await (supabaseAdmin as any)
        .from("plan_sync_state")
        .update({
          status: "idle",
          locked_by: null,
          locked_at: null,
          last_run_at: new Date().toISOString(),
          last_result: summary,
        })
        .eq("id", 1);
      await logAudit(context, "plan_sync_finished", null, summary);
      return summary;
    } catch (e) {
      const msg = (e as Error).message;
      await (supabaseAdmin as any)
        .from("plan_sync_state")
        .update({ status: "error", locked_by: null, locked_at: null, last_error: msg, last_run_at: new Date().toISOString() })
        .eq("id", 1);
      throw e;
    }
  });

// ============================================================================
// Re-sincronização de um único plano (sem tocar nos demais).
// Chamado do drawer de detalhes de execução para reprocessar apenas o item
// que ficou com erro/status divergente sem rodar toda a suite.
// ============================================================================
export const syncSinglePlanWithStripe = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        slug: z.string().min(1),
        env: z.enum(["sandbox", "live"]).default("sandbox"),
        reason: z.string().trim().max(500).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context, "syncSinglePlanWithStripe");

    // ── Anti-spam / rate limit por administrador ─────────────────────────────
    // Regras (janela deslizante, contadas em admin_sensitive_audit):
    //   • cooldown por plano+env: 15s
    //   • máximo global por ator: 5 execuções por minuto
    const now = new Date();
    const cooldownMs = 15_000;
    const windowMs = 60_000;
    const cooldownSince = new Date(now.getTime() - cooldownMs).toISOString();
    const windowSince = new Date(now.getTime() - windowMs).toISOString();

    const { data: recentSame } = await (context.supabase as any)
      .from("admin_sensitive_audit")
      .select("id, created_at, details")
      .eq("actor_user_id", context.userId)
      .eq("action", "plan_manual_single_sync")
      .gte("created_at", cooldownSince)
      .order("created_at", { ascending: false })
      .limit(20);
    const conflict = (recentSame ?? []).find(
      (r: any) => r.details?.slug === data.slug && r.details?.env === data.env,
    );
    if (conflict) {
      const nextAllowedAt = new Date(new Date(conflict.created_at).getTime() + cooldownMs).toISOString();
      await logAudit(context, "plan_manual_single_sync_blocked", null, {
        slug: data.slug,
        env: data.env,
        reason_input: data.reason ?? null,
        block_reason: "cooldown",
        cooldown_ms: cooldownMs,
        next_allowed_at: nextAllowedAt,
      });
      await logHistory(
        context,
        conflict.details?.plan_id ?? "",
        data.slug,
        "manual_single_sync_blocked",
        "rate_limit",
        null,
        { env: data.env, block_reason: "cooldown", next_allowed_at: nextAllowedAt, reason: data.reason ?? null },
        null,
      );
      const secs = Math.max(1, Math.ceil((new Date(nextAllowedAt).getTime() - now.getTime()) / 1000));
      const err = new Error(`Aguarde ${secs}s antes de re-sincronizar '${data.slug}' (${data.env}) novamente.`);
      (err as any).nextAllowedAt = nextAllowedAt;
      throw err;
    }

    const { count: perMinute } = await (context.supabase as any)
      .from("admin_sensitive_audit")
      .select("id", { count: "exact", head: true })
      .eq("actor_user_id", context.userId)
      .eq("action", "plan_manual_single_sync")
      .gte("created_at", windowSince);
    const maxPerMinute = 5;
    if ((perMinute ?? 0) >= maxPerMinute) {
      await logAudit(context, "plan_manual_single_sync_blocked", null, {
        slug: data.slug,
        env: data.env,
        reason_input: data.reason ?? null,
        block_reason: "rate_limit_per_minute",
        limit: maxPerMinute,
        window_ms: windowMs,
      });
      await logHistory(
        context,
        "",
        data.slug,
        "manual_single_sync_blocked",
        "rate_limit",
        null,
        { env: data.env, block_reason: "rate_limit_per_minute", limit: maxPerMinute, reason: data.reason ?? null },
        null,
      );
      throw new Error(
        `Limite de ${maxPerMinute} re-sincronizações manuais por minuto atingido. Aguarde e tente novamente.`,
      );
    }

    // ── Bloqueio se sync global rodando ──────────────────────────────────────
    const { data: state } = await (context.supabase as any)
      .from("plan_sync_state")
      .select("status")
      .eq("id", 1)
      .maybeSingle();
    if (state?.status === "running") {
      await logAudit(context, "plan_manual_single_sync_blocked", null, {
        slug: data.slug,
        env: data.env,
        reason_input: data.reason ?? null,
        block_reason: "global_sync_running",
      });
      throw new Error(
        "Sincronização global em andamento — aguarde o término para re-sincronizar um plano individual.",
      );
    }

    const { data: planRow } = await context.supabase
      .from("subscription_plans")
      .select("*")
      .eq("slug", data.slug)
      .maybeSingle();
    if (!planRow) throw new Error(`Plano '${data.slug}' não encontrado.`);
    const plan = planRow as PlanRow;

    const startedAt = new Date();
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { createStripeClient, getStripeErrorMessage } = await import("@/lib/stripe.server");
    const stripe = createStripeClient(data.env);

    try {
      let productId: string | null = null;
      const found = await stripe.products.search({
        query: `metadata["plan_slug"]:"${plan.slug}"`,
        limit: 1,
      });
      if (found.data.length > 0) {
        productId = found.data[0].id;
        await stripe.products.update(productId, {
          name: plan.name,
          description: plan.description ?? undefined,
          active: plan.active,
        });
      } else {
        const created = await stripe.products.create({
          name: plan.name,
          description: plan.description ?? undefined,
          active: plan.active,
          metadata: { plan_slug: plan.slug },
        });
        productId = created.id;
      }

      const commonDetails = {
        env: data.env,
        reason: data.reason ?? null,
        started_at: startedAt.toISOString(),
        actor_user_id: context.userId,
      };

      if (plan.price_cents <= 0) {
        const finishedAt = new Date();
        await logHistory(context, plan.id, plan.slug, "manual_single_sync", "outcome", null, {
          ...commonDetails,
          finished_at: finishedAt.toISOString(),
          duration_ms: finishedAt.getTime() - startedAt.getTime(),
          outcome: "skipped_free",
        }, null);
        await logAudit(context, "plan_manual_single_sync", plan.id, {
          ...commonDetails,
          outcome: "skipped_free",
          finished_at: finishedAt.toISOString(),
        });
        return { ok: true, slug: plan.slug, status: "skipped_free" as const };
      }

      let priceId = (plan as any).stripe_price_id as string | null;
      let needsNew = true;
      if (priceId) {
        try {
          const existing = await stripe.prices.retrieve(priceId);
          if (
            existing.unit_amount === plan.price_cents &&
            existing.currency?.toLowerCase() === plan.currency.toLowerCase() &&
            existing.recurring?.interval === plan.interval &&
            existing.active
          ) {
            needsNew = false;
          } else {
            await stripe.prices.update(priceId, { active: false });
          }
        } catch {
          needsNew = true;
        }
      }

      if (needsNew) {
        const newPrice = await stripe.prices.create({
          product: productId!,
          unit_amount: plan.price_cents,
          currency: plan.currency.toLowerCase(),
          recurring: { interval: plan.interval as "month" | "year" },
          metadata: { plan_slug: plan.slug },
        });
        priceId = newPrice.id;
        await (supabaseAdmin as any)
          .from("subscription_plans")
          .update({ stripe_price_id: priceId })
          .eq("id", plan.id);
      }
      const finishedAt = new Date();
      const outcome = needsNew ? "created" : "unchanged";
      await logHistory(context, plan.id, plan.slug, "manual_single_sync", "outcome", (plan as any).stripe_price_id ?? null, {
        ...commonDetails,
        finished_at: finishedAt.toISOString(),
        duration_ms: finishedAt.getTime() - startedAt.getTime(),
        outcome,
        stripe_price_id: priceId,
      }, null);
      await logAudit(context, "plan_manual_single_sync", plan.id, {
        ...commonDetails,
        outcome,
        finished_at: finishedAt.toISOString(),
        stripe_price_id: priceId,
      });
      return {
        ok: true,
        slug: plan.slug,
        status: outcome as "created" | "unchanged",
        stripe_price_id: priceId,
      };
    } catch (e) {
      const msg = getStripeErrorMessage(e);
      const finishedAt = new Date();
      await logHistory(context, plan.id, plan.slug, "manual_single_sync", "outcome", null, {
        env: data.env,
        reason: data.reason ?? null,
        started_at: startedAt.toISOString(),
        finished_at: finishedAt.toISOString(),
        duration_ms: finishedAt.getTime() - startedAt.getTime(),
        outcome: "error",
        error: msg,
        actor_user_id: context.userId,
      }, null);
      await logAudit(context, "plan_manual_single_sync", plan.id, {
        slug: plan.slug,
        env: data.env,
        reason: data.reason ?? null,
        outcome: "error",
        error: msg,
        finished_at: finishedAt.toISOString(),
      });
      throw new Error(msg);
    }
  });

// Lista as re-sincronizações manuais individuais registradas em
// admin_sensitive_audit para a tela /admin/planos/auditoria.
export const listManualSyncAudits = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((raw: {
    env?: "sandbox" | "live" | "all";
    slug?: string;
    reasonQuery?: string;
    from?: string;
    to?: string;
    limit?: number;
  }) =>
    z
      .object({
        env: z.enum(["sandbox", "live", "all"]).default("all"),
        slug: z.string().trim().max(128).optional(),
        reasonQuery: z.string().trim().max(256).optional(),
        from: z.string().datetime().optional(),
        to: z.string().datetime().optional(),
        limit: z.number().int().min(1).max(1000).default(200),
      })
      .parse(raw)
  )
  .handler(async ({ data, context }) => {
    const { data: isAdmin } = await context.supabase.rpc("has_role", {
      _user_id: context.userId,
      _role: "admin",
    });
    if (!isAdmin) throw new Error("Forbidden");

    let q = (context.supabase as any)
      .from("admin_sensitive_audit")
      .select("id, actor_user_id, action, target_type, target_id, details, created_at")
      .in("action", ["plan_manual_single_sync", "plan_manual_single_sync_blocked"])
      .order("created_at", { ascending: false })
      .limit(data.limit);

    if (data.from) q = q.gte("created_at", data.from);
    if (data.to) q = q.lte("created_at", data.to);

    const { data: rows, error } = await q;
    if (error) throw new Error(error.message);

    // Filtro client-side em campos jsonb (env/slug/reason). Volume alcança
    // no máximo `limit` linhas; a query já limita antes.
    const list = (rows ?? []).filter((r: any) => {
      const d = r.details ?? {};
      if (data.env !== "all" && d.env !== data.env) return false;
      if (data.slug && String(d.slug ?? "").toLowerCase() !== data.slug.toLowerCase()) return false;
      if (data.reasonQuery) {
        const rr = String(d.reason ?? "").toLowerCase();
        if (!rr.includes(data.reasonQuery.toLowerCase())) return false;
      }
      return true;
    });

    return { rows: list };
  });

const manualAuditExportSchema = z.object({
  filters: z.object({
    env: z.enum(["sandbox", "live", "all"]).default("all"),
    slug: z.string().trim().max(128).default(""),
    reasonQuery: z.string().trim().max(256).default(""),
    marketplace: z.string().trim().max(80).default(""),
    adapter: z.string().trim().max(80).default(""),
    from: z.string().default(""),
    to: z.string().default(""),
    q: z.string().trim().max(256).default(""),
  }),
  sort: z.object({
    by: z.enum(["created_at", "action", "duration_ms", "reason"]).default("created_at"),
    dir: z.enum(["asc", "desc"]).default("desc"),
  }),
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(10).max(200).default(25),
  columns: z
    .array(
      z.enum([
        "created_at",
        "action",
        "actor_user_id",
        "actor_email",
        "slug",
        "env",
        "marketplace",
        "adapter",
        "reason",
        "correlation_id",
        "duration_ms",
        "id",
      ]),
    )
    .min(1)
    .default([
      "created_at",
      "action",
      "actor_user_id",
      "actor_email",
      "slug",
      "env",
      "marketplace",
      "adapter",
      "reason",
      "correlation_id",
      "duration_ms",
      "id",
    ]),
});

const manualAuditColumnMap: Record<string, { header: string; value: (row: any) => string | number }> = {
  created_at: { header: "Timestamp", value: (r) => r.created_at ?? "" },
  action: { header: "Ação", value: (r) => r.action ?? "" },
  actor_user_id: { header: "Ator (id)", value: (r) => r.actor_user_id ?? "" },
  actor_email: { header: "Ator (email)", value: (r) => (r.details ?? {})?.actor_email ?? "" },
  slug: { header: "Plano (slug)", value: (r) => (r.details ?? {})?.slug ?? r.target_id ?? "" },
  env: { header: "Env", value: (r) => (r.details ?? {})?.env ?? "" },
  marketplace: { header: "Marketplace", value: (r) => (r.details ?? {})?.marketplace ?? (r.details ?? {})?.marketplace_slug ?? "" },
  adapter: { header: "Adapter", value: (r) => (r.details ?? {})?.adapter ?? (r.details ?? {})?.adapter_name ?? "" },
  reason: { header: "Motivo", value: (r) => (r.details ?? {})?.reason ?? "" },
  correlation_id: { header: "Correlation ID", value: (r) => (r.details ?? {})?.correlation_id ?? "" },
  duration_ms: { header: "Duração (ms)", value: (r) => (r.details ?? {})?.duration_ms ?? "" },
  id: { header: "Audit ID", value: (r) => r.id ?? "" },
};

function escapeCsvCell(cell: string | number | null | undefined): string {
  if (cell === null || cell === undefined) return "";
  let s = String(cell);
  if (s.length > 0 && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  if (/[",\n;]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function canonicalizeManualAudit(input: z.infer<typeof manualAuditExportSchema>, rows: any[]) {
  const f = input.filters;
  const q = f.q.toLowerCase();
  const mk = f.marketplace.toLowerCase();
  const ad = f.adapter.toLowerCase();
  const filtered = rows.filter((r) => {
    const d = r.details ?? {};
    if (f.env !== "all" && d.env !== f.env) return false;
    if (f.slug && String(d.slug ?? "").toLowerCase() !== f.slug.toLowerCase()) return false;
    if (f.reasonQuery && !String(d.reason ?? "").toLowerCase().includes(f.reasonQuery.toLowerCase())) return false;
    if (mk && !String(d.marketplace ?? d.marketplace_slug ?? "").toLowerCase().includes(mk)) return false;
    if (ad && !String(d.adapter ?? d.adapter_name ?? "").toLowerCase().includes(ad)) return false;
    if (!q) return true;
    const hay = [
      r.actor_user_id ?? "",
      r.id ?? "",
      r.target_id ?? "",
      d.actor_email ?? "",
      d.slug ?? "",
      d.reason ?? "",
      d.correlation_id ?? "",
      d.marketplace ?? "",
      d.adapter ?? "",
    ].join(" ").toLowerCase();
    return hay.includes(q);
  });

  const dir = input.sort.dir === "asc" ? 1 : -1;
  const sorted = [...filtered].sort((a, b) => {
    const da = a.details ?? {};
    const db = b.details ?? {};
    let va: any;
    let vb: any;
    if (input.sort.by === "created_at") {
      va = new Date(a.created_at).getTime();
      vb = new Date(b.created_at).getTime();
    } else if (input.sort.by === "action") {
      va = a.action ?? "";
      vb = b.action ?? "";
    } else if (input.sort.by === "duration_ms") {
      va = Number(da.duration_ms ?? 0);
      vb = Number(db.duration_ms ?? 0);
    } else {
      va = String(da.reason ?? "").toLowerCase();
      vb = String(db.reason ?? "").toLowerCase();
    }
    if (va < vb) return -1 * dir;
    if (va > vb) return 1 * dir;
    return String(a.id ?? "").localeCompare(String(b.id ?? ""));
  });

  const total = sorted.length;
  const totalPages = Math.max(1, Math.ceil(total / input.pageSize));
  const currentPage = Math.min(input.page, totalPages);
  const pageRows = sorted.slice((currentPage - 1) * input.pageSize, currentPage * input.pageSize);
  const blocked = filtered.filter((r) => r.action === "plan_manual_single_sync_blocked").length;
  const durations = filtered
    .map((r) => Number((r.details ?? {})?.duration_ms))
    .filter((n) => Number.isFinite(n) && n > 0);
  return {
    rows: pageRows,
    metrics: {
      total: filtered.length,
      blocked,
      ok: filtered.length - blocked,
      successRate: filtered.length ? ((filtered.length - blocked) / filtered.length) * 100 : 0,
      avgDuration: durations.length ? durations.reduce((a, b) => a + b, 0) / durations.length : 0,
    },
    pagination: { page: currentPage, pageSize: input.pageSize, total, totalPages },
  };
}

export const exportManualSyncAudits = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((raw: unknown) => manualAuditExportSchema.parse(raw))
  .handler(async ({ data, context }) => {
    await assertAdmin(context, "exportManualSyncAudits");
    let q = (context.supabase as any)
      .from("admin_sensitive_audit")
      .select("id, actor_user_id, action, target_type, target_id, details, created_at")
      .in("action", ["plan_manual_single_sync", "plan_manual_single_sync_blocked"])
      .order("created_at", { ascending: false })
      .limit(1000);
    if (data.filters.from) q = q.gte("created_at", new Date(`${data.filters.from}T00:00:00`).toISOString());
    if (data.filters.to) q = q.lte("created_at", new Date(`${data.filters.to}T23:59:59.999`).toISOString());

    const { data: rows, error } = await q;
    if (error) throw new Error(error.message);
    const canonical = canonicalizeManualAudit(data, rows ?? []);
    const columns = data.columns.map((key) => ({ key, header: manualAuditColumnMap[key].header }));
    const matrix = canonical.rows.map((row) =>
      data.columns.map((key) => ({ key, value: manualAuditColumnMap[key].value(row) })),
    );
    const csv = [
      data.columns.map((key) => escapeCsvCell(manualAuditColumnMap[key].header)).join(","),
      ...canonical.rows.map((row) => data.columns.map((key) => escapeCsvCell(manualAuditColumnMap[key].value(row))).join(",")),
    ].join("\n") + "\n";
    return {
      exported_at: new Date().toISOString(),
      contract: {
        filters: data.filters,
        sort: data.sort,
        pagination: canonical.pagination,
        columns,
      },
      metrics: canonical.metrics,
      rows: canonical.rows,
      matrix,
      csv,
      checksum: JSON.stringify({
        filters: data.filters,
        sort: data.sort,
        pagination: canonical.pagination,
        columns: data.columns,
        ids: canonical.rows.map((r) => r.id),
      }),
    };
  });

