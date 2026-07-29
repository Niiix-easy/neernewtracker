/**
 * Cron endpoint: reprocessa automaticamente itens com status `failed` da fila
 * interna `app_notification_queue`, agrupando por `correlation_id` e
 * respeitando o limite de tentativas (`max_attempts`).
 *
 * Itens que ainda têm tentativas disponíveis voltam para `pending` com
 * backoff exponencial; itens exauridos permanecem em `failed` e geram uma
 * notificação interna (in-app) com o correlation_id e o detalhe do erro.
 * Cada execução é registrada em `notification_job_runs`.
 * Autenticado via header `apikey` = SUPABASE_PUBLISHABLE_KEY (pg_cron).
 */
import { createFileRoute } from "@tanstack/react-router";
import { nextAttemptDelayMs, NOTIFICATION_SENDER } from "@/lib/notification-queue";
import {
  buildExhaustedCorrelationId,
  buildExhaustedMessage,
} from "@/lib/notification-retry";
import {
  DEFAULT_THRESHOLDS,
  buildErrorTypeAlertMessage,
  buildThresholdMessage,
  evaluateErrorTypeBreaches,
  evaluateQueueThresholds,
  type QueueThresholds,
} from "@/lib/notification-thresholds";
import { classifyErrorType } from "@/lib/notification-trail-filters";
import { dispatchQueueAlert } from "@/lib/queue-alert-dispatch.server";


