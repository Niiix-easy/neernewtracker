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

const FormatEnum = z.enum(["csv", "xlsx", "json", "pdf", "zip", "other"]);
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

const TimelineSchema = z
  .array(
    z.object({
      at: z.number().int().nonnegative(),
      kind: z.string().max(40),
      detail: z.string().max(500).optional(),
      phase: z.string().max(40).optional(),
      processed: z.number().int().nonnegative().optional(),
      total: z.number().int().nonnegative().optional(),
    }),
  )
  .max(500);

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
        /** Linha do tempo detalhada (transições de estado) do export. */
        timeline: TimelineSchema.optional(),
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
    if (data.timeline != null) patch.timeline = data.timeline;
    const { error } = await context.supabase
      .from("export_audit_log")
      .update(patch as never)
      .eq("id", data.id)
      .eq("user_id", context.userId);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/**
 * Expurga a trilha de auditoria do próprio usuário por idade e status.
 * Usada pela política de expiração exposta na UI do painel de exportações.
 */
export const purgeExportAudit = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z
      .object({
        olderThanDays: z.number().int().min(1).max(3650).default(30),
        statuses: z.array(StatusEnum).max(6).optional(),
      })
      .parse(data ?? {}),
  )
  .handler(async ({ data, context }) => {
    const { data: deleted, error } = await context.supabase.rpc("purge_export_audit", {
      _older_than_days: data.olderThanDays,
      _statuses: (data.statuses ?? null) as never,
    });
    if (error) throw new Error(error.message);
    return { deleted: Number(deleted ?? 0), olderThanDays: data.olderThanDays };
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
    return {
      rows: rows ?? [],
      total: count ?? 0,
      pageCount: rows?.length ?? 0,
      limit: data.limit,
      offset: data.offset,
      filters: {
        format: data.format ?? null,
        status: data.status ?? null,
        from: data.from ?? null,
        to: data.to ?? null,
        q: data.q ?? null,
      },
      generatedAt: new Date().toISOString(),
    };
  });

/**
 * Schema formal do JSON offline. Exposto na UI ("Detalhes do arquivo") para
 * auditoria — documenta campos, tipos e formato de datas do dump.
 */
export const EXPORT_AUDIT_JSON_SCHEMA = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  title: "ExportAuditOfflineDump",
  type: "object",
  required: ["generated_at", "filters", "total", "rows"],
  properties: {
    generated_at: { type: "string", format: "date-time", description: "ISO 8601 UTC" },
    filters: {
      type: "object",
      properties: {
        format: { type: ["string", "null"] },
        status: { type: ["string", "null"] },
        from: { type: ["string", "null"], description: "YYYY-MM-DD" },
        to: { type: ["string", "null"], description: "YYYY-MM-DD" },
        q: { type: ["string", "null"] },
      },
    },
    total: { type: "integer", minimum: 0 },
    total_expected: { type: "integer", minimum: 0 },
    total_delivered: { type: "integer", minimum: 0 },
    truncated: { type: "boolean" },
    consistent: { type: "boolean" },
    resumed_from: { type: "integer", minimum: 0, description: "Nº de linhas reaproveitadas de uma execução anterior" },
    sha256: {
      type: "string",
      pattern: "^[0-9a-f]{64}$",
      description: "SHA-256 hex do payload de rows (canonical JSON) para verificação anti-corrupção",
    },
    integrity: {
      type: "object",
      properties: {
        algo: { type: "string", enum: ["SHA-256"] },
        scope: { type: "string", enum: ["rows_payload"] },
      },
    },
    rows: {
      type: "array",
      items: {
        type: "object",
        required: ["id", "user_id", "format", "status", "started_at", "attempt_count"],
        properties: {
          id: { type: "string", format: "uuid" },
          user_id: { type: "string", format: "uuid" },
          actor_email: { type: ["string", "null"] },
          route: { type: "string" },
          format: { type: "string", enum: ["csv", "xlsx", "json", "pdf", "zip", "other"] },
          scope: { type: ["string", "null"] },
          filters: { type: "object" },
          correlation_id: { type: ["string", "null"] },
          status: {
            type: "string",
            enum: ["pending", "success", "error", "canceled", "rate_limited", "partial"],
          },
          attempt_count: { type: "integer", minimum: 1 },
          bytes: { type: ["integer", "null"], minimum: 0 },
          row_count: { type: ["integer", "null"], minimum: 0 },
          latency_ms: { type: ["integer", "null"], minimum: 0 },
          error_message: { type: ["string", "null"] },
          started_at: { type: "string", format: "date-time" },
          finished_at: { type: ["string", "null"], format: "date-time" },
        },
      },
    },
  },
} as const;

