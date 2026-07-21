/**
 * Reconciliação disparada por webhooks Stripe (`price.*`, `product.*`).
 * Detecta drift entre o preço/produto Stripe e o plano local; grava
 * auditoria + histórico e sinaliza `plan_sync_state` como `drift` quando
 * necessário. NÃO grava no Stripe — apenas espelha o que veio no evento.
 */
export async function reconcileStripePriceEvent(opts: {
  eventType: string;
  correlationId: string;
  env: "sandbox" | "live";
  object: any;
}): Promise<{ handled: boolean; drift: boolean; planSlug?: string | null; reason?: string }> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const admin = supabaseAdmin as any;

  const isPriceEvent = opts.eventType.startsWith("price.");
  const isProductEvent = opts.eventType.startsWith("product.");
  if (!isPriceEvent && !isProductEvent) return { handled: false, drift: false };

  const obj = opts.object ?? {};
  const planSlug: string | null = obj?.metadata?.plan_slug ?? null;

  // Localiza plano local
  let plan: any = null;
  if (planSlug) {
    const { data } = await admin
      .from("subscription_plans")
      .select("*")
      .eq("slug", planSlug)
      .maybeSingle();
    plan = data;
  } else if (isPriceEvent) {
    const { data } = await admin
      .from("subscription_plans")
      .select("*")
      .eq("stripe_price_id", obj?.id)
      .maybeSingle();
    plan = data;
  }

  if (!plan) {
    // Evento sem correspondência local — apenas audita.
    await admin.from("admin_sensitive_audit").insert({
      actor_user_id: null,
      action: "plan_stripe_event_unmatched",
      target_type: "subscription_plan",
      target_id: null,
      details: {
        eventType: opts.eventType,
        env: opts.env,
        correlationId: opts.correlationId,
        stripe_id: obj?.id,
        plan_slug: planSlug,
      },
    });
    return { handled: true, drift: false, planSlug };
  }

  let drift = false;
  const driftFields: Record<string, { local: unknown; stripe: unknown }> = {};

  if (isPriceEvent) {
    const stripeAmount = obj.unit_amount ?? null;
    const stripeCurrency = (obj.currency ?? "").toLowerCase();
    const stripeInterval = obj.recurring?.interval ?? null;
    const stripeActive = Boolean(obj.active);

    if (stripeAmount !== plan.price_cents) {
      drift = true;
      driftFields.price_cents = { local: plan.price_cents, stripe: stripeAmount };
      await admin.from("plan_change_history").insert({
        plan_id: plan.id,
        plan_slug: plan.slug,
        actor_user_id: null,
        action: "stripe_price_drift",
        field: "price_cents",
        old_value: plan.price_cents,
        new_value: stripeAmount,
        delta_cents:
          typeof stripeAmount === "number" ? stripeAmount - plan.price_cents : null,
      });
    }
    if (stripeCurrency && stripeCurrency !== plan.currency.toLowerCase()) {
      drift = true;
      driftFields.currency = { local: plan.currency, stripe: stripeCurrency };
    }
    if (stripeInterval && stripeInterval !== plan.interval) {
      drift = true;
      driftFields.interval = { local: plan.interval, stripe: stripeInterval };
    }
    if (opts.eventType === "price.deleted" || !stripeActive) {
      drift = true;
      driftFields.stripe_price_active = { local: true, stripe: stripeActive };
    }
  } else if (isProductEvent) {
    if (obj.active === false && plan.active === true) {
      drift = true;
      driftFields.active = { local: plan.active, stripe: obj.active };
    }
  }

  await admin.from("admin_sensitive_audit").insert({
    actor_user_id: null,
    action: drift ? "plan_stripe_drift_detected" : "plan_stripe_event_ack",
    target_type: "subscription_plan",
    target_id: plan.id,
    details: {
      eventType: opts.eventType,
      env: opts.env,
      correlationId: opts.correlationId,
      stripe_id: obj?.id,
      plan_slug: plan.slug,
      drift,
      driftFields,
    },
  });

  if (drift) {
    await admin
      .from("plan_sync_state")
      .update({
        status: "drift",
        last_error: `Divergência detectada via Stripe (${opts.eventType}) no plano ${plan.slug}`,
        last_run_at: new Date().toISOString(),
      })
      .eq("id", 1);
  }

  return { handled: true, drift, planSlug: plan.slug, reason: drift ? "drift" : "ack" };
}
