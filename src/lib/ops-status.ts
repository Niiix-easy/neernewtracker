/**
 * MÓDULO INDEPENDENTE — Status operacional único.
 * Agrega SLA, falhas, próximas tentativas e jobs pendentes em um só resumo.
 * Lógica pura, alimentada pelas server functions do módulo.
 */

export type OpsStatusInput = {
  sla: {
    slaCompliancePct: number;
    avgDelayHours: number | null;
    failureRatePct: number;
    totalRuns: number;
    lastSuccessAt: string | null;
    status: "ok" | "attention" | "critical" | "unknown";
  } | null;
  openAlerts: number;
  criticalAlerts: number;
  pendingJobs: number;
  blockedJobs: number;
  nextRetryAt: string | null;
  failedNotifications: number;
  lastFixAt: string | null;
};

export type OpsHealth = "ok" | "attention" | "critical" | "unknown";

export type OpsIndicator = {
  id: string;
  label: string;
  value: string;
  hint: string;
  health: OpsHealth;
  href: string;
};

export function healthLabel(h: OpsHealth): string {
  switch (h) {
    case "ok":
      return "Saudável";
    case "attention":
      return "Atenção";
    case "critical":
      return "Crítico";
    default:
      return "Sem dados";
  }
}

export function formatRelative(iso: string | null, now: Date = new Date()): string {
  if (!iso) return "—";
  const diff = Date.parse(iso) - now.getTime();
  const abs = Math.abs(diff);
  const mins = Math.round(abs / 60_000);
  const unit = mins < 60 ? `${mins} min` : mins < 1440 ? `${Math.round(mins / 60)} h` : `${Math.round(mins / 1440)} d`;
  return diff >= 0 ? `em ${unit}` : `há ${unit}`;
}

/** Constrói os indicadores agregados com links diretos para os detalhes. */
export function buildOpsIndicators(input: OpsStatusInput): OpsIndicator[] {
  const sla = input.sla;

  const slaHealth: OpsHealth = !sla || sla.totalRuns === 0 ? "unknown" : sla.status;
  const alertHealth: OpsHealth = input.criticalAlerts > 0 ? "critical" : input.openAlerts > 0 ? "attention" : "ok";
  const jobsHealth: OpsHealth = input.blockedJobs > 0 ? "critical" : input.pendingJobs > 0 ? "attention" : "ok";
  const notifyHealth: OpsHealth = input.failedNotifications > 3 ? "critical" : input.failedNotifications > 0 ? "attention" : "ok";

  return [
    {
      id: "sla",
      label: "Cumprimento de SLA",
      value: sla ? `${sla.slaCompliancePct}%` : "—",
      hint: sla?.avgDelayHours != null ? `Atraso médio de ${sla.avgDelayHours}h` : "Sem execuções na janela",
      health: slaHealth,
      href: "/admin/rollup-sla",
    },
    {
      id: "failures",
      label: "Taxa de falhas",
      value: sla ? `${sla.failureRatePct}%` : "—",
      hint: sla ? `${sla.totalRuns} execução(ões) na janela` : "Sem dados",
      health: !sla ? "unknown" : sla.failureRatePct > 20 ? "critical" : sla.failureRatePct > 0 ? "attention" : "ok",
      href: "/admin/rollup-health",
    },
    {
      id: "alerts",
      label: "Alertas de SLA abertos",
      value: String(input.openAlerts),
      hint: input.criticalAlerts > 0 ? `${input.criticalAlerts} crítico(s)` : "Nenhum alerta crítico",
      health: alertHealth,
      href: "/admin/sla-alerts",
    },
    {
      id: "jobs",
      label: "Jobs pendentes",
      value: String(input.pendingJobs),
      hint: input.blockedJobs > 0 ? `${input.blockedJobs} bloqueado(s) por limite` : "Nenhum job bloqueado",
      health: jobsHealth,
      href: "/admin/retry-log",
    },
    {
      id: "next-retry",
      label: "Próxima tentativa",
      value: formatRelative(input.nextRetryAt),
      hint: input.nextRetryAt ? new Date(input.nextRetryAt).toLocaleString("pt-BR") : "Nada reagendado",
      health: input.nextRetryAt ? "attention" : "ok",
      href: "/admin/rollup-retries",
    },
    {
      id: "notifications",
      label: "Envios com falha",
      value: String(input.failedNotifications),
      hint: "Slack, webhook e avisos internos",
      health: notifyHealth,
      href: "/admin/rollup-notify-log",
    },
  ];
}

/** Pior estado entre todos os indicadores. */
export function overallOpsHealth(indicators: OpsIndicator[]): OpsHealth {
  if (indicators.some((i) => i.health === "critical")) return "critical";
  if (indicators.some((i) => i.health === "attention")) return "attention";
  if (indicators.every((i) => i.health === "unknown")) return "unknown";
  return "ok";
}

export function opsHeadline(health: OpsHealth, input: OpsStatusInput): string {
  switch (health) {
    case "critical":
      return input.criticalAlerts > 0
        ? `${input.criticalAlerts} alerta(s) crítico(s) de SLA aguardando ação.`
        : "Há indicadores fora do limite configurado.";
    case "attention":
      return "Operação funcionando, mas com pontos que merecem acompanhamento.";
    case "unknown":
      return "Ainda não há execuções suficientes para avaliar a operação.";
    default:
      return "Todos os indicadores estão dentro dos limites configurados.";
  }
}
