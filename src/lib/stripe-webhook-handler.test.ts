import { describe, it, expect, vi } from "vitest";
import { processStripeWebhookEvent } from "./stripe-webhook-handler";

type Row = Record<string, unknown>;

function makeSupabaseMock() {
  const tables: Record<string, Row[]> = {
    user_subscriptions: [],
    subscription_events: [],
  };
  const api = {
    _tables: tables,
    from(t: string) {
      return {
        async upsert(values: Row, opts?: { onConflict?: string }) {
          const arr = tables[t] ?? (tables[t] = []);
          const key = opts?.onConflict;
          if (key) {
            const idx = arr.findIndex((r) => r[key] === values[key]);
            if (idx >= 0) arr[idx] = { ...arr[idx], ...values };
            else arr.push(values);
          } else arr.push(values);
          return { error: null };
        },
        async insert(values: Row) {
          const arr = tables[t] ?? (tables[t] = []);
          if (values.stripe_event_id && arr.some((r) => r.stripe_event_id === values.stripe_event_id)) {
            return { error: { message: "duplicate key" } };
          }
          arr.push(values);
          return { error: null };
        },
        update(values: Row) {
          const arr = tables[t] ?? (tables[t] = []);
          return {
            eq(col: string, val: unknown) {
              const first = {
                async then(res: (v: { error: null }) => void) {
                  arr.forEach((r) => {
                    if (r[col] === val) Object.assign(r, values);
                  });
                  res({ error: null });
                },
                eq(col2: string, val2: unknown) {
                  return Promise.resolve().then(() => {
                    arr.forEach((r) => {
                      if (r[col] === val && r[col2] === val2) Object.assign(r, values);
                    });
                    return { error: null };
                  });
                },
              };
              return first;
            },
          };
        },
        select() {
          return {
            eq(col: string, val: unknown) {
              return {
                async maybeSingle() {
                  const arr = tables[t] ?? [];
                  return { data: arr.find((r) => r[col] === val) ?? null, error: null };
                },
              };
            },
          };
        },
      };
    },
  };
  return api;
}

describe("processStripeWebhookEvent", () => {
  it("cria user_subscription em customer.subscription.created", async () => {
    const supa = makeSupabaseMock();
    const notify = vi.fn();
    await processStripeWebhookEvent(
      {
        id: "evt_1",
        type: "customer.subscription.created",
        data: {
          object: {
            id: "sub_1",
            customer: "cus_1",
            status: "active",
            metadata: { userId: "u-1" },
            items: {
              data: [
                {
                  current_period_start: 1_700_000_000,
                  current_period_end: 1_702_000_000,
                  price: { lookup_key: "pro_monthly", id: "price_x" },
                },
              ],
            },
          },
        },
      },
      "sandbox",
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      supa as any,
      notify,
    );
    expect(supa._tables.user_subscriptions).toHaveLength(1);
    expect(supa._tables.user_subscriptions[0]).toMatchObject({
      user_id: "u-1",
      plan_slug: "pro",
      status: "active",
      stripe_price_id: "pro_monthly",
      environment: "sandbox",
    });
    expect(notify).toHaveBeenCalledOnce();
  });

  it("é idempotente por stripe_event_id (não duplica subscription_events)", async () => {
    const supa = makeSupabaseMock();
    const evt = {
      id: "evt_dup",
      type: "checkout.session.completed",
      data: {
        object: {
          id: "cs_1",
          customer: "cus_1",
          payment_status: "paid",
          amount_total: 9700,
          currency: "brl",
          metadata: { userId: "u-2" },
        },
      },
    };
    await processStripeWebhookEvent(evt, "sandbox", supa as unknown as never);
    await processStripeWebhookEvent(evt, "sandbox", supa as unknown as never);
    expect(supa._tables.subscription_events).toHaveLength(1);
  });

  it("marca canceled em customer.subscription.deleted", async () => {
    const supa = makeSupabaseMock();
    supa._tables.user_subscriptions.push({
      stripe_subscription_id: "sub_2",
      status: "active",
      environment: "sandbox",
      user_id: "u-3",
    });
    await processStripeWebhookEvent(
      {
        id: "evt_del",
        type: "customer.subscription.deleted",
        data: { object: { id: "sub_2", customer: "cus_x", metadata: { userId: "u-3" } } },
      },
      "sandbox",
      supa as unknown as never,
    );
    expect(supa._tables.user_subscriptions[0].status).toBe("canceled");
  });

  it("registra invoice.payment_failed com reason e resolve user pela sub existente", async () => {
    const supa = makeSupabaseMock();
    supa._tables.user_subscriptions.push({
      stripe_subscription_id: "sub_3",
      user_id: "u-4",
      plan_slug: "pro",
      environment: "sandbox",
    });
    const notify = vi.fn();
    await processStripeWebhookEvent(
      {
        id: "evt_fail",
        type: "invoice.payment_failed",
        data: {
          object: {
            subscription: "sub_3",
            customer: "cus_3",
            amount_due: 9700,
            currency: "brl",
            last_finalization_error: { message: "card_declined" },
          },
        },
      },
      "sandbox",
      supa as unknown as never,
      notify,
    );
    expect(supa._tables.subscription_events[0]).toMatchObject({
      event_type: "invoice.payment_failed",
      reason: "card_declined",
      user_id: "u-4",
    });
    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({ userId: "u-4", eventType: "invoice.payment_failed", reason: "card_declined" }),
    );
  });
});
