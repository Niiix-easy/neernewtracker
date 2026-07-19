/**
 * Guard server-side de autorização admin — usado em todas as rotas
 * `/api/admin/*` e nos endpoints administrativos de webhooks.
 *
 * Aceita dois esquemas (ambos server-side, resistentes a token colado
 * em URL/logs — o cliente precisa ter posse do segredo):
 *
 *  1. `Authorization: Bearer <token>.<hmac>` — token compacto assinado
 *     com HMAC-SHA256 sobre `<token>` usando ADMIN_SIGNING_SECRET.
 *     Formato: `admin:<userId>:<expiresAtEpochMs>.<hex>`.
 *  2. `x-admin-token: <shared-secret>` — segredo compartilhado
 *     (WEBHOOKS_ADMIN_TOKEN). Fallback para dev/curl.
 *
 * Retorna 401 quando não há credencial e 403 quando a credencial
 * existe mas é inválida/expirada.
 *
 * Server-only: usa `node:crypto`.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

export type AdminAuthResult =
  | { ok: true; subject: string; via: "bearer" | "shared" }
  | { ok: false; status: 401 | 403; error: string };

function adminSecret(): string | null {
  return (
    process.env.ADMIN_SIGNING_SECRET ??
    process.env.WEBHOOKS_ADMIN_TOKEN ??
    null
  );
}

function sharedToken(): string | null {
  return process.env.WEBHOOKS_ADMIN_TOKEN ?? null;
}

function safeEqHex(a: string, b: string): boolean {
  try {
    const ab = Buffer.from(a, "hex");
    const bb = Buffer.from(b, "hex");
    return ab.length > 0 && ab.length === bb.length && timingSafeEqual(ab, bb);
  } catch {
    return false;
  }
}

function safeEqUtf8(a: string, b: string): boolean {
  const ab = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  return ab.length > 0 && ab.length === bb.length && timingSafeEqual(ab, bb);
}

/**
 * Assina um token compacto de admin. Uso: fluxo de login admin no
 * server (não exposto ainda) — devolve a string para gravar em cookie
 * httpOnly / Bearer.
 */
export function signAdminToken(subject: string, ttlMs = 60 * 60 * 1000): string {
  const secret = adminSecret();
  if (!secret) throw new Error("ADMIN_SIGNING_SECRET not configured");
  const payload = `admin:${subject}:${Date.now() + ttlMs}`;
  const sig = createHmac("sha256", secret).update(payload).digest("hex");
  return `${payload}.${sig}`;
}

function verifyBearer(token: string): AdminAuthResult {
  const secret = adminSecret();
  if (!secret) return { ok: false, status: 403, error: "not_configured" };
  const dot = token.lastIndexOf(".");
  if (dot < 0) return { ok: false, status: 403, error: "malformed_token" };
  const payload = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = createHmac("sha256", secret).update(payload).digest("hex");
  if (!safeEqHex(sig, expected)) return { ok: false, status: 403, error: "bad_signature" };
  const parts = payload.split(":");
  if (parts.length !== 3 || parts[0] !== "admin") {
    return { ok: false, status: 403, error: "malformed_payload" };
  }
  const exp = Number(parts[2]);
  if (!Number.isFinite(exp) || exp < Date.now()) {
    return { ok: false, status: 403, error: "expired" };
  }
  return { ok: true, subject: parts[1]!, via: "bearer" };
}

export function requireAdmin(request: Request): AdminAuthResult {
  const auth = request.headers.get("authorization");
  if (auth?.toLowerCase().startsWith("bearer ")) {
    return verifyBearer(auth.slice(7).trim());
  }
  const shared = request.headers.get("x-admin-token");
  if (shared) {
    const expected = sharedToken();
    if (!expected) return { ok: false, status: 403, error: "not_configured" };
    return safeEqUtf8(shared, expected)
      ? { ok: true, subject: "shared-secret", via: "shared" }
      : { ok: false, status: 403, error: "bad_token" };
  }
  return { ok: false, status: 401, error: "unauthorized" };
}

export function jsonResponse(status: number, data: unknown): Response {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...(status === 401 ? { "www-authenticate": 'Bearer realm="admin"' } : {}),
    },
  });
}

/**
 * Helper para rotas: aplica guard e devolve Response de erro pronta,
 * ou `null` se autorizado.
 */
export function denyIfNotAdmin(request: Request): Response | null {
  const r = requireAdmin(request);
  if (r.ok) return null;
  return jsonResponse(r.status, { error: r.error });
}
