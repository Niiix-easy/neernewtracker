/**
 * Server functions do módulo Campaign Metrics (admin-only).
 * Lê os agregados diários e dispara o recálculo a partir do Event Engine
 * (tracking_events) e do Visitor Identity (visitor_sessions).
 */
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertAdmin } from "@/lib/admin-check";
import { z } from "zod";
import type { CampaignMetricRow } from "@/lib/campaign-metrics";

/* eslint-disable @typescript-eslint/no-explicit-any */

const listInput = z.object({
  days: z.number().int().min(1).max(180).default(30),
  source: z.string().max(32).optional(),
  campaign: z.string().max(128).optional(),
  pixelKey: z.string().max(128).optional(),
});

export const listCampaignMetrics = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => listInput.parse(d))
  .handler(async ({ data, context }): Promise<{ rows: CampaignMetricRow[]; error: string | null }> => {
    await assertAdmin(context.supabase as any, context.userId);
    const since = new Date(Date.now() - data.days * 86_400_000).toISOString().slice(0, 10);
    let q = (context.supabase as any)
      .from("campaign_metrics")
      .select("*")
      .gte("day", since)
      .order("day", { ascending: false })
      .limit(5000);
    if (data.source) q = q.eq("source", data.source);
    if (data.campaign) q = q.eq("campaign", data.campaign);
    if (data.pixelKey) q = q.eq("pixel_key", data.pixelKey);
    const { data: rows, error } = await q;
    if (error) return { rows: [], error: error.message };
    return { rows: (rows ?? []) as CampaignMetricRow[], error: null };
  });

export const rollupCampaignMetrics = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ days: z.number().int().min(1).max(180).default(7) }).parse(d))
  .handler(async ({ data, context }): Promise<{ rowsUpserted: number; error: string | null }> => {
    await assertAdmin(context.supabase as any, context.userId);
    const { data: res, error } = await (context.supabase as any).rpc("rollup_campaign_metrics", {
      _days: data.days,
    });
    if (error) return { rowsUpserted: 0, error: error.message };
    const first = Array.isArray(res) ? res[0] : res;
    return { rowsUpserted: Number(first?.rows_upserted ?? 0), error: null };
  });

export type SessionRow = {
  id: string;
  visitor_id: string;
  session_key: string;
  source: string | null;
  medium: string | null;
  campaign: string | null;
  landing_url: string | null;
  referrer: string | null;
  country: string | null;
  started_at: string;
  last_event_at: string;
  duration_ms: number;
  events_count: number;
  pages_count: number;
  max_scroll_pct: number;
};

export const listSessions = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        limit: z.number().int().min(1).max(500).default(100),
        offset: z.number().int().min(0).max(100_000).default(0),
        source: z.string().max(32).optional(),
        campaign: z.string().max(128).optional(),
        days: z.number().int().min(1).max(180).default(7),
      })
      .parse(d),
  )
  .handler(async ({ data, context }): Promise<{ rows: SessionRow[]; error: string | null }> => {
    await assertAdmin(context.supabase as any, context.userId);
    const since = new Date(Date.now() - data.days * 86_400_000).toISOString();
    let q = (context.supabase as any)
      .from("visitor_sessions")
      .select(
        "id,visitor_id,session_key,source,medium,campaign,landing_url,referrer,country,started_at,last_event_at,duration_ms,events_count,pages_count,max_scroll_pct",
      )
      .gte("started_at", since)
      .order("started_at", { ascending: false })
      .range(data.offset, data.offset + data.limit - 1);
    if (data.source) q = q.eq("source", data.source);
    if (data.campaign) q = q.eq("campaign", data.campaign);
    const { data: rows, error } = await q;
    if (error) return { rows: [], error: error.message };
    return { rows: (rows ?? []) as SessionRow[], error: null };
  });
