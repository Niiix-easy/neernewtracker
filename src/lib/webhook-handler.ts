/**
 * Núcleo de processamento de webhooks — extraído do route handler
 * para permitir testes unitários e reprocessamento manual.
 *
 * Server-only: usa `node:crypto`.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { appendLog, saveFailed } from "@/lib/webhook-store";
import {
  checkRateCloud,
  isDuplicateCloud,
  logEvent,
  markProcessedCloud,
} from "@/lib/webhook-persistence.server";

// Debounce da avaliação de regras: no máx 1 execução a cada 30s por worker.
let lastEval = 0;
function triggerNotify(): void {
  const now = Date.now();
  if (now - lastEval < 30_000) return;
  lastEval = now;
  void (async () => {
    try {
      const { evaluateAndNotify } = await import("@/lib/webhook-notifications.server");
      await evaluateAndNotify();
    } catch { /* best-effort */ }
  })();
}

export const KNOWN_PROVIDERS = new Set([
  "hotmart",
  "kiwify",
  "stripe",
  "mercadopago",
  "generic",
]);

export const REPLAY_WINDOW_MS = 5 * 60 * 1000;

/**
 * Segredo HMAC do provedor. Fail-closed: sem `WEBHOOK_SECRET_<PROVIDER>`
 * nem `WEBHOOK_SECRET` configurados, devolve `null` e o handler rejeita a
 * requisição (503) — nunca aceita um valor padrão conhecido publicamente.
 */
export function resolveSecret(provider: string): string | null {
  const key = `WEBHOOK_SECRET_${provider.toUpperCase()}`;
  return process.env[key] ?? process.env.WEBHOOK_SECRET ?? null;
}

export function verifySignature(secret: string, signedPayload: string, signature: string): boolean {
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

export async function hashBody(body: string): Promise<string> {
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
    void logEvent({ kind: "received", provider, ip });
    const rate = await checkRateCloud(provider, ip);
    if (!rate.allowed) {
      void logEvent({ kind: "rate_limited", provider, ip }); triggerNotify();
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
        provider, body: rawBody, signature, timestamp: timestampHeader,
        idempotencyKey: key, ip, reason: "missing_timestamp",
      });
      appendLog({
        provider, event: "missing_timestamp", level: "error",
        message: "Header X-Timestamp ausente ou inválido",
        idempotencyKey: key, failedId: failedRec.id, status,
        durationMs: Date.now() - started,
      });
      return json(status, { error: "missing_timestamp" });
    }
    if (Math.abs(Date.now() - tsNum) > REPLAY_WINDOW_MS) {
      const status = 401;
      const key = idempotencyKeyHeader ?? (await hashBody(rawBody));
      const failedRec = saveFailed({
        provider, body: rawBody, signature, timestamp: timestampHeader,
        idempotencyKey: key, ip, reason: "stale_timestamp",
      });
      appendLog({
        provider, event: "stale_timestamp", level: "error",
        message: `Timestamp fora da janela de ±${REPLAY_WINDOW_MS / 1000}s`,
        idempotencyKey: key, failedId: failedRec.id, status,
        durationMs: Date.now() - started,
      });
      return json(status, { error: "stale_timestamp" });
    }
  }

  const secret = resolveSecret(provider);
  if (!secret) {
    const status = 503;
    appendLog({
      provider, event: "secret_not_configured", level: "error",
      message: `Segredo de webhook não configurado para ${provider} (defina WEBHOOK_SECRET_${provider.toUpperCase()})`,
      status, durationMs: Date.now() - started,
    });
    return json(status, { error: "webhook_secret_not_configured" });
  }
  const signedPayload = `${timestampHeader}.${rawBody}`;

  if (!signature || !verifySignature(secret, signedPayload, signature)) {
    const status = 401;
    const key = idempotencyKeyHeader ?? (await hashBody(rawBody));
    void logEvent({ kind: "hmac_invalid", provider, ip, correlationId: key }); triggerNotify();
    const failedRec = saveFailed({
      provider, body: rawBody, signature, timestamp: timestampHeader,
      idempotencyKey: key, ip, reason: "invalid_signature",
    });
    appendLog({
      provider, event: "invalid_signature", level: "error",
      message: "HMAC inválido ou ausente",
      idempotencyKey: key, failedId: failedRec.id, status,
      durationMs: Date.now() - started,
    });
    return json(status, { error: "invalid_signature", failedId: failedRec.id });
  }

  const idempotencyKey = idempotencyKeyHeader ?? (await hashBody(rawBody));

  if (await isDuplicateCloud(provider, idempotencyKey)) {
    void logEvent({ kind: "duplicate", provider, ip, correlationId: idempotencyKey }); triggerNotify();
    appendLog({
      provider, event: "duplicate", level: "info",
      message: "Evento duplicado ignorado (idempotência)",
      idempotencyKey, status: 200,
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
      provider, body: rawBody, signature, timestamp: timestampHeader,
      idempotencyKey, ip, reason: "invalid_json",
    });
    appendLog({
      provider, event: "invalid_json", level: "error",
      message: "Corpo não é JSON válido",
      idempotencyKey, failedId: failedRec.id, status,
      durationMs: Date.now() - started,
    });
    return json(status, { error: "invalid_json", failedId: failedRec.id });
  }

  const eventName =
    (payload && typeof payload === "object" && "event" in payload
      ? String((payload as Record<string, unknown>).event)
      : null) ?? "unknown_event";

  await markProcessedCloud(provider, idempotencyKey);
  void logEvent({ kind: "processed", provider, ip, correlationId: idempotencyKey, message: eventName });

  appendLog({
    provider, event: eventName, level: "info",
    message: "Evento processado com sucesso (mock)",
    idempotencyKey, status: 200,
    durationMs: Date.now() - started,
  });
  return json(200, { ok: true, idempotencyKey });
}

export function signPayload(secret: string, timestamp: string, body: string): string {
  return `sha256=${createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex")}`;
}
