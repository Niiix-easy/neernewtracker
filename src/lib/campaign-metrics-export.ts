/**
 * MÓDULO INDEPENDENTE — exportação das métricas de campanha (CSV/JSON).
 * Lógica pura: colunas, envelope JSON e nome do arquivo. O acesso admin-only
 * é garantido nas server functions que produzem os dados.
 */
import type { CampaignAggregate, CampaignMetricRow } from "@/lib/campaign-metrics";
import type { CsvColumn } from "@/lib/csv";

export type CampaignExportFilters = {
  days: number;
  source: string | null;
  campaign: string | null;
};

export const campaignCsvColumns: CsvColumn<CampaignAggregate>[] = [
  { key: "source", header: "Origem", value: (r) => r.source },
  { key: "medium", header: "Meio", value: (r) => r.medium ?? "" },
  { key: "campaign", header: "Campanha", value: (r) => r.campaign ?? "" },
  { key: "sessions", header: "Sessoes", value: (r) => r.sessions },
  { key: "visitors", header: "Visitantes", value: (r) => r.visitors },
  { key: "events", header: "Eventos", value: (r) => r.events },
  { key: "intents", header: "Intencoes", value: (r) => r.intents },
  { key: "conversions", header: "Conversoes", value: (r) => r.conversions },
  { key: "conversionRate", header: "Conversao %", value: (r) => r.conversionRate },
  { key: "bounceRate", header: "Rejeicao %", value: (r) => r.bounceRate },
  { key: "avgDurationMs", header: "Duracao media (ms)", value: (r) => r.avgDurationMs },
  { key: "revenue", header: "Receita", value: (r) => r.revenue },
  { key: "revenuePerSession", header: "Receita por sessao", value: (r) => r.revenuePerSession },
];

export const dailyCsvColumns: CsvColumn<CampaignMetricRow>[] = [
  { key: "day", header: "Dia", value: (r) => r.day },
  { key: "pixel_key", header: "Pixel", value: (r) => r.pixel_key ?? "" },
  { key: "source", header: "Origem", value: (r) => r.source },
  { key: "medium", header: "Meio", value: (r) => r.medium ?? "" },
  { key: "campaign", header: "Campanha", value: (r) => r.campaign ?? "" },
  { key: "sessions_count", header: "Sessoes", value: (r) => r.sessions_count },
  { key: "visitors_count", header: "Visitantes", value: (r) => r.visitors_count },
  { key: "events_count", header: "Eventos", value: (r) => r.events_count },
  { key: "conversions_count", header: "Conversoes", value: (r) => r.conversions_count },
  { key: "revenue", header: "Receita", value: (r) => r.revenue },
];

function slug(v: string | null | undefined, fallback: string): string {
  const s = (v ?? "").toString().trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return s || fallback;
}

/** Nome de arquivo determinístico e sanitizado. */
export function campaignExportFilename(
  ext: "csv" | "json",
  filters: CampaignExportFilters,
  now: Date = new Date(),
): string {
  const stamp = now.toISOString().slice(0, 10);
  return `campanhas_${stamp}_${filters.days}d_${slug(filters.source, "todas")}_${slug(
    filters.campaign,
    "todas",
  )}.${ext}`;
}

export type CampaignExportEnvelope = {
  generatedAt: string;
  filters: CampaignExportFilters;
  totals: { campaigns: number; days: number };
  campaigns: CampaignAggregate[];
  daily: CampaignMetricRow[];
};

export function buildCampaignJson(
  aggs: CampaignAggregate[],
  rows: CampaignMetricRow[],
  filters: CampaignExportFilters,
  now: Date = new Date(),
): CampaignExportEnvelope {
  return {
    generatedAt: now.toISOString(),
    filters,
    totals: { campaigns: aggs.length, days: new Set(rows.map((r) => r.day)).size },
    campaigns: aggs,
    daily: rows,
  };
}

/** Aplica os filtros de período/origem/campanha às linhas diárias (client-side). */
export function applyCampaignFilters(
  rows: CampaignMetricRow[],
  filters: CampaignExportFilters,
): CampaignMetricRow[] {
  const src = (filters.source ?? "").trim().toLowerCase();
  const camp = (filters.campaign ?? "").trim().toLowerCase();
  return rows.filter((r) => {
    if (src && (r.source ?? "").toLowerCase() !== src) return false;
    if (camp && !(r.campaign ?? "").toLowerCase().includes(camp)) return false;
    return true;
  });
}
