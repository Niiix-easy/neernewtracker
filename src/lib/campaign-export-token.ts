/**
 * MÓDULO INDEPENDENTE — token assinado do export assíncrono de campanhas.
 *
 * HMAC-SHA256 sobre `{jobId, uid, exp}`. O token autoriza somente o download
 * de um job específico já concluído; a expiração é validada na rota pública.
 * Implementação própria (não compartilha estado com outros módulos de export)
 * para que uma mudança aqui não afete a trilha de notificações.
 */
export type CampaignExportTokenPayload = {
  jobId: string;
  uid: string;
  /** epoch ms */
  exp: number;
};

export const CAMPAIGN_EXPORT_TTL_SECONDS = 60 * 60; // 1h

function b64url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function unb64url(input: string): Uint8Array {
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
  return b64url(new Uint8Array(sig));
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function signCampaignExportToken(
  payload: CampaignExportTokenPayload,
  secret: string,
): Promise<string> {
  const body = b64url(new TextEncoder().encode(JSON.stringify(payload)));
  return `${body}.${await hmac(secret, body)}`;
}

export type VerifyResult =
  | { ok: true; payload: CampaignExportTokenPayload }
  | { ok: false; reason: "malformed" | "signature" | "expired" };

export async function verifyCampaignExportToken(
  token: string,
  secret: string,
  now: number = Date.now(),
): Promise<VerifyResult> {
  const parts = token.split(".");
  if (parts.length !== 2) return { ok: false, reason: "malformed" };
  const [body, sig] = parts;
  const expected = await hmac(secret, body);
  if (!constantTimeEqual(sig, expected)) return { ok: false, reason: "signature" };
  let payload: CampaignExportTokenPayload;
  try {
    payload = JSON.parse(new TextDecoder().decode(unb64url(body))) as CampaignExportTokenPayload;
  } catch {
    return { ok: false, reason: "malformed" };
  }
  if (!payload?.jobId || !payload?.uid || typeof payload.exp !== "number") {
    return { ok: false, reason: "malformed" };
  }
  if (payload.exp <= now) return { ok: false, reason: "expired" };
  return { ok: true, payload };
}
