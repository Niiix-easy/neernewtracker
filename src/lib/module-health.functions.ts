/**
 * Módulo de saúde dos subsistemas.
 *
 * Cada check é isolado (try/catch) e retorna um status simples
 * (`ok` | `degraded` | `down` | `unknown`) com a última mensagem de erro
 * observada. Nenhuma falha em um módulo derruba o conjunto — o resumo
 * também é retornado como fail-soft.
 *
 * O "teste de isolamento" (`runIsolationProbe`) injeta uma falha
 * simulada em um único módulo e reexecuta o conjunto, provando que os
 * demais continuam respondendo `ok`.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertAdmin } from "@/lib/admin-check";

export type ModuleStatus = "ok" | "degraded" | "down" | "unknown";
export type ModuleReport = {
  id: string;
  label: string;
  status: ModuleStatus;
  lastCheckedAt: string;
  lastError: string | null;
  latencyMs: number | null;
  detail?: string;
  // Delivery ID do último erro (quando existir), usado como deep-link
  // para /admin/fiscal-sefaz filtrado.
  lastDeliveryId?: string | null;
};

type SimulateMap = Partial<Record<string, "down" | "degraded">>;

async function timed<T>(fn: () => Promise<T>): Promise<{ value?: T; error?: unknown; ms: number }> {
  const t = Date.now();
  try {
    const value = await fn();
    return { value, ms: Date.now() - t };
  } catch (error) {
    return { error, ms: Date.now() - t };
  }
}

async function checkDatabase(ctx: { supabase: any }): Promise<ModuleReport> {
  const r = await timed(async () => {
    const { error } = await ctx.supabase.from("user_roles").select("user_id").limit(1);
    if (error) throw new Error(error.message);
    return true;
  });
  return {
    id: "database",
    label: "Lovable Cloud (DB)",
    status: r.error ? "down" : "ok",
    lastCheckedAt: new Date().toISOString(),
    lastError: r.error ? String((r.error as Error).message ?? r.error) : null,
    latencyMs: r.ms,
  };
}

async function checkCron(): Promise<ModuleReport> {
  const r = await timed(async () => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await supabaseAdmin.rpc("admin_cron_health");
    if (error) throw new Error(error.message);
    return data ?? [];
  });
  if (r.error) {
    return {
      id: "cron", label: "Cron (pg_cron)", status: "down",
      lastCheckedAt: new Date().toISOString(), latencyMs: r.ms,
      lastError: String((r.error as Error).message ?? r.error),
    };
  }
  const jobs = (r.value as any[]) ?? [];
  const failing = jobs.filter((j) => (j.failures_24h ?? 0) > 0).length;
  return {
    id: "cron",
    label: "Cron (pg_cron)",
    status: failing > 0 ? "degraded" : jobs.length === 0 ? "unknown" : "ok",
    lastCheckedAt: new Date().toISOString(),
    latencyMs: r.ms,
    lastError: failing > 0 ? `${failing} job(s) com falhas nas últimas 24h` : null,
    detail: `${jobs.length} jobs ativos`,
  };
}

async function checkFiscal(ctx: { supabase: any }): Promise<ModuleReport> {
  const r = await timed(async () => {
    const { data: last, error } = await ctx.supabase
      .from("fiscal_test_logs")
      .select("ok, detail, created_at, status_code, delivery_id")
      .order("created_at", { ascending: false })
      .limit(1);
    if (error) throw new Error(error.message);
    // Se o último check foi OK, buscamos o Delivery ID do último erro
    // anterior para permitir deep-link ao inspecionar o incidente.
    let lastErrorDelivery: string | null = null;
    if (last?.[0]?.ok) {
      const { data: le } = await ctx.supabase
        .from("fiscal_test_logs")
        .select("delivery_id")
        .eq("ok", false)
        .order("created_at", { ascending: false })
        .limit(1);
      lastErrorDelivery = le?.[0]?.delivery_id ?? null;
    } else if (last?.[0]) {
      lastErrorDelivery = last[0].delivery_id ?? null;
    }
    return { last: last?.[0] ?? null, lastErrorDelivery };
  });
  if (r.error) {
    return {
      id: "fiscal", label: "Fiscal / SEFAZ (Focus NFe)", status: "unknown",
      lastCheckedAt: new Date().toISOString(), latencyMs: r.ms,
      lastError: String((r.error as Error).message ?? r.error),
      lastDeliveryId: null,
    };
  }
  const last: any = r.value?.last;
  return {
    id: "fiscal",
    label: "Fiscal / SEFAZ (Focus NFe)",
    status: !last ? "unknown" : last.ok ? "ok" : "down",
    lastCheckedAt: new Date().toISOString(),
    latencyMs: r.ms,
    lastError: last && !last.ok ? (last.detail ?? `HTTP ${last.status_code ?? "?"}`) : null,
    detail: last ? `último teste ${new Date(last.created_at).toLocaleString("pt-BR")}` : "sem histórico",
    lastDeliveryId: r.value?.lastErrorDelivery ?? null,
  };
}

async function checkSlack(ctx: { supabase: any }): Promise<ModuleReport> {
  const r = await timed(async () => {
    const { data, error } = await ctx.supabase
      .from("alert_destinations")
      .select("id, kind, active")
      .eq("kind", "slack")
      .eq("active", true);
    if (error) throw new Error(error.message);
    return data ?? [];
  });
  if (r.error) {
    return {
      id: "slack", label: "Alertas Slack", status: "unknown",
      lastCheckedAt: new Date().toISOString(), latencyMs: r.ms,
      lastError: String((r.error as Error).message ?? r.error),
    };
  }
  const rows = (r.value as any[]) ?? [];
  return {
    id: "slack",
    label: "Alertas Slack",
    status: rows.length === 0 ? "degraded" : "ok",
    lastCheckedAt: new Date().toISOString(),
    latencyMs: r.ms,
    lastError: rows.length === 0 ? "Nenhum destino Slack ativo" : null,
    detail: `${rows.length} destino(s) ativos`,
  };
}

async function checkStripe(ctx: { supabase: any }): Promise<ModuleReport> {
  const r = await timed(async () => {
    const { data, error } = await ctx.supabase
      .from("stripe_webhook_deliveries")
      .select("outcome, created_at")
      .order("created_at", { ascending: false })
      .limit(20);
    if (error) throw new Error(error.message);
    return data ?? [];
  });
  if (r.error) {
    return {
      id: "stripe", label: "Stripe webhooks", status: "unknown",
      lastCheckedAt: new Date().toISOString(), latencyMs: r.ms,
      lastError: String((r.error as Error).message ?? r.error),
    };
  }
  const rows = (r.value as any[]) ?? [];
  const failed = rows.filter((x) => x.outcome && String(x.outcome).toLowerCase().includes("fail")).length;
  return {
    id: "stripe",
    label: "Stripe webhooks",
    status: rows.length === 0 ? "unknown" : failed / Math.max(1, rows.length) > 0.2 ? "degraded" : "ok",
    lastCheckedAt: new Date().toISOString(),
    latencyMs: r.ms,
    lastError: failed > 0 ? `${failed}/${rows.length} entregas com falha nas últimas 20` : null,
    detail: rows.length ? `${rows.length} entregas recentes` : "sem entregas recentes",
  };
}

async function checkNotifications(ctx: { supabase: any }): Promise<ModuleReport> {
  const r = await timed(async () => {
    const { data, error } = await ctx.supabase
      .from("notification_delivery_attempts")
      .select("status, created_at")
      .order("created_at", { ascending: false })
      .limit(50);
    if (error) throw new Error(error.message);
    return data ?? [];
  });
  if (r.error) {
    return {
      id: "notifications", label: "Notificações (fila)", status: "unknown",
      lastCheckedAt: new Date().toISOString(), latencyMs: r.ms,
      lastError: String((r.error as Error).message ?? r.error),
    };
  }
  const rows = (r.value as any[]) ?? [];
  const failed = rows.filter((x) => String(x.status ?? "").toLowerCase() === "failed").length;
  return {
    id: "notifications",
    label: "Notificações (fila)",
    status: rows.length === 0 ? "unknown" : failed / Math.max(1, rows.length) > 0.3 ? "degraded" : "ok",
    lastCheckedAt: new Date().toISOString(),
    latencyMs: r.ms,
    lastError: failed > 0 ? `${failed}/${rows.length} tentativas falhadas` : null,
    detail: `${rows.length} tentativas recentes`,
  };
}

const CHECKS = ["database", "cron", "fiscal", "slack", "stripe", "notifications"] as const;
type ModuleId = (typeof CHECKS)[number];

async function runAllChecks(ctx: { supabase: any }, simulate: SimulateMap = {}): Promise<ModuleReport[]> {
  const jobs: Array<Promise<ModuleReport>> = CHECKS.map((id) => {
    const forced = simulate[id];
    const base: Promise<ModuleReport> = (() => {
      switch (id) {
        case "database": return checkDatabase(ctx);
        case "cron": return checkCron();
        case "fiscal": return checkFiscal(ctx);
        case "slack": return checkSlack(ctx);
        case "stripe": return checkStripe(ctx);
        case "notifications": return checkNotifications(ctx);
      }
    })();
    return base
      .catch((e): ModuleReport => ({
        id, label: id, status: "down", lastCheckedAt: new Date().toISOString(),
        lastError: String(e?.message ?? e), latencyMs: null,
      }))
      .then((rep) => forced
        ? { ...rep, status: forced, lastError: `(simulado) módulo ${forced}`, detail: "isolamento" }
        : rep);
  });
  return Promise.all(jobs);
}

export const listModuleHealth = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.supabase, context.userId);
    return runAllChecks({ supabase: context.supabase });
  });

export const runIsolationProbe = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((raw: unknown) =>
    z.object({
      target: z.enum(CHECKS),
      mode: z.enum(["down", "degraded"]).default("down"),
    }).parse(raw),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const reports = await runAllChecks({ supabase: context.supabase }, { [data.target]: data.mode });
    const others = reports.filter((r) => r.id !== data.target);
    const failedOthers = others.filter((r) => r.status === "down");
    const isolated = failedOthers.length === 0;

    // Persistir histórico (best-effort — não bloqueia o resultado).
    try {
      await context.supabase.from("isolation_probe_runs").insert({
        actor_id: context.userId,
        target: data.target,
        mode: data.mode,
        isolated,
        failed_others: failedOthers.map((r) => r.id),
        reports: reports.map((r) => ({
          id: r.id, label: r.label, status: r.status,
          latencyMs: r.latencyMs, lastError: r.lastError, detail: r.detail,
        })),
      });
    } catch (e) {
      console.error("[isolation-probe] persist error:", e);
    }

    return {
      target: data.target,
      mode: data.mode,
      isolated,
      failedOthers: failedOthers.map((r) => r.id),
      reports,
    };
  });

export const listIsolationRuns = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((raw: unknown) =>
    z.object({
      limit: z.number().int().min(1).max(100).default(20),
      target: z.string().max(50).optional(),
    }).parse(raw ?? {}),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    let q = context.supabase
      .from("isolation_probe_runs")
      .select("id, created_at, actor_id, target, mode, isolated, failed_others, reports")
      .order("created_at", { ascending: false })
      .limit(data.limit);
    if (data.target) q = q.eq("target", data.target);
    const { data: rows, error } = await q;
    if (error) throw new Error(error.message);
    return rows ?? [];
  });
