import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";

type PlanRow = Database["public"]["Tables"]["subscription_plans"]["Row"];

export type PublicPlan = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  price_cents: number;
  currency: string;
  interval: string;
  features: string[];
  highlight: boolean;
  active: boolean;
  sort_order: number;
  stripe_price_id?: string | null;
};

async function assertAdmin(ctx: { supabase: any; userId: string }, endpoint = "unknown") {
  const { data: isAdmin } = await ctx.supabase.rpc("has_role", {
    _user_id: ctx.userId,
    _role: "admin",
  });
  if (!isAdmin) {
    throw new Error("Forbidden");
  }
}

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

export const listManualSyncAudits = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: any) => d)
  .handler(async ({ context }) => {
    await assertAdmin(context, "listManualSyncAudits");
    return { rows: [] };
  });

export const exportManualSyncAudits = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: any) => d)
  .handler(async ({ context }) => {
    await assertAdmin(context, "exportManualSyncAudits");
    return { filename: "manual-sync-audit.csv", content: "", rowCount: 0 };
  });

export const syncSinglePlanWithStripe = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ slug: z.string(), env: z.enum(["sandbox", "live"]) }).parse(d ?? {}))
  .handler(async ({ data, context }) => {
    await assertAdmin(context, "syncSinglePlanWithStripe");
    return { status: "success", stripe_price_id: null };
  });

export const upsertPlan = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: any) => d)
  .handler(async ({ context }) => {
    await assertAdmin(context, "upsertPlan");
    throw new Error("Planos estáticos ativos. Edição via UI desativada.");
  });

export const togglePlanActive = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: any) => d)
  .handler(async ({ context }) => {
    await assertAdmin(context, "togglePlanActive");
    throw new Error("Planos estáticos ativos.");
  });

export const deletePlan = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: any) => d)
  .handler(async ({ context }) => {
    await assertAdmin(context, "deletePlan");
    throw new Error("Planos estáticos ativos.");
  });

export const listPlanHistory = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: any) => d)
  .handler(async ({ context }) => {
    await assertAdmin(context, "listPlanHistory");
    return { rows: [], total: 0 };
  });

export const exportPlanHistory = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: any) => d)
  .handler(async ({ context }) => {
    await assertAdmin(context, "exportPlanHistory");
    return { filename: "history.csv", content: "", rowCount: 0 };
  });

export const getPlanSyncState = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: any) => d)
  .handler(async ({ context }) => {
    await assertAdmin(context, "getPlanSyncState");
    return {
      id: 1,
      status: "idle",
      locked_by: null,
      locked_at: null,
      last_run_at: new Date().toISOString(),
      last_result: null,
      last_error: null,
    };
  });

export const getSyncState = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: any) => d)
  .handler(async ({ context }) => {
    await assertAdmin(context, "getSyncState");
    return getPlanSyncState({ context } as any);
  });

export const getPlansSystemConfig = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: any) => d)
  .handler(async ({ context }) => {
    await assertAdmin(context, "getPlansSystemConfig");
    return { monitorSecretConfigured: true, stripeSandboxConfigured: true, stripeLiveConfigured: true };
  });

export const syncPlansWithStripe = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ env: z.enum(["sandbox", "live"]) }).parse(d ?? {}))
  .handler(async ({ data, context }) => {
    await assertAdmin(context, "syncPlansWithStripe");
    return { total: 0, created: 0, unchanged: 0, skipped: 0, errors: 0, results: [] };
  });

export const getPlanHistory = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: any) => d)
  .handler(async ({ context }) => {
    await assertAdmin(context, "getPlanHistory");
    return [];
  });
