/**
 * Server functions para operações administrativas de webhooks.
 * Substituem chamadas client -> HTTP admin endpoint (que exigiam token
 * compartilhado no browser). Executam no servidor e leem/escrevem o
 * webhook-store diretamente, sem expor segredos ao bundle do cliente.
 *
 * O gating de admin permanece client-side (useRequireRole("admin") em
 * /webhooks) até que uma auth real (Lovable Cloud) esteja disponível
 * para validar `context.userId` + `has_role('admin')` server-side.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { processWebhook } from "@/lib/webhook-handler";
import {
  appendReprocessAttempt,
  getAlertSettings,
  getAttemptByCorrelationId,
  getFailed,
  getRetentionState,
  listFailed,
  listLogs,
  listReprocessAttempts,
  pruneOldAttempts,
  queryAttemptViews,
  queryReprocessAttempts,
  recordAttemptView,
  removeFailed,
  REPROCESS_RETENTION_MS,
  setAlertSettings,
  type ReprocessStatus,
} from "@/lib/webhook-store";


const providerSchema = z.object({
  provider: z.string().min(1).max(50).regex(/^[a-z0-9_-]+$/),
});

export const getWebhookAdminView = createServerFn({ method: "GET" })
  .inputValidator((data) => providerSchema.parse(data))
  .handler(async ({ data }) => {
    const provider = data.provider.toLowerCase();
    const logs = listLogs().filter((l) => l.provider === provider);
    const failed = listFailed()
      .filter((f) => f.provider === provider)
      .map((f) => ({
        id: f.id,
        reason: f.reason,
        idempotencyKey: f.idempotencyKey,
        createdAt: f.createdAt,
        preview: f.body.slice(0, 120),
      }));
    const attempts = listReprocessAttempts().filter((a) => a.provider === provider);
    return { provider, logs, failed, attempts };
  });

const reprocessSchema = providerSchema.extend({
  id: z.string().min(1).max(200),
  actor: z
    .object({
      subject: z.string().max(200).optional(),
      email: z.string().email().max(200).optional(),
    })
    .optional(),
});

export const reprocessFailedWebhook = createServerFn({ method: "POST" })
  .inputValidator((data) => reprocessSchema.parse(data))
  .handler(async ({ data }) => {
    const provider = data.provider.toLowerCase();
    const failed = getFailed(data.id);
    if (!failed) return { ok: false, error: "not_found" as const, httpStatus: 404 };
    if (failed.provider !== provider) {
      return { ok: false, error: "provider_mismatch" as const, httpStatus: 400 };
    }

    const started = Date.now();
    const res = await processWebhook({
      provider,
      rawBody: failed.body,
      signature: failed.signature,
      timestampHeader: failed.timestamp,
      idempotencyKeyHeader: failed.idempotencyKey,
      ip: failed.ip,
      admin: true,
    });

    let status: ReprocessStatus = "failed";
    let errorMsg: string | undefined;
    let duplicated = false;
    if (res.status === 200) {
      try {
        const body = await res.clone().json();
        duplicated = !!body?.duplicated;
        status = duplicated ? "duplicated" : "success";
      } catch {
        status = "success";
      }
    } else {
      try {
        const body = await res.clone().json();
        errorMsg = body?.error ?? `http_${res.status}`;
      } catch {
        errorMsg = `http_${res.status}`;
      }
    }

    const rec = appendReprocessAttempt({
      provider,
      failedId: data.id,
      idempotencyKey: failed.idempotencyKey,
      status,
      httpStatus: res.status,
      error: errorMsg,
      durationMs: Date.now() - started,
      actorSubject: data.actor?.subject,
      actorEmail: data.actor?.email,
      actorVia: data.actor ? "mock" : undefined,
    });

    if (status === "success") removeFailed(data.id);
    return {
      ok: res.ok,
      duplicated,
      httpStatus: res.status,
      error: errorMsg,
      correlationId: rec.correlationId,
    };
  });

/** Job de limpeza manual — expira registros além da política de retenção.
 *  Enquanto o Cloud não estiver ativo, atua sobre o buffer em memória do
 *  worker. Com Cloud, este handler deve virar um DELETE agendado. */
export const cleanupReprocessHistory = createServerFn({ method: "POST" }).handler(async () => {
  const removed = pruneOldAttempts();
  const state = getRetentionState();
  return { removed, retentionMs: REPROCESS_RETENTION_MS, state };
});

