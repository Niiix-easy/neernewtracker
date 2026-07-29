/**
 * Serialização da linha do tempo de entrega de alertas para CSV e JSON.
 *
 * Uma linha por tentativa (grão mais útil para auditoria), carregando o
 * contexto do grupo (correlação + canal) e os filtros aplicados.
 */
import type { TimelineGroup } from "@/lib/alert-delivery-timeline";

export type TimelineExportFilters = {
  windowHours: number;
  channel: string | null;
  correlationId: string | null;
  reason: string | null;
  onlyRateLimited: boolean;
  onlyReplays: boolean;
};

const CSV_HEADERS = [
  "correlation_id",
  "canal",
  "metrica",
  "status_final",
  "tentativa",
  "modo",
  "status",
  "http_status",
  "erro",
  "latencia_ms",
  "backoff_previsto_ms",
  "atraso_real_ms",
  "desvio_ms",
  "reprocesso",
  "criado_em",
] as const;

function cell(v: unknown): string {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function timelineToCsv(groups: TimelineGroup[]): string {
  const lines = [CSV_HEADERS.join(",")];
  for (const g of groups) {
    for (const e of g.events) {
      lines.push(
        [
          g.correlationId,
          g.channel,
          g.metrics.join("|"),
          g.finalStatus,
          e.attempt_no,
          e.mode ?? "initial",
          e.status,
          e.http_status ?? "",
          e.error ?? "",
          e.latency_ms ?? "",
          e.backoff_ms ?? "",
          e.gapMs ?? "",
          e.driftMs ?? "",
          e.isReplay ? "sim" : "nao",
          e.created_at,
        ]
          .map(cell)
          .join(","),
      );
    }
  }
  return lines.join("\n");
}

export function timelineToJson(
  groups: TimelineGroup[],
  filters: TimelineExportFilters,
  since: string,
): string {
  return JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      since,
      filters,
      totals: {
        groups: groups.length,
        attempts: groups.reduce((n, g) => n + g.totalAttempts, 0),
        rateLimited: groups.reduce((n, g) => n + g.rateLimited, 0),
      },
      groups,
    },
    null,
    2,
  );
}

export function timelineExportFilename(
  ext: "csv" | "json",
  filters: TimelineExportFilters,
): string {
  const parts = [
    "alert-timeline",
    filters.channel ?? "todos-canais",
    filters.reason ? `motivo-${filters.reason.replace(/[^a-z0-9]+/gi, "-")}` : null,
    filters.correlationId ? `corr-${filters.correlationId}` : null,
    `${filters.windowHours}h`,
    new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-"),
  ].filter(Boolean);
  return `${parts.join("_")}.${ext}`.slice(0, 180);
}
