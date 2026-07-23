/**
 * Server functions para trilha de auditoria de exportações e rate limiting.
 *
 * Fluxo:
 *   1. Antes de exportar, front chama `checkExportRateLimit({ format })`.
 *      Se `allowed=false`, exibe mensagem e não gera arquivo.
 *   2. Ao iniciar, `beginExportAudit` grava linha `pending` e devolve o `id`.
 *   3. Ao concluir/falhar/cancelar, `finishExportAudit` atualiza o registro
 *      com status/bytes/latency/error_message/attempt_count.
 *   4. `listExportAudit` alimenta o painel `/admin/export-monitor` com
 *      métricas agregadas por formato/período.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const FormatEnum = z.enum(["csv", "json", "pdf", "zip", "other"]);
const StatusEnum = z.enum(["pending", "success", "error", "canceled", "rate_limited", "partial"]);

export const checkExportRateLimit = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z
      .object({
        format: FormatEnum,
        windowSeconds: z.number().int().min(1).max(3600).default(60),
        maxAttempts: z.number().int().min(1).max(1000).default(10),
      })
      .parse(data ?? {}),
  )
  .handler(async ({ data, context }) => {
    const { data: rows, error } = await context.supabase.rpc("check_export_rate_limit", {
      _format: data.format,
      _window_seconds: data.windowSeconds,
      _max_attempts: data.maxAttempts,
    });
    if (error) throw new Error(error.message);
    const row = Array.isArray(rows) ? rows[0] : rows;
    return {
      allowed: Boolean(row?.allowed ?? true),
      attempts: Number(row?.attempts ?? 0),
      windowSeconds: Number(row?.window_seconds ?? data.windowSeconds),
      maxAttempts: Number(row?.max_attempts ?? data.maxAttempts),
      retryAfterSeconds: Number(row?.retry_after_seconds ?? 0),
    };
  });

export const beginExportAudit = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z
      .object({
        format: FormatEnum,
        route: z.string().max(300).default(""),
        scope: z.string().max(120).nullable().optional(),
        filters: z.record(z.string(), z.unknown()).default({}),
        correlationId: z.string().max(120).nullable().optional(),
        attempt: z.number().int().min(1).max(20).default(1),
      })
      .parse(data ?? {}),
  )
  .handler(async ({ data, context }) => {
    // Idempotência real: `claim_export_audit` insere ou devolve a linha
    // existente para o par (user_id, correlation_id). Se já estiver em
    // 'success', 'canceled' ou 'rate_limited', devolve `reused=true` e o
    // cliente deve tratar como noop — nenhum arquivo novo é gerado.
    const { data: rows, error } = await context.supabase.rpc("claim_export_audit", {
      _format: data.format,
      _route: data.route,
      _scope: (data.scope ?? null) as never,
      _filters: (data.filters ?? {}) as never,
      _correlation_id: (data.correlationId ?? null) as never,
      _attempt: data.attempt,
    });
    if (error) throw new Error(error.message);
    const row = Array.isArray(rows) ? rows[0] : rows;
    return {
      id: row.id as string,
      startedAt: row.started_at as string,
      status: row.status as string,
      reused: Boolean(row.reused),
    };
  });

export const finishExportAudit = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        status: StatusEnum,
        bytes: z.number().int().min(0).nullable().optional(),
        rowCount: z.number().int().min(0).nullable().optional(),
        latencyMs: z.number().int().min(0).nullable().optional(),
        errorMessage: z.string().max(2000).nullable().optional(),
        attempt: z.number().int().min(1).max(20).optional(),
      })
      .parse(data ?? {}),
  )
  .handler(async ({ data, context }) => {
    const patch: Record<string, unknown> = {
      status: data.status,
      finished_at: new Date().toISOString(),
    };
    if (data.bytes != null) patch.bytes = data.bytes;
    if (data.rowCount != null) patch.row_count = data.rowCount;
    if (data.latencyMs != null) patch.latency_ms = data.latencyMs;
    if (data.errorMessage != null) patch.error_message = data.errorMessage;
    if (data.attempt != null) patch.attempt_count = data.attempt;
    const { error } = await context.supabase
      .from("export_audit_log")
      .update(patch as never)
      .eq("id", data.id)
      .eq("user_id", context.userId);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const listExportAudit = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z
      .object({
        limit: z.number().int().min(1).max(1000).default(50),
        offset: z.number().int().min(0).max(1_000_000).default(0),
        format: FormatEnum.optional(),
        status: StatusEnum.optional(),
        from: z.string().optional(),
        to: z.string().optional(),
        /** Busca server-side em actor_email/route/correlation_id/error_message. */
        q: z.string().max(200).optional(),
      })
      .parse(data ?? {}),
  )
  .handler(async ({ data, context }) => {
    let query = context.supabase
      .from("export_audit_log")
      .select("*", { count: "exact" })
      .order("started_at", { ascending: false })
      .range(data.offset, data.offset + data.limit - 1);
    if (data.format) query = query.eq("format", data.format);
    if (data.status) query = query.eq("status", data.status);
    if (data.from) query = query.gte("started_at", new Date(`${data.from}T00:00:00`).toISOString());
    if (data.to) query = query.lte("started_at", new Date(`${data.to}T23:59:59.999`).toISOString());
    if (data.q && data.q.trim()) {
      const like = `%${data.q.trim().replace(/[%_]/g, (m) => `\\${m}`)}%`;
      query = query.or(
        `actor_email.ilike.${like},route.ilike.${like},correlation_id.ilike.${like},error_message.ilike.${like}`,
      );
    }
    const { data: rows, error, count } = await query;
    if (error) throw new Error(error.message);
    return { rows: rows ?? [], total: count ?? 0 };
  });
