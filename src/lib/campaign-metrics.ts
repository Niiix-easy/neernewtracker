/**
 * Módulo — Campaign Metrics.
 *
 * Lógica pura de agregação/derivação sobre os agregados diários gravados por
 * `public.rollup_campaign_metrics`, alimentados pelo Event Engine (eventos
 * normalizados) e pelo Visitor Identity (sessões).
 */

export type CampaignMetricRow = {
  id: string;
  day: string;
  pixel_key: string | null;
  source: string;
  medium: string | null;
  campaign: string | null;
  sessions_count: number;
  visitors_count: number;
  events_count: number;
  pageviews_count: number;
  intent_count: number;
  conversions_count: number;
  revenue: number;
  avg_duration_ms: number;
  avg_scroll_pct: number;
  bounce_sessions: number;
  computed_at: string;
};

export type CampaignAggregate = {
  key: string;
  source: string;
  medium: string | null;
  campaign: string | null;
  sessions: number;
  visitors: number;
  events: number;
  pageviews: number;
  intents: number;
  conversions: number;
  revenue: number;
  bounces: number;
  avgDurationMs: number;
  avgScrollPct: number;
  conversionRate: number;
  intentRate: number;
  bounceRate: number;
  revenuePerSession: number;
  eventsPerSession: number;
};

const pct = (num: number, den: number) => (den > 0 ? Math.round((num / den) * 10000) / 100 : 0);
const money = (v: number) => Math.round(v * 100) / 100;

export function campaignKey(r: {
  source: string;
  medium: string | null;
  campaign: string | null;
}): string {
  return [r.source || "direct", r.medium ?? "-", r.campaign ?? "-"].join(" / ");
}

/** Agrupa as linhas diárias por origem/meio/campanha e deriva os KPIs. */
export function aggregateCampaigns(rows: CampaignMetricRow[]): CampaignAggregate[] {
  const map = new Map<string, CampaignAggregate & { _durWeighted: number; _scrollWeighted: number }>();

  for (const r of rows) {
    const key = campaignKey(r);
    const acc =
      map.get(key) ??
      ({
        key,
        source: r.source || "direct",
        medium: r.medium ?? null,
        campaign: r.campaign ?? null,
        sessions: 0,
        visitors: 0,
        events: 0,
        pageviews: 0,
        intents: 0,
        conversions: 0,
        revenue: 0,
        bounces: 0,
        avgDurationMs: 0,
        avgScrollPct: 0,
        conversionRate: 0,
        intentRate: 0,
        bounceRate: 0,
        revenuePerSession: 0,
        eventsPerSession: 0,
        _durWeighted: 0,
        _scrollWeighted: 0,
      } as CampaignAggregate & { _durWeighted: number; _scrollWeighted: number });

    acc.sessions += r.sessions_count;
    acc.visitors += r.visitors_count;
    acc.events += r.events_count;
    acc.pageviews += r.pageviews_count;
    acc.intents += r.intent_count;
    acc.conversions += r.conversions_count;
    acc.revenue += Number(r.revenue) || 0;
    acc.bounces += r.bounce_sessions;
    acc._durWeighted += r.avg_duration_ms * r.sessions_count;
    acc._scrollWeighted += r.avg_scroll_pct * r.sessions_count;
    map.set(key, acc);
  }

  return [...map.values()]
    .map((a) => {
      const { _durWeighted, _scrollWeighted, ...rest } = a;
      return {
        ...rest,
        revenue: money(a.revenue),
        avgDurationMs: a.sessions > 0 ? Math.round(_durWeighted / a.sessions) : 0,
        avgScrollPct: a.sessions > 0 ? Math.round(_scrollWeighted / a.sessions) : 0,
        conversionRate: pct(a.conversions, a.sessions),
        intentRate: pct(a.intents, a.sessions),
        bounceRate: pct(a.bounces, a.sessions),
        revenuePerSession: a.sessions > 0 ? money(a.revenue / a.sessions) : 0,
        eventsPerSession: a.sessions > 0 ? Math.round((a.events / a.sessions) * 100) / 100 : 0,
      };
    })
    .sort((x, y) => y.revenue - x.revenue || y.sessions - x.sessions);
}

export type CampaignTotals = {
  sessions: number;
  visitors: number;
  events: number;
  conversions: number;
  revenue: number;
  conversionRate: number;
  bounceRate: number;
  avgDurationMs: number;
};

export function totalsFor(aggs: CampaignAggregate[]): CampaignTotals {
  const sessions = aggs.reduce((a, x) => a + x.sessions, 0);
  const bounces = aggs.reduce((a, x) => a + x.bounces, 0);
  const conversions = aggs.reduce((a, x) => a + x.conversions, 0);
  const durWeighted = aggs.reduce((a, x) => a + x.avgDurationMs * x.sessions, 0);
  return {
    sessions,
    visitors: aggs.reduce((a, x) => a + x.visitors, 0),
    events: aggs.reduce((a, x) => a + x.events, 0),
    conversions,
    revenue: money(aggs.reduce((a, x) => a + x.revenue, 0)),
    conversionRate: pct(conversions, sessions),
    bounceRate: pct(bounces, sessions),
    avgDurationMs: sessions > 0 ? Math.round(durWeighted / sessions) : 0,
  };
}

/** Série diária de uma métrica, útil para gráficos no Admin. */
export function dailySeries(
  rows: CampaignMetricRow[],
  metric: "sessions_count" | "conversions_count" | "revenue" | "events_count",
): Array<{ day: string; value: number }> {
  const map = new Map<string, number>();
  for (const r of rows) {
    map.set(r.day, (map.get(r.day) ?? 0) + (Number(r[metric]) || 0));
  }
  return [...map.entries()]
    .map(([day, value]) => ({ day, value: money(value) }))
    .sort((a, b) => a.day.localeCompare(b.day));
}

export function formatDuration(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return `${m}m ${s % 60}s`;
}
