/**
 * Política de retenção da trilha de notificações (lógica pura).
 *
 * `notification_attempt_log` e `notification_job_runs` são arquivados
 * (movidos para as tabelas `*_archive`) após o período configurado em
 * `public.retention_settings`. A execução real acontece na função de banco
 * `archive_notification_history`, chamada pelo cron.
 */
export type RetentionInput = {
  enabled?: boolean | null;
  notification_attempts_days?: number | null;
  notification_job_runs_days?: number | null;
};

export const DEFAULT_RETENTION = {
  attemptsDays: 90,
  jobRunsDays: 180,
} as const;

export type RetentionPlan = {
  enabled: boolean;
  attemptsDays: number;
  jobRunsDays: number;
  attemptsCutoff: string;
  jobRunsCutoff: string;
};

function clampDays(value: unknown, fallback: number): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.min(Math.floor(n), 3650);
}

function cutoff(now: Date, days: number): string {
  return new Date(now.getTime() - days * 86_400_000).toISOString();
}

/** Resolve dias efetivos e datas de corte a partir dos ajustes salvos. */
export function resolveRetentionPlan(
  settings: RetentionInput | null | undefined,
  now: Date = new Date(),
): RetentionPlan {
  const attemptsDays = clampDays(settings?.notification_attempts_days, DEFAULT_RETENTION.attemptsDays);
  const jobRunsDays = clampDays(settings?.notification_job_runs_days, DEFAULT_RETENTION.jobRunsDays);
  return {
    enabled: settings?.enabled !== false,
    attemptsDays,
    jobRunsDays,
    attemptsCutoff: cutoff(now, attemptsDays),
    jobRunsCutoff: cutoff(now, jobRunsDays),
  };
}

export type ArchiveRunResult = {
  attemptsArchived: number;
  jobRunsArchived: number;
  plan: RetentionPlan;
  skipped: boolean;
};

/** Mensagem legível para o resumo salvo em `retention_settings.last_run_summary`. */
export function summarizeArchiveRun(result: ArchiveRunResult): string {
  if (result.skipped) return "Retenção desabilitada — nenhum registro arquivado.";
  return (
    `Arquivados ${result.attemptsArchived} registro(s) de tentativas (> ${result.plan.attemptsDays}d) ` +
    `e ${result.jobRunsArchived} execução(ões) do job (> ${result.plan.jobRunsDays}d).`
  );
}
