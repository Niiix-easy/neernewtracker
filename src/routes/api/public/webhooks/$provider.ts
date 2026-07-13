/**
 * Endpoint público de webhooks.
 *
 * POST `/api/public/webhooks/{provider}` — recebe evento assinado.
 * GET  `/api/public/webhooks/{provider}` — lista logs (X-Admin-Token).
 * POST `/api/public/webhooks/{provider}?action=reprocess&id=<failedId>`
 *      — reprocessa uma requisição falha guardada (X-Admin-Token).
 *
 * Defesas:
 *  1. Rate limit sliding-window (60 req/min por IP+provedor) → 429.
 *  2. Replay protection: header `X-Timestamp` (unix ms) obrigatório e
 *     dentro de ±5 min. A assinatura HMAC cobre `timestamp.body`.
 *  3. HMAC-SHA256 com timingSafeEqual.
 *  4. Idempotência via `X-Idempotency-Key` (fallback hash do corpo), TTL 24h.
 *  5. Falhas ficam guardadas em memória para reprocessamento manual;
 *     idempotência é preservada (reprocessar um payload já efetivado
 *     retorna `duplicated:true`).
 */
import { createFileRoute } from "@tanstack/react-router";
import { createHmac, timingSafeEqual } from "node:crypto";
import {
  appendLog,
  checkRate,
  getFailed,
  isDuplicate,
  listFailed,
  listLogs,
  markProcessed,
  removeFailed,
  saveFailed,
} from "@/lib/webhook-store";

const KNOWN_PROVIDERS = new Set([
  "hotmart",
  "kiwify",
  "stripe",
  "mercadopago",
  "generic",
]);

const REPLAY_WINDOW_MS = 5 * 60 * 1000;

function resolveSecret(provider: string): string {
  const key = `WEBHOOK_SECRET_${provider.toUpperCase()}`;
  return process.env[key] ?? process.env.WEBHOOK_SECRET ?? "dev-mock-secret";
}

function verifySignature(secret: string, signedPayload: string, signature: string): boolean {
  const normalized = signature.startsWith("sha256=") ? signature.slice(7) : signature;
  const expected = createHmac("sha256", secret).update(signedPayload).digest("hex");
  const a = Buffer.from(normalized, "hex");
  const b = Buffer.from(expected, "hex");
  if (a.length !== b.length || a.length === 0) return false;
  try {
    return timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

async function hashBody(body: string): Promise<string> {
  const buf = new TextEncoder().encode(body);
  const digest = await crypto.subtle.digest("SHA-256", buf);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function json(status: number, data: unknown, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...(extraHeaders ?? {}) },
  });
}

function clientIp(request: Request): string {
  return (
    request.headers.get("cf-connecting-ip") ??
    request.headers.get("x-real-ip") ??
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    "0.0.0.0"
  );
}

function isAdmin(request: Request): boolean {
  const token = request.headers.get("x-admin-token");
  return !!token && token === (process.env.WEBHOOKS_ADMIN_TOKEN ?? "dev-admin-token");
}

/**
 * Núcleo de processamento — reutilizado pelo POST normal e pelo reprocess.
 * Retorna Response já formatada e escreve nos stores.
 */
