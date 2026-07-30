/**
 * MÓDULO INDEPENDENTE — Server functions da simulação de alerta do
 * retention-cleanup (/admin/retention-alerts).
 *
 * `previewRetentionAlert` é 100% dry-run (nenhum envio, nenhum registro).
 * `runRetentionAlertSimulation` envia de verdade nos canais configurados, mas
 * marca o dispatch como `simulated = true` para não poluir as métricas reais.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertAdmin } from "@/lib/admin-check";
import { normalizeAlertSettings } from "@/lib/retention-alert-policy";
import {
  firstTriggeringOccurrence,
  simulateRetentionAlert,
  type SimulationResult,
} from "@/lib/retention-alert-simulate";

/* eslint-disable @typescript-eslint/no-explicit-any */

const SimSchema = z.object({
  status: z.enum(["error", "partial", "success", "skipped"]).default("error"),
  occurrences: z.number().int().min(1).max(200).default(1),
  failedTables: z.array(z.string().max(80)).max(20).default([]),
  durationMs: z.number().int().min(0).max(3_600_000).default(1200),
  useCooldown: z.boolean().default(true),
});

async function loadSettings(supabase: any) {
  const { data } = await supabase
    .from("retention_alert_settings")
    .select("*")
    .eq("id", "default")
    .maybeSingle();
  return normalizeAlertSettings(data ?? null);
}

async function lastSentAt(supabase: any): Promise<string | null> {
  const { data } = await supabase
    .from("retention_alert_dispatches")
    .select("created_at")
    .eq("ok", true)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return data?.created_at ?? null;
}

/** Prévia sem efeitos colaterais: o que aconteceria com os thresholds atuais. */
export const previewRetentionAlert = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => SimSchema.parse(d ?? {}))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const settings = await loadSettings(context.supabase);
    const last = data.useCooldown ? await lastSentAt(context.supabase) : null;
    const result: SimulationResult = simulateRetentionAlert({
      settings,
      status: data.status,
      occurrences: data.occurrences,
      failedTables: data.failedTables.length ? data.failedTables : undefined,
      durationMs: data.durationMs,
      lastSentAt: last,
    });
    return {
      settings,
      lastSentAt: last,
      firstTriggering: firstTriggeringOccurrence(settings, data.status === "success" ? "error" : data.status),
      result: {
        wouldSend: result.wouldSend,
        reason: result.reason,
        severity: result.severity,
        occurrences: result.occurrences,
        groupKey: result.groupKey,
        channels: result.channels,
        explanation: result.explanation,
        subject: result.message.subject,
        text: result.message.text,
        correlationId: result.message.correlationId,
        link: result.message.link,
      },
    };
  });

/**
 * Simulação com envio real nos canais (marcada como simulada). Útil para
 * validar credenciais do Slack e a fila interna sem esperar uma falha.
 */
export const runRetentionAlertSimulation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => SimSchema.parse(d ?? {}))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const settings = await loadSettings(context.supabase);
    const sim = simulateRetentionAlert({
      settings,
      status: data.status,
      occurrences: data.occurrences,
      failedTables: data.failedTables.length ? data.failedTables : undefined,
      durationMs: data.durationMs,
      lastSentAt: data.useCooldown ? await lastSentAt(context.supabase) : null,
    });

    const results: Array<{ channel: string; ok: boolean; error: string | null }> = [];

    if (sim.wouldSend && settings.slack_webhook_url) {
      try {
        const res = await fetch(settings.slack_webhook_url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: `[SIMULAÇÃO]\n${sim.message.text}` }),
        });
        results.push({ channel: "slack", ok: res.ok, error: res.ok ? null : `HTTP ${res.status}` });
      } catch (e) {
        results.push({ channel: "slack", ok: false, error: e instanceof Error ? e.message : String(e) });
      }
    }

    if (sim.wouldSend && (settings.internal_enabled || settings.email_to)) {
      const { data: admins } = await (context.supabase as any)
        .from("user_roles")
        .select("user_id")
        .eq("role", "admin");
      const list = (admins ?? []) as Array<{ user_id: string }>;
      if (list.length) {
        const { error } = await (context.supabase as any).from("app_notification_queue").insert(
          list.map((a) => ({
            user_id: a.user_id,
            kind: "retention_cleanup_alert_simulation",
            sender: "retention-cleanup",
            subject: `[SIMULAÇÃO] ${sim.message.subject}`,
            body: sim.message.text,
            correlation_id: sim.message.correlationId,
            payload: { ...sim.message.payload, simulated: true } as any,
            status: "pending",
          })),
        );
        results.push({ channel: "internal", ok: !error, error: error?.message ?? null });
      } else {
        results.push({ channel: "internal", ok: false, error: "nenhum admin para notificar" });
      }
    }

    for (const r of results.length ? results : [{ channel: "none", ok: false, error: sim.reason }]) {
      await (context.supabase as any)
        .from("retention_alert_dispatches")
        .insert({
          run_id: null,
          correlation_id: sim.message.correlationId,
          group_key: sim.groupKey,
          severity: sim.severity,
          channel: r.channel,
          occurrences: sim.occurrences,
          error_summary: sim.message.errorSummary,
          ok: r.ok,
          error: r.error,
          suppressed_reason: sim.wouldSend ? null : sim.reason,
          simulated: true,
          payload: { ...sim.message.payload, simulated: true } as any,
        })
        .then(
          () => undefined,
          () => undefined,
        );
    }

    // Falhas de simulação também entram na fila de retentativa, para o admin
    // validar o mecanismo de backoff ponta a ponta.
    const failed = results.filter((r) => !r.ok && r.channel !== "none");
    if (failed.length) {
      await (context.supabase as any)
        .from("retention_alert_retry_queue")
        .insert(
          failed.map((r) => ({
            correlation_id: sim.message.correlationId,
            group_key: sim.groupKey,
            channel: r.channel,
            severity: sim.severity,
            subject: `[SIMULAÇÃO] ${sim.message.subject}`,
            body: sim.message.text,
            payload: { ...sim.message.payload, simulated: true } as any,
            simulated: true,
            last_error: r.error,
          })),
        )
        .then(
          () => undefined,
          () => undefined,
        );
    }

    try {
      await (context.supabase as any).from("admin_sensitive_audit").insert({
        actor_id: context.userId,
        action: "retention_alert_simulation",
        route: "/admin/retention-alerts",
        target: sim.message.correlationId,
        details: `simulação ${data.status} · ${sim.wouldSend ? "enviaria" : `suprimido (${sim.reason})`}`,
        payload: { channels: results, occurrences: sim.occurrences, severity: sim.severity } as any,
      });
    } catch {
      /* auditoria best-effort */
    }

    return {
      wouldSend: sim.wouldSend,
      reason: sim.reason,
      severity: sim.severity,
      correlationId: sim.message.correlationId,
      channels: results,
      explanation: sim.explanation,
    };
  });
