/**
 * MÓDULO INDEPENDENTE — Saúde dos jobs (pendentes e falhos).
 *
 * Lógica pura: agrega latência, backlog e gargalos por tipo de job a partir de
 * linhas já lidas do banco. Sem rede, banco ou React.
 */

export type JobRow = {
  kind: string;
  status: string;
  createdAt: string;
  finishedAt: string | null;
  nextAttemptAt: string | null;
  attempts: number;
  error: string | null;
  ref: string | null;
  logHref: string;
};

export type JobKindHealth = {
  kind: string;
  label: string;
  total: number;
  pending: number;
  running: number;
  failed: number;
  done: number;
  backlogPct: number;
  failureRatePct: number;
  avgLatencyMs: number | null;
  p95LatencyMs: number | null;
  oldestPendingMinutes: number | null;
  nextAttemptAt: string | null;
  lastError: string | null;
  status: "ok" | "warn" | "critical";
  logHref: string;
};

export const JOB_KIND_LABELS: Record<string, string> = {
  notification: "Fila de notificações",
  rollup_retry: "Retentativas de rollup",
  campaign_export: "Exportações de campanha",
  notification_export: "Exportações de notificações",
};

const PENDING = new Set(["pending", "queued", "scheduled", "waiting"]);
const RUNNING = new Set(["running", "processing", "in_progress"]);
const FAILED = new Set(["error", "failed", "exhausted", "dead"]);

export function classifyStatus(status: string): "pending" | "running" | "failed" | "done" {
  const s = (status ?? "").toLowerCase();
  if (PENDING.has(s)) return "pending";
  if (RUNNING.has(s)) return "running";
  if (FAILED.has(s)) return "failed";
  return "done";
}

function percentile(values: number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return Math.round(sorted[Math.max(0, idx)]);
}

/** Agrega a saúde de um conjunto de jobs por tipo. */
export function buildJobsHealth(rows: JobRow[], now: Date = new Date()): JobKindHealth[] {
  const kinds = [...new Set(rows.map((r) => r.kind))];
  return kinds
    .map((kind) => {
      const items = rows.filter((r) => r.kind === kind);
      const buckets = items.map((r) => classifyStatus(r.status));
      const pending = buckets.filter((b) => b === "pending").length;
      const running = buckets.filter((b) => b === "running").length;
      const failed = buckets.filter((b) => b === "failed").length;
      const done = buckets.filter((b) => b === "done").length;
      const total = items.length;

      const latencies = items
        .filter((r) => r.finishedAt)
        .map((r) => Date.parse(r.finishedAt as string) - Date.parse(r.createdAt))
        .filter((n) => Number.isFinite(n) && n >= 0);

      const pendingAges = items
        .filter((r) => classifyStatus(r.status) === "pending")
        .map((r) => now.getTime() - Date.parse(r.createdAt))
        .filter((n) => Number.isFinite(n) && n >= 0);

      const nextAttempts = items
        .map((r) => r.nextAttemptAt)
        .filter((v): v is string => Boolean(v))
        .sort();

      const backlogPct = total ? Math.round(((pending + running) / total) * 1000) / 10 : 0;
      const failureRatePct = total ? Math.round((failed / total) * 1000) / 10 : 0;
      const oldestPendingMinutes = pendingAges.length ? Math.round(Math.max(...pendingAges) / 60_000) : null;

      const status: JobKindHealth["status"] =
        failureRatePct >= 25 || (oldestPendingMinutes ?? 0) >= 120
          ? "critical"
          : failureRatePct >= 10 || backlogPct >= 50 || (oldestPendingMinutes ?? 0) >= 30
            ? "warn"
            : "ok";

      const lastFailed = items.filter((r) => classifyStatus(r.status) === "failed" && r.error).at(0) ?? null;

      return {
        kind,
        label: JOB_KIND_LABELS[kind] ?? kind,
        total,
        pending,
        running,
        failed,
        done,
        backlogPct,
        failureRatePct,
        avgLatencyMs: latencies.length ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length) : null,
        p95LatencyMs: percentile(latencies, 95),
        oldestPendingMinutes,
        nextAttemptAt: nextAttempts[0] ?? null,
        lastError: lastFailed?.error ?? null,
        status,
        logHref: items[0]?.logHref ?? "/admin/ops-status",
      };
    })
    .sort((a, b) => b.failed - a.failed || b.pending - a.pending);
}

export type JobsOverview = {
  totalPending: number;
  totalFailed: number;
  worstBacklogKind: string | null;
  bottleneck: JobKindHealth | null;
  overall: "ok" | "warn" | "critical";
  nextAttemptAt: string | null;
};

/** Resumo global e identificação do gargalo (maior fila + pior latência). */
export function overviewJobs(health: JobKindHealth[]): JobsOverview {
  const totalPending = health.reduce((a, h) => a + h.pending + h.running, 0);
  const totalFailed = health.reduce((a, h) => a + h.failed, 0);
  const bottleneck =
    [...health].sort(
      (a, b) => b.pending + b.running - (a.pending + a.running) || (b.p95LatencyMs ?? 0) - (a.p95LatencyMs ?? 0),
    )[0] ?? null;
  const overall = health.some((h) => h.status === "critical")
    ? "critical"
    : health.some((h) => h.status === "warn")
      ? "warn"
      : "ok";
  const next = health
    .map((h) => h.nextAttemptAt)
    .filter((v): v is string => Boolean(v))
    .sort()[0] ?? null;
  return {
    totalPending,
    totalFailed,
    worstBacklogKind: bottleneck && bottleneck.pending + bottleneck.running > 0 ? bottleneck.label : null,
    bottleneck,
    overall,
    nextAttemptAt: next,
  };
}

export function formatLatency(ms: number | null): string {
  if (ms === null) return "—";
  if (ms < 1000) return `${ms} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  return `${(ms / 60_000).toFixed(1)} min`;
}

export const jobsHealthExportColumns: { key: string; label: string; value: (row: JobKindHealth) => unknown }[] = [
  { key: "kind", label: "Tipo", value: (h: JobKindHealth) => h.label },
  { key: "total", label: "Total", value: (h: JobKindHealth) => h.total },
  { key: "pending", label: "Pendentes", value: (h: JobKindHealth) => h.pending },
  { key: "running", label: "Em execução", value: (h: JobKindHealth) => h.running },
  { key: "failed", label: "Falhos", value: (h: JobKindHealth) => h.failed },
  { key: "backlogPct", label: "Backlog (%)", value: (h: JobKindHealth) => h.backlogPct },
  { key: "failureRatePct", label: "Falhas (%)", value: (h: JobKindHealth) => h.failureRatePct },
  { key: "avgLatencyMs", label: "Latência média (ms)", value: (h: JobKindHealth) => h.avgLatencyMs },
  { key: "p95LatencyMs", label: "Latência p95 (ms)", value: (h: JobKindHealth) => h.p95LatencyMs },
  { key: "oldestPendingMinutes", label: "Espera mais antiga (min)", value: (h: JobKindHealth) => h.oldestPendingMinutes },
  { key: "status", label: "Situação", value: (h: JobKindHealth) => h.status },
];
