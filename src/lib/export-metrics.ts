/**
 * Agregações puras das métricas de observabilidade de exports e falhas
 * persistentes (sem I/O, testável).
 */

export type AttemptRow = {
  correlation_id: string | null;
  error: string | null;
  created_at: string;
  outcome?: string | null;
};

export type DownloadRow = {
  status: string | null;
  truncated: boolean | null;
  format: string | null;
  bytes: number | null;
  rows_returned: number | null;
  created_at: string;
};

export type FailureGroup = {
  errorType: string;
  correlationId: string;
  count: number;
  lastAt: string;
};

/** Agrupa falhas por (tipo de erro, correlation_id), ordenado por volume. */
export function groupPersistentFailures(
  rows: AttemptRow[],
  classify: (error: string | null) => string,
  minCount = 1,
): FailureGroup[] {
  const map = new Map<string, FailureGroup>();
  for (const r of rows) {
    const errorType = classify(r.error ?? null);
    const correlationId = r.correlation_id ?? "—";
    const key = `${errorType}::${correlationId}`;
    const cur = map.get(key);
    if (cur) {
      cur.count += 1;
      if (r.created_at > cur.lastAt) cur.lastAt = r.created_at;
    } else {
      map.set(key, { errorType, correlationId, count: 1, lastAt: r.created_at });
    }
  }
  return [...map.values()]
    .filter((g) => g.count >= minCount)
    .sort((a, b) => b.count - a.count || (a.lastAt < b.lastAt ? 1 : -1));
}

export type ExportRates = {
  total: number;
  allowed: number;
  rateLimited: number;
  truncated: number;
  /** Percentual de 429 sobre o total de tentativas de export. */
  rateLimitedPct: number;
  /** Percentual de exports truncados sobre os permitidos. */
  truncatedPct: number;
  byFormat: { format: string; count: number }[];
  totalBytes: number;
  totalRows: number;
};

const pct = (n: number, d: number) => (d > 0 ? Math.round((n / d) * 1000) / 10 : 0);

/** Taxa de 429 e de exports truncados no período. */
export function computeExportRates(rows: DownloadRow[]): ExportRates {
  const total = rows.length;
  const rateLimited = rows.filter((r) => r.status === "rate_limited").length;
  const allowedRows = rows.filter((r) => r.status === "allowed");
  const truncated = allowedRows.filter((r) => r.truncated === true).length;
  const formats = new Map<string, number>();
  let totalBytes = 0;
  let totalRows = 0;
  for (const r of rows) {
    const f = r.format ?? "json";
    formats.set(f, (formats.get(f) ?? 0) + 1);
    totalBytes += Number(r.bytes ?? 0);
    totalRows += Number(r.rows_returned ?? 0);
  }
  return {
    total,
    allowed: allowedRows.length,
    rateLimited,
    truncated,
    rateLimitedPct: pct(rateLimited, total),
    truncatedPct: pct(truncated, allowedRows.length),
    byFormat: [...formats.entries()]
      .map(([format, count]) => ({ format, count }))
      .sort((a, b) => b.count - a.count),
    totalBytes,
    totalRows,
  };
}

/** Série por bucket (hora ou dia) para o gráfico de tendência. */
export function bucketByPeriod(
  rows: DownloadRow[],
  granularity: "hour" | "day",
): { bucket: string; total: number; rateLimited: number; truncated: number }[] {
  const map = new Map<string, { bucket: string; total: number; rateLimited: number; truncated: number }>();
  for (const r of rows) {
    const iso = r.created_at ?? "";
    const bucket = granularity === "hour" ? iso.slice(0, 13) + "h" : iso.slice(0, 10);
    const cur = map.get(bucket) ?? { bucket, total: 0, rateLimited: 0, truncated: 0 };
    cur.total += 1;
    if (r.status === "rate_limited") cur.rateLimited += 1;
    if (r.status === "allowed" && r.truncated) cur.truncated += 1;
    map.set(bucket, cur);
  }
  return [...map.values()].sort((a, b) => (a.bucket < b.bucket ? -1 : 1));
}
