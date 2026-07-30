/**
 * MÓDULO INDEPENDENTE — Central de jobs de exportação assíncrona do histórico
 * de retenção (/admin/retention-runs).
 *
 * Guarda status, tamanho, expiração e permite reenviar (rebaixar novamente) o
 * download de filtros grandes. Dono ou admin acessa; conteúdo expira.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/* eslint-disable @typescript-eslint/no-explicit-any */

export type RetentionExportJobRow = {
  id: string;
  correlation_id: string;
  format: string;
  scope: string;
  filters: Record<string, string | number | boolean | null>;
  status: string;
  rows_count: number;
  pages: number;
  size_bytes: number;
  filename: string | null;
  content_sha256: string | null;
  download_count: number;
  last_download_at: string | null;
  expires_at: string;
  error: string | null;
  started_at: string | null;
  finished_at: string | null;
  created_at: string;
};

const LIST_COLUMNS =
  "id,correlation_id,format,scope,filters,status,rows_count,pages,size_bytes,filename,content_sha256,download_count,last_download_at,expires_at,error,started_at,finished_at,created_at";

export function isJobExpired(job: Pick<RetentionExportJobRow, "expires_at">, now: Date = new Date()): boolean {
  const at = Date.parse(job.expires_at);
  return Number.isFinite(at) ? at <= now.getTime() : false;
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes < 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const createRetentionExportJob = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        format: z.enum(["csv", "json"]),
        scope: z.enum(["runs", "traces"]).default("runs"),
        filters: z.record(z.string(), z.any()).default({}),
        correlationId: z.string().min(4).max(120),
        ttlHours: z.number().int().min(1).max(168).default(24),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const { data: row, error } = await (context.supabase as any)
      .from("retention_export_jobs")
      .insert({
        user_id: context.userId,
        correlation_id: data.correlationId,
        format: data.format,
        scope: data.scope,
        filters: data.filters as any,
        status: "running",
        started_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + data.ttlHours * 3_600_000).toISOString(),
      })
      .select("id,correlation_id,expires_at")
      .single();
    if (error) throw new Error(error.message);
    return { job: row as { id: string; correlation_id: string; expires_at: string } };
  });

export const finishRetentionExportJob = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        status: z.enum(["done", "error", "canceled"]),
        rows: z.number().int().min(0).max(5_000_000).default(0),
        pages: z.number().int().min(0).max(100_000).default(0),
        sizeBytes: z.number().int().min(0).max(200_000_000).default(0),
        filename: z.string().max(200).optional(),
        content: z.string().max(20_000_000).optional(),
        sha256: z.string().max(80).optional(),
        error: z.string().max(600).optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const { error } = await (context.supabase as any)
      .from("retention_export_jobs")
      .update({
        status: data.status,
        rows_count: data.rows,
        pages: data.pages,
        size_bytes: data.sizeBytes,
        filename: data.filename ?? null,
        content: data.status === "done" ? data.content ?? null : null,
        content_sha256: data.sha256 ?? null,
        error: data.error ?? null,
        finished_at: new Date().toISOString(),
      })
      .eq("id", data.id)
      .eq("user_id", context.userId);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const listRetentionExportJobs = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ limit: z.number().int().min(1).max(200).default(50) }).parse(d ?? {}),
  )
  .handler(async ({ data, context }) => {
    const { data: rows, error } = await (context.supabase as any)
      .from("retention_export_jobs")
      .select(LIST_COLUMNS)
      .order("created_at", { ascending: false })
      .limit(data.limit);
    if (error) return { rows: [] as RetentionExportJobRow[], error: error.message };
    return { rows: (rows ?? []) as RetentionExportJobRow[], error: null as string | null };
  });

/** Reenvia o download: devolve o conteúdo salvo se o job não expirou. */
export const downloadRetentionExportJob = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { data: row, error } = await (context.supabase as any)
      .from("retention_export_jobs")
      .select("id,status,filename,content,content_sha256,format,expires_at,download_count")
      .eq("id", data.id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!row) return { ok: false as const, reason: "not_found" as const };
    if (row.status !== "done" || !row.content) return { ok: false as const, reason: "unavailable" as const };
    if (isJobExpired(row as any)) return { ok: false as const, reason: "expired" as const };

    await (context.supabase as any)
      .from("retention_export_jobs")
      .update({
        download_count: (row.download_count ?? 0) + 1,
        last_download_at: new Date().toISOString(),
      })
      .eq("id", data.id);

    return {
      ok: true as const,
      filename: (row.filename as string | null) ?? `retention-export.${row.format}`,
      content: row.content as string,
      sha256: (row.content_sha256 as string | null) ?? null,
      mimeType: row.format === "json" ? "application/json" : "text/csv;charset=utf-8",
    };
  });

export const deleteRetentionExportJob = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { error } = await (context.supabase as any)
      .from("retention_export_jobs")
      .delete()
      .eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/** Limpa conteúdo de jobs expirados (mantém o registro para auditoria). */
export const purgeExpiredRetentionExportJobs = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data: rows, error } = await (context.supabase as any)
      .from("retention_export_jobs")
      .update({ content: null, status: "expired" })
      .lte("expires_at", new Date().toISOString())
      .not("content", "is", null)
      .select("id");
    if (error) throw new Error(error.message);
    return { purged: (rows ?? []).length };
  });
