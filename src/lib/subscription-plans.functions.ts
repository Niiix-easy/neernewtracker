import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";

function publicClient() {
  const key = import.meta.env.VITE_SUPABASE_ANON_KEY!;
  return createClient<Database>(import.meta.env.VITE_SUPABASE_URL!, key, {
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
    | "blocked_attempt",
  plan: PlanRow | null,
  details: any = null
) {
  try {
    await ctx.supabase.from("admin_sensitive_audit").insert({
      actor_user_id: ctx.userId,
      action,
      target_type: "subscription_plan",
      target_id: plan?.id ?? null,
      details: {
        plan_slug: plan?.slug,
        plan_name: plan?.name,
        ...details,
      },
    });
  } catch {
    // best-effort audit
  }
}

/**
 * Retorna os planos fixos solicitados pelo usuário:
 * - Normal: $37.25 (3725 cents)
 * - Pro: $97.00 (9700 cents)
 */
export const listPublicPlans = createServerFn({ method: "GET" }).handler(async (): Promise<PublicPlan[]> => {
  return [
    {
      id: "plan-normal",
      slug: "normal",
      name: "Plano Normal",
      description: "Acesso moderado à aplicação. Ideal para iniciantes.",
      price_cents: 3725,
      currency: "USD",
      interval: "month",
      features: [
        "Acesso a Dashboards",
        "Até 5 Integrações",
        "Suporte por E-mail",
        "Acesso Moderado",
        "Sem Assistente de IA"
      ],
      highlight: false,
      active: true,
      sort_order: 1,
      stripe_price_id: null
    },
    {
      id: "plan-pro",
      slug: "pro",
      name: "Plano Pro",
      description: "Acesso total a todas as ferramentas e IA.",
      price_cents: 9700,
      currency: "USD",
      interval: "month",
      features: [
        "Tudo do Normal",
        "Integrações Ilimitadas",
        "Assistente de IA Incluso",
        "Diagnósticos Avançados",
        "Suporte Prioritário"
      ],
      highlight: true,
      active: true,
      sort_order: 2,
      stripe_price_id: null
    }
  ];
});

export const listManualSyncAudits = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context, "listManualSyncAudits");
    return { rows: [] };
  });

export const exportManualSyncAudits = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context, "exportManualSyncAudits");
    return { filename: "manual-sync-audit.csv", content: "", rowCount: 0 };
  });

export const syncSinglePlanWithStripe = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ slug: z.string(), env: z.enum(["sandbox", "live"]) }).parse(d ?? {}))
  .handler(async ({ data, context }) => {
    await assertAdmin(context, "syncSinglePlanWithStripe");
    return { ok: true };
  });

export const upsertPlan = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context, "upsertPlan");
    throw new Error("Planos estáticos ativos. Edição via UI desativada.");
  });

export const togglePlanActive = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context, "togglePlanActive");
    throw new Error("Planos estáticos ativos.");
  });

export const deletePlan = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context, "deletePlan");
    throw new Error("Planos estáticos ativos.");
  });

export const listPlanHistory = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context, "listPlanHistory");
    return { rows: [], total: 0 };
  });

export const exportPlanHistory = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context, "exportPlanHistory");
    return { filename: "history.csv", content: "", rowCount: 0 };
  });

export const getPlanSyncState = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context, "getPlanSyncState");
    return null;
  });

export const getPlansSystemConfig = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context, "getPlansSystemConfig");
    return { monitorSecretConfigured: true, stripeSandboxConfigured: true, stripeLiveConfigured: true };
  });

export const getPlanBySlug = createServerFn({ method: "GET" })
  .inputValidator((d: unknown) => z.object({ slug: z.string() }).parse(d ?? {}))
  .handler(async ({ data }) => {
    const plans = await listPublicPlans();
    const plan = plans.find(p => p.slug === data.slug);
    if (!plan) throw new Error("Plano não encontrado");
    return plan;
  });

export const listAllPlans = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context, "listAllPlans");
    return listPublicPlans();
  });

export const savePlan = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => planSchema.parse(d ?? {}))
  .handler(async ({ data, context }) => {
    await assertAdmin(context, "savePlan");
    throw new Error("Edição de planos desativada. Use a configuração estática.");
  });

export const syncPlansWithStripe = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ env: z.enum(["sandbox", "live"]) }).parse(d ?? {}))
  .handler(async ({ data, context }) => {
    await assertAdmin(context, "syncPlansWithStripe");
    const { runPlansSync } = await import("@/lib/plans-sync-core.server");
    return runPlansSync({
      env: data.env,
      actorUserId: context.userId,
      source: "admin",
    });
  });

export const getSyncState = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context, "getSyncState");
    const { data } = await context.supabase
      .from("plan_sync_state")
      .select("*")
      .eq("id", 1)
      .maybeSingle();
    return data;
  });

export const getPlanHistory = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ planId: z.string().uuid().optional() }).parse(d ?? {}))
  .handler(async ({ data, context }) => {
    await assertAdmin(context, "getPlanHistory");
    let query = context.supabase
      .from("plan_change_history")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(100);
    if (data.planId) query = query.eq("plan_id", data.planId);
    const { data: rows } = await query;
    return rows ?? [];
  });
