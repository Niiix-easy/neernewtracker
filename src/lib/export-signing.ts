/**
 * Assinatura de URLs de exportação (HMAC-SHA256, stateless).
 *
 * O token carrega o escopo do export (correlation_ids, intervalo de
 * tentativas, filtros e formato) + expiração, e é validado na rota pública
 * de streaming. Não há estado no servidor: o próprio token é a autorização,
 * limitada no tempo e vinculada ao actor que a gerou (para auditoria).
 */

export type SignedExportPayload = {
  /** Correlation ids incluídos no arquivo consolidado. */
  cids: string[];
  /** Intervalo de tentativas (paginação server-side). */
  offset: number;
  limit: number;
  format: "csv" | "json";
  includeArchive: boolean;
  from: string | null;
  to: string | null;
  sources: string[];
  errorTypes: string[];
  search: string | null;
  /** Actor que solicitou (auditoria). */
  uid: string;
  email: string | null;
  /** Emissão e expiração (epoch ms). */
  iat: number;
  exp: number;
  /** Identificador único do link (auditoria / troubleshooting). */
  jti: string;
  /** Chave estável do export — identifica o checkpoint de retomada. */
  key: string;
  /** Quando true, o download continua do checkpoint salvo. */
  resume: boolean;
};

export const SIGNED_EXPORT_TTL_SECONDS = 15 * 60;

function toBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(input: string): Uint8Array {
  const pad = input.length % 4 === 0 ? "" : "=".repeat(4 - (input.length % 4));
  const bin = atob(input.replace(/-/g, "+").replace(/_/g, "/") + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function hmac(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data));
  return toBase64Url(new Uint8Array(sig));
}

/** Comparação em tempo constante (evita timing attack no token). */
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function signExportToken(
  payload: SignedExportPayload,
  secret: string,
): Promise<string> {
  const body = toBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const sig = await hmac(secret, body);
  return `${body}.${sig}`;
}

export type VerifyResult =
  | { ok: true; payload: SignedExportPayload }
  | { ok: false; reason: "malformed" | "bad_signature" | "expired" };

export async function verifyExportToken(
  token: string,
  secret: string,
  now = Date.now(),
): Promise<VerifyResult> {
  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return { ok: false, reason: "malformed" };
  const expected = await hmac(secret, parts[0]);
  if (!safeEqual(expected, parts[1])) return { ok: false, reason: "bad_signature" };
  let payload: SignedExportPayload;
  try {
    payload = JSON.parse(new TextDecoder().decode(fromBase64Url(parts[0])));
  } catch {
    return { ok: false, reason: "malformed" };
  }
  if (!Array.isArray(payload.cids) || payload.cids.length === 0) {
    return { ok: false, reason: "malformed" };
  }
  if (!Number.isFinite(payload.exp) || payload.exp <= now) return { ok: false, reason: "expired" };
  return { ok: true, payload };
}
