/**
 * Trilha detalhada por job de exportação ("modo detalhado").
 *
 * Quando o usuário habilita o modo detalhado no painel, cada job incluído no
 * escopo do export vira uma linha em `export_job_records` com status,
 * tentativas e timestamps — permitindo investigar rapidamente qual job falhou
 * numa retomada, cruzando pelo `correlation_id`.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const RecordSchema = z.object({
  jobId: z.string().max(120),
  jobStatus: z.string().max(40),
  attempts: z.number().int().min(0).max(10_000).default(0),
  errorMessage: z.string().max(1000).nullable().optional(),
  jobStartedAt: z.string().max(40).nullable().optional(),
  jobFinishedAt: z.string().max(40).nullable().optional(),
});

export const recordExportJobRecords = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z
      .object({
        correlationId: z.string().min(1).max(120),
        auditId: z.string().uuid().nullable().optional(),
        records: z.array(RecordSchema).max(500),
      })
      .parse(data ?? {}),
  )
  .handler(async ({ data, context }) => {
    if (data.records.length === 0) return { inserted: 0 };
    const rows = data.records.map((r) => ({
      user_id: context.userId,
      audit_id: data.auditId ?? null,
      correlation_id: data.correlationId,
      job_id: r.jobId,
      job_status: r.jobStatus,
      attempts: r.attempts,
      error_message: r.errorMessage ?? null,
      job_started_at: r.jobStartedAt ?? null,
      job_finished_at: r.jobFinishedAt ?? null,
    }));
    const { error } = await context.supabase.from("export_job_records").insert(rows as never);
    if (error) throw new Error(error.message);
    return { inserted: rows.length };
  });

export const listExportJobRecords = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z
      .object({
        correlationId: z.string().max(120).optional(),
        limit: z.number().int().min(1).max(500).default(100),
      })
      .parse(data ?? {}),
  )
  .handler(async ({ data, context }) => {
    let query = context.supabase
      .from("export_job_records")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(data.limit);
    if (data.correlationId) query = query.eq("correlation_id", data.correlationId);
    const { data: rows, error } = await query;
    if (error) throw new Error(error.message);
    return { rows: rows ?? [] };
  });
