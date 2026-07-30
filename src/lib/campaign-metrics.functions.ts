/**
 * Server functions do módulo Campaign Metrics (admin-only).
 * Lê os agregados diários, faz drilldown de sessões, expõe o histórico de
 * execuções do rollup e dispara o recálculo (registrando auditoria).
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
    const supabase = context.supabase as any;
    const startedAt = new Date().toISOString();
    const actorEmail = (context as any).claims?.email ?? null;

    const { data: res, error } = await supabase.rpc("rollup_campaign_metrics", {
      _days: data.days,
    });
    const first = Array.isArray(res) ? res[0] : res;
    const rowsUpserted = Number(first?.rows_upserted ?? 0);

    // Histórico de execuções (exibido no Admin)
    await supabase.from("campaign_rollup_runs").insert({
      source: "manual",
      actor_user_id: context.userId,
      actor_email: actorEmail,
      window_days: data.days,
      rows_upserted: error ? 0 : rowsUpserted,
      status: error ? "error" : "success",
      error: error?.message ?? null,
      started_at: startedAt,
      finished_at: new Date().toISOString(),
    });

    // Auditoria sensível do Admin (rastreabilidade de quem recalculou)
    await supabase.from("admin_sensitive_audit").insert({
      action: "campaign_metrics_rollup",
      actor_id: context.userId,
      actor_email: actorEmail,
      route: "/admin/campaign-metrics",
      target: "campaign_metrics",
      details: `Recálculo manual de ${data.days} dia(s) — ${error ? "erro" : `${rowsUpserted} linha(s) agregada(s)`}`,
      payload: {
        window_days: data.days,
        rows_upserted: error ? 0 : rowsUpserted,
        status: error ? "error" : "success",
        error: error?.message ?? null,
        started_at: startedAt,
      },
    });

    if (error) return { rowsUpserted: 0, error: error.message };
    return { rowsUpserted, error: null };
  });

export type RollupRunRow = {
  id: string;
  source: string;
  actor_email: string | null;
  window_days: number;
  rows_upserted: number;
  status: string;
  error: string | null;
  started_at: string;
  finished_at: string | null;
};

export const listRollupRuns = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ limit: z.number().int().min(1).max(50).default(10) }).parse(d ?? {}))
  .handler(async ({ data, context }): Promise<{ runs: RollupRunRow[]; error: string | null }> => {
    await assertAdmin(context.supabase as any, context.userId);
    const { data: rows, error } = await (context.supabase as any)
      .from("campaign_rollup_runs")
      .select("id,source,actor_email,window_days,rows_upserted,status,error,started_at,finished_at")
      .order("started_at", { ascending: false })
      .limit(data.limit);
    if (error) return { runs: [], error: error.message };
    return { runs: (rows ?? []) as RollupRunRow[], error: null };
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

const SESSION_COLUMNS =
  "id,visitor_id,session_key,source,medium,campaign,landing_url,referrer,country,started_at,last_event_at,duration_ms,events_count,pages_count,max_scroll_pct";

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
      .select(SESSION_COLUMNS)
      .gte("started_at", since)
      .order("started_at", { ascending: false })
      .range(data.offset, data.offset + data.limit - 1);
    if (data.source) q = q.eq("source", data.source);
    if (data.campaign) q = q.eq("campaign", data.campaign);
    const { data: rows, error } = await q;
    if (error) return { rows: [], error: error.message };
    return { rows: (rows ?? []) as SessionRow[], error: null };
  });

/**
 * Drilldown de KPI: sessões detalhadas de um dia/campanha/origem específicos,
 * com paginação server-side e total para o rodapé.
 */
export const drilldownSessions = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        source: z.string().max(32).nullable().optional(),
        medium: z.string().max(64).nullable().optional(),
        campaign: z.string().max(128).nullable().optional(),
        days: z.number().int().min(1).max(180).default(30),
        page: z.number().int().min(1).max(1000).default(1),
        pageSize: z.number().int().min(5).max(200).default(25),
        minEvents: z.number().int().min(0).max(10_000).default(0),
      })
      .parse(d ?? {}),
  )
  .handler(
    async ({
      data,
      context,
    }): Promise<{ rows: SessionRow[]; total: number; page: number; pageSize: number; error: string | null }> => {
      await assertAdmin(context.supabase as any, context.userId);

      const from = data.day
        ? new Date(`${data.day}T00:00:00.000Z`).toISOString()
        : new Date(Date.now() - data.days * 86_400_000).toISOString();
      const to = data.day
        ? new Date(`${data.day}T23:59:59.999Z`).toISOString()
        : new Date().toISOString();

      const offset = (data.page - 1) * data.pageSize;
      let q = (context.supabase as any)
        .from("visitor_sessions")
        .select(SESSION_COLUMNS, { count: "exact" })
        .gte("started_at", from)
        .lte("started_at", to)
        .order("started_at", { ascending: false })
        .range(offset, offset + data.pageSize - 1);

      if (data.source) q = q.eq("source", data.source);
      if (data.medium) q = q.eq("medium", data.medium);
      if (data.campaign) q = q.eq("campaign", data.campaign);
      if (data.minEvents > 0) q = q.gte("events_count", data.minEvents);

      const { data: rows, count, error } = await q;
      if (error) return { rows: [], total: 0, page: data.page, pageSize: data.pageSize, error: error.message };
      return {
        rows: (rows ?? []) as SessionRow[],
        total: Number(count ?? 0),
        page: data.page,
        pageSize: data.pageSize,
        error: null,
      };
    },
  );
