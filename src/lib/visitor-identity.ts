/**
 * Módulo 2 — Visitor Identity.
 *
 * Unifica o mesmo visitante a partir de múltiplos identificadores
 * (fingerprint, email, phone, pixel_id e IDs de mídia) e deriva
 * device/session determinísticos. Funções puras + hashing.
 */
import { createHash } from "crypto";

export const IDENTITY_KINDS = [
  "fingerprint",
  "email",
  "phone",
  "pixel_id",
  "media_id",
  "vid",
] as const;
export type IdentityKind = (typeof IDENTITY_KINDS)[number];

export type IdentityClaim = { kind: IdentityKind; value: string; source?: string };

export type DeviceInfo = {
  device_hash: string;
  ua: string | null;
  browser: string | null;
  os: string | null;
  device_type: "mobile" | "tablet" | "desktop" | "unknown";
  screen: string | null;
  timezone: string | null;
  language: string | null;
};

export function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function normalizeEmail(email: string): string | null {
  const v = email.trim().toLowerCase();
  return /^[^@\s]+@[^@\s.]+\.[^@\s]+$/.test(v) ? v : null;
}

/** Normaliza telefone para E.164 simplificado (apenas dígitos, com DDI). */
export function normalizePhone(phone: string, defaultCountry = "55"): string | null {
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 8) return null;
  if (digits.length <= 11 && !digits.startsWith(defaultCountry)) return `${defaultCountry}${digits}`;
  return digits.slice(0, 15);
}

const MEDIA_ID_KEYS = ["fbp", "fbc", "fbclid", "gclid", "ttclid", "epik", "tblci", "msclkid"];

/**
 * Extrai todas as reivindicações de identidade de um payload de evento.
 * Email e telefone são normalizados e armazenados como hash (LGPD).
 */
export function extractIdentityClaims(input: {
  vid?: string | null;
  identity?: Record<string, unknown>;
  clickIds?: Record<string, string>;
}): IdentityClaim[] {
  const claims: IdentityClaim[] = [];
  const id = input.identity ?? {};

  if (input.vid) claims.push({ kind: "vid", value: String(input.vid).slice(0, 128) });

  const fp = id.fingerprint ?? id.fp;
  if (typeof fp === "string" && fp.trim()) {
    claims.push({ kind: "fingerprint", value: fp.trim().slice(0, 128) });
  }

  if (typeof id.email === "string") {
    const email = normalizeEmail(id.email);
    if (email) claims.push({ kind: "email", value: sha256(email), source: "hashed" });
  }

  if (typeof id.phone === "string") {
    const phone = normalizePhone(id.phone);
    if (phone) claims.push({ kind: "phone", value: sha256(phone), source: "hashed" });
  }

  if (typeof id.pixel_id === "string" && id.pixel_id.trim()) {
    claims.push({ kind: "pixel_id", value: id.pixel_id.trim().slice(0, 128) });
  }

  for (const key of MEDIA_ID_KEYS) {
    const raw = (id[key] ?? input.clickIds?.[key]) as unknown;
    if (typeof raw === "string" && raw.trim()) {
      claims.push({ kind: "media_id", value: `${key}:${raw.trim()}`.slice(0, 160), source: key });
    }
  }

  // Deduplica por kind+value mantendo a primeira ocorrência.
  const seen = new Set<string>();
  return claims.filter((c) => {
    const k = `${c.kind}:${c.value}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/**
 * Escolhe a chave canônica do visitante. Identificadores fortes
 * (email/phone/pixel_id) vencem os fracos (fingerprint/vid).
 */
const KIND_PRIORITY: Record<IdentityKind, number> = {
  email: 100,
  phone: 90,
  pixel_id: 70,
  media_id: 50,
  fingerprint: 30,
  vid: 10,
};

export function pickCanonicalKey(claims: IdentityClaim[]): string | null {
  const sorted = [...claims].sort((a, b) => KIND_PRIORITY[b.kind] - KIND_PRIORITY[a.kind]);
  const best = sorted[0];
  return best ? `${best.kind}:${best.value}` : null;
}

export function parseDevice(input: {
  ua?: string | null;
  device?: Record<string, unknown>;
}): DeviceInfo {
  const ua = (input.ua ?? "").slice(0, 512) || null;
  const d = input.device ?? {};
  const lower = (ua ?? "").toLowerCase();

  const browser = /edg\//.test(lower)
    ? "Edge"
    : /opr\/|opera/.test(lower)
      ? "Opera"
      : /chrome\//.test(lower)
        ? "Chrome"
        : /firefox\//.test(lower)
          ? "Firefox"
          : /safari\//.test(lower)
            ? "Safari"
            : null;

  const os = /windows/.test(lower)
    ? "Windows"
    : /android/.test(lower)
      ? "Android"
      : /iphone|ipad|ios/.test(lower)
        ? "iOS"
        : /mac os|macintosh/.test(lower)
          ? "macOS"
          : /linux/.test(lower)
            ? "Linux"
            : null;

  const device_type: DeviceInfo["device_type"] = /ipad|tablet/.test(lower)
    ? "tablet"
    : /mobi|android|iphone/.test(lower)
      ? "mobile"
      : ua
        ? "desktop"
        : "unknown";

  const screen = typeof d.screen === "string" ? d.screen.slice(0, 32) : null;
  const timezone = typeof d.timezone === "string" ? d.timezone.slice(0, 64) : null;
  const language = typeof d.language === "string" ? d.language.slice(0, 32) : null;

  const device_hash = sha256(
    [ua ?? "", screen ?? "", timezone ?? "", language ?? ""].join("|"),
  ).slice(0, 40);

  return { device_hash, ua, browser, os, device_type, screen, timezone, language };
}

export const SESSION_TIMEOUT_MS = 30 * 60 * 1000;

/** Chave de sessão: usa a informada pelo cliente ou uma janela de 30 min. */
export function resolveSessionKey(input: {
  visitorKey: string;
  sid?: string | null;
  occurredAt: string;
  lastEventAt?: string | null;
  currentSessionKey?: string | null;
}): { sessionKey: string; isNew: boolean } {
  if (input.sid) return { sessionKey: `sid:${input.sid}`, isNew: !input.currentSessionKey };

  const now = new Date(input.occurredAt).getTime();
  const last = input.lastEventAt ? new Date(input.lastEventAt).getTime() : null;
  if (input.currentSessionKey && last !== null && now - last < SESSION_TIMEOUT_MS) {
    return { sessionKey: input.currentSessionKey, isNew: false };
  }
  const bucket = Math.floor(now / SESSION_TIMEOUT_MS);
  return { sessionKey: `w:${sha256(input.visitorKey).slice(0, 24)}:${bucket}`, isNew: true };
}
