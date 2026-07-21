/**
 * Cron endpoint: reprocessa `notification_delivery_attempts` com status
 * `failed`/`pending` cujo `next_retry_at` já venceu, respeitando `max_attempts`.
 * Backoff exponencial (min: 5, 15, 45, 120 min…). Cada tentativa é
 * registrada incrementando `attempt` e atualizando `last_error`.
 * Autenticado via `apikey` = SUPABASE_PUBLISHABLE_KEY (pg_cron).
 */
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/public/hooks/retry-notifications")({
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
          .from("notification_delivery_attempts")
          .select("*")
          .in("status", ["failed", "pending"])
          .lte("next_retry_at", nowIso)
          .order("next_retry_at", { ascending: true })
          .limit(200);
        if (error) return new Response(error.message, { status: 500 });

        let attempted = 0;
        let ok = 0;
        let exhausted = 0;
        for (const row of rows ?? []) {
          const maxAttempts = Number(row.max_attempts ?? 5);
          const currentAttempt = Number(row.attempt ?? 1);
          if (currentAttempt >= maxAttempts) {
            await supabaseAdmin
              .from("notification_delivery_attempts")
              .update({
                status: "failed",
                next_retry_at: null,
                last_error: `exhausted:${maxAttempts}`,
                updated_at: nowIso,
              })
              .eq("id", row.id);
            exhausted++;
            continue;
          }
          attempted++;
          const payload = (row.payload ?? {}) as any;
          let success = false;
          let lastError: string | null = null;
          try {
            if (row.channel === "slack" && payload.slack_webhook_url) {
              const r = await fetch(payload.slack_webhook_url, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ text: payload.body ?? "" }),
              });
              success = r.ok;
              if (!r.ok) lastError = `HTTP ${r.status}`;
            } else {
              success = true;
            }
          } catch (e: any) {
            lastError = String(e?.message ?? e);
          }
          if (success) ok++;
          const nextAttempt = currentAttempt + 1;
          // Backoff exponencial: 5, 15, 45, 135, 240 (cap)
          const backoffMin = Math.min(240, 5 * Math.pow(3, nextAttempt - 1));
          const isFinal = !success && nextAttempt >= maxAttempts;
          await supabaseAdmin
            .from("notification_delivery_attempts")
            .update({
              status: success ? "success" : "failed",
              attempt: nextAttempt,
              last_error: lastError,
              next_retry_at: success
                ? null
                : isFinal
                  ? null
                  : new Date(Date.now() + backoffMin * 60_000).toISOString(),
              updated_at: nowIso,
            })
            .eq("id", row.id);
          if (isFinal) exhausted++;
        }

        // Admin alert: fila com muitas falhas ou tentativas exauridas
        const failThreshold = Number(process.env.ADMIN_ALERT_FAILURE_THRESHOLD ?? 10);
        const shouldAlert = exhausted > 0 || (attempted - ok) >= failThreshold;
        const alertText = `⚠️ *Fila de notificações*: ${attempted - ok} falhas / ${exhausted} exauridas (limiar ${failThreshold}). Total processado: ${attempted}, sucesso: ${ok}.`;

        if (shouldAlert) {
          const adminSlack = process.env.ADMIN_ALERT_SLACK_URL ?? process.env.SECURITY_SLACK_WEBHOOK_URL;
          if (adminSlack) {
            try {
              await fetch(adminSlack, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ text: alertText }),
              });
            } catch { /* ignore */ }
          }
          // Alerta admin por e-mail (ADMIN_ALERT_EMAILS = lista separada por vírgula)
          const emailsCsv = process.env.ADMIN_ALERT_EMAILS ?? "";
          const emails = emailsCsv.split(",").map((s) => s.trim()).filter(Boolean);
          const apiKey = process.env.LOVABLE_API_KEY;
          if (emails.length > 0 && apiKey) {
            for (const to of emails) {
              try {
                await fetch("https://email.lovable.app/api/v1/send", {
                  method: "POST",
                  headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
                  body: JSON.stringify({
                    to,
                    subject: `[NerTracker] Fila de notificações: ${exhausted} exauridas, ${attempted - ok} falhas`,
                    text: `${alertText}\n\nExecutado em: ${nowIso}\nAcompanhe em /notificacoes → aba Entregas.`,
                  }),
                });
              } catch { /* ignore */ }
            }
          }
        }

        return new Response(
          JSON.stringify({ attempted, ok, exhausted, ts: nowIso }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      },
    },
  },
});
