/**
 * MÓDULO INDEPENDENTE — Política de alertas do cron retention-cleanup.
 *
 * Lógica pura (sem banco/rede/React):
 *  - severidade derivada da execução + limiares configuráveis;
 *  - chave de agrupamento por janela (reduz ruído de falhas repetidas);
 *  - decisão de envio (habilitado, severidade mínima, cooldown, limiar);
 *  - montagem da mensagem (Slack/e-mail interno) com correlation id
 *    e erro resumido, além do deep link para o detalhe da execução.
 */
import { summarizeRetentionError } from "@/lib/retention-alerts";
import type { RetentionRunRow } from "@/lib/retention-metrics";

export const RETENTION_ALERT_SEVERITIES = ["info", "warning", "error", "critical"] as const;
export type RetentionSeverity = (typeof RETENTION_ALERT_SEVERITIES)[number];

const SEVERITY_ORDER: Record<RetentionSeverity, number> = {
  info: 0,
  warning: 1,
  error: 2,
  critical: 3,
};

export type RetentionAlertSettings = {
  enabled: boolean;
  slack_webhook_url: string | null;
  email_to: string | null;
  internal_enabled: boolean;
  min_severity: RetentionSeverity;
  cooldown_minutes: number;
  group_window_minutes: number;
  failure_threshold: number;
  admin_base_url: string | null;
};

export const DEFAULT_RETENTION_ALERT_SETTINGS: RetentionAlertSettings = {
  enabled: true,
  slack_webhook_url: null,
  email_to: null,
  internal_enabled: true,
  min_severity: "warning",
  cooldown_minutes: 30,
  group_window_minutes: 60,
  failure_threshold: 1,
  admin_base_url: null,
};

/** Normaliza a linha do banco (aceita nulos/valores fora de faixa). */
export function normalizeAlertSettings(
  row: Partial<RetentionAlertSettings> | null | undefined,
): RetentionAlertSettings {
  const d = DEFAULT_RETENTION_ALERT_SETTINGS;
  const clamp = (v: unknown, min: number, max: number, def: number) => {
    const n = typeof v === "number" && Number.isFinite(v) ? Math.trunc(v) : def;
    return Math.min(Math.max(n, min), max);
  };
  const sev = row?.min_severity;
  return {
    enabled: row?.enabled ?? d.enabled,
    slack_webhook_url: row?.slack_webhook_url?.trim() || null,
    email_to: row?.email_to?.trim() || null,
    internal_enabled: row?.internal_enabled ?? d.internal_enabled,
    min_severity: (RETENTION_ALERT_SEVERITIES as readonly string[]).includes(sev as string)
      ? (sev as RetentionSeverity)
      : d.min_severity,
    cooldown_minutes: clamp(row?.cooldown_minutes, 0, 1440, d.cooldown_minutes),
    group_window_minutes: clamp(row?.group_window_minutes, 5, 1440, d.group_window_minutes),
    failure_threshold: clamp(row?.failure_threshold, 1, 50, d.failure_threshold),
    admin_base_url: row?.admin_base_url?.trim() || null,
  };
}

/**
 * Severidade da execução:
 *  - `skipped`/`success` → info (não alerta por padrão);
 *  - `partial` → warning;
 *  - `error` → error, escalando para critical quando o número de falhas
 *    repetidas na janela atinge o dobro do limiar configurado.
 */
export function severityForRun(
  row: Pick<RetentionRunRow, "status" | "tables_failed">,
  occurrences = 1,
  settings: RetentionAlertSettings = DEFAULT_RETENTION_ALERT_SETTINGS,
): RetentionSeverity {
  if (row.status === "success" || row.status === "skipped") return "info";
  const base: RetentionSeverity = row.status === "partial" ? "warning" : "error";
  if (base === "error" && occurrences >= settings.failure_threshold * 2) return "critical";
  return base;
}

/** Chave estável do grupo: status + janela temporal (evita 1 alerta por run). */
export function groupKeyForRun(
  row: Pick<RetentionRunRow, "status" | "source" | "started_at">,
  settings: RetentionAlertSettings = DEFAULT_RETENTION_ALERT_SETTINGS,
  now: Date = new Date(),
): string {
  const at = Date.parse(row.started_at ?? "") || now.getTime();
  const win = Math.max(5, settings.group_window_minutes) * 60_000;
  const bucket = Math.floor(at / win);
  return `retention:${row.source}:${row.status}:w${bucket}`;
}

export type DispatchDecision =
  | { send: true; severity: RetentionSeverity; occurrences: number }
  | {
      send: false;
      severity: RetentionSeverity;
      occurrences: number;
      reason: "disabled" | "no_channel" | "severity" | "threshold" | "throttled" | "healthy";
    };

export type DecideInput = {
  row: RetentionRunRow;
  settings: RetentionAlertSettings;
  /** Falhas do mesmo grupo já observadas na janela (inclui a atual). */
  occurrences?: number;
  /** Último envio para o mesmo grupo (para o cooldown). */
  lastSentAt?: string | null;
  now?: Date;
};

