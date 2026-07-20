/**
 * Admin: listar e reprocessar webhook_events.
 *
 * `webhook_events` armazena o log estruturado das ingestões. Para
 * reprocessar uma falha (kind='error'), reaproveitamos o buffer de
 * `webhook-store` (falhas persistidas por correlation_id) e chamamos o
 * mesmo pipeline usado pelo painel de tentativas. Cada tentativa é
 * gravada em `webhook_event_reprocess_attempts` para auditoria.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { processWebhook } from "@/lib/webhook-handler";
import {
  appendReprocessAttempt,
  getFailed,
  listFailed,
  removeFailed,
  type ReprocessStatus,
} from "@/lib/webhook-store";

const listSchema = z
  .object({
    provider: z.string().max(50).optional(),
    kind: z.string().max(50).optional(),
    onlyErrors: z.boolean().default(false),
    from: z.string().optional(),
    to: z.string().optional(),
    page: z.number().int().min(1).max(1000).default(1),
    pageSize: z.number().int().min(1).max(200).default(25),
  })
  .default({ onlyErrors: false, page: 1, pageSize: 25 });

export const listWebhookEvents = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((raw: unknown) => listSchema.parse(raw))
  .handler(async ({ data, context }) => {
    const start = (data.page - 1) * data.pageSize;
    const end = start + data.pageSize - 1;
    let q = context.supabase
      .from("webhook_events")
      .select("*", { count: "exact" })
      .order("occurred_at", { ascending: false })
      .range(start, end);
    if (data.provider) q = q.eq("provider", data.provider);
    if (data.kind) q = q.eq("kind", data.kind);
    if (data.onlyErrors) q = q.eq("kind", "error");
    if (data.from) q = q.gte("occurred_at", data.from);
    if (data.to) q = q.lte("occurred_at", data.to);
    const { data: rows, count, error } = await q;
    if (error) throw new Error(error.message);
    return { rows: rows ?? [], total: count ?? 0, page: data.page, pageSize: data.pageSize };
  });

const reprocessSchema = z.object({
  eventId: z.string().uuid(),
});

export const reprocessWebhookEvent = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((raw: unknown) => reprocessSchema.parse(raw))
  .handler(async ({ data, context }) => {
    const { data: ev, error } = await context.supabase
      .from("webhook_events")
      .select("id, provider, kind, correlation_id, message, occurred_at, ip")
      .eq("id", data.eventId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!ev) throw new Error("evento não encontrado");

    // localiza o payload original no buffer de falhas pelo correlation_id/provider
    const provider = ev.provider.toLowerCase();
    const failed = ev.correlation_id
      ? listFailed().find(
          (f) => f.provider === provider && (f.id === ev.correlation_id || f.idempotencyKey === ev.correlation_id),
        )
      : undefined;

    const { data: actorClaims } = await context.supabase.auth.getUser();
    const actorEmail = actorClaims?.user?.email ?? null;
    const actorUserId = actorClaims?.user?.id ?? null;

    const started = Date.now();
    let status: ReprocessStatus | "not_found" = "failed";
    let httpStatus: number | undefined;
    let errorMsg: string | undefined;

    if (!failed) {
      status = "not_found";
      errorMsg = "payload original ausente no buffer (retention expirada)";
    } else {
      const stored = getFailed(failed.id);
      if (!stored) {
        status = "not_found";
        errorMsg = "payload já removido";
      } else {
        try {
          const res = await processWebhook({
            provider,
            rawBody: stored.body,
            signature: stored.signature,
            timestampHeader: stored.timestamp,
            idempotencyKeyHeader: stored.idempotencyKey,
            ip: stored.ip,
            admin: true,
          });
          httpStatus = res.status;
          if (res.status === 200) {
            let duplicated = false;
            try {
              const body = await res.clone().json();
              duplicated = !!body?.duplicated;
            } catch { /* noop */ }
            status = duplicated ? "duplicated" : "success";
            if (status === "success") removeFailed(stored.id);
          } else {
            try {
              const body = await res.clone().json();
              errorMsg = body?.error ?? `http_${res.status}`;
            } catch {
              errorMsg = `http_${res.status}`;
            }
          }
        } catch (e) {
          errorMsg = e instanceof Error ? e.message : String(e);
        }

        appendReprocessAttempt({
          provider,
          failedId: stored.id,
          idempotencyKey: stored.idempotencyKey,
          status: (status === "success" || status === "duplicated" ? status : "failed") as ReprocessStatus,
          httpStatus: httpStatus ?? 0,
          error: errorMsg,
          durationMs: Date.now() - started,
          actorEmail: actorEmail ?? undefined,
        });
      }
    }

    const { error: insErr } = await context.supabase
      .from("webhook_event_reprocess_attempts")
      .insert({
        event_id: ev.id,
        provider,
        correlation_id: ev.correlation_id,
        status,
        http_status: httpStatus ?? null,
        error: errorMsg ?? null,
        duration_ms: Date.now() - started,
        actor_email: actorEmail,
        actor_user_id: actorUserId,
      });
    if (insErr) throw new Error(insErr.message);

    return { status, httpStatus, error: errorMsg, durationMs: Date.now() - started };
  });

const attemptsSchema = z
  .object({
    eventId: z.string().uuid().optional(),
    provider: z.string().max(50).optional(),
    status: z.enum(["success", "duplicated", "failed", "not_found"]).optional(),
    page: z.number().int().min(1).max(1000).default(1),
    pageSize: z.number().int().min(1).max(200).default(25),
  })
  .default({ page: 1, pageSize: 25 });

export const listWebhookEventReprocessAttempts = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((raw: unknown) => attemptsSchema.parse(raw))
  .handler(async ({ data, context }) => {
    const start = (data.page - 1) * data.pageSize;
    const end = start + data.pageSize - 1;
    let q = context.supabase
      .from("webhook_event_reprocess_attempts")
      .select("*", { count: "exact" })
      .order("created_at", { ascending: false })
      .range(start, end);
    if (data.eventId) q = q.eq("event_id", data.eventId);
    if (data.provider) q = q.eq("provider", data.provider);
    if (data.status) q = q.eq("status", data.status);
    const { data: rows, count, error } = await q;
    if (error) throw new Error(error.message);
    return { rows: rows ?? [], total: count ?? 0, page: data.page, pageSize: data.pageSize };
  });
