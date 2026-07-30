/**
 * MÓDULO INDEPENDENTE — Log detalhado de reenfileiramentos.
 *
 * Lógica pura sobre as tentativas registradas (rollup e exportação
 * assíncrona): agrupamento por job, backoff aplicado, causa da última falha
 * e situação atual. Sem dependência de banco, rede ou React.
 */

export type RetryLogRow = {
  id: string;
  job_kind: string;
  job_ref: string | null;
  alert_id: string | null;
  attempt_no: number;
  status: string;
  outcome: string | null;
  error: string | null;
  last_error: string | null;
  backoff_ms: number;
  duration_ms: number | null;
  next_attempt_at: string | null;
  created_at: string;
};

export type RetryLogFilters = {
  jobKind?: string;
  status?: string;
  search?: string;
  from?: string;
  to?: string;
};

export function jobKindLabel(kind: string): string {
  switch (kind) {
    case "rollup_requeue":
      return "Reenfileiramento do rollup";
    case "campaign_export_job":
      return "Exportação assíncrona";
    default:
      return kind;
  }
}

export function filterRetryLog(rows: RetryLogRow[], f: RetryLogFilters = {}): RetryLogRow[] {
  const fromTs = f.from ? Date.parse(`${f.from}T00:00:00Z`) : null;
  const toTs = f.to ? Date.parse(`${f.to}T23:59:59Z`) : null;
  const term = f.search?.trim().toLowerCase() ?? "";

  return rows.filter((r) => {
    const ts = Date.parse(r.created_at);
    if (fromTs !== null && ts < fromTs) return false;
    if (toTs !== null && ts > toTs) return false;
    if (f.jobKind && f.jobKind !== "all" && r.job_kind !== f.jobKind) return false;
    if (f.status && f.status !== "all" && r.status !== f.status) return false;
    if (term) {
      const hay = [r.job_ref, r.alert_id, r.outcome, r.error, r.last_error, r.id]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      if (!hay.includes(term)) return false;
    }
    return true;
  });
}

export type RetryJobGroup = {
  key: string;
  jobKind: string;
  jobRef: string | null;
  attempts: RetryLogRow[];
  attemptsCount: number;
  failures: number;
  succeeded: boolean;
  totalBackoffMs: number;
  lastAttemptAt: string;
  nextAttemptAt: string | null;
  lastFailureCause: string | null;
  /** id da última tentativa (attempt_id) para rastreio. */
  lastAttemptId: string;
  status: "resolvido" | "aguardando" | "falhando" | "bloqueado";
};

/** Agrupa por job (job_kind + job_ref) montando a trilha de tentativas. */
export function groupRetryLog(rows: RetryLogRow[]): RetryJobGroup[] {
  const map = new Map<string, RetryLogRow[]>();
  for (const r of rows) {
    const key = `${r.job_kind}::${r.job_ref ?? "-"}`;
    const list = map.get(key);
    if (list) list.push(r);
    else map.set(key, [r]);
  }

  const groups: RetryJobGroup[] = [];
  for (const [key, list] of map) {
    const attempts = [...list].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
    const latest = attempts[0];
    const failures = attempts.filter((a) => a.status === "failed").length;
    const succeeded = attempts.some((a) => a.status === "succeeded");
    const lastFailure = attempts.find((a) => a.status === "failed");
    const blocked =
      !succeeded && latest.status === "skipped" && (latest.outcome === "max_retries" || latest.outcome === "recurrence_limit");

    groups.push({
      key,
      jobKind: latest.job_kind,
      jobRef: latest.job_ref,
      attempts,
      attemptsCount: attempts.length,
      failures,
      succeeded,
      totalBackoffMs: attempts.reduce((a, r) => a + Number(r.backoff_ms ?? 0), 0),
      lastAttemptAt: latest.created_at,
      nextAttemptAt: latest.next_attempt_at,
      lastFailureCause: lastFailure?.error ?? lastFailure?.last_error ?? lastFailure?.outcome ?? null,
      lastAttemptId: latest.id,
      status: succeeded ? "resolvido" : blocked ? "bloqueado" : latest.next_attempt_at ? "aguardando" : "falhando",
    });
  }

  return groups.sort((a, b) => Date.parse(b.lastAttemptAt) - Date.parse(a.lastAttemptAt));
}

export type RetryLogSummary = {
  attempts: number;
  jobs: number;
  succeeded: number;
  failed: number;
  skipped: number;
  blocked: number;
  avgBackoffMs: number | null;
  failureRatePct: number;
};

export function summarizeRetryLog(rows: RetryLogRow[], groups: RetryJobGroup[]): RetryLogSummary {
  const failed = rows.filter((r) => r.status === "failed").length;
  const succeeded = rows.filter((r) => r.status === "succeeded").length;
  const skipped = rows.filter((r) => r.status === "skipped").length;
  const backoffs = rows.map((r) => Number(r.backoff_ms ?? 0)).filter((n) => n > 0);

  return {
    attempts: rows.length,
    jobs: groups.length,
    succeeded,
    failed,
    skipped,
    blocked: groups.filter((g) => g.status === "bloqueado").length,
    avgBackoffMs: backoffs.length ? Math.round(backoffs.reduce((a, b) => a + b, 0) / backoffs.length) : null,
    failureRatePct: rows.length ? Math.round((failed / rows.length) * 10000) / 100 : 0,
  };
}

export function retryLogToCsv(rows: RetryLogRow[]): string {
  const head = [
    "created_at",
    "attempt_id",
    "job_kind",
    "job_id",
    "attempt_no",
    "status",
    "outcome",
    "backoff_ms",
    "next_attempt_at",
    "error",
  ];
  const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const lines = rows.map((r) =>
    [
      r.created_at,
      r.id,
      r.job_kind,
      r.job_ref,
      r.attempt_no,
      r.status,
      r.outcome,
      r.backoff_ms,
      r.next_attempt_at,
      r.error ?? r.last_error,
    ]
      .map(esc)
      .join(","),
  );
  return [head.join(","), ...lines].join("\n");
}

/** Colunas usadas na exportação assíncrona (CSV/JSON) da trilha de retentativas. */
export const retryExportColumns = [
  { key: "created_at", label: "Quando", value: (r: RetryLogRow) => r.created_at },
  { key: "job_kind", label: "Tipo de job", value: (r: RetryLogRow) => jobKindLabel(r.job_kind) },
  { key: "job_ref", label: "Job", value: (r: RetryLogRow) => r.job_ref },
  { key: "attempt_no", label: "Tentativa", value: (r: RetryLogRow) => r.attempt_no },
  { key: "status", label: "Status", value: (r: RetryLogRow) => r.status },
  { key: "outcome", label: "Resultado", value: (r: RetryLogRow) => r.outcome },
  { key: "backoff_ms", label: "Backoff (ms)", value: (r: RetryLogRow) => r.backoff_ms },
  { key: "duration_ms", label: "Duração (ms)", value: (r: RetryLogRow) => r.duration_ms },
  { key: "next_attempt_at", label: "Próxima tentativa", value: (r: RetryLogRow) => r.next_attempt_at },
  { key: "last_error", label: "Última falha", value: (r: RetryLogRow) => r.last_error ?? r.error },
];
