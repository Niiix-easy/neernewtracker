/**
 * MÓDULO INDEPENDENTE — Simulação de disparo de alerta do retention-cleanup.
 *
 * Lógica pura (sem banco/rede/React): monta uma execução sintética (ou usa uma
 * real), aplica a política vigente e devolve a prévia do que aconteceria —
 * severidade, canais que receberiam, motivo de supressão e a mensagem final.
 * Usado pelo botão "Simular alerta" em /admin/retention-alerts para validar
 * thresholds e canais sem esperar uma falha real.
 */
import {
  buildRetentionAlertMessage,
  decideRetentionDispatch,
  groupKeyForRun,
  type RetentionAlertMessage,
  type RetentionAlertSettings,
  type RetentionSeverity,
} from "@/lib/retention-alert-policy";
import type { RetentionRunRow } from "@/lib/retention-metrics";

export type SimulatedStatus = "error" | "partial" | "success" | "skipped";

export type SimulationInput = {
  settings: RetentionAlertSettings;
  status: SimulatedStatus;
  /** Falhas do mesmo grupo já observadas na janela (inclui a simulada). */
  occurrences: number;
  /** Último envio real do grupo — permite ver o efeito do cooldown. */
  lastSentAt?: string | null;
  failedTables?: string[];
  durationMs?: number;
  correlationId?: string;
  now?: Date;
};

export type SimulatedChannel = {
  channel: "slack" | "email" | "internal";
  target: string;
  wouldSend: boolean;
};

export type SimulationResult = {
  wouldSend: boolean;
  reason: string | null;
  severity: RetentionSeverity;
  occurrences: number;
  groupKey: string;
  channels: SimulatedChannel[];
  message: RetentionAlertMessage;
  run: RetentionRunRow;
  /** Explicação em pt-BR do porquê o alerta sairia (ou não). */
  explanation: string;
};

const REASON_LABEL: Record<string, string> = {
  healthy: "A execução simulada terminou saudável — nenhum alerta é gerado.",
  disabled: "Alertas estão desligados nas configurações.",
  no_channel: "Nenhum canal configurado (Slack, e-mail ou notificação interna).",
  severity: "Severidade simulada abaixo da severidade mínima configurada.",
  threshold: "Número de falhas na janela ainda não atingiu o limiar configurado.",
  throttled: "Bloqueado pelo intervalo mínimo entre envios (cooldown).",
};

/** Monta uma execução sintética coerente com o status escolhido. */
export function buildSimulatedRun(input: SimulationInput): RetentionRunRow {
  const now = input.now ?? new Date();
  const iso = now.toISOString();
  const failed = input.status === "success" || input.status === "skipped" ? [] : input.failedTables ?? ["export_audit_log"];
  const correlationId = input.correlationId?.trim() || `ret-sim-${now.getTime().toString(36)}`;
  return {
    id: "00000000-0000-0000-0000-000000000000",
    correlation_id: correlationId,
    source: "manual",
    status: input.status,
    started_at: iso,
    finished_at: iso,
    duration_ms: Math.max(0, Math.trunc(input.durationMs ?? 1200)),
    deleted_total: 0,
    tables_ok: failed.length ? 1 : 2,
    tables_failed: failed.length,
    metrics: {
      simulated: true,
      tables: failed.map((table) => ({ table, deleted: 0, ok: false })),
    },
    error: failed.length ? `Simulação: falha em ${failed.join(", ")}` : null,
    actor_id: null,
    created_at: iso,
  } as unknown as RetentionRunRow;
}

/** Canais que receberiam o alerta, conforme as configurações atuais. */
export function plannedChannels(
  settings: RetentionAlertSettings,
  wouldSend: boolean,
): SimulatedChannel[] {
  const out: SimulatedChannel[] = [];
  if (settings.slack_webhook_url) {
    out.push({ channel: "slack", target: "webhook configurado", wouldSend });
  }
  if (settings.email_to) {
    out.push({ channel: "email", target: settings.email_to, wouldSend });
  } else if (settings.internal_enabled) {
    out.push({ channel: "internal", target: "fila interna (admins)", wouldSend });
  }
  return out;
}

/** Prévia completa: decisão + canais + mensagem, sem qualquer efeito colateral. */
export function simulateRetentionAlert(input: SimulationInput): SimulationResult {
  const now = input.now ?? new Date();
  const run = buildSimulatedRun({ ...input, now });
  const occurrences = Math.max(1, Math.trunc(input.occurrences || 1));
  const groupKey = groupKeyForRun(run, input.settings, now);
  const decision = decideRetentionDispatch({
    row: run,
    settings: input.settings,
    occurrences,
    lastSentAt: input.lastSentAt ?? null,
    now,
  });
  const message = buildRetentionAlertMessage(run, decision.severity, occurrences, input.settings);
  const reason = decision.send ? null : decision.reason;
  const channels = plannedChannels(input.settings, decision.send);

  const explanation = decision.send
    ? `Alerta seria enviado com severidade "${decision.severity}" para ${
        channels.length ? channels.map((c) => c.channel).join(", ") : "nenhum canal"
      }.`
    : REASON_LABEL[reason ?? ""] ?? "Alerta não seria enviado.";

  return {
    wouldSend: decision.send,
    reason,
    severity: decision.severity,
    occurrences,
    groupKey,
    channels,
    message,
    run,
    explanation,
  };
}

/**
 * Varre valores de `occurrences` de 1..max e devolve a primeira quantidade de
 * falhas que dispararia o alerta — ajuda a calibrar o limiar.
 */
export function firstTriggeringOccurrence(
  settings: RetentionAlertSettings,
  status: SimulatedStatus = "error",
  max = 20,
): number | null {
  for (let i = 1; i <= Math.max(1, max); i++) {
    const res = simulateRetentionAlert({ settings, status, occurrences: i, lastSentAt: null });
    if (res.wouldSend) return i;
  }
  return null;
}