export const Route = createFileRoute("/api/public/hooks/retry-app-notifications")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const apikey = request.headers.get("apikey");
        if (!apikey || apikey !== process.env.SUPABASE_PUBLISHABLE_KEY) {
          return new Response("unauthorized", { status: 401 });
        }

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const startedAt = new Date().toISOString();
        const baseUrl = new URL(request.url).origin;

        const { data: runRow } = await supabaseAdmin
          .from("notification_job_runs")
          .insert({ started_at: startedAt })
          .select("id")
          .single();
        const runId = runRow?.id ?? null;

        const finish = async (
          body: Record<string, unknown>,
          status = 200,
          error?: string,
        ) => {
          if (runId) {
            await supabaseAdmin
              .from("notification_job_runs")
              .update({
                finished_at: new Date().toISOString(),
                requeued: Number(body.requeued ?? 0),
                exhausted: Number(body.exhausted ?? 0),
                notified: Number(body.notified ?? 0),
                correlations: (body.correlations as string[]) ?? [],
                error: error ?? null,
              })
              .eq("id", runId);
          }
          return new Response(JSON.stringify({ ...body, runId }), {
            status,
            headers: { "Content-Type": "application/json" },
          });
        };

        const { data: rows, error } = await supabaseAdmin
          .from("app_notification_queue")
          .select("id, user_id, kind, correlation_id, attempts, max_attempts, last_error")
          .eq("status", "failed")
          .order("updated_at", { ascending: true })
          .limit(200);
        if (error) return finish({ requeued: 0, exhausted: 0, notified: 0 }, 500, error.message);

        const correlations = new Set<string>();
        let requeued = 0;
        let exhausted = 0;
        let notified = 0;

        for (const row of rows ?? []) {
          const attempts = Number(row.attempts ?? 0);
          const max = Number(row.max_attempts ?? 5);
          const correlationId = String(row.correlation_id);

          if (attempts >= max) {
            exhausted += 1;
            await supabaseAdmin.from("notification_attempt_log").insert({
              user_id: row.user_id,
              queue_item_id: row.id,
              correlation_id: correlationId,
              kind: String(row.kind),
              attempt_no: attempts,
              outcome: "exhausted",
              status_after: "failed",
              backoff_ms: null,
              next_attempt_at: null,
              error: row.last_error,
              source: "cron",
            });
            // Notifica dentro da aplicação (uma vez por correlation_id).
            const msg = buildExhaustedMessage({
              correlationId,
              kind: String(row.kind),
              attempts,
              maxAttempts: max,
              lastError: row.last_error,
              detectedAt: new Date().toISOString(),
            });
            const { data: already } = await supabaseAdmin
              .from("app_notification_queue")
              .select("id")
              .eq("user_id", row.user_id)
              .eq("correlation_id", buildExhaustedCorrelationId(correlationId))
              .maybeSingle();
            if (!already) {
              const { error: insErr } = await supabaseAdmin
                .from("app_notification_queue")
                .insert({
                  user_id: row.user_id,
                  kind: msg.kind,
                  sender: NOTIFICATION_SENDER,
                  subject: msg.subject,
                  body: msg.body,
                  correlation_id: msg.correlationId,
                  payload: msg.payload as never,
                });
              if (!insErr) notified += 1;
            }
            continue;
          }

          const backoffMs = nextAttemptDelayMs(attempts + 1);
          const nextAt = new Date(Date.now() + backoffMs).toISOString();
          const { error: upErr } = await supabaseAdmin
            .from("app_notification_queue")
            .update({ status: "pending", next_attempt_at: nextAt })
            .eq("id", row.id);
          if (!upErr) {
            requeued += 1;
            correlations.add(correlationId);
            await supabaseAdmin.from("notification_attempt_log").insert({
              user_id: row.user_id,
              queue_item_id: row.id,
              correlation_id: correlationId,
              kind: String(row.kind),
              attempt_no: attempts + 1,
              outcome: "requeued",
              status_after: "pending",
              backoff_ms: backoffMs,
              next_attempt_at: nextAt,
              error: row.last_error,
              source: "cron",
            });
          }
        }

        // --- Alertas por limite (threshold) da fila ---------------------
        let alerted = 0;
        try {
          const { data: thrRow } = await supabaseAdmin
            .from("notification_alert_thresholds")
            .select("*")
            .eq("id", true)
            .maybeSingle();
          const thresholds: QueueThresholds = thrRow
            ? {
                pendingThreshold: thrRow.pending_threshold,
                failedThreshold: thrRow.failed_threshold,
                cooldownMinutes: thrRow.cooldown_minutes,
                enabled: thrRow.enabled,
                errorTypeThreshold:
                  thrRow.error_type_threshold ?? DEFAULT_THRESHOLDS.errorTypeThreshold,
                errorWindowMinutes:
                  thrRow.error_window_minutes ?? DEFAULT_THRESHOLDS.errorWindowMinutes,
              }
            : DEFAULT_THRESHOLDS;


          const [{ count: pendingCount }, { count: failedCount }] = await Promise.all([
            supabaseAdmin
              .from("app_notification_queue")
              .select("id", { count: "exact", head: true })
              .eq("status", "pending"),
            supabaseAdmin
              .from("app_notification_queue")
              .select("id", { count: "exact", head: true })
              .eq("status", "failed"),
          ]);

          const { data: lastAlerts } = await supabaseAdmin
            .from("notification_threshold_alerts")
            .select("metric, created_at")
            .order("created_at", { ascending: false })
            .limit(20);
          const lastByMetric: Record<string, string> = {};
          for (const a of lastAlerts ?? []) {
            if (!lastByMetric[a.metric]) lastByMetric[a.metric] = a.created_at;
          }

          const breaches = evaluateQueueThresholds(
            { pending: pendingCount ?? 0, failed: failedCount ?? 0 },
            thresholds,
            { pending: lastByMetric.pending ?? null, failed: lastByMetric.failed ?? null },
          );

          if (breaches.length > 0) {
            const { data: admins } = await supabaseAdmin
              .from("user_roles")
              .select("user_id")
              .eq("role", "admin");
            const adminIds = [...new Set((admins ?? []).map((a) => a.user_id))];

            for (const breach of breaches) {
              const msg = buildThresholdMessage({
                breach,
                detectedAt: new Date().toISOString(),
                cooldownMinutes: thresholds.cooldownMinutes,
              });
              let recipients = 0;
              for (const adminId of adminIds) {
                const { data: dup } = await supabaseAdmin
                  .from("app_notification_queue")
                  .select("id")
                  .eq("user_id", adminId)
                  .eq("correlation_id", msg.correlationId)
                  .maybeSingle();
                if (dup) continue;
                const { error: insErr } = await supabaseAdmin
                  .from("app_notification_queue")
                  .insert({
                    user_id: adminId,
                    kind: msg.kind,
                    sender: NOTIFICATION_SENDER,
                    subject: msg.subject,
                    body: msg.body,
                    correlation_id: msg.correlationId,
                    payload: msg.payload as never,
                  });
                if (!insErr) recipients += 1;
              }
              // canais externos (Slack/Webhook + e-mail interno) com throttle
              await dispatchQueueAlert(supabaseAdmin as never, {
                metric: breach.metric,
                severity: "error",
                subject: msg.subject,
                body: msg.body,
                correlationId: msg.correlationId,
                deepLink: msg.deepLink,
                baseUrl,
              });
              await supabaseAdmin.from("notification_threshold_alerts").insert({
                metric: breach.metric,
                observed: breach.observed,
                threshold: breach.threshold,
                correlation_id: msg.correlationId,
                recipients,
                deep_link: msg.deepLink,
              });
              alerted += 1;
            }
          }
        } catch {
          // alertas de threshold nunca devem derrubar o job de retentativa
        }

        // --- Alertas de falhas persistentes por tipo de erro + correlação --
        try {
          const { data: thrRow } = await supabaseAdmin
            .from("notification_alert_thresholds")
            .select("*")
            .eq("id", true)
            .maybeSingle();
          const enabled = thrRow?.enabled ?? DEFAULT_THRESHOLDS.enabled;
          const errorTypeThreshold =
            thrRow?.error_type_threshold ?? DEFAULT_THRESHOLDS.errorTypeThreshold;
          const windowMinutes =
            thrRow?.error_window_minutes ?? DEFAULT_THRESHOLDS.errorWindowMinutes;
          const cooldownMinutes = thrRow?.cooldown_minutes ?? DEFAULT_THRESHOLDS.cooldownMinutes;

          if (enabled && errorTypeThreshold > 0) {
            const sinceIso = new Date(Date.now() - windowMinutes * 60_000).toISOString();
            const { data: failRows } = await supabaseAdmin
              .from("notification_attempt_log")
              .select("correlation_id, error, created_at, outcome")
              .gte("created_at", sinceIso)
              .in("outcome", ["failed", "error", "exhausted"])
              .limit(2000);

            const breaches = evaluateErrorTypeBreaches(
              (failRows ?? []).map((r) => ({
                correlationId: String(r.correlation_id),
                errorType: classifyErrorType(r.error),
                error: r.error,
                createdAt: r.created_at,
              })),
              { enabled, errorTypeThreshold },
            ).slice(0, 10);

            if (breaches.length > 0) {
              const { data: admins } = await supabaseAdmin
                .from("user_roles")
                .select("user_id")
                .eq("role", "admin");
              const adminIds = [...new Set((admins ?? []).map((a) => a.user_id))];

              for (const breach of breaches) {
                const msg = buildErrorTypeAlertMessage({
                  breach,
                  detectedAt: new Date().toISOString(),
                  cooldownMinutes,
                  windowMinutes,
                });
                let recipients = 0;
                for (const adminId of adminIds) {
                  const { data: dup } = await supabaseAdmin
                    .from("app_notification_queue")
                    .select("id")
                    .eq("user_id", adminId)
                    .eq("correlation_id", msg.correlationId)
                    .maybeSingle();
                  if (dup) continue;
                  const { error: insErr } = await supabaseAdmin
                    .from("app_notification_queue")
                    .insert({
                      user_id: adminId,
                      kind: msg.kind,
                      sender: NOTIFICATION_SENDER,
                      subject: msg.subject,
                      body: msg.body,
                      correlation_id: msg.correlationId,
                      payload: msg.payload as never,
                    });
                  if (!insErr) recipients += 1;
                }
                if (recipients > 0) {
                  await dispatchQueueAlert(supabaseAdmin as never, {
                    metric: "error_type",
                    severity: "critical",
                    subject: msg.subject,
                    body: msg.body,
                    correlationId: msg.correlationId,
                    deepLink: msg.deepLink,
                    baseUrl,
                  });
                  await supabaseAdmin.from("notification_threshold_alerts").insert({
                    metric: "error_type",
                    observed: breach.count,
                    threshold: breach.threshold,
                    correlation_id: msg.correlationId,
                    error_type: breach.errorType,
                    target_correlation_id: breach.correlationId,
                    recipients,
                    deep_link: msg.deepLink,
                  });
                  alerted += 1;
                }
              }
            }
          }
        } catch {
          // alertas por tipo de erro nunca devem derrubar o job
        }



        return finish({
          requeued,
          exhausted,
          notified,
          alerted,
          correlations: [...correlations],
          ts: startedAt,
        });
      },
    },
  },
});
