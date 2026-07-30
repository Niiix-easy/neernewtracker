/**
 * MÓDULO INDEPENDENTE — Filtros avançados e relatórios da trilha de auditoria
 * dos alertas de retenção (/admin/retention-alerts).
 *
 * Lógica pura (sem banco, rede ou React):
 *  - classifica cada ação em uma categoria (simulação, reenvio, cancelamento,
 *    export, configuração);
 *  - filtra por categoria, intervalo de tempo, usuário e correlation id;
 *  - gera relatório CSV/JSON por correlation id e período.
 */
import type { RetentionAuditRow } from "@/lib/retention-alert-audit";
import { auditActionLabel } from "@/lib/retention-alert-audit";

export type AuditCategory = "simulacao" | "reenvio" | "cancelamento" | "export" | "config";

export const AUDIT_CATEGORIES: Array<{
  value: AuditCategory;
  label: string;
  actions: string[];
}> = [
  {
    value: "simulacao",
    label: "Simulação",
    actions: ["alert_simulation_preview", "alert_simulation_send", "alert_test_send"],
  },
  { value: "reenvio", label: "Reenvio", actions: ["retry_now", "retry_process"] },
  { value: "cancelamento", label: "Cancelamento", actions: ["retry_cancel"] },
  { value: "export", label: "Export", actions: ["export_download", "export_created"] },
  { value: "config", label: "Configuração", actions: ["settings_saved"] },
];

const BY_ACTION = new Map<string, AuditCategory>(
  AUDIT_CATEGORIES.flatMap((c) => c.actions.map((a) => [a, c.value] as const)),
);

export function categoryOfAction(action: string): AuditCategory | null {
  return BY_ACTION.get(action) ?? null;
}

export function categoryLabel(category: AuditCategory | null): string {
  return AUDIT_CATEGORIES.find((c) => c.value === category)?.label ?? "Outra";
}

export type AuditFilters = {
  /** Vazio = todas as categorias. */
  categories?: AuditCategory[] | null;
  /** ISO ou yyyy-mm-dd (inclusivo no início do dia). */
  from?: string | null;
  /** ISO ou yyyy-mm-dd (inclusivo até o fim do dia). */
  to?: string | null;
  /** Trecho do e-mail ou id do autor. */
  actor?: string | null;
  correlationId?: string | null;
  channel?: string | null;
};

function startOf(value: string): number {
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00.000Z` : value;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : Number.NEGATIVE_INFINITY;
}

function endOf(value: string): number {
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T23:59:59.999Z` : value;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : Number.POSITIVE_INFINITY;
}

const has = (haystack: string | null | undefined, needle: string) =>
  (haystack ?? "").toLowerCase().includes(needle.trim().toLowerCase());

export function filterAuditRows(
  rows: RetentionAuditRow[] | null | undefined,
  filters: AuditFilters = {},
): RetentionAuditRow[] {
  const cats = filters.categories && filters.categories.length ? new Set(filters.categories) : null;
  const fromT = filters.from ? startOf(filters.from) : Number.NEGATIVE_INFINITY;
  const toT = filters.to ? endOf(filters.to) : Number.POSITIVE_INFINITY;

  return (rows ?? []).filter((r) => {
    if (cats) {
      const c = categoryOfAction(r.action);
      if (!c || !cats.has(c)) return false;
    }
    const t = Date.parse(r.created_at);
    if (Number.isFinite(t) && (t < fromT || t > toT)) return false;
    if (filters.actor?.trim() && !has(r.actor_email, filters.actor) && !has(r.actor_id, filters.actor))
      return false;
    if (filters.correlationId?.trim() && !has(r.correlation_id, filters.correlationId)) return false;
    if (filters.channel?.trim() && !has(r.channel, filters.channel)) return false;
    return true;
  });
}

/** Contagem por categoria para os chips do cabeçalho. */
export function countByCategory(
  rows: RetentionAuditRow[] | null | undefined,
): Array<{ category: AuditCategory | null; label: string; count: number }> {
  const counts = new Map<AuditCategory | null, number>();
  for (const r of rows ?? []) {
    const c = categoryOfAction(r.action);
    counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([category, count]) => ({ category, label: categoryLabel(category), count }))
    .sort((a, b) => b.count - a.count);
}

/* ---------------------------------- Export --------------------------------- */

const CSV_HEADERS = [
  "quando",
  "categoria",
  "acao",
  "autor",
  "correlation_id",
  "canal",
  "alvos",
  "detalhes",
] as const;

function cell(value: string): string {
  let s = value ?? "";
  // Neutraliza injeção de fórmula em Excel/Sheets (CWE-1236).
  if (s.length > 0 && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function auditRowToRecord(r: RetentionAuditRow): Record<(typeof CSV_HEADERS)[number], string> {
  return {
    quando: r.created_at,
    categoria: categoryLabel(categoryOfAction(r.action)),
    acao: auditActionLabel(r.action),
    autor: r.actor_email ?? r.actor_id,
    correlation_id: r.correlation_id ?? "",
    canal: r.channel ?? "",
    alvos: (r.target_ids ?? []).join(" "),
    detalhes: r.details ?? "",
  };
}

export function buildAuditCsv(rows: RetentionAuditRow[] | null | undefined): string {
  const body = (rows ?? [])
    .map((r) => {
      const rec = auditRowToRecord(r);
      return CSV_HEADERS.map((h) => cell(rec[h])).join(",");
    })
    .join("\n");
  return `${CSV_HEADERS.join(",")}\n${body}${body ? "\n" : ""}`;
}

export type AuditJsonReport = {
  generated_at: string;
  filters: AuditFilters;
  total: number;
  by_category: Array<{ category: AuditCategory | null; label: string; count: number }>;
  correlations: string[];
  entries: Array<Record<string, string>>;
};

export function buildAuditJson(
  rows: RetentionAuditRow[] | null | undefined,
  filters: AuditFilters = {},
  now: Date = new Date(),
): AuditJsonReport {
  const list = rows ?? [];
  return {
    generated_at: now.toISOString(),
    filters,
    total: list.length,
    by_category: countByCategory(list),
    correlations: [...new Set(list.map((r) => r.correlation_id).filter((c): c is string => !!c))],
    entries: list.map(auditRowToRecord),
  };
}

export function auditReportFilename(
  ext: "csv" | "json",
  opts: { correlationId?: string | null; from?: string | null; to?: string | null } = {},
  now: Date = new Date(),
): string {
  const safe = (v: string) => v.replace(/[^a-zA-Z0-9_-]+/g, "-").slice(0, 40);
  const parts = ["retention-audit"];
  if (opts.correlationId?.trim()) parts.push(safe(opts.correlationId.trim()));
  if (opts.from?.trim()) parts.push(safe(opts.from.trim()));
  if (opts.to?.trim()) parts.push(safe(opts.to.trim()));
  parts.push(now.toISOString().slice(0, 19).replace(/[:T]/g, "-"));
  return `${parts.join("_")}.${ext}`;
}

/** Dispara o download no browser (no-op fora do browser). */
export function downloadAuditFile(filename: string, content: string, mime: string): void {
  if (typeof document === "undefined" || typeof URL === "undefined") return;
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
