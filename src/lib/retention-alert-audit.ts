/**
 * MÓDULO INDEPENDENTE — Trilha de auditoria dos alertas de retenção (lógica pura).
 *
 * Registra e apresenta *quem fez o quê* em /admin/retention-alerts:
 *  - simulou alerta (prévia ou envio simulado);
 *  - reenviou ("tentar agora") ou cancelou retentativas;
 *  - baixou/reenviou exports por correlation id.
 *
 * Sem dependências de banco, rede ou React.
 */

export const RETENTION_AUDIT_ACTIONS = [
  "alert_simulation_preview",
  "alert_simulation_send",
  "retry_now",
  "retry_cancel",
  "retry_process",
  "export_download",
  "export_created",
  "alert_test_send",
  "settings_saved",
] as const;

export type RetentionAuditAction = (typeof RETENTION_AUDIT_ACTIONS)[number];

export type RetentionAuditRow = {
  id: string;
  actor_id: string;
  actor_email: string | null;
  action: string;
  correlation_id: string | null;
  channel: string | null;
  target_ids: string[] | null;
  details: string | null;
  created_at: string;
};

const LABELS: Record<RetentionAuditAction, string> = {
  alert_simulation_preview: "Simulação (prévia)",
  alert_simulation_send: "Simulação (envio)",
  retry_now: "Reenvio imediato",
  retry_cancel: "Retentativa cancelada",
  retry_process: "Fila processada",
  export_download: "Export baixado",
  export_created: "Export criado",
  alert_test_send: "Alerta de teste",
  settings_saved: "Configuração salva",
};

export function auditActionLabel(action: string): string {
  return LABELS[action as RetentionAuditAction] ?? action;
}

export type AuditActionTone = "default" | "secondary" | "destructive" | "outline";

export function auditActionTone(action: string): AuditActionTone {
  if (action === "retry_cancel") return "destructive";
  if (action === "retry_now" || action === "retry_process") return "default";
  if (action === "export_download" || action === "export_created") return "outline";
  return "secondary";
}

/** Agrupa a trilha por ação para o resumo do cabeçalho. */
export function summarizeAudit(rows: RetentionAuditRow[] | null | undefined): {
  total: number;
  byAction: Array<{ action: string; label: string; count: number }>;
  actors: number;
  correlations: number;
  lastAt: string | null;
} {
  const list = rows ?? [];
  const counts = new Map<string, number>();
  const actors = new Set<string>();
  const corrs = new Set<string>();
  let lastAt: string | null = null;

  for (const r of list) {
    counts.set(r.action, (counts.get(r.action) ?? 0) + 1);
    if (r.actor_id) actors.add(r.actor_id);
    if (r.correlation_id) corrs.add(r.correlation_id);
    if (!lastAt || Date.parse(r.created_at) > Date.parse(lastAt)) lastAt = r.created_at;
  }

  return {
    total: list.length,
    byAction: [...counts.entries()]
      .map(([action, count]) => ({ action, label: auditActionLabel(action), count }))
      .sort((a, b) => b.count - a.count),
    actors: actors.size,
    correlations: corrs.size,
    lastAt,
  };
}

/** Achata a linha para busca/ordenação/export (uma coluna por campo visível). */
export type FlatAuditRow = {
  id: string;
  quando: string;
  acao: string;
  autor: string;
  correlation_id: string;
  canal: string;
  alvos: string;
  detalhes: string;
  [key: string]: string;
};

export function flattenAudit(rows: RetentionAuditRow[] | null | undefined): FlatAuditRow[] {
  return (rows ?? []).map((r) => ({
    id: r.id,
    quando: r.created_at,
    acao: auditActionLabel(r.action),
    acao_raw: r.action,
    autor: r.actor_email ?? r.actor_id,
    correlation_id: r.correlation_id ?? "",
    canal: r.channel ?? "",
    alvos: (r.target_ids ?? []).join(" "),
    detalhes: r.details ?? "",
  }));
}

export const AUDIT_CSV_COLUMNS: Array<{ key: keyof FlatAuditRow & string; header: string }> = [
  { key: "quando", header: "quando" },
  { key: "acao", header: "acao" },
  { key: "autor", header: "autor" },
  { key: "correlation_id", header: "correlation_id" },
  { key: "canal", header: "canal" },
  { key: "alvos", header: "alvos" },
  { key: "detalhes", header: "detalhes" },
];

export function auditFilename(ext: "csv" | "json", now: Date = new Date()): string {
  const stamp = now.toISOString().slice(0, 19).replace(/[:T]/g, "-");
  return `retention-alert-audit-${stamp}.${ext}`;
}
