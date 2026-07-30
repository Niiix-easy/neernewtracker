import { describe, it, expect } from "vitest";
import {
  aggregateCampaigns,
  campaignKey,
  totalsFor,
  dailySeries,
  formatDuration,
  type CampaignMetricRow,
} from "./campaign-metrics";

function row(p: Partial<CampaignMetricRow>): CampaignMetricRow {
  return {
    id: Math.random().toString(36).slice(2),
    day: "2026-07-01",
    pixel_key: "px",
    source: "meta",
    medium: "cpc",
    campaign: "black",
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

describe("Campaign Metrics", () => {
  it("monta a chave da campanha com fallbacks", () => {
    expect(campaignKey({ source: "meta", medium: "cpc", campaign: "black" })).toBe("meta / cpc / black");
    expect(campaignKey({ source: "", medium: null, campaign: null })).toBe("direct / - / -");
  });

  it("agrega dias diferentes da mesma campanha e deriva KPIs", () => {
    const aggs = aggregateCampaigns([
      row({ day: "2026-07-01" }),
      row({ day: "2026-07-02", sessions_count: 10, conversions_count: 3, revenue: 300, bounce_sessions: 1 }),
    ]);
    expect(aggs).toHaveLength(1);
    const a = aggs[0];
    expect(a.sessions).toBe(20);
    expect(a.conversions).toBe(5);
    expect(a.revenue).toBe(500);
    expect(a.conversionRate).toBe(25);
    expect(a.bounceRate).toBe(20);
    expect(a.revenuePerSession).toBe(25);
    expect(a.eventsPerSession).toBe(5);
    expect(a.avgDurationMs).toBe(60_000);
  });

  it("separa campanhas distintas e ordena por receita", () => {
    const aggs = aggregateCampaigns([
      row({ campaign: "pequena", revenue: 50 }),
      row({ campaign: "grande", revenue: 900 }),
      row({ source: "google", medium: "organic", campaign: null, revenue: 100 }),
    ]);
    expect(aggs.map((a) => a.campaign)).toEqual(["grande", null, "pequena"]);
  });

  it("evita divisão por zero quando não há sessões", () => {
    const [a] = aggregateCampaigns([
      row({ sessions_count: 0, conversions_count: 0, revenue: 0, events_count: 0, avg_duration_ms: 0 }),
    ]);
    expect(a.conversionRate).toBe(0);
    expect(a.revenuePerSession).toBe(0);
    expect(a.eventsPerSession).toBe(0);
    expect(a.avgDurationMs).toBe(0);
  });

  it("calcula os totais gerais ponderados", () => {
    const t = totalsFor(aggregateCampaigns([row({}), row({ campaign: "outra", sessions_count: 30 })]));
    expect(t.sessions).toBe(40);
    expect(t.conversions).toBe(4);
    expect(t.conversionRate).toBe(10);
    expect(t.avgDurationMs).toBe(60_000);
    expect(totalsFor([]).sessions).toBe(0);
  });

  it("gera série diária ordenada", () => {
    const s = dailySeries(
      [row({ day: "2026-07-02", sessions_count: 5 }), row({ day: "2026-07-01", sessions_count: 7 })],
      "sessions_count",
    );
    expect(s).toEqual([
      { day: "2026-07-01", value: 7 },
      { day: "2026-07-02", value: 5 },
    ]);
  });

  it("formata duração", () => {
    expect(formatDuration(45_000)).toBe("45s");
    expect(formatDuration(125_000)).toBe("2m 5s");
  });
});
