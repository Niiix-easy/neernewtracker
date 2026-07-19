/**
 * Server functions para tendências, alertas de persistência/HMAC e replay
 * manual por correlationId.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const providerSchema = z.string().max(50).regex(/^[a-z0-9_-]+$/).optional();

const TrendsSchema = z.object({
  from: z.string().optional(),
  to: z.string().optional(),
  provider: providerSchema,
  bucketMinutes: z.number().int().min(1).max(1440).optional(),
});

const AlertsSchema = z.object({
  windowMin: z.number().int().min(1).max(1440).optional(),
});

const ReplaySchema = z.object({
  correlationId: z.string().min(1).max(200),
});

export const fetchWebhookTrends = createServerFn({ method: "POST" })
  .inputValidator((i: unknown) => TrendsSchema.parse(i))
  .handler(async ({ data }) => {
    const { getWebhookTrends } = await import("@/lib/webhook-persistence.server");
    return getWebhookTrends(data);
  });

export const fetchPersistenceAlerts = createServerFn({ method: "POST" })
  .inputValidator((i: unknown) => AlertsSchema.parse(i))
  .handler(async ({ data }) => {
    const { getPersistenceAlerts } = await import("@/lib/webhook-persistence.server");
    return getPersistenceAlerts(data);
  });

export const fetchCloudStatus = createServerFn({ method: "POST" })
  .inputValidator((i: unknown) => AlertsSchema.parse(i))
  .handler(async ({ data }) => {
    const { getCloudStatus } = await import("@/lib/webhook-persistence.server");
    return getCloudStatus(data);
  });

export const replayByCorrelationId = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) => ReplaySchema.parse(i))
  .handler(async ({ data, context }) => {
    const { data: isAdmin, error } = await context.supabase.rpc("has_role", {
      _user_id: context.userId,
      _role: "admin",
    });
    if (error) throw new Error("role_check_failed");
    if (!isAdmin) throw new Error("forbidden");

    const { getAttemptByCorrelationId, getFailed, appendReprocessAttempt, removeFailed } =
      await import("@/lib/webhook-store");
    const attempt = getAttemptByCorrelationId(data.correlationId);
    if (!attempt) return { ok: false, error: "not_found" as const };
    const failed = getFailed(attempt.failedId);
    if (!failed) return { ok: false, error: "already_processed" as const };

    const { processWebhook } = await import("@/lib/webhook-handler");
    const started = Date.now();
    const res = await processWebhook({
      provider: failed.provider,
      rawBody: failed.body,
      signature: failed.signature,
      timestampHeader: failed.timestamp,
      idempotencyKeyHeader: failed.idempotencyKey,
      ip: failed.ip,
      admin: true,
    });

    let status: "success" | "duplicated" | "failed" = "failed";
    let errorMsg: string | undefined;
    try {
      const clone = res.clone();
      const body = await clone.json();
      if (res.status === 200) status = body?.duplicated ? "duplicated" : "success";
      else errorMsg = body?.error ?? `http_${res.status}`;
    } catch {
      if (res.status === 200) status = "success";
      else errorMsg = `http_${res.status}`;
    }

    appendReprocessAttempt({
      provider: failed.provider,
      failedId: failed.id,
      idempotencyKey: failed.idempotencyKey,
      status,
      httpStatus: res.status,
      error: errorMsg,
      durationMs: Date.now() - started,
      actorSubject: context.userId,
      actorVia: "admin_replay",
    });

    if (status === "success") removeFailed(failed.id);
    return { ok: true, status, httpStatus: res.status, error: errorMsg };
  });
