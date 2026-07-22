import { createFileRoute } from "@tanstack/react-router";
import { createClient } from "@supabase/supabase-js";

/**
 * Endpoint público chamado por pg_cron para acionar periodicamente um
 * ciclo de segurança: registra uma "solicitação de re-scan" em
 * `security_findings_log` (scanner_name=cron_rescan) e enfileira um
 * smoke E2E em `e2e_test_runs` (module="security-smoke") para que a
 * pipeline externa (Playwright/CI) processe.
 *
 * Autenticado por header `x-monitor-secret` = MONITOR_SHARED_SECRET.
 */
export const Route = createFileRoute("/api/public/hooks/security-rescan")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const secret = process.env.MONITOR_SHARED_SECRET;
        const provided = request.headers.get("x-monitor-secret");
        if (!secret || provided !== secret) {
          return new Response(JSON.stringify({ error: "unauthorized" }), {
            status: 401,
            headers: { "content-type": "application/json" },
          });
        }

        const url = process.env.SUPABASE_URL!;
        const key = process.env.SUPABASE_SERVICE_ROLE_KEY!;
        const admin = createClient(url, key, {
          auth: { persistSession: false, autoRefreshToken: false },
        });

        const runId = `cron-${Date.now()}`;
        const rationale = `Re-scan periódico solicitado via pg_cron (${new Date().toISOString()}). O agente de segurança deve processar e atualizar os findings. Run: ${runId}`;

        const results: Record<string, unknown> = { run_id: runId };

        try {
          const { error: sfErr } = await admin
            .from("security_findings_log")
            .insert({
              scanner_name: "cron_rescan",
              internal_id: `rescan_${runId}`,
              finding_name: "Re-scan periódico (cron)",
              severity: "info",
              status: "open",
              rationale,
            });
          if (sfErr) throw sfErr;
          results.security_finding_logged = true;
        } catch (e) {
          results.security_finding_logged = false;
          results.security_error = e instanceof Error ? e.message : String(e);
        }

        try {
          const { error: eErr } = await admin.from("e2e_test_runs").insert({
            module: "security-smoke",
            suite: `cron:${runId}`,
            status: "pending",
            logs: `Smoke E2E autenticado enfileirado pelo cron. Run: ${runId}. Reaproveita as seeds existentes (selo e2e-seed).`,
          });
          if (eErr) throw eErr;
          results.e2e_smoke_enqueued = true;
        } catch (e) {
          results.e2e_smoke_enqueued = false;
          results.e2e_error = e instanceof Error ? e.message : String(e);
        }

        const hasFailure =
          results.security_finding_logged === false || results.e2e_smoke_enqueued === false;

        // Se algum passo do cron falhou, registra também como e2e_test_runs "failed"
        // (para virar alerta em /admin/e2e-runs) e dispara Slack se configurado.
        if (hasFailure) {
          try {
            await admin.from("e2e_test_runs").insert({
              module: "security-smoke",
              suite: `cron-error:${runId}`,
              status: "failed",
              error_message: `Falha no cron security-rescan (${runId}): security=${results.security_error ?? "ok"} / e2e=${results.e2e_error ?? "ok"}`,
              logs: JSON.stringify(results, null, 2),
            });
          } catch { /* best-effort */ }

          const webhook = process.env.SECURITY_SLACK_WEBHOOK_URL;
          if (webhook) {
            try {
              await fetch(webhook, {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({
                  text: `🚨 *NerTracker cron security-rescan falhou* (run ${runId})\n\`\`\`${JSON.stringify(results, null, 2)}\`\`\``,
                }),
              });
            } catch { /* best-effort */ }
          }
        }

        console.log(
          JSON.stringify({
            level: hasFailure ? "error" : "info",
            channel: "security-rescan-cron",
            msg: hasFailure ? "cron failure" : "cron tick",
            ...results,
          }),
        );

        return Response.json({ ok: !hasFailure, ...results });
      },
    },
  },
});