/** Decide se o alerta deve sair, e com qual severidade/agrupamento. */
export function decideRetentionDispatch(input: DecideInput): DispatchDecision {
  const s = input.settings;
  const occurrences = Math.max(1, Math.trunc(input.occurrences ?? 1));
  const severity = severityForRun(input.row, occurrences, s);
  const base = { severity, occurrences } as const;

  if (input.row.status === "success" || input.row.status === "skipped") {
    return { send: false, ...base, reason: "healthy" };
  }
  if (!s.enabled) return { send: false, ...base, reason: "disabled" };
  if (!s.slack_webhook_url && !s.email_to && !s.internal_enabled) {
    return { send: false, ...base, reason: "no_channel" };
  }
  if (SEVERITY_ORDER[severity] < SEVERITY_ORDER[s.min_severity]) {
    return { send: false, ...base, reason: "severity" };
  }
  if (occurrences < s.failure_threshold) return { send: false, ...base, reason: "threshold" };

  const cooldownMs = Math.max(0, s.cooldown_minutes) * 60_000;
  if (input.lastSentAt && cooldownMs > 0) {
    const elapsed = (input.now ?? new Date()).getTime() - Date.parse(input.lastSentAt);
    if (Number.isFinite(elapsed) && elapsed >= 0 && elapsed < cooldownMs) {
      return { send: false, ...base, reason: "throttled" };
    }
  }
  return { send: true, ...base };
}

export function retentionRunLink(baseUrl: string | null | undefined, runId: string): string {
  const base = (baseUrl ?? "").replace(/\/+$/, "");
  return `${base}/admin/retention-runs/${runId}`;
}

export type RetentionAlertMessage = {
  severity: RetentionSeverity;
  occurrences: number;
  correlationId: string;
  errorSummary: string;
  subject: string;
  text: string;
  link: string;
  payload: Record<string, unknown>;
};

const SEVERITY_ICON: Record<RetentionSeverity, string> = {
  info: "ℹ️",
  warning: "⚠️",
  error: "🚨",
  critical: "🔥",
};

/** Mensagem única usada por Slack, e-mail interno e webhook. */
export function buildRetentionAlertMessage(
  row: RetentionRunRow,
  severity: RetentionSeverity,
  occurrences: number,
  settings: RetentionAlertSettings,
): RetentionAlertMessage {
  const errorSummary = summarizeRetentionError(row);
  const link = retentionRunLink(settings.admin_base_url, row.id);
  const subject = `${SEVERITY_ICON[severity]} retention-cleanup ${row.status} (${severity})`;
  const tables = ((row.metrics?.tables ?? []) as Array<{ table: string; ok: boolean }>)
    .filter((t) => !t.ok)
    .map((t) => t.table);
  const text = [
    subject,
    `Correlation id: ${row.correlation_id}`,
    `Erro: ${errorSummary}`,
    tables.length ? `Tabelas com falha: ${tables.join(", ")}` : null,
    `Falhas agrupadas na janela: ${occurrences} (limiar ${settings.failure_threshold}, janela ${settings.group_window_minutes} min)`,
    `Duração: ${row.duration_ms} ms · origem: ${row.source}`,
    `Detalhes: ${link}`,
  ]
    .filter(Boolean)
    .join("\n");

  return {
    severity,
    occurrences,
    correlationId: row.correlation_id,
    errorSummary,
    subject,
    text,
    link,
    payload: {
      type: "retention_cleanup_alert",
      severity,
      occurrences,
      run_id: row.id,
      correlation_id: row.correlation_id,
      status: row.status,
      source: row.source,
      duration_ms: row.duration_ms,
      tables_failed: row.tables_failed,
      failed_tables: tables,
      error_summary: errorSummary,
      link,
      sent_at: new Date().toISOString(),
    },
  };
}

/** Agrupa falhas por janela para exibição no Admin (menos ruído). */
export function groupRetentionFailures(
  rows: RetentionRunRow[],
  settings: RetentionAlertSettings = DEFAULT_RETENTION_ALERT_SETTINGS,
  now: Date = new Date(),
): Array<{
  groupKey: string;
  severity: RetentionSeverity;
  occurrences: number;
  firstAt: string;
  lastAt: string;
  correlationIds: string[];
  summary: string;
  runId: string;
}> {
  const buckets = new Map<string, RetentionRunRow[]>();
  for (const r of rows ?? []) {
    if (r.status !== "error" && r.status !== "partial") continue;
    const key = groupKeyForRun(r, settings, now);
    buckets.set(key, [...(buckets.get(key) ?? []), r]);
  }
  return [...buckets.entries()]
    .map(([groupKey, list]) => {
      const sorted = [...list].sort((a, b) => (a.started_at < b.started_at ? -1 : 1));
      const latest = sorted[sorted.length - 1];
      return {
        groupKey,
        severity: severityForRun(latest, sorted.length, settings),
        occurrences: sorted.length,
        firstAt: sorted[0].started_at,
        lastAt: latest.started_at,
        correlationIds: sorted.map((r) => r.correlation_id),
        summary: summarizeRetentionError(latest),
        runId: latest.id,
      };
    })
    .sort((a, b) => (a.lastAt < b.lastAt ? 1 : -1));
}

/** Rótulo em pt-BR para exibição da severidade no Admin. */
export function severityLabel(severity: string): string {
  switch (severity) {
    case "info":
      return "Informativo";
    case "warning":
      return "Atenção";
    case "error":
      return "Erro";
    case "critical":
      return "Crítico";
    default:
      return severity;
  }
}
