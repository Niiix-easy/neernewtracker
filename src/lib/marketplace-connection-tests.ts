/**
 * MÓDULO INDEPENDENTE — Histórico dos testes de conexão de marketplace.
 *
 * Lógica pura: sanitiza o relatório antes de persistir (nunca guarda
 * credenciais nem fragmentos de token) e formata a exibição do histórico.
 * Sem banco, rede ou React.
 */
import type { AmazonTestReport } from "@/lib/amazon-connection-test";

export type StoredCheck = {
  id: string;
  label: string;
  status: string;
  detail: string;
  duration_ms: number | null;
};

export type ConnectionTestRow = {
  id: string;
  connection_id: string;
  platform: string;
  account_label: string | null;
  ok: boolean;
  summary: string;
  checks: StoredCheck[];
  duration_ms: number;
  started_at: string;
  finished_at: string;
  created_at: string;
};

/** Palavras que nunca podem aparecer no histórico. */
const SECRET_HINTS = [
  "refresh_token",
  "access_token",
  "client_secret",
  "client_id",
  "aws_secret",
  "authorization",
  "bearer",
  "apikey",
  "api_key",
  "x-amz-access-token",
];

/**
 * Remove qualquer trecho que pareça segredo/token de um texto livre.
 * Também corta sequências longas (>=20) de caracteres típicos de token.
 */
export function redactSecrets(text: string | null | undefined): string {
  let out = (text ?? "").toString();
  for (const hint of SECRET_HINTS) {
    const re = new RegExp(`${hint}\\s*[:=]?\\s*[^\\s,;"']{0,400}`, "gi");
    out = out.replace(re, `${hint}=[redigido]`);
  }
  out = out.replace(/\b[A-Za-z0-9_\-.]{20,}\b/g, "[redigido]");
  return out.trim().slice(0, 600);
}

/** Converte o relatório em etapas seguras para persistir. */
export function toStoredChecks(report: AmazonTestReport): StoredCheck[] {
  return report.checks.map((c) => ({
    id: c.id,
    label: c.label,
    status: c.status,
    detail: redactSecrets(c.detail),
    duration_ms: typeof c.durationMs === "number" ? c.durationMs : null,
  }));
}

/** Linha pronta para o insert em `marketplace_connection_tests`. */
export function buildTestHistoryRow(input: {
  connectionId: string;
  userId: string;
  platform: string;
  accountLabel: string | null;
  report: AmazonTestReport;
}): Record<string, unknown> {
  const { report } = input;
  const startedAt = report.startedAt ?? new Date().toISOString();
  const durationMs = Math.max(0, Math.trunc(report.durationMs ?? 0));
  return {
    connection_id: input.connectionId,
    user_id: input.userId,
    platform: input.platform,
    account_label: input.accountLabel,
    ok: Boolean(report.ok),
    summary: redactSecrets(report.summary),
    checks: toStoredChecks(report),
    duration_ms: durationMs,
    started_at: startedAt,
    finished_at: new Date(new Date(startedAt).getTime() + durationMs).toISOString(),
  };
}

export function formatDuration(ms: number | null | undefined): string {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms < 0) return "—";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

export function summarizeTestHistory(rows: ConnectionTestRow[]): {
  total: number;
  ok: number;
  failed: number;
  lastAt: string | null;
  avgDurationMs: number | null;
} {
  const total = rows.length;
  const ok = rows.filter((r) => r.ok).length;
  const durations = rows.map((r) => r.duration_ms).filter((d) => typeof d === "number");
  return {
    total,
    ok,
    failed: total - ok,
    lastAt: rows[0]?.created_at ?? null,
    avgDurationMs: durations.length ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length) : null,
  };
}