export async function processWebhook(opts: {
  provider: string;
  rawBody: string;
  signature: string;
  timestampHeader: string;
  idempotencyKeyHeader: string | null;
  ip: string;
  /** Se true, ignora rate limit e replay (reprocess admin). */
  admin?: boolean;
}): Promise<Response> {
  const started = Date.now();
  const { provider, rawBody, signature, timestampHeader, idempotencyKeyHeader, ip, admin } = opts;

  if (!KNOWN_PROVIDERS.has(provider)) {
    appendLog({
      provider,
      event: "unknown_provider",
      level: "warn",
      message: `Provedor não suportado: ${provider}`,
      status: 404,
      durationMs: Date.now() - started,
    });
    return json(404, { error: "unknown_provider" });
  }

  if (!admin) {
    const rate = checkRate(provider, ip);
    if (!rate.allowed) {
      appendLog({
        provider,
        event: "rate_limited",
        level: "warn",
        message: `Rate limit excedido para ${ip}`,
        status: 429,
        durationMs: Date.now() - started,
      });
      return json(
        429,
        { error: "rate_limited", retryAfterMs: rate.resetInMs },
        { "retry-after": String(Math.ceil(rate.resetInMs / 1000)) },
      );
    }
  }

  const tsNum = Number(timestampHeader);
  if (!admin) {
    if (!timestampHeader || !Number.isFinite(tsNum)) {
      const status = 400;
      const key = idempotencyKeyHeader ?? (await hashBody(rawBody));
      const failedRec = saveFailed({
        provider,
        body: rawBody,
        signature,
        timestamp: timestampHeader,
        idempotencyKey: key,
        ip,
        reason: "missing_timestamp",
      });
      appendLog({
        provider,
        event: "missing_timestamp",
        level: "error",
        message: "Header X-Timestamp ausente ou inválido",
        idempotencyKey: key,
        failedId: failedRec.id,
        status,
        durationMs: Date.now() - started,
      });
      return json(status, { error: "missing_timestamp" });
    }
    if (Math.abs(Date.now() - tsNum) > REPLAY_WINDOW_MS) {
      const status = 401;
      const key = idempotencyKeyHeader ?? (await hashBody(rawBody));
      const failedRec = saveFailed({
        provider,
        body: rawBody,
        signature,
        timestamp: timestampHeader,
        idempotencyKey: key,
        ip,
        reason: "stale_timestamp",
      });
      appendLog({
        provider,
        event: "stale_timestamp",
        level: "error",
        message: `Timestamp fora da janela de ±${REPLAY_WINDOW_MS / 1000}s`,
        idempotencyKey: key,
        failedId: failedRec.id,
        status,
        durationMs: Date.now() - started,
      });
      return json(status, { error: "stale_timestamp" });
    }
  }

  const secret = resolveSecret(provider);
  const signedPayload = `${timestampHeader}.${rawBody}`;

  if (!signature || !verifySignature(secret, signedPayload, signature)) {
    const status = 401;
    const key = idempotencyKeyHeader ?? (await hashBody(rawBody));
    const failedRec = saveFailed({
      provider,
      body: rawBody,
      signature,
      timestamp: timestampHeader,
      idempotencyKey: key,
      ip,
      reason: "invalid_signature",
    });
    appendLog({
      provider,
      event: "invalid_signature",
      level: "error",
      message: "HMAC inválido ou ausente",
      idempotencyKey: key,
      failedId: failedRec.id,
      status,
      durationMs: Date.now() - started,
    });
    return json(status, { error: "invalid_signature", failedId: failedRec.id });
  }

  const idempotencyKey = idempotencyKeyHeader ?? (await hashBody(rawBody));

  if (isDuplicate(idempotencyKey)) {
    appendLog({
      provider,
      event: "duplicate",
      level: "info",
      message: "Evento duplicado ignorado (idempotência)",
      idempotencyKey,
      status: 200,
      durationMs: Date.now() - started,
    });
    return json(200, { ok: true, duplicated: true });
  }

  let payload: unknown = null;
  try {
    payload = rawBody ? JSON.parse(rawBody) : null;
  } catch {
    const status = 400;
    const failedRec = saveFailed({
      provider,
      body: rawBody,
      signature,
      timestamp: timestampHeader,
      idempotencyKey,
      ip,
      reason: "invalid_json",
    });
    appendLog({
      provider,
      event: "invalid_json",
      level: "error",
      message: "Corpo não é JSON válido",
      idempotencyKey,
      failedId: failedRec.id,
      status,
      durationMs: Date.now() - started,
    });
    return json(status, { error: "invalid_json", failedId: failedRec.id });
  }

  const eventName =
    (payload && typeof payload === "object" && "event" in payload
      ? String((payload as Record<string, unknown>).event)
      : null) ?? "unknown_event";

  markProcessed(idempotencyKey);

  appendLog({
    provider,
    event: eventName,
    level: "info",
    message: "Evento processado com sucesso (mock)",
    idempotencyKey,
    status: 200,
    durationMs: Date.now() - started,
  });
  return json(200, { ok: true, idempotencyKey });
}

export const Route = createFileRoute("/api/public/webhooks/$provider")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        if (!isAdmin(request)) return json(401, { error: "unauthorized" });
        const provider = params.provider.toLowerCase();
        const providerLogs = listLogs().filter((l) => l.provider === provider);
        const providerFailed = listFailed().filter((f) => f.provider === provider);
        return json(200, {
          provider,
          count: providerLogs.length,
          logs: providerLogs,
          failed: providerFailed.map((f) => ({
            id: f.id,
            reason: f.reason,
            idempotencyKey: f.idempotencyKey,
            createdAt: f.createdAt,
            preview: f.body.slice(0, 120),
          })),
        });
      },

      POST: async ({ request, params }) => {
        const url = new URL(request.url);
        const provider = params.provider.toLowerCase();

        // Reprocessamento manual (admin only).
        if (url.searchParams.get("action") === "reprocess") {
          if (!isAdmin(request)) return json(401, { error: "unauthorized" });
          const id = url.searchParams.get("id");
          if (!id) return json(400, { error: "missing_id" });
          const failed = getFailed(id);
          if (!failed) return json(404, { error: "not_found" });
          if (failed.provider !== provider) return json(400, { error: "provider_mismatch" });

          const res = await processWebhook({
            provider,
            rawBody: failed.body,
            signature: failed.signature,
            timestampHeader: failed.timestamp,
            idempotencyKeyHeader: failed.idempotencyKey,
            ip: failed.ip,
            admin: true,
          });
          // Sucesso ou duplicata → remove da fila de falhas.
          if (res.status === 200) removeFailed(id);
          return res;
        }

        const rawBody = await request.text();
        return processWebhook({
          provider,
          rawBody,
          signature: request.headers.get("x-signature") ?? "",
          timestampHeader: request.headers.get("x-timestamp") ?? "",
          idempotencyKeyHeader: request.headers.get("x-idempotency-key"),
          ip: clientIp(request),
        });
      },
    },
  },
});
