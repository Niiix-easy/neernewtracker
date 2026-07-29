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

          const nextAt = new Date(Date.now() + nextAttemptDelayMs(attempts + 1)).toISOString();
          const { error: upErr } = await supabaseAdmin
            .from("app_notification_queue")
            .update({ status: "pending", next_attempt_at: nextAt })
            .eq("id", row.id);
          if (!upErr) {
            requeued += 1;
            correlations.add(correlationId);
          }
        }

        return finish({
          requeued,
          exhausted,
          notified,
          correlations: [...correlations],
          ts: startedAt,
        });
      },
    },
  },
});
