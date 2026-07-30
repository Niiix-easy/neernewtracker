/**
 * Server functions admin dos módulos de inteligência de tráfego
 * (Event Engine, Visitor Identity, Fraud Shield, Visitor Score).
 * Todas exigem sessão autenticada + papel admin (fail-closed).
 */
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertAdmin } from "@/lib/admin-check";
import { z } from "zod";

/* eslint-disable @typescript-eslint/no-explicit-any */

const listInput = z.object({
  limit: z.number().int().min(1).max(500).default(100),
  offset: z.number().int().min(0).max(1_000_000).default(0),
  source: z.string().max(32).optional(),
  search: z.string().max(128).optional(),
  sinceMinutes: z.number().int().min(1).max(60 * 24 * 90).default(1440),
});

export type TrackingEventRow = {
  id: string;
  visitor_id: string | null;
  pixel_key: string | null;
  event_name: string;
  event_category: string;
  source: string;
  medium: string | null;
  campaign: string | null;
  url: string | null;
  page_path: string | null;
  referrer: string | null;
  value: number | null;
  currency: string | null;
  click_ids: Record<string, string>;
  behavior: Record<string, string | number | boolean | null>;
  occurred_at: string;
};

export const listTrackingEvents = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => listInput.parse(d))
  .handler(async ({ data, context }): Promise<{ rows: TrackingEventRow[]; error: string | null }> => {
    await assertAdmin(context.supabase as any, context.userId);
    const since = new Date(Date.now() - data.sinceMinutes * 60_000).toISOString();
    let q = (context.supabase as any)
      .from("tracking_events")
      .select(
        "id,visitor_id,pixel_key,event_name,event_category,source,medium,campaign,url,page_path,referrer,value,currency,click_ids,behavior,occurred_at",
      )
      .gte("occurred_at", since)
      .order("occurred_at", { ascending: false })
      .range(data.offset, data.offset + data.limit - 1);
    if (data.source) q = q.eq("source", data.source);
    if (data.search) q = q.ilike("event_name", `%${data.search}%`);
    const { data: rows, error } = await q;
    if (error) return { rows: [], error: error.message };
    return { rows: (rows ?? []) as TrackingEventRow[], error: null };
  });

export type VisitorRow = {
  id: string;
  visitor_key: string;
  pixel_key: string | null;
  first_source: string | null;
  last_source: string | null;
  sessions_count: number;
  events_count: number;
  total_time_ms: number;
  max_scroll_pct: number;
  first_seen_at: string;
  last_seen_at: string;
};

export const listVisitors = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => listInput.parse(d))
  .handler(async ({ data, context }): Promise<{ rows: VisitorRow[]; error: string | null }> => {
    await assertAdmin(context.supabase as any, context.userId);
    const since = new Date(Date.now() - data.sinceMinutes * 60_000).toISOString();
    let q = (context.supabase as any)
      .from("visitors")
      .select(
        "id,visitor_key,pixel_key,first_source,last_source,sessions_count,events_count,total_time_ms,max_scroll_pct,first_seen_at,last_seen_at",
      )
      .gte("last_seen_at", since)
      .order("last_seen_at", { ascending: false })
      .range(data.offset, data.offset + data.limit - 1);
    if (data.source) q = q.eq("last_source", data.source);
    if (data.search) q = q.ilike("visitor_key", `%${data.search}%`);
    const { data: rows, error } = await q;
    if (error) return { rows: [], error: error.message };
    return { rows: (rows ?? []) as VisitorRow[], error: null };
  });

const detailInput = z.object({ visitorId: z.string().uuid() });

export const getVisitorDetail = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => detailInput.parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase as any, context.userId);
    const db = context.supabase as any;
    const [identities, devices, sessions, fraud, score] = await Promise.all([
      db.from("visitor_identities").select("kind,value,source,created_at").eq("visitor_id", data.visitorId),
      db.from("visitor_devices").select("*").eq("visitor_id", data.visitorId),
      db
        .from("visitor_sessions")
        .select("*")
        .eq("visitor_id", data.visitorId)
        .order("started_at", { ascending: false })
        .limit(50),
      db.from("visitor_fraud_state").select("*").eq("visitor_id", data.visitorId).maybeSingle(),
      db.from("visitor_scores").select("*").eq("visitor_id", data.visitorId).maybeSingle(),
    ]);
    return {
      identities: identities.data ?? [],
      devices: devices.data ?? [],
      sessions: sessions.data ?? [],
      fraud: fraud.data ?? null,
      score: score.data ?? null,
    };
  });

export type FraudStateRow = {
  visitor_id: string;
  is_bot: boolean;
  is_vpn: boolean;
  is_datacenter: boolean;
  is_automated: boolean;
  trust_score: number;
  risk_level: string;
  reasons: string[];
  updated_at: string;
};

export const listFraudStates = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    listInput.extend({ riskLevel: z.string().max(16).optional() }).parse(d),
  )
  .handler(async ({ data, context }): Promise<{ rows: FraudStateRow[]; error: string | null }> => {
    await assertAdmin(context.supabase as any, context.userId);
    let q = (context.supabase as any)
      .from("visitor_fraud_state")
      .select("*")
      .order("trust_score", { ascending: true })
      .range(data.offset, data.offset + data.limit - 1);
    if (data.riskLevel) q = q.eq("risk_level", data.riskLevel);
    const { data: rows, error } = await q;
    if (error) return { rows: [], error: error.message };
    return { rows: (rows ?? []) as FraudStateRow[], error: null };
  });

export type VisitorScoreRow = {
  visitor_id: string;
  score: number;
  tier: string;
  breakdown: Record<string, number>;
  computed_at: string;
};

export const listVisitorScores = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => listInput.extend({ tier: z.string().max(16).optional() }).parse(d))
  .handler(async ({ data, context }): Promise<{ rows: VisitorScoreRow[]; error: string | null }> => {
    await assertAdmin(context.supabase as any, context.userId);
    let q = (context.supabase as any)
      .from("visitor_scores")
      .select("*")
      .order("score", { ascending: false })
      .range(data.offset, data.offset + data.limit - 1);
    if (data.tier) q = q.eq("tier", data.tier);
    const { data: rows, error } = await q;
    if (error) return { rows: [], error: error.message };
    return { rows: (rows ?? []) as VisitorScoreRow[], error: null };
  });
