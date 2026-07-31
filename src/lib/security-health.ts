/**
 * MÓDULO INDEPENDENTE — Saúde dos módulos de segurança (scan + entregas de
 * notificação). Puro: recebe linhas já lidas do banco e devolve o status.
 */

export type ScanHealthInput = {
  lastRunAt?: string | null;
  lastRunStatus?: string | null;
  remainingFindings?: number | null;
  scheduleEnabled?: boolean | null;
  expectedIntervalHours?: number | null;
};

export type DeliveryHealthInput = {
  total: number;
  sent: number;
  failed: number;
  pending: number;
  exhausted: number;
  lastDeliveryAt?: string | null;
};

export type HealthStatus = "ok" | "degraded" | "down";

export type ModuleHealth = {
  module: "security_scan" | "security_delivery";
  status: HealthStatus;
  detail: string;
  metrics: Record<string, unknown>;
};

const hoursSince = (iso: string | null | undefined, now: number): number | null => {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  return (now - t) / 3_600_000;
};

export function scanHealth(input: ScanHealthInput, now = Date.now()): ModuleHealth {
  const age = hoursSince(input.lastRunAt, now);
  const limit = input.expectedIntervalHours ?? 24;
  let status: HealthStatus = "ok";
  let detail = "Scans em dia.";

  if (age == null) {
    status = "down";
    detail = "Nenhuma execução de scan registrada.";
  } else if ((input.lastRunStatus ?? "").toLowerCase() === "error") {
    status = "down";
    detail = "Última execução do scan terminou com erro.";
  } else if (age > limit * 2) {
    status = "down";
    detail = `Último scan há ${age.toFixed(1)}h (limite ${limit}h).`;
  } else if (age > limit) {
    status = "degraded";
    detail = `Scan atrasado: ${age.toFixed(1)}h desde a última execução.`;
  } else if (input.scheduleEnabled === false) {
    status = "degraded";
    detail = "Agendamento de scan desativado.";
  }

  return {
    module: "security_scan",
    status,
    detail,
    metrics: {
      last_run_at: input.lastRunAt ?? null,
      last_run_status: input.lastRunStatus ?? null,
      hours_since_last_run: age == null ? null : Math.round(age * 10) / 10,
      remaining_findings: input.remainingFindings ?? null,
      schedule_enabled: input.scheduleEnabled ?? null,
      expected_interval_hours: limit,
    },
  };
}

export function deliveryHealth(input: DeliveryHealthInput, now = Date.now()): ModuleHealth {
  const failRate = input.total > 0 ? input.failed / input.total : 0;
  let status: HealthStatus = "ok";
  let detail = "Entregas de notificação saudáveis.";

  if (input.exhausted > 0) {
    status = "down";
    detail = `${input.exhausted} entrega(s) em dead-letter após esgotar as tentativas.`;
  } else if (failRate >= 0.5) {
    status = "down";
    detail = `Taxa de falha de ${(failRate * 100).toFixed(1)}% nas entregas recentes.`;
  } else if (failRate > 0.1 || input.pending > 0) {
    status = "degraded";
    detail = `Falhas parciais: ${input.failed} falha(s), ${input.pending} pendente(s).`;
  } else if (input.total === 0) {
    status = "ok";
    detail = "Sem entregas na janela analisada.";
  }

  return {
    module: "security_delivery",
    status,
    detail,
    metrics: {
      total: input.total,
      sent: input.sent,
      failed: input.failed,
      pending: input.pending,
      exhausted: input.exhausted,
      failure_pct: Math.round(failRate * 1000) / 10,
      last_delivery_at: input.lastDeliveryAt ?? null,
      hours_since_last_delivery: (() => {
        const h = hoursSince(input.lastDeliveryAt, now);
        return h == null ? null : Math.round(h * 10) / 10;
      })(),
    },
  };
}

export function overallStatus(modules: ModuleHealth[]): HealthStatus {
  if (modules.some((m) => m.status === "down")) return "down";
  if (modules.some((m) => m.status === "degraded")) return "degraded";
  return "ok";
}

export function httpStatusFor(status: HealthStatus): number {
  return status === "down" ? 503 : 200;
}

export function buildHealthPayload(modules: ModuleHealth[], correlationId: string) {
  const status = overallStatus(modules);
  return {
    status,
    checked_at: new Date().toISOString(),
    correlation_id: correlationId,
    modules,
  };
}
