/**
 * MÓDULO INDEPENDENTE — Simulador de SLA (lógica pura).
 *
 * Dado um perfil (existente ou em edição) e as execuções de rollup de uma
 * janela escolhida, calcula quais alertas seriam gerados e por quê — sem
 * gravar nada e sem alterar o perfil.
 */
import { buildSlaDays, summarizeSla, type SlaRunLike, type SlaSettings } from "@/lib/rollup-sla";
import { evaluateSlaAlert, type SlaAlertDraft } from "@/lib/sla-alerts";
import type { SlaProfile } from "@/lib/sla-profiles";

export type SimulationWindow = {
  /** YYYY-MM-DD (UTC), inclusivo. */
  from: string;
  to: string;
};

export function defaultWindow(now: Date = new Date(), days = 14): SimulationWindow {
  const to = new Date(now.getTime());
  const from = new Date(now.getTime() - (days - 1) * 86_400_000);
  return { from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10) };
}

export function validateWindow(w: SimulationWindow): string | null {
  const f = Date.parse(`${w.from}T00:00:00.000Z`);
  const t = Date.parse(`${w.to}T23:59:59.999Z`);
  if (!Number.isFinite(f) || !Number.isFinite(t)) return "Informe datas válidas (AAAA-MM-DD).";
  if (f > t) return "A data inicial deve ser anterior ou igual à data final.";
  if (t - f > 180 * 86_400_000) return "A janela de simulação deve ter no máximo 180 dias.";
  return null;
}

/** Filtra as execuções pela janela e pelo escopo (origem) do perfil. */
export function scopeRuns(runs: SlaRunLike[], profile: Pick<SlaProfile, "scope_source">, w: SimulationWindow): SlaRunLike[] {
  const f = Date.parse(`${w.from}T00:00:00.000Z`);
  const t = Date.parse(`${w.to}T23:59:59.999Z`);
  return runs.filter((r) => {
    const ts = Date.parse(r.started_at);
    if (!Number.isFinite(ts) || ts < f || ts > t) return false;
    if (profile.scope_source && r.source !== profile.scope_source) return false;
    return true;
  });
}

export type SimulatedProfileResult = {
  profileId: string;
  profileName: string;
  rollupKind: string;
  active: boolean;
  alertsEnabled: boolean;
  runs: number;
  avgDelayHours: number | null;
  failureRatePct: number;
  slaCompliancePct: number;
  thresholdDelayHours: number;
  thresholdFailureRatePct: number;
  wouldAlert: boolean;
  /** Motivo do resultado — sempre preenchido, inclusive quando não alerta. */
  reason: string;
  draft: SlaAlertDraft | null;
};

export type SimulationResult = {
  window: SimulationWindow;
  totalRuns: number;
  profiles: SimulatedProfileResult[];
  wouldAlertCount: number;
  criticalCount: number;
};

function settingsOf(p: SlaProfile): SlaSettings {
  return {
    targetHourUtc: p.target_hour_utc,
    maxDelayHours: p.max_delay_hours,
    maxFailureRatePct: p.max_failure_rate_pct,
  };
}

export function simulateProfile(
  profile: SlaProfile,
  runs: SlaRunLike[],
  w: SimulationWindow,
): SimulatedProfileResult {
  const scoped = scopeRuns(runs, profile, w);
  const settings = settingsOf(profile);
  const summary = summarizeSla(buildSlaDays(scoped, settings), scoped, settings);
  const draft = evaluateSlaAlert(profile, {
    avgDelayHours: summary.avgDelayHours,
    failureRatePct: summary.failureRatePct,
    totalRuns: summary.totalRuns,
  });

  let reason: string;
  if (!profile.active) reason = "Perfil inativo — nenhum alerta seria gerado.";
  else if (!profile.alerts_enabled) reason = "Alertas desligados neste perfil.";
  else if (scoped.length === 0) reason = "Nenhuma execução encontrada na janela e escopo escolhidos.";
  else if (draft) reason = draft.condition;
  else
    reason = `Dentro dos limites: atraso médio ${summary.avgDelayHours ?? 0}h (limite ${profile.max_delay_hours}h) e falhas ${summary.failureRatePct}% (limite ${profile.max_failure_rate_pct}%).`;

  return {
    profileId: profile.id,
    profileName: profile.name,
    rollupKind: profile.rollup_kind,
    active: profile.active,
    alertsEnabled: profile.alerts_enabled,
    runs: scoped.length,
    avgDelayHours: summary.avgDelayHours,
    failureRatePct: summary.failureRatePct,
    slaCompliancePct: summary.slaCompliancePct,
    thresholdDelayHours: profile.max_delay_hours,
    thresholdFailureRatePct: profile.max_failure_rate_pct,
    wouldAlert: draft !== null,
    reason,
    draft,
  };
}

export function simulateProfiles(
  profiles: SlaProfile[],
  runs: SlaRunLike[],
  w: SimulationWindow,
): SimulationResult {
  const results = profiles.map((p) => simulateProfile(p, runs, w));
  return {
    window: w,
    totalRuns: runs.length,
    profiles: results,
    wouldAlertCount: results.filter((r) => r.wouldAlert).length,
    criticalCount: results.filter((r) => r.draft?.severity === "critical").length,
  };
}

export function simulationToCsv(result: SimulationResult): string {
  const head = [
    "profile_name",
    "rollup_kind",
    "runs",
    "avg_delay_hours",
    "threshold_delay_hours",
    "failure_rate_pct",
    "threshold_failure_rate_pct",
    "sla_compliance_pct",
    "would_alert",
    "severity",
    "reason",
  ];
  const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const lines = result.profiles.map((p) =>
    [
      p.profileName,
      p.rollupKind,
      p.runs,
      p.avgDelayHours,
      p.thresholdDelayHours,
      p.failureRatePct,
      p.thresholdFailureRatePct,
      p.slaCompliancePct,
      p.wouldAlert,
      p.draft?.severity ?? "",
      p.reason,
    ]
      .map(esc)
      .join(","),
  );
  return [head.join(","), ...lines].join("\n");
}
