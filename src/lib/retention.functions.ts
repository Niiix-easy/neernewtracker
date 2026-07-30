/**
 * Retenção/cleanup automático:
 * - notification_delivery_attempts (concluídas)
 * - admin_sensitive_audit (auditoria antiga)
 * - notification_export_jobs (done/error/canceled)
 * - fiscal_documents (documentos antigos)
 *
 * A rotina é acionada pelo cron `/api/public/hooks/retention-cleanup`
 * ou manualmente por admin.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertAdmin } from "@/lib/admin-check";

export const getRetentionSettings = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { data, error } = await context.supabase
      .from("retention_settings").select("*").eq("id", "default").maybeSingle();
    if (error) throw new Error(error.message);
    return data;
  });

const SaveSchema = z.object({
  delivery_attempts_days: z.number().int().min(7).max(730),
  audit_days: z.number().int().min(30).max(1095),
  export_jobs_days: z.number().int().min(1).max(180),
  fiscal_documents_days: z.number().int().min(30).max(1825),
  enabled: z.boolean(),
});

export const saveRetentionSettings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => SaveSchema.parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { error } = await context.supabase
      .from("retention_settings")
      .update({ ...data, updated_by: context.userId })
      .eq("id", "default");
    if (error) throw new Error(error.message);
    try {
      await context.supabase.from("admin_sensitive_audit").insert({
        actor_id: context.userId,
        action: "retention_settings_save",
        route: "/admin/retention",
        target: "default",
        payload: data as any,
      });
    } catch { /* ignore */ }
    return { ok: true };
  });

export async function runRetentionCleanup(
  supabase: any,
  opts: {
    source?: "cron" | "manual";
    correlationId?: string;
    actorId?: string | null;
    /** Reexecução manual: id da execução original (auditoria/tracing). */
    rerunOf?: string | null;
  } = {},
): Promise<Record<string, number>> {
  const { buildRetentionRunRow, retentionLogLine, newRetentionCorrelationId } = await import(
    "@/lib/retention-metrics"
  );
  const { createTraceCollector, summarizeTraces } = await import("@/lib/retention-trace");
  const source = opts.source ?? "cron";
  const correlationId = opts.correlationId ?? newRetentionCorrelationId(source);
  const startedAt = new Date().toISOString();
  const t0 = Date.now();
  const tracer = createTraceCollector();

  /** Log estruturado + métrica persistida (nunca derruba o cleanup). */
  const finish = async (summary: Record<string, number>, error?: string | null) => {
    const traces = tracer.traces();
    const traceStats = summarizeTraces(traces);
    const ctx = {
      source,
      correlationId,
      startedAt,
      durationMs: Date.now() - t0,
      actorId: opts.actorId ?? null,
      error: error ?? null,
    } as const;
    try {
      console.info(
        JSON.stringify({
          ...JSON.parse(retentionLogLine(summary, ctx)),
          traces: traces.map((t) => ({ t: t.table, ms: t.durationMs, rows: t.rows, st: t.status })),
          bottlenecks: traceStats.bottlenecks,
          rerun_of: opts.rerunOf ?? null,
        }),
      );
    } catch {
      /* ignore */
    }
    let runId: string | null = null;
    try {
      const base = buildRetentionRunRow(summary, ctx) as any;
      const { data } = await supabase
        .from("retention_cleanup_runs")
        .insert({
          ...base,
          rerun_of: opts.rerunOf ?? null,
          metrics: { ...(base.metrics ?? {}), traces, trace_stats: traceStats },
        })
        .select("*")
        .maybeSingle();
      runId = data?.id ?? null;
      // Alertas automáticos (Slack/e-mail interno) com severidade e limiar.
      if (data && (data.status === "error" || data.status === "partial")) {
        try {
          const { dispatchRetentionAlert } = await import("@/lib/retention-alert-dispatch.server");
          await dispatchRetentionAlert(supabase, data);
        } catch {
          /* alerta nunca derruba a rotina */
        }
      }
    } catch {
      /* métrica nunca derruba a rotina */
    }
    return { ...summary, correlation_id: correlationId, run_id: runId } as any;
  };

  const { data: s } = await supabase.from("retention_settings").select("*").eq("id", "default").maybeSingle();
  if (!s || !s.enabled) return await finish({ skipped: 1 });
  const now = Date.now();
  const cut = (days: number) => new Date(now - days * 86_400_000).toISOString();
  const summary: Record<string, number> = {};

  /** Deleta medindo tempo, linhas e status (tracing por tabela). */
  const del = async (table: string, days: number, filter?: (q: any) => any) => {
    const res = await tracer.span(table, async () => {
      let q = supabase.from(table).delete({ count: "exact" }).lt("created_at", cut(days));
      if (filter) q = filter(q);
      const { count, error } = await q;
      if (error) return { rows: 0, error: error.message ?? String(error) };
      return { rows: count ?? 0, error: null as string | null };
    });
    return res.error ? -1 : res.rows;
  };

  try {
    summary.delivery_attempts = await del(
      "notification_delivery_attempts",
      s.delivery_attempts_days,
      (q) => q.in("status", ["ok", "failed", "canceled"]),
    );
    summary.audit = await del("admin_sensitive_audit", s.audit_days);
    summary.export_jobs = await del(
      "notification_export_jobs",
      s.export_jobs_days,
      (q) => q.in("status", ["done", "error", "canceled"]),
    );
    summary.fiscal_documents = await del("fiscal_documents", s.fiscal_documents_days);

    await supabase.from("retention_settings").update({
      last_run_at: new Date().toISOString(),
      last_run_summary: summary,
    }).eq("id", "default");
  } catch (e) {
    await finish(summary, e instanceof Error ? e.message : String(e));
    throw e;
  }
  return await finish(summary);
}



export const runRetentionNow = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.supabase, context.userId);
    const summary = await runRetentionCleanup(context.supabase, { source: "manual", actorId: context.userId });
    try {
      await context.supabase.from("admin_sensitive_audit").insert({
        actor_id: context.userId,
        action: "retention_cleanup_manual",
        route: "/admin/retention",
        target: "default",
        payload: summary as any,
      });
    } catch { /* ignore */ }
    return summary;
  });
