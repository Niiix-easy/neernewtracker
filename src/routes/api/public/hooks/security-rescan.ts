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

        // Avisa quando o scan trouxe achados fora da linha de base/exceções.
        try {
          const [findingsRes, baselineRes, exceptionsRes] = await Promise.all([
            admin
              .from("security_findings_log")
              .select("scanner_name,internal_id,finding_name,severity,status,handled_at")
              .order("handled_at", { ascending: false })
              .limit(2000),
            admin.from("security_finding_baseline").select("scanner_name,internal_id,state"),
            admin.from("security_exceptions").select("scanner_name,internal_id").eq("active", true),
          ]);

          const { detectNewFindings, buildNewFindingsMessage } = await import(
            "@/lib/security-allowlist"
          );
          const latest = new Map<string, Record<string, unknown>>();
          for (const r of (findingsRes.data ?? []) as Array<Record<string, unknown>>) {
            const k = `${r.scanner_name}:${r.internal_id}`;
            if (!latest.has(k)) latest.set(k, r);
          }
          const alerts = detectNewFindings(
            [...latest.values()] as never,
            (baselineRes.data ?? []) as never,
            (exceptionsRes.data ?? []) as never,
            { minSeverity: "warn" },
          ).filter((a) => a.scanner_name !== "cron_rescan");

          if (alerts.length) {
            const correlationId = `sec-new-${runId}`;
            const msg = buildNewFindingsMessage(alerts, correlationId, process.env.ADMIN_BASE_URL ?? null);
            await admin.from("security_new_finding_alerts").insert(
              alerts.map((a) => ({
                scanner_name: a.scanner_name,
                internal_id: a.internal_id,
                finding_name: a.finding_name,
                severity: a.severity,
                correlation_id: correlationId,
                channels: ["internal"],
              })),
            );
            const { data: admins } = await admin.from("user_roles").select("user_id").eq("role", "admin");
            const list = (admins ?? []) as Array<{ user_id: string }>;
            if (list.length) {
              await admin.from("app_notification_queue").insert(
                list.map((a) => ({
                  user_id: a.user_id,
                  kind: "security_new_finding",
                  sender: "security-rescan",
                  subject: msg.subject,
                  body: msg.text,
                  correlation_id: correlationId,
                  status: "pending",
                })),
              );
            }
          }
          results.new_findings = alerts.length;
        } catch (e) {
          results.new_findings_error = e instanceof Error ? e.message : String(e);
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
