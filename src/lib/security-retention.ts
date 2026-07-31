/**
 * MÓDULO INDEPENDENTE — Retenção e expiração configurável da trilha de
 * auditoria de segurança, das entregas de notificação e dos exports.
 * Puro: sem I/O. A execução usa estes cortes para apagar registros antigos.
 */
export type SecurityRetentionConfig = {
  enabled: boolean;
  /** Dias de retenção de `admin_sensitive_audit` (ações de segurança). */
  auditDays: number;
  /** Dias de retenção de `security_notify_deliveries`. */
  deliveriesDays: number;
  /** Dias de retenção de `export_audit_log`. */
  exportsDays: number;
  /** Dias até um scan antigo em `security_scan_runs` expirar. */
  scanRunsDays: number;
};

export const DEFAULT_SECURITY_RETENTION: SecurityRetentionConfig = {
  enabled: true,
  auditDays: 180,
  deliveriesDays: 60,
  exportsDays: 90,
  scanRunsDays: 365,
};

export const RETENTION_LIMITS = { min: 7, max: 3650 } as const;

function clampDays(value: unknown, fallback: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(Math.floor(n), RETENTION_LIMITS.min), RETENTION_LIMITS.max);
}

export function normalizeRetention(raw: Partial<SecurityRetentionConfig> | null | undefined): SecurityRetentionConfig {
  return {
    enabled: raw?.enabled !== false,
    auditDays: clampDays(raw?.auditDays, DEFAULT_SECURITY_RETENTION.auditDays),
    deliveriesDays: clampDays(raw?.deliveriesDays, DEFAULT_SECURITY_RETENTION.deliveriesDays),
    exportsDays: clampDays(raw?.exportsDays, DEFAULT_SECURITY_RETENTION.exportsDays),
    scanRunsDays: clampDays(raw?.scanRunsDays, DEFAULT_SECURITY_RETENTION.scanRunsDays),
  };
}

export type RetentionCutoffs = {
  audit: string;
  deliveries: string;
  exports: string;
  scanRuns: string;
};

export function retentionCutoffs(cfg: SecurityRetentionConfig, now: Date = new Date()): RetentionCutoffs {
  const at = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString();
  return {
    audit: at(cfg.auditDays),
    deliveries: at(cfg.deliveriesDays),
    exports: at(cfg.exportsDays),
    scanRuns: at(cfg.scanRunsDays),
  };
}

export type PurgeResult = {
  audit: number;
  deliveries: number;
  exports: number;
  scanRuns: number;
};

export function summarizePurge(result: PurgeResult, cfg: SecurityRetentionConfig): string {
  if (!cfg.enabled) return "Retenção desabilitada — nenhum registro expirado.";
  return (
    `Expurgados ${result.audit} registro(s) de auditoria (>${cfg.auditDays}d), ` +
    `${result.deliveries} entrega(s) (>${cfg.deliveriesDays}d), ` +
    `${result.exports} export(s) (>${cfg.exportsDays}d) e ` +
    `${result.scanRuns} execução(ões) de scan (>${cfg.scanRunsDays}d).`
  );
}
