/**
 * MÓDULO INDEPENDENTE — Alertas automáticos de falha do cron retention-cleanup.
 *
 * Lógica pura: deriva alertas das execuções registradas em
 * `retention_cleanup_runs` (status `error`/`partial`), resume o erro,
 * mantém o correlation id e permite reconhecer (ack) alertas localmente.
 * Sem banco, rede ou React.
 */
import type { RetentionRunRow } from "@/lib/retention-metrics";

export type RetentionAlert = {
  /** Chave estável do alerta (usada para ack). */
  key: string;
  runId: string;
  correlationId: string;
  severity: "error" | "warning";
  status: string;
  source: string;
  at: string;
  /** Erro resumido, pronto para exibir no dashboard. */
  summary: string;
  tablesFailed: number;
  durationMs: number;
};

export const RETENTION_ALERT_ACK_STORAGE_KEY = "retention-alerts-ack-v1";

/** Resume o erro (ou a falha por tabela) em uma linha curta e legível. */
export function summarizeRetentionError(row: RetentionRunRow, maxLen = 180): string {
  const raw = (row.error ?? "").trim();
  if (raw) {
    const oneLine = raw.replace(/\s+/g, " ");
    return oneLine.length > maxLen ? `${oneLine.slice(0, maxLen - 1)}…` : oneLine;
  }
  const tables = (row.metrics?.tables ?? []) as Array<{ table: string; ok: boolean }>;
  const failed = tables.filter((t) => !t.ok).map((t) => t.table);
  if (failed.length) return `Falha ao limpar: ${failed.join(", ")}`;
  if (row.status === "partial") return "Execução parcial: uma ou mais tabelas não foram limpas.";
  return "Execução falhou sem detalhe de erro registrado.";
}

export type BuildAlertsOptions = {
  /** Considera apenas execuções nas últimas N horas (0 = sem limite). */
  windowHours?: number;
  /** Alertas já reconhecidos (keys). */
  ackedKeys?: string[];
  now?: Date;
  max?: number;
};

/** Deriva os alertas ativos a partir do histórico de execuções. */
export function buildRetentionAlerts(
  rows: RetentionRunRow[],
  opts: BuildAlertsOptions = {},
): RetentionAlert[] {
  const windowHours = opts.windowHours ?? 72;
  const now = (opts.now ?? new Date()).getTime();
  const acked = new Set(opts.ackedKeys ?? []);
  const max = opts.max ?? 20;

  return (rows ?? [])
    .filter((r) => r.status === "error" || r.status === "partial")
    .filter((r) => {
      if (!windowHours) return true;
      const at = new Date(r.started_at ?? r.created_at).getTime();
      if (!Number.isFinite(at)) return true;
      return now - at <= windowHours * 3_600_000;
    })
    .map((r) => ({
      key: `${r.correlation_id || r.id}:${r.status}`,
      runId: r.id,
      correlationId: r.correlation_id,
      severity: (r.status === "error" ? "error" : "warning") as "error" | "warning",
      status: r.status,
      source: r.source,
      at: r.started_at ?? r.created_at,
      summary: summarizeRetentionError(r),
      tablesFailed: r.tables_failed ?? 0,
      durationMs: r.duration_ms ?? 0,
    }))
    .filter((a) => !acked.has(a.key))
    .slice(0, max);
}

export function retentionAlertHeadline(alerts: RetentionAlert[]): string {
  if (!alerts.length) return "Nenhuma falha recente no cleanup de retenção.";
  const errors = alerts.filter((a) => a.severity === "error").length;
  const warns = alerts.length - errors;
  const parts: string[] = [];
  if (errors) parts.push(`${errors} falha${errors > 1 ? "s" : ""}`);
  if (warns) parts.push(`${warns} execução${warns > 1 ? "ões" : ""} parcial${warns > 1 ? "is" : ""}`);
  return `${parts.join(" e ")} no cron retention-cleanup`;
}

/* ---------- persistência local do ack (UX; não é segurança) ---------- */

export function readAckedKeys(storage?: Pick<Storage, "getItem">): string[] {
  try {
    const s = storage ?? (typeof localStorage !== "undefined" ? localStorage : undefined);
    if (!s) return [];
    const raw = s.getItem(RETENTION_ALERT_ACK_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((v) => typeof v === "string") : [];
  } catch {
    return [];
  }
}

export function writeAckedKeys(keys: string[], storage?: Pick<Storage, "setItem">): void {
  try {
    const s = storage ?? (typeof localStorage !== "undefined" ? localStorage : undefined);
    s?.setItem(RETENTION_ALERT_ACK_STORAGE_KEY, JSON.stringify(keys.slice(-200)));
  } catch {
    /* ignore */
  }
}
