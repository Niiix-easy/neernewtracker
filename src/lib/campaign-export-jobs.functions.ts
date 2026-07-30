/**
 * MÓDULO INDEPENDENTE — exportação assíncrona de campaign_metrics.
 *
 * Cria um job em background (`campaign_export_jobs`), processa em uma segunda
 * chamada (para não bloquear a UI), calcula SHA-256 e entrega o resultado por
 * link assinado (HMAC) com expiração. Nenhum outro módulo depende deste.
 */
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertAdmin } from "@/lib/admin-check";
import { z } from "zod";
import { toCsv } from "@/lib/csv";
import { aggregateCampaigns, type CampaignMetricRow } from "@/lib/campaign-metrics";
import { campaignCsvColumns, dailyCsvColumns } from "@/lib/campaign-metrics-export";
import { signCampaignExportToken, CAMPAIGN_EXPORT_TTL_SECONDS } from "@/lib/campaign-export-token";

/* eslint-disable @typescript-eslint/no-explicit-any */

export type CampaignExportJobRow = {
  id: string;
  format: string;
  filters: { days?: number; source?: string; campaign?: string; scope?: string };
  status: string;
  rows_count: number;
  bytes_count: number;
  sha256: string | null;
  error: string | null;
  expires_at: string;
  created_at: string;
  finished_at: string | null;
};

const JOB_COLUMNS =
  "id,format,filters,status,rows_count,bytes_count,sha256,error,expires_at,created_at,finished_at";

const filtersSchema = z.object({
  days: z.number().int().min(1).max(180).default(30),
  source: z.string().max(32).optional(),
  campaign: z.string().max(128).optional(),
  scope: z.enum(["aggregate", "daily"]).default("aggregate"),
});

async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export const createCampaignExportJob = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ format: z.enum(["csv", "json"]).default("csv"), filters: filtersSchema }).parse(d),
  )
  .handler(async ({ data, context }): Promise<{ jobId: string | null; error: string | null }> => {
    await assertAdmin(context.supabase as any, context.userId);
    const { data: row, error } = await (context.supabase as any)
      .from("campaign_export_jobs")
      .insert({
        user_id: context.userId,
        actor_email: (context as any).claims?.email ?? null,
        format: data.format,
        filters: data.filters,
        status: "queued",
      })
      .select("id")
      .single();
    if (error) return { jobId: null, error: error.message };
    return { jobId: row.id as string, error: null };
  });

/** Executa o job: busca os dados, gera o conteúdo e marca como pronto. */
export const processCampaignExportJob = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ jobId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }): Promise<{ status: string; error: string | null }> => {
    await assertAdmin(context.supabase as any, context.userId);
    const supabase = context.supabase as any;

    const { data: job, error: jobErr } = await supabase
      .from("campaign_export_jobs")
      .select("id,user_id,format,filters,status")
      .eq("id", data.jobId)
      .maybeSingle();
    if (jobErr || !job) return { status: "error", error: jobErr?.message ?? "job não encontrado" };
    if (job.status === "ready") return { status: "ready", error: null };

    await supabase.from("campaign_export_jobs").update({ status: "running" }).eq("id", job.id);

    try {
      const f = filtersSchema.parse(job.filters ?? {});
      const since = new Date(Date.now() - f.days * 86_400_000).toISOString().slice(0, 10);
      let q = supabase
        .from("campaign_metrics")
        .select("*")
        .gte("day", since)
        .order("day", { ascending: false })
        .limit(20_000);
      if (f.source) q = q.eq("source", f.source);
      if (f.campaign) q = q.eq("campaign", f.campaign);
      const { data: rows, error } = await q;
      if (error) throw new Error(error.message);

      const daily = (rows ?? []) as CampaignMetricRow[];
      const aggs = aggregateCampaigns(daily);
      const isDaily = f.scope === "daily";
      const count = isDaily ? daily.length : aggs.length;

      const content =
        job.format === "json"
          ? JSON.stringify(
              {
                generatedAt: new Date().toISOString(),
                filters: f,
                rows: isDaily ? daily : aggs,
              },
              null,
              2,
            )
          : isDaily
            ? toCsv(daily, dailyCsvColumns)
            : toCsv(aggs, campaignCsvColumns);

      const sha = await sha256Hex(content);
      await supabase
        .from("campaign_export_jobs")
        .update({
          status: "ready",
          content,
          sha256: sha,
          rows_count: count,
          bytes_count: new TextEncoder().encode(content).length,
          finished_at: new Date().toISOString(),
          expires_at: new Date(Date.now() + CAMPAIGN_EXPORT_TTL_SECONDS * 1000).toISOString(),
        })
        .eq("id", job.id);

      return { status: "ready", error: null };
    } catch (e) {
      const msg = e instanceof Error ? e.message : "erro desconhecido";
      await supabase
        .from("campaign_export_jobs")
        .update({ status: "error", error: msg, finished_at: new Date().toISOString() })
        .eq("id", job.id);
      return { status: "error", error: msg };
    }
  });

export const listCampaignExportJobs = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ limit: z.number().int().min(1).max(50).default(15) }).parse(d ?? {}))
  .handler(async ({ data, context }): Promise<{ jobs: CampaignExportJobRow[]; error: string | null }> => {
    await assertAdmin(context.supabase as any, context.userId);
    const { data: rows, error } = await (context.supabase as any)
      .from("campaign_export_jobs")
      .select(JOB_COLUMNS)
      .order("created_at", { ascending: false })
      .limit(data.limit);
    if (error) return { jobs: [], error: error.message };
    return { jobs: (rows ?? []) as CampaignExportJobRow[], error: null };
  });

/** Gera o link assinado de download de um job pronto. */
export const signCampaignExportLink = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ jobId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }): Promise<{ url: string | null; expiresAt: string | null; error: string | null }> => {
    await assertAdmin(context.supabase as any, context.userId);
    const secret = process.env.EXPORT_SIGNING_SECRET;
    if (!secret) return { url: null, expiresAt: null, error: "assinatura de export não configurada" };

    const { data: job } = await (context.supabase as any)
      .from("campaign_export_jobs")
      .select("id,status")
      .eq("id", data.jobId)
      .maybeSingle();
    if (!job) return { url: null, expiresAt: null, error: "job não encontrado" };
    if (job.status !== "ready") return { url: null, expiresAt: null, error: "job ainda não está pronto" };

    const exp = Date.now() + CAMPAIGN_EXPORT_TTL_SECONDS * 1000;
    const token = await signCampaignExportToken({ jobId: job.id, uid: context.userId, exp }, secret);
    return {
      url: `/api/public/exports/campaign/${token}`,
      expiresAt: new Date(exp).toISOString(),
      error: null,
    };
  });
