/**
 * Endpoint público de webhooks.
 *
 * `/api/public/webhooks/{provider}` — recebe POST assinado com HMAC-SHA256.
 * `GET` retorna os últimos logs (protegido por `X-Admin-Token`).
 *
 * Fluxo:
 *  1. Lê o corpo cru e o header `X-Signature: sha256=<hex>`.
 *  2. Valida HMAC com `WEBHOOK_SECRET_{PROVIDER}` (fallback `WEBHOOK_SECRET`
 *     — em dev cai para `dev-mock-secret` para facilitar o teste local).
 *  3. Deduplica por `X-Idempotency-Key` (ou hash do corpo).
 *  4. Registra log estruturado (sucesso/erro) no store em memória.
 *
 * Quando o Cloud for ativado, o handler passará a gravar em
 * `public.webhook_events` via `supabaseAdmin` — o contrato HTTP não muda.
 */
import { createFileRoute } from "@tanstack/react-router";
import { createHmac, timingSafeEqual } from "node:crypto";
import {
  appendLog,
  isDuplicate,
  listLogs,
  markProcessed,
} from "@/lib/webhook-store";

const KNOWN_PROVIDERS = new Set([
  "hotmart",
  "kiwify",
  "stripe",
  "mercadopago",
  "generic",
]);

function resolveSecret(provider: string): string {
  const key = `WEBHOOK_SECRET_${provider.toUpperCase()}`;
  return (
    process.env[key] ??
    process.env.WEBHOOK_SECRET ??
    // Fallback só para dev/preview enquanto o Cloud não está ativo.
    "dev-mock-secret"
  );
}

function verifySignature(secret: string, body: string, signature: string): boolean {
  const normalized = signature.startsWith("sha256=") ? signature.slice(7) : signature;
  const expected = createHmac("sha256", secret).update(body).digest("hex");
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

function json(status: number, data: unknown): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

export const Route = createFileRoute("/api/public/webhooks/$provider")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        // Endpoint de inspeção — protegido por header simples.
        const adminToken = request.headers.get("x-admin-token");
        if (!adminToken || adminToken !== (process.env.WEBHOOKS_ADMIN_TOKEN ?? "dev-admin-token")) {
          return json(401, { error: "unauthorized" });
        }
        const provider = params.provider.toLowerCase();
        const filtered = listLogs().filter((l) => l.provider === provider);
        return json(200, { provider, count: filtered.length, logs: filtered });
      },

      POST: async ({ request, params }) => {
        const started = Date.now();
        const provider = params.provider.toLowerCase();

        if (!KNOWN_PROVIDERS.has(provider)) {
          const status = 404;
          appendLog({
            provider,
            event: "unknown_provider",
            level: "warn",
            message: `Provedor não suportado: ${provider}`,
            status,
            durationMs: Date.now() - started,
          });
          return json(status, { error: "unknown_provider" });
        }

        const rawBody = await request.text();
        const signature = request.headers.get("x-signature") ?? "";
        const secret = resolveSecret(provider);

        if (!signature || !verifySignature(secret, rawBody, signature)) {
          const status = 401;
          appendLog({
            provider,
            event: "invalid_signature",
            level: "error",
            message: "HMAC inválido ou ausente",
            status,
            durationMs: Date.now() - started,
          });
          return json(status, { error: "invalid_signature" });
        }

        const idempotencyKey =
          request.headers.get("x-idempotency-key") ?? (await hashBody(rawBody));

        if (isDuplicate(idempotencyKey)) {
          const status = 200;
          appendLog({
            provider,
            event: "duplicate",
            level: "info",
            message: "Evento duplicado ignorado (idempotência)",
            idempotencyKey,
            status,
            durationMs: Date.now() - started,
          });
          return json(status, { ok: true, duplicated: true });
        }

        let payload: unknown = null;
        try {
          payload = rawBody ? JSON.parse(rawBody) : null;
        } catch {
          const status = 400;
          appendLog({
            provider,
            event: "invalid_json",
            level: "error",
            message: "Corpo não é JSON válido",
            idempotencyKey,
            status,
            durationMs: Date.now() - started,
          });
          return json(status, { error: "invalid_json" });
        }

        try {
          const eventName =
            (payload && typeof payload === "object" && "event" in payload
              ? String((payload as Record<string, unknown>).event)
              : null) ?? "unknown_event";

          markProcessed(idempotencyKey);

          const status = 200;
          appendLog({
            provider,
            event: eventName,
            level: "info",
            message: "Evento processado com sucesso (mock)",
            idempotencyKey,
            status,
            durationMs: Date.now() - started,
          });
          return json(status, { ok: true, idempotencyKey });
        } catch (err) {
          const status = 500;
          appendLog({
            provider,
            event: "handler_failure",
            level: "error",
            message: err instanceof Error ? err.message : "Falha desconhecida",
            idempotencyKey,
            status,
            durationMs: Date.now() - started,
          });
          return json(status, { error: "handler_failure" });
        }
      },
    },
  },
});
