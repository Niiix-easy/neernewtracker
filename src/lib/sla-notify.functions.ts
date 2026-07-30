/**
 * MÓDULO INDEPENDENTE — Envio de alertas de SLA para os destinos do perfil.
 * Toca `app_notification_queue` (interno/e-mail) e faz POST em Slack/webhook.
 */
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertAdmin } from "@/lib/admin-check";
import { z } from "zod";
import {
  buildAlertMessage,
  resolveTargets,
  slackPayload,
  summarizeDeliveries,
  webhookPayload,
  type DeliveryResult,
} from "@/lib/sla-notify";
import type { SlaAlertRow } from "@/lib/sla-alerts";

/* eslint-disable @typescript-eslint/no-explicit-any */

export const dispatchSlaAlertNotifications = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ alertId: z.string().uuid() }).parse(d))
  .handler(
    async ({
      data,
      context,
    }): Promise<{ ok: boolean; sent: number; failed: number; results: DeliveryResult[]; error: string | null }> => {
      await assertAdmin(context.supabase as any, context.userId);
      const sb = context.supabase as any;

      const { data: alert, error: aErr } = await sb
        .from("rollup_sla_alerts")
        .select("*")
        .eq("id", data.alertId)
        .single();
      if (aErr || !alert) return { ok: false, sent: 0, failed: 0, results: [], error: aErr?.message ?? "Alerta não encontrado." };

      const { data: profile } = await sb
        .from("rollup_sla_profiles")
        .select("notify_channels,notify_email,notify_slack_webhook,notify_webhook_url")
        .eq("id", alert.profile_id)
        .single();

      const targets = resolveTargets(
        profile ?? { notify_channels: ["internal"], notify_email: null, notify_slack_webhook: null, notify_webhook_url: null },
      );
      const correlationId = `sla-alert-${alert.id}`;
      const msg = buildAlertMessage(alert as SlaAlertRow);
      const results: DeliveryResult[] = [];

      for (const target of targets) {
        try {
          if (target.channel === "internal" || target.channel === "email") {
            const { error } = await sb.from("app_notification_queue").insert({
              user_id: context.userId,
              kind: target.channel === "email" ? "sla_alert_email" : "sla_alert",
              sender: "sla-monitor",
              subject: msg.subject,
              body: target.channel === "email" ? `${msg.body}\n\nDestinatário: ${target.to}` : msg.body,
              correlation_id: correlationId,
              payload: { alert_id: alert.id, severity: alert.severity, to: target.channel === "email" ? target.to : null },
              status: "pending",
            });
            results.push({
              channel: target.channel,
              ok: !error,
              detail: error ? error.message : target.channel === "email" ? `enfileirado para ${target.to}` : "enfileirado",
            });
            continue;
          }

          const url = target.url;
          const body =
            target.channel === "slack" ? slackPayload(msg) : webhookPayload(msg, alert as any, correlationId);
          const resp = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json", "X-Correlation-Id": correlationId },
            body: JSON.stringify(body),
          });
          results.push({ channel: target.channel, ok: resp.ok, detail: `HTTP ${resp.status}` });
        } catch (e) {
          results.push({ channel: target.channel, ok: false, detail: e instanceof Error ? e.message : "falha desconhecida" });
        }
      }

      const summary = summarizeDeliveries(results);
      return { ok: summary.failed === 0, sent: summary.sent, failed: summary.failed, results, error: null };
    },
  );
