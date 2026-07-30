/**
 * MÓDULO INDEPENDENTE — Histórico de ack/resolução de alertas de SLA.
 *
 * Lógica pura: filtra e agrega o que foi reconhecido e corrigido, além de
 * gerar as linhas prontas para exportação em CSV/JSON.
 */
import type { SlaAlertRow } from "@/lib/sla-alerts";
import { offsetLabel, shortUserAgent, sourceLabel } from "@/lib/sla-action-audit";

export type HistoryState = "all" | "acknowledged" | "resolved";

export type HistoryFilters = {
  state: HistoryState;
  severity: "all" | "warning" | "critical";
  profile: string;
  /** Busca livre em perfil, condição e observações. */
  search: string;
  /** ISO date (YYYY-MM-DD) inclusivo. */
  from: string;
  to: string;
};

export function emptyHistoryFilters(): HistoryFilters {
  return { state: "all", severity: "all", profile: "", search: "", from: "", to: "" };
}

/** Momento em que o alerta saiu do estado "em aberto". */
export function handledAt(r: SlaAlertRow): string | null {
  return r.resolved_at ?? r.acknowledged_at ?? null;
}

/** Tempo, em minutos, entre a abertura e o tratamento do alerta. */
export function handleTimeMinutes(r: SlaAlertRow): number | null {
  const end = handledAt(r);
  if (!end) return null;
  const ms = Date.parse(end) - Date.parse(r.created_at);
  if (!Number.isFinite(ms) || ms < 0) return null;
  return Math.round((ms / 60_000) * 100) / 100;
}

export function historyNote(r: SlaAlertRow): string {
  return (r.resolution_note ?? r.ack_note ?? "").trim();
}

/** Somente alertas já tratados (reconhecidos ou resolvidos). */
export function onlyHandled(rows: SlaAlertRow[]): SlaAlertRow[] {
  return rows.filter((r) => r.acknowledged || r.resolved);
}

export function filterHistory(rows: SlaAlertRow[], f: HistoryFilters): SlaAlertRow[] {
  const term = f.search.trim().toLowerCase();
  const fromTs = f.from ? Date.parse(`${f.from}T00:00:00.000Z`) : null;
  const toTs = f.to ? Date.parse(`${f.to}T23:59:59.999Z`) : null;

  return onlyHandled(rows).filter((r) => {
    if (f.state === "resolved" && !r.resolved) return false;
    if (f.state === "acknowledged" && (r.resolved || !r.acknowledged)) return false;
    if (f.severity !== "all" && r.severity !== f.severity) return false;
    if (f.profile && r.profile_name !== f.profile) return false;

    const when = handledAt(r);
    if (fromTs !== null && (!when || Date.parse(when) < fromTs)) return false;
    if (toTs !== null && (!when || Date.parse(when) > toTs)) return false;

    if (term) {
      const hay = [r.profile_name, r.condition, r.ack_note ?? "", r.resolution_note ?? "", r.severity]
        .join(" ")
        .toLowerCase();
      if (!hay.includes(term)) return false;
    }
    return true;
  });
}

export type HistorySummary = {
  total: number;
  resolved: number;
  acknowledgedOnly: number;
  critical: number;
  avgHandleMinutes: number | null;
  worstHandleMinutes: number | null;
  lastHandledAt: string | null;
};

export function summarizeHistory(rows: SlaAlertRow[]): HistorySummary {
  const times = rows.map(handleTimeMinutes).filter((n): n is number => n !== null);
  const handled = rows.map(handledAt).filter((s): s is string => !!s).sort();
  return {
    total: rows.length,
    resolved: rows.filter((r) => r.resolved).length,
    acknowledgedOnly: rows.filter((r) => r.acknowledged && !r.resolved).length,
    critical: rows.filter((r) => r.severity === "critical").length,
    avgHandleMinutes: times.length
      ? Math.round((times.reduce((a, b) => a + b, 0) / times.length) * 100) / 100
      : null,
    worstHandleMinutes: times.length ? Math.max(...times) : null,
    lastHandledAt: handled.at(-1) ?? null,
  };
}

export type HistoryExportRow = {
  created_at: string;
  handled_at: string | null;
  state: "acknowledged" | "resolved";
  profile_name: string;
  rollup_kind: string;
  severity: string;
  trigger: string;
  condition: string;
  note: string;
  handle_time_minutes: number | null;
  acknowledged_by: string | null;
  resolved_by: string | null;
  actor_email: string | null;
  origin_ip: string | null;
  user_agent: string | null;
  browser: string;
  timezone: string | null;
  tz_offset: string;
  handled_at_local: string;
  action_source: string;
};

/** Metadados de auditoria do último ato (resolução tem prioridade sobre ack). */
export function auditOf(r: SlaAlertRow): {
  email: string | null;
  ip: string | null;
  userAgent: string | null;
  timezone: string | null;
  tzOffsetMinutes: number | null;
  source: string | null;
} {
  const useResolve = Boolean(r.resolved);
  return {
    email: (useResolve ? r.resolve_actor_email : r.ack_actor_email) ?? r.ack_actor_email ?? null,
    ip: (useResolve ? r.resolve_ip : r.ack_ip) ?? r.ack_ip ?? null,
    userAgent: (useResolve ? r.resolve_user_agent : r.ack_user_agent) ?? r.ack_user_agent ?? null,
    timezone: (useResolve ? r.resolve_timezone : r.ack_timezone) ?? r.ack_timezone ?? null,
    tzOffsetMinutes:
      (useResolve ? r.resolve_tz_offset_minutes : r.ack_tz_offset_minutes) ?? r.ack_tz_offset_minutes ?? null,
    source: (useResolve ? r.resolve_source : r.ack_source) ?? r.ack_source ?? null,
  };
}

export function toHistoryExportRows(rows: SlaAlertRow[]): HistoryExportRow[] {
  return rows.map((r) => ({
    created_at: r.created_at,
    handled_at: handledAt(r),
    state: r.resolved ? "resolved" : "acknowledged",
    profile_name: r.profile_name,
    rollup_kind: r.rollup_kind,
    severity: r.severity,
    trigger: r.trigger,
    condition: r.condition,
    note: historyNote(r),
    handle_time_minutes: handleTimeMinutes(r),
    acknowledged_by: r.acknowledged_by ?? null,
    resolved_by: r.resolved_by ?? null,
    actor_email: auditOf(r).email,
    origin_ip: auditOf(r).ip,
    user_agent: auditOf(r).userAgent,
    browser: shortUserAgent(auditOf(r).userAgent),
    timezone: auditOf(r).timezone,
    tz_offset: offsetLabel(auditOf(r).tzOffsetMinutes),
    handled_at_local: localHandledAt(r),
    action_source: sourceLabel(auditOf(r).source),
  }));
}

/** Nomes de perfil presentes no histórico, para popular o filtro. */
export function profileOptions(rows: SlaAlertRow[]): string[] {
  return [...new Set(onlyHandled(rows).map((r) => r.profile_name))].sort();
}

/** Momento do tratamento formatado no fuso registrado do operador. */
export function localHandledAt(r: SlaAlertRow): string {
  const when = handledAt(r);
  if (!when) return "—";
  const tz = auditOf(r).timezone;
  try {
    return new Intl.DateTimeFormat("pt-BR", {
      dateStyle: "short",
      timeStyle: "medium",
      timeZone: tz ?? "UTC",
      timeZoneName: "short",
    }).format(new Date(when));
  } catch {
    return when;
  }
}
