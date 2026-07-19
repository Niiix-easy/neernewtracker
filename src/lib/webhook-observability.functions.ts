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

const ReplayRequestSchema = ReplaySchema.extend({
  source: z.enum(["admin_ui", "admin_alert", "deep_link", "api"]).optional(),
});

export const replayByCorrelationId = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) => ReplayRequestSchema.parse(i))
  .handler(async ({ data, context }) => {
    const { data: isAdmin, error } = await context.supabase.rpc("has_role", {
      _user_id: context.userId,
      _role: "admin",
    });
    if (error) throw new Error("role_check_failed");
    if (!isAdmin) throw new Error("forbidden");

    // Resolve email do ator para o audit log (best-effort).
    let actorEmail: string | null = null;
    try {
      actorEmail = (context.claims as { email?: string } | undefined)?.email ?? null;
    } catch { /* claims format variance */ }

    const { getAttemptByCorrelationId, getFailed, appendReprocessAttempt, removeFailed } =
      await import("@/lib/webhook-store");
    const { beginReplayAudit, finishReplayAudit } = await import("@/lib/webhook-replay-audit.server");

    const attempt = getAttemptByCorrelationId(data.correlationId);
    if (!attempt) {
      const auditId = await beginReplayAudit({
        correlationId: data.correlationId, provider: "unknown",
        actorUserId: context.userId, actorEmail,
        source: data.source ?? "admin_ui",
      });
      if (auditId) await finishReplayAudit({ auditId, status: "not_found", httpStatus: 404, durationMs: 0, error: "correlation_not_found" });
      return { ok: false, error: "not_found" as const };
    }
    const failed = getFailed(attempt.failedId);
    if (!failed) {
      const auditId = await beginReplayAudit({
        correlationId: data.correlationId, provider: attempt.provider,
        failedId: attempt.failedId, idempotencyKey: attempt.idempotencyKey,
        actorUserId: context.userId, actorEmail,
        source: data.source ?? "admin_ui",
      });
      if (auditId) await finishReplayAudit({ auditId, status: "already_processed", httpStatus: 409, durationMs: 0, error: "already_processed" });
      return { ok: false, error: "already_processed" as const };
    }

    const auditId = await beginReplayAudit({
      correlationId: data.correlationId, provider: failed.provider,
      failedId: failed.id, idempotencyKey: failed.idempotencyKey,
      actorUserId: context.userId, actorEmail,
      source: data.source ?? "admin_ui",
    });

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
    let bodyJson: unknown = null;
    try {
      const clone = res.clone();
      bodyJson = await clone.json();
      const b = bodyJson as { duplicated?: boolean; error?: string };
      if (res.status === 200) status = b?.duplicated ? "duplicated" : "success";
      else errorMsg = b?.error ?? `http_${res.status}`;
    } catch {
      if (res.status === 200) status = "success";
      else errorMsg = `http_${res.status}`;
    }
    const durationMs = Date.now() - started;

    appendReprocessAttempt({
      provider: failed.provider,
      failedId: failed.id,
      idempotencyKey: failed.idempotencyKey,
      status,
      httpStatus: res.status,
      error: errorMsg,
      durationMs,
      actorSubject: context.userId,
      actorEmail: actorEmail ?? undefined,
      actorVia: "admin_replay",
    });

    if (auditId) {
      await finishReplayAudit({
        auditId, status, httpStatus: res.status, durationMs, error: errorMsg ?? null,
        resultDetail: (bodyJson ?? null) as Record<string, unknown> | null,
      });
    }

    if (status === "success") removeFailed(failed.id);
    return { ok: true, status, httpStatus: res.status, error: errorMsg };
  });

