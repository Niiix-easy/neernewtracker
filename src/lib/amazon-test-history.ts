/**
 * MÓDULO INDEPENDENTE — Filtro e exportação do histórico "Testar conexão".
 *
 * Lógica pura: aplica filtros por conta/período/resultado, monta as colunas
 * do CSV e o envelope JSON de exportação, e gera o nome do arquivo.
 * Nunca expõe credenciais — a origem já é redigida ao persistir.
 */
import type { ConnectionTestRow } from "@/lib/marketplace-connection-tests";

export type TestHistoryFilters = {
  connectionId?: string;
  account?: string;
  from?: string;
  to?: string;
  result?: "any" | "ok" | "failed";
  search?: string;
};

function ts(value: string | null | undefined): number {
  const t = new Date(value ?? "").getTime();
  return Number.isFinite(t) ? t : NaN;
}

export function filterTestHistory(rows: ConnectionTestRow[], f: TestHistoryFilters): ConnectionTestRow[] {
  const from = f.from ? ts(f.from) : NaN;
  const to = f.to ? ts(f.to) + 86_399_999 : NaN;
  const account = (f.account ?? "").trim().toLowerCase();
  const search = (f.search ?? "").trim().toLowerCase();
  return rows.filter((r) => {
    if (f.connectionId && r.connection_id !== f.connectionId) return false;
    if (account && !(r.account_label ?? "").toLowerCase().includes(account)) return false;
    if (f.result === "ok" && !r.ok) return false;
    if (f.result === "failed" && r.ok) return false;
    const at = ts(r.created_at);
    if (Number.isFinite(from) && at < from) return false;
    if (Number.isFinite(to) && at > to) return false;
    if (search) {
      const hay = `${r.summary ?? ""} ${r.account_label ?? ""} ${r.connection_id}`.toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });
}

export type TestHistoryCsvColumn = {
  key: string;
  header: string;
  value: (r: ConnectionTestRow) => string | number;
};

export const TEST_HISTORY_COLUMNS: TestHistoryCsvColumn[] = [
  { key: "created_at", header: "created_at", value: (r) => r.created_at ?? "" },
  { key: "account_label", header: "conta", value: (r) => r.account_label ?? "" },
  { key: "platform", header: "plataforma", value: (r) => r.platform ?? "" },
  { key: "connection_id", header: "connection_id", value: (r) => r.connection_id ?? "" },
  { key: "ok", header: "resultado", value: (r) => (r.ok ? "ok" : "falha") },
  { key: "summary", header: "resumo", value: (r) => r.summary ?? "" },
  { key: "duration_ms", header: "duracao_ms", value: (r) => r.duration_ms ?? 0 },
  { key: "started_at", header: "started_at", value: (r) => r.started_at ?? "" },
  { key: "finished_at", header: "finished_at", value: (r) => r.finished_at ?? "" },
  {
    key: "checks",
    header: "etapas",
    value: (r) => (r.checks ?? []).map((c) => `${c.id}=${c.status}`).join(" | "),
  },
];

/** Envelope JSON da exportação (com filtros aplicados e contagens). */
export function buildTestHistoryJson(
  rows: ConnectionTestRow[],
  filters: TestHistoryFilters,
  generatedAt: string = new Date().toISOString(),
): Record<string, unknown> {
  return {
    generated_at: generatedAt,
    filters: {
      connection_id: filters.connectionId ?? null,
      account: filters.account ?? null,
      from: filters.from ?? null,
      to: filters.to ?? null,
      result: filters.result ?? "any",
      search: filters.search ?? null,
    },
    totals: {
      rows: rows.length,
      ok: rows.filter((r) => r.ok).length,
      failed: rows.filter((r) => !r.ok).length,
    },
    rows: rows.map((r) => ({
      created_at: r.created_at,
      account_label: r.account_label,
      platform: r.platform,
      connection_id: r.connection_id,
      ok: r.ok,
      summary: r.summary,
      duration_ms: r.duration_ms,
      started_at: r.started_at,
      finished_at: r.finished_at,
      checks: r.checks,
    })),
  };
}

export function testHistoryFilename(ext: "csv" | "json", f: TestHistoryFilters, now: Date = new Date()): string {
  const stamp = now.toISOString().slice(0, 19).replace(/[:T]/g, "-");
  const acc = (f.account ?? "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const range = f.from || f.to ? `_${f.from ?? "inicio"}_${f.to ?? "hoje"}` : "";
  return `amazon-connection-tests${acc ? `_${acc}` : ""}${range}_${stamp}.${ext}`;
}
