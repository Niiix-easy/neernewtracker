import { describe, it, expect } from "vitest";
import {
  applyCampaignFilters,
  buildCampaignJson,
  campaignCsvColumns,
  campaignExportFilename,
  dailyCsvColumns,
} from "./campaign-metrics-export";
import { aggregateCampaigns, type CampaignMetricRow } from "./campaign-metrics";
import { toCsv } from "./csv";

function row(p: Partial<CampaignMetricRow> = {}): CampaignMetricRow {
  return {
    id: Math.random().toString(36).slice(2),
    day: "2026-07-01",
    pixel_key: "px",
    source: "meta",
    medium: "cpc",
    campaign: "black-friday",
    sessions_count: 10,
    visitors_count: 8,
    events_count: 50,
    pageviews_count: 30,
    intent_count: 5,
    conversions_count: 2,
    revenue: 200,
    avg_duration_ms: 60_000,
    avg_scroll_pct: 50,
    bounce_sessions: 3,
    computed_at: "2026-07-02T00:00:00Z",
    ...p,
  };
}

describe("Campaign Metrics — exportação", () => {
  it("gera nome de arquivo sanitizado com período e filtros", () => {
    const name = campaignExportFilename(
      "csv",
      { days: 30, source: "Meta Ads", campaign: "Black Friday!" },
      new Date("2026-07-30T12:00:00Z"),
    );
    expect(name).toBe("campanhas_2026-07-30_30d_meta-ads_black-friday.csv");
  });

  it("usa 'todas' quando não há filtros", () => {
    expect(
      campaignExportFilename("json", { days: 7, source: null, campaign: null }, new Date("2026-07-30T00:00:00Z")),
    ).toBe("campanhas_2026-07-30_7d_todas_todas.json");
  });

  it("filtra por origem exata e campanha parcial", () => {
    const rows = [row({}), row({ source: "google", campaign: "brand" })];
    expect(applyCampaignFilters(rows, { days: 30, source: "google", campaign: null })).toHaveLength(1);
    expect(applyCampaignFilters(rows, { days: 30, source: null, campaign: "black" })).toHaveLength(1);
    expect(applyCampaignFilters(rows, { days: 30, source: null, campaign: null })).toHaveLength(2);
  });

  it("monta o envelope JSON com totais e filtros", () => {
    const rows = [row({ day: "2026-07-01" }), row({ day: "2026-07-02" })];
    const env = buildCampaignJson(
      aggregateCampaigns(rows),
      rows,
      { days: 30, source: null, campaign: null },
      new Date("2026-07-30T00:00:00Z"),
    );
    expect(env.generatedAt).toBe("2026-07-30T00:00:00.000Z");
    expect(env.totals).toEqual({ campaigns: 1, days: 2 });
    expect(env.daily).toHaveLength(2);
  });

  it("exporta CSV de campanhas com header e valores", () => {
    const csv = toCsv(aggregateCampaigns([row({})]), campaignCsvColumns);
    const [head, first] = csv.trim().split("\n");
    expect(head.startsWith("Origem,Meio,Campanha,Sessoes")).toBe(true);
    expect(first).toContain("meta,cpc,black-friday,10");
  });

  it("exporta CSV diário linha a linha", () => {
    const csv = toCsv([row({ day: "2026-07-03" })], dailyCsvColumns);
    expect(csv).toContain("2026-07-03");
    expect(csv.trim().split("\n")).toHaveLength(2);
  });
});
