import type { Database } from "@/integrations/supabase/types";

type PlanRow = Database["public"]["Tables"]["subscription_plans"]["Row"];

export type SyncResult = {
  slug: string;
  stripe_price_id: string | null;
  status: "created" | "unchanged" | "skipped_free" | "error";
  error?: string;
};

export type SyncSummary = {
  env: "sandbox" | "live";
  total: number;
  created: number;
  unchanged: number;
  skipped: number;
  errors: number;
  results: SyncResult[];
};

/**
 * Núcleo compartilhado da reconciliação de planos com Stripe.
 * Usado por (a) server fn admin (`syncPlansWithStripe`) e (b) cron público
 * (`/api/public/hooks/plans-sync`). Registra estado em `plan_sync_state`,
 * histórico em `plan_change_history` e auditoria em `admin_sensitive_audit`.
 */
export async function runPlansSync(opts: {
  env: "sandbox" | "live";
  actorUserId: string | null;
  source: "admin" | "cron" | "webhook";
}): Promise<SyncSummary> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const admin = supabaseAdmin as any;

  // Trava
  const { data: state } = await admin
    .from("plan_sync_state")
    .select("status")
    .eq("id", 1)
    .maybeSingle();
  if (state?.status === "running") {
    throw new Error("Sincronização já está em andamento.");
  }

  await admin
    .from("plan_sync_state")
    .update({
      status: "running",
      locked_by: opts.actorUserId,
      locked_at: new Date().toISOString(),
      last_error: null,
    })
    .eq("id", 1);

  await admin.from("admin_sensitive_audit").insert({
    actor_user_id: opts.actorUserId,
    action: "plan_sync_started",
    target_type: "subscription_plan",
    target_id: null,
    details: { env: opts.env, source: opts.source },
  });

  const results: SyncResult[] = [];
  try {
    const { createStripeClient, getStripeErrorMessage } = await import("@/lib/stripe.server");
    const stripe = createStripeClient(opts.env);

    const { data: plans } = await admin
      .from("subscription_plans")
      .select("*")
      .order("sort_order", { ascending: true });

    for (const p of (plans ?? []) as PlanRow[]) {
      try {
        let productId: string | null = null;
        const found = await stripe.products.search({
          query: `metadata["plan_slug"]:"${p.slug}"`,
          limit: 1,
        });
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

        if (p.price_cents <= 0) {
          results.push({ slug: p.slug, stripe_price_id: null, status: "skipped_free" });
          continue;
        }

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
          await admin
            .from("subscription_plans")
            .update({ stripe_price_id: priceId })
            .eq("id", p.id);
          await admin.from("plan_change_history").insert({
            plan_id: p.id,
            plan_slug: p.slug,
            actor_user_id: opts.actorUserId,
            action: opts.source === "cron" ? "cron_price_synced" : "stripe_price_synced",
            field: "stripe_price_id",
            old_value: (p as any).stripe_price_id ?? null,
            new_value: priceId,
            delta_cents: null,
          });
        }

        results.push({
          slug: p.slug,
          stripe_price_id: priceId,
          status: needsNew ? "created" : "unchanged",
        });
      } catch (e) {
        results.push({
          slug: p.slug,
          stripe_price_id: null,
          status: "error",
          error: getStripeErrorMessage(e),
        });
      }
    }

    const summary: SyncSummary = {
      env: opts.env,
      total: results.length,
      created: results.filter((r) => r.status === "created").length,
      unchanged: results.filter((r) => r.status === "unchanged").length,
      skipped: results.filter((r) => r.status === "skipped_free").length,
      errors: results.filter((r) => r.status === "error").length,
      results,
    };

    await admin
      .from("plan_sync_state")
      .update({
        status: "idle",
        locked_by: null,
        locked_at: null,
        last_run_at: new Date().toISOString(),
        last_result: summary as unknown as Record<string, unknown>,
      })
      .eq("id", 1);

    await admin.from("admin_sensitive_audit").insert({
      actor_user_id: opts.actorUserId,
      action: "plan_sync_finished",
      target_type: "subscription_plan",
      target_id: null,
      details: { ...summary, source: opts.source },
    });

    // Aggregate entry in plan_change_history for cron/webhook runs so admins
    // can audit each automated execution (planos sincronizados/atualizados/etc).
    if (opts.source !== "admin") {
      try {
        await admin.from("plan_change_history").insert({
          plan_id: null,
          plan_slug: `__run__:${opts.source}`,
          actor_user_id: opts.actorUserId,
          action: `${opts.source}_run_summary`,
          field: "summary",
          old_value: null,
          new_value: {
            env: summary.env,
            total: summary.total,
            created: summary.created,
            unchanged: summary.unchanged,
            skipped: summary.skipped,
            errors: summary.errors,
          },
          delta_cents: null,
        });
      } catch {
        // best-effort
      }
    }



    return summary;
  } catch (e) {
    const msg = (e as Error).message;
    await admin
      .from("plan_sync_state")
      .update({
        status: "error",
        locked_by: null,
        locked_at: null,
        last_error: msg,
        last_run_at: new Date().toISOString(),
      })
      .eq("id", 1);
    await admin.from("admin_sensitive_audit").insert({
      actor_user_id: opts.actorUserId,
      action: "plan_sync_finished",
      target_type: "subscription_plan",
      target_id: null,
      details: { error: msg, source: opts.source, env: opts.env },
    });
    throw e;
  }
}
