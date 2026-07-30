/**
 * MÓDULO INDEPENDENTE — Avaliação de alertas de SLA.
 *
 * Compara o resumo de SLA com os limites de um perfil e decide se um alerta
 * deve ser aberto, registrando a condição exata que disparou. Lógica pura.
 */
import type { SlaProfile } from "@/lib/sla-profiles";

export type SlaAlertRow = {
  id: string;
  profile_id: string | null;
  profile_name: string;
  rollup_kind: string;
  trigger: string;
  condition: string;
  severity: string;
  observed_delay_hours: number | null;
  observed_failure_rate_pct: number | null;
  threshold_delay_hours: number | null;
  threshold_failure_rate_pct: number | null;
  window_days: number | null;
  scope_source: string | null;
  scope_campaign: string | null;
  acknowledged: boolean;
  acknowledged_at: string | null;
  acknowledged_by?: string | null;
  ack_note: string | null;
  resolved: boolean;
  resolved_at: string | null;
  resolved_by?: string | null;
  resolution_note: string | null;
  created_at: string;
  /* Rastreio de auditoria das ações (preenchido a partir da requisição). */
  ack_actor_email?: string | null;
  ack_ip?: string | null;
  ack_user_agent?: string | null;
  ack_timezone?: string | null;
  ack_tz_offset_minutes?: number | null;
  ack_source?: string | null;
  resolve_actor_email?: string | null;
  resolve_ip?: string | null;
  resolve_user_agent?: string | null;
  resolve_timezone?: string | null;
  resolve_tz_offset_minutes?: number | null;
  resolve_source?: string | null;
};

/** Estado do ciclo de vida do alerta. */
export function alertLifecycle(r: Pick<SlaAlertRow, "acknowledged" | "resolved">): "open" | "acknowledged" | "resolved" {
  if (r.resolved) return "resolved";
  if (r.acknowledged) return "acknowledged";
  return "open";
}

export function lifecycleLabel(state: "open" | "acknowledged" | "resolved"): string {
  return state === "resolved" ? "Resolvido" : state === "acknowledged" ? "Reconhecido" : "Em aberto";
}

/** A observação é obrigatória ao resolver e opcional ao reconhecer. */
export function validateAlertNote(note: string, action: "ack" | "resolve"): string | null {
  const t = note.trim();
  if (action === "resolve" && t.length < 5) return "Descreva em pelo menos 5 caracteres o motivo da correção.";
  if (t.length > 500) return "A observação deve ter no máximo 500 caracteres.";
  return null;
}

export type SlaObservation = {
  avgDelayHours: number | null;
  failureRatePct: number;
  totalRuns: number;
};

export type SlaAlertDraft = {
  profile_id: string;
  profile_name: string;
  rollup_kind: string;
  trigger: "delay" | "failure_rate" | "both";
  condition: string;
  severity: "warning" | "critical";
  observed_delay_hours: number | null;
  observed_failure_rate_pct: number;
  threshold_delay_hours: number;
  threshold_failure_rate_pct: number;
  window_days: number;
  scope_source: string | null;
  scope_campaign: string | null;
};

/**
 * Avalia um perfil contra a observação atual.
 * Retorna `null` quando não há violação ou quando o perfil está desligado.
 */
export function evaluateSlaAlert(profile: SlaProfile, obs: SlaObservation): SlaAlertDraft | null {
  if (!profile.active || !profile.alerts_enabled) return null;
  if (obs.totalRuns === 0) return null;

  const delayBreach = obs.avgDelayHours !== null && obs.avgDelayHours > profile.max_delay_hours;
  const failureBreach = obs.failureRatePct > profile.max_failure_rate_pct;
  if (!delayBreach && !failureBreach) return null;

  const parts: string[] = [];
  if (delayBreach) parts.push(`atraso médio ${obs.avgDelayHours}h acima do limite de ${profile.max_delay_hours}h`);
  if (failureBreach)
    parts.push(`taxa de falhas ${obs.failureRatePct}% acima do limite de ${profile.max_failure_rate_pct}%`);

  const trigger: SlaAlertDraft["trigger"] = delayBreach && failureBreach ? "both" : delayBreach ? "delay" : "failure_rate";

  // Crítico quando ultrapassa o dobro do limite ou quando as duas condições estouram juntas.
  const doubleDelay = delayBreach && (obs.avgDelayHours ?? 0) >= profile.max_delay_hours * 2;
  const doubleFailure = failureBreach && obs.failureRatePct >= profile.max_failure_rate_pct * 2;
  const severity: SlaAlertDraft["severity"] = trigger === "both" || doubleDelay || doubleFailure ? "critical" : "warning";

  return {
    profile_id: profile.id,
    profile_name: profile.name,
    rollup_kind: profile.rollup_kind,
    trigger,
    condition: `Janela de ${profile.window_days} dia(s): ${parts.join(" e ")}.`,
    severity,
    observed_delay_hours: obs.avgDelayHours,
    observed_failure_rate_pct: obs.failureRatePct,
    threshold_delay_hours: profile.max_delay_hours,
    threshold_failure_rate_pct: profile.max_failure_rate_pct,
    window_days: profile.window_days,
    scope_source: profile.scope_source,
    scope_campaign: profile.scope_campaign,
  };
}

/** Respeita o intervalo mínimo entre avisos do mesmo perfil. */
export function isWithinCooldown(
  profile: SlaProfile,
  lastAlertAt: string | null,
  now: Date = new Date(),
): boolean {
  if (!lastAlertAt || profile.cooldown_minutes <= 0) return false;
  return now.getTime() - Date.parse(lastAlertAt) < profile.cooldown_minutes * 60_000;
}

export function triggerLabel(trigger: string): string {
  switch (trigger) {
    case "delay":
      return "Atraso médio";
    case "failure_rate":
      return "Taxa de falhas";
    case "both":
      return "Atraso e falhas";
    default:
      return trigger;
  }
}

export type SlaAlertsSummary = {
  total: number;
  open: number;
  critical: number;
  acknowledged: number;
  lastAt: string | null;
};

export function summarizeSlaAlerts(rows: SlaAlertRow[]): SlaAlertsSummary {
  const open = rows.filter((r) => !r.acknowledged);
  return {
    total: rows.length,
    open: open.length,
    critical: open.filter((r) => r.severity === "critical").length,
    acknowledged: rows.length - open.length,
    lastAt: rows.length ? rows.map((r) => r.created_at).sort().at(-1)! : null,
  };
}

export function slaAlertsToCsv(rows: SlaAlertRow[]): string {
  const head = [
    "created_at",
    "profile_name",
    "rollup_kind",
    "trigger",
    "severity",
    "condition",
    "observed_delay_hours",
    "threshold_delay_hours",
    "observed_failure_rate_pct",
    "threshold_failure_rate_pct",
    "acknowledged",
  ];
  const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const lines = rows.map((r) =>
    [
      r.created_at,
      r.profile_name,
      r.rollup_kind,
      r.trigger,
      r.severity,
      r.condition,
      r.observed_delay_hours,
      r.threshold_delay_hours,
      r.observed_failure_rate_pct,
      r.threshold_failure_rate_pct,
      r.acknowledged,
    ]
      .map(esc)
      .join(","),
  );
  return [head.join(","), ...lines].join("\n");
}
