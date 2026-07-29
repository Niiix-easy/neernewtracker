/**
 * Cron endpoint: reprocessa automaticamente itens com status `failed` da fila
 * interna `app_notification_queue`, agrupando por `correlation_id` e
 * respeitando o limite de tentativas (`max_attempts`).
 *
 * Itens que ainda têm tentativas disponíveis voltam para `pending` com
 * backoff exponencial; itens exauridos permanecem em `failed`.
 * Autenticado via header `apikey` = SUPABASE_PUBLISHABLE_KEY (pg_cron).
 */
import { createFileRoute } from "@tanstack/react-router";
import { nextAttemptDelayMs } from "@/lib/notification-queue";

export const Route = createFileRoute("/api/public/hooks/retry-app-notifications")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const apikey = request.headers.get("apikey");
        if (!apikey || apikey !== process.env.SUPABASE_PUBLISHABLE_KEY) {
          return new Response("unauthorized", { status: 401 });
        }

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const nowIso = new Date().toISOString();

        const { data: rows, error } = await supabaseAdmin
          .from("app_notification_queue")
          .select("id, correlation_id, attempts, max_attempts")
          .eq("status", "failed")
          .order("updated_at", { ascending: true })
          .limit(200);
        if (error) return new Response(error.message, { status: 500 });

        const correlations = new Set<string>();
        let requeued = 0;
        let exhausted = 0;

        for (const row of rows ?? []) {
          const attempts = Number(row.attempts ?? 0);
          const max = Number(row.max_attempts ?? 5);
          if (attempts >= max) {
            exhausted += 1;
            continue;
          }
          const nextAt = new Date(Date.now() + nextAttemptDelayMs(attempts + 1)).toISOString();
          const { error: upErr } = await supabaseAdmin
            .from("app_notification_queue")
            .update({ status: "pending", next_attempt_at: nextAt })
            .eq("id", row.id);
          if (!upErr) {
            requeued += 1;
            correlations.add(String(row.correlation_id));
          }
        }

        return new Response(
          JSON.stringify({
            requeued,
            exhausted,
            correlations: [...correlations],
            ts: nowIso,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      },
    },
  },
});
