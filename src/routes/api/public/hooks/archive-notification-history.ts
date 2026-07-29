/**
 * Cron endpoint: aplica a política de retenção da trilha de notificações,
 * arquivando `notification_attempt_log` e `notification_job_runs` antigos
 * nas tabelas `*_archive` via `archive_notification_history`.
 *
 * Autenticado via header `apikey` = SUPABASE_PUBLISHABLE_KEY (pg_cron).
 */
import { createFileRoute } from "@tanstack/react-router";
import { resolveRetentionPlan, summarizeArchiveRun } from "@/lib/notification-retention";

export const Route = createFileRoute("/api/public/hooks/archive-notification-history")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const apikey = request.headers.get("apikey");
        if (!apikey || apikey !== process.env.SUPABASE_PUBLISHABLE_KEY) {
          return new Response("unauthorized", { status: 401 });
        }

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

        const { data: settings } = await supabaseAdmin
          .from("retention_settings")
          .select("*")
          .limit(1)
          .maybeSingle();

        const plan = resolveRetentionPlan(settings as never, new Date());
        if (!plan.enabled) {
          const summary = summarizeArchiveRun({
            attemptsArchived: 0,
            jobRunsArchived: 0,
            plan,
            skipped: true,
          });
          return Response.json({ ok: true, skipped: true, summary });
        }

        const { data, error } = await supabaseAdmin.rpc("archive_notification_history", {
          _attempts_days: plan.attemptsDays,
          _job_runs_days: plan.jobRunsDays,
        });

        if (error) {
          return Response.json({ ok: false, error: error.message }, { status: 500 });
        }

        const row = Array.isArray(data) ? (data[0] as Record<string, number> | undefined) : null;
        const result = {
          attemptsArchived: Number(row?.attempts_archived ?? 0),
          jobRunsArchived: Number(row?.job_runs_archived ?? 0),
          plan,
          skipped: false,
        };
        const summary = summarizeArchiveRun(result);

        await supabaseAdmin
          .from("retention_settings")
          .update({ last_run_at: new Date().toISOString(), last_run_summary: summary })
          .not("id", "is", null);

        return Response.json({ ok: true, ...result, summary });
      },
    },
  },
});
