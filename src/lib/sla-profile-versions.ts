/**
 * MÓDULO INDEPENDENTE — Versionamento de perfis de SLA.
 *
 * Lógica pura para montar snapshots, comparar versões e restaurar um perfil
 * a partir de uma versão anterior. Sem banco, rede ou React.
 */
import type { SlaProfile, SlaProfileInput } from "@/lib/sla-profiles";
import { emptyProfileInput } from "@/lib/sla-profiles";

export type SlaProfileVersion = {
  id: string;
  profile_id: string;
  version: number;
  snapshot: SlaProfileInput;
  change_note: string | null;
  actor_user_id: string | null;
  actor_email: string | null;
  created_at: string;
};

/** Campos versionados de um perfil (o que é comparado e restaurado). */
export const VERSIONED_FIELDS: (keyof SlaProfileInput)[] = [
  "name",
  "rollup_kind",
  "scope_source",
  "scope_campaign",
  "window_days",
  "target_hour_utc",
  "max_delay_hours",
  "max_failure_rate_pct",
  "alerts_enabled",
  "cooldown_minutes",
  "active",
  "notify_channels",
  "notify_email",
  "notify_slack_webhook",
  "notify_webhook_url",
];

export const FIELD_LABELS: Record<string, string> = {
  name: "Nome",
  rollup_kind: "Tipo de rollup",
  scope_source: "Origem",
  scope_campaign: "Campanha",
  window_days: "Janela (dias)",
  target_hour_utc: "Horário-alvo (UTC)",
  max_delay_hours: "Atraso tolerado (h)",
  max_failure_rate_pct: "Taxa de falhas aceitável (%)",
  alerts_enabled: "Gerar alertas",
  cooldown_minutes: "Intervalo entre avisos (min)",
  active: "Perfil ativo",
  notify_channels: "Canais de aviso",
  notify_email: "E-mail de aviso",
  notify_slack_webhook: "Slack",
  notify_webhook_url: "Webhook",
};

/** Extrai o snapshot versionável de um perfil salvo. */
export function buildSnapshot(profile: Partial<SlaProfile> & Partial<SlaProfileInput>): SlaProfileInput {
  const base = emptyProfileInput();
  const out = { ...base } as Record<string, unknown>;
  for (const field of VERSIONED_FIELDS) {
    const value = (profile as Record<string, unknown>)[field];
    if (value !== undefined) out[field] = value;
  }
  // Números vêm do Postgres como string em colunas numeric.
  out.max_delay_hours = Number(out.max_delay_hours);
  out.max_failure_rate_pct = Number(out.max_failure_rate_pct);
  out.notify_channels = Array.isArray(out.notify_channels) ? out.notify_channels : ["internal"];
  return out as SlaProfileInput;
}

export type FieldDiff = { field: string; label: string; from: string; to: string };

function display(v: unknown): string {
  if (v === null || v === undefined || v === "") return "—";
  if (Array.isArray(v)) return v.length ? v.join(", ") : "—";
  if (typeof v === "boolean") return v ? "sim" : "não";
  return String(v);
}

/** Diferenças campo a campo entre dois snapshots. */
export function diffSnapshots(from: SlaProfileInput, to: SlaProfileInput): FieldDiff[] {
  const diffs: FieldDiff[] = [];
  for (const field of VERSIONED_FIELDS) {
    const a = display((from as Record<string, unknown>)[field]);
    const b = display((to as Record<string, unknown>)[field]);
    if (a !== b) diffs.push({ field: String(field), label: FIELD_LABELS[String(field)] ?? String(field), from: a, to: b });
  }
  return diffs;
}

export function hasChanges(from: SlaProfileInput, to: SlaProfileInput): boolean {
  return diffSnapshots(from, to).length > 0;
}

export function versionLabel(v: Pick<SlaProfileVersion, "version" | "created_at" | "actor_email">): string {
  const who = v.actor_email ? ` · ${v.actor_email}` : "";
  return `v${v.version} — ${new Date(v.created_at).toLocaleString("pt-BR")}${who}`;
}

/** Próximo número de versão a partir do histórico existente. */
export function nextVersion(versions: Pick<SlaProfileVersion, "version">[]): number {
  return versions.reduce((max, v) => Math.max(max, v.version), 0) + 1;
}

/** Resumo do que será aplicado ao voltar para uma versão. */
export function describeRollback(current: SlaProfileInput, target: SlaProfileVersion): string {
  const diffs = diffSnapshots(current, target.snapshot);
  if (diffs.length === 0) return `A versão v${target.version} é igual à configuração atual.`;
  return `Voltar para v${target.version} altera ${diffs.length} campo(s): ${diffs.map((d) => d.label).join(", ")}.`;
}
