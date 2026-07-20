/**
 * Pure logic for handling Stripe webhook events. Extracted so tests can
 * simulate `checkout.session.completed`, `customer.subscription.*` and
 * `invoice.payment_failed` events without a real HTTP round-trip.
 */
import type { StripeEnv } from "@/lib/stripe.server";

// Minimal type for the Supabase server client used by the webhook.
type SupaLike = {
  from: (table: string) => {
    upsert: (
      values: Record<string, unknown>,
      opts?: { onConflict?: string },
    ) => Promise<{ error: unknown }>;
    update: (values: Record<string, unknown>) => {
      eq: (col: string, val: unknown) => Promise<{ error: unknown }> | {
        eq: (col: string, val: unknown) => Promise<{ error: unknown }>;
      };
    };
    insert: (values: Record<string, unknown>) => Promise<{ error: unknown }>;
    select: (columns: string) => {
      eq: (col: string, val: unknown) => {
        maybeSingle: () => Promise<{ data: { user_id?: string; plan_slug?: string } | null; error: unknown }>;
      };
    };
  };
};

type NotifyFn = (opts: {
  userId: string;
  eventType: string;
  planSlug: string | null;
  status: string | null;
  reason: string | null;
}) => Promise<void>;

// Extract lookup-key / metadata id / raw id — resilient across sandbox/live.
function pickPriceLookup(item: unknown): string | null {
  const p = (item as { price?: { lookup_key?: string; metadata?: Record<string, string>; id?: string } })?.price;
  return p?.lookup_key ?? p?.metadata?.lovable_external_id ?? p?.id ?? null;
}

function tsToIso(seconds: number | null | undefined): string | null {
  return seconds ? new Date(seconds * 1000).toISOString() : null;
}

async function recordEvent(
  supabase: SupaLike,
  eventId: string,
  userId: string | null,
  payload: {
    event_type: string;
    status?: string | null;
    plan_slug?: string | null;
    amount_cents?: number | null;
    currency?: string | null;
    reason?: string | null;
    stripe_subscription_id?: string | null;
    stripe_customer_id?: string | null;
    raw?: unknown;
  },
) {
  const { error } = await supabase.from("subscription_events").insert({
    stripe_event_id: eventId,
    user_id: userId,
    ...payload,
    raw: payload.raw ?? null,
  });
  if (error) {
    const msg = String((error as { message?: string })?.message ?? "");
    // Ignore duplicate-key on stripe_event_id — idempotency.
    if (!msg.toLowerCase().includes("duplicate")) throw new Error(msg);
  }
}

export async function processStripeWebhookEvent(
  event: { id: string; type: string; data: { object: Record<string, unknown> } },
  env: StripeEnv,
  supabase: SupaLike,
  notify?: NotifyFn,
): Promise<void> {
  const obj = event.data.object as Record<string, unknown>;

  switch (event.type) {
    case "customer.subscription.created":
    case "customer.subscription.updated": {
      const userId = (obj.metadata as Record<string, string> | undefined)?.userId ?? null;
      const items = (obj.items as { data?: unknown[] } | undefined)?.data ?? [];
      const firstItem = items[0];
      const priceLookup = pickPriceLookup(firstItem);
      const periodStart = (firstItem as { current_period_start?: number } | undefined)?.current_period_start
        ?? (obj as { current_period_start?: number }).current_period_start;
      const periodEnd = (firstItem as { current_period_end?: number } | undefined)?.current_period_end
        ?? (obj as { current_period_end?: number }).current_period_end;
      const status = String(obj.status ?? "active");
      const planSlug = priceLookup?.replace(/_(monthly|yearly)$/, "") ?? null;

      const { error } = await supabase.from("user_subscriptions").upsert(
        {
          user_id: userId,
          stripe_subscription_id: obj.id as string,
          stripe_customer_id: obj.customer as string,
          stripe_price_id: priceLookup,
          plan_slug: planSlug,
          status,
          current_period_start: tsToIso(periodStart),
          current_period_end: tsToIso(periodEnd),
          cancel_at_period_end: Boolean(obj.cancel_at_period_end),
          environment: env,
        },
        { onConflict: "stripe_subscription_id" },
      );
      if (error) throw new Error(String((error as { message?: string }).message));

      await recordEvent(supabase, event.id, userId, {
        event_type: event.type,
        status,
        plan_slug: planSlug,
        stripe_subscription_id: obj.id as string,
        stripe_customer_id: obj.customer as string,
        raw: obj,
      });

      if (userId && notify && event.type === "customer.subscription.created") {
        await notify({ userId, eventType: event.type, planSlug, status, reason: null });
      }
      break;
    }

    case "customer.subscription.deleted": {
      const userId = (obj.metadata as Record<string, string> | undefined)?.userId ?? null;
      const upd = supabase
        .from("user_subscriptions")
        .update({ status: "canceled", cancel_at_period_end: true });
      // Some fluent mocks return a chainable object; both shapes end with a promise.
      const first = upd.eq("stripe_subscription_id", obj.id as string);
      const promise =
        typeof (first as { then?: unknown }).then === "function"
          ? (first as Promise<{ error: unknown }>)
          : (first as { eq: (c: string, v: unknown) => Promise<{ error: unknown }> }).eq(
              "environment",
              env,
            );
      const { error } = await promise;
      if (error) throw new Error(String((error as { message?: string }).message));

      await recordEvent(supabase, event.id, userId, {
        event_type: "customer.subscription.deleted",
        status: "canceled",
        stripe_subscription_id: obj.id as string,
        stripe_customer_id: obj.customer as string,
        raw: obj,
      });

      if (userId && notify) {
        await notify({ userId, eventType: event.type, planSlug: null, status: "canceled", reason: null });
      }
      break;
    }

    case "checkout.session.completed": {
      const userId = (obj.metadata as Record<string, string> | undefined)?.userId ?? null;
      await recordEvent(supabase, event.id, userId, {
        event_type: "checkout.session.completed",
        status: String(obj.payment_status ?? "paid"),
        amount_cents: typeof obj.amount_total === "number" ? (obj.amount_total as number) : null,
        currency: (obj.currency as string) ?? null,
        stripe_customer_id: obj.customer as string,
        raw: obj,
      });
      break;
    }

    case "invoice.payment_failed": {
      const customer = obj.customer as string;
      const reasonRaw = (obj as { last_finalization_error?: { message?: string } }).last_finalization_error?.message
        ?? (obj as { billing_reason?: string }).billing_reason
        ?? "payment_failed";
      const subId = (obj as { subscription?: string }).subscription ?? null;

      // Try to resolve user_id from the existing subscription row.
      let userId: string | null = null;
      let planSlug: string | null = null;
      if (subId) {
        const { data } = await supabase
          .from("user_subscriptions")
          .select("user_id,plan_slug")
          .eq("stripe_subscription_id", subId)
          .maybeSingle();
        userId = data?.user_id ?? null;
        planSlug = data?.plan_slug ?? null;
      }

      await recordEvent(supabase, event.id, userId, {
        event_type: "invoice.payment_failed",
        status: "failed",
        plan_slug: planSlug,
        amount_cents: typeof obj.amount_due === "number" ? (obj.amount_due as number) : null,
        currency: (obj.currency as string) ?? null,
        reason: reasonRaw,
        stripe_subscription_id: subId,
        stripe_customer_id: customer,
        raw: obj,
      });

      if (userId && notify) {
        await notify({
          userId,
          eventType: event.type,
          planSlug,
          status: "past_due",
          reason: reasonRaw,
        });
      }
      break;
    }

    default:
      // Unhandled events are OK.
      break;
  }
}