/** Estado observável do job de retenção para o painel admin. */
export const getRetentionStatus = createServerFn({ method: "GET" }).handler(async () => {
  const state = getRetentionState();
  const attemptsTotal = listReprocessAttempts().length;
  return { ...state, attemptsTotal };
});

const attemptQuerySchema = z.object({
  provider: z.string().max(50).regex(/^[a-z0-9_-]+$/).optional(),
  status: z.enum(["success", "duplicated", "failed"]).optional(),
  actor: z.string().max(200).optional(),
  q: z.string().max(200).optional(),
  from: z.string().max(40).optional(),
  to: z.string().max(40).optional(),
  sortBy: z.enum(["at", "provider", "actor", "status", "correlationId"]).optional(),
  sortDir: z.enum(["asc", "desc"]).optional(),
  page: z.number().int().min(1).max(10000).optional(),
  pageSize: z.number().int().min(1).max(200).optional(),
});

/** Filtro/ordenação/paginação server-side — fonte de verdade para a UI. */
export const listReprocessAttemptsPaged = createServerFn({ method: "GET" })
  .inputValidator((data) => attemptQuerySchema.parse(data))
  .handler(async ({ data }) => queryReprocessAttempts(data));

const viewSchema = z.object({
  correlationId: z.string().min(1).max(200),
  source: z.enum(["deep_link", "modal", "admin_alert"]).default("modal"),
  userAgent: z.string().max(500).optional(),
  actor: z
    .object({
      subject: z.string().max(200).optional(),
      email: z.string().email().max(200).optional(),
    })
    .optional(),
});

/** Retorna a tentativa por correlationId e registra a visualização. */
export const openAttemptByCorrelationId = createServerFn({ method: "POST" })
  .inputValidator((data) => viewSchema.parse(data))
  .handler(async ({ data }) => {
    const attempt = getAttemptByCorrelationId(data.correlationId);
    if (!attempt) return { ok: false as const, error: "not_found" as const };
    recordAttemptView({
      correlationId: attempt.correlationId,
      provider: attempt.provider,
      source: data.source,
      actorSubject: data.actor?.subject,
      actorEmail: data.actor?.email,
      userAgent: data.userAgent,
    });
    return { ok: true as const, attempt };
  });


const viewsQuerySchema = z.object({
  provider: z.string().max(50).regex(/^[a-z0-9_-]+$/).optional(),
  source: z.enum(["deep_link", "modal", "admin_alert"]).optional(),
  from: z.string().max(40).optional(),
  to: z.string().max(40).optional(),
  q: z.string().max(200).optional(),
  sortBy: z.enum(["at", "provider", "correlationId"]).optional(),
  sortDir: z.enum(["asc", "desc"]).optional(),
  page: z.number().int().min(1).max(10000).optional(),
  pageSize: z.number().int().min(1).max(200).optional(),
});


/** Histórico paginado de visualizações por correlationId (deep link/modal). */
export const listAttemptViewsPaged = createServerFn({ method: "GET" })
  .inputValidator((data) => viewsQuerySchema.parse(data))
  .handler(async ({ data }) => queryAttemptViews(data));

// ---------- Config de alertas ----------

const thresholdField = z
  .number({ invalid_type_error: "Informe um número inteiro." })
  .int({ message: "Use um número inteiro (sem casas decimais)." })
  .min(1, { message: "O limite deve ser no mínimo 1." })
  .max(1000, { message: "O limite deve ser no máximo 1000." });

export const alertSettingsSchema = z.object({
  providerFailureThreshold: thresholdField.optional(),
  correlationFailureThreshold: thresholdField.optional(),
  windowMs: z
    .number({ invalid_type_error: "Informe um número inteiro." })
    .int({ message: "Use um número inteiro (sem casas decimais)." })
    .min(60_000, { message: "A janela deve ser no mínimo 1 minuto." })
    .max(24 * 60 * 60_000, { message: "A janela deve ser no máximo 1440 minutos (24 h)." })
    .optional(),
});


export const getAlertSettingsFn = createServerFn({ method: "GET" }).handler(async () =>
  getAlertSettings(),
);

export const setAlertSettingsFn = createServerFn({ method: "POST" })
  .inputValidator((data) => alertSettingsSchema.parse(data))
  .handler(async ({ data }) => setAlertSettings(data));

