/**
 * Módulo 1 — Event Engine (pipeline unificado de eventos).
 *
 * Funções puras que normalizam eventos vindos de qualquer origem
 * (Meta, Google, TikTok, Pinterest, Taboola, Orgânico, Email, Direto)
 * para um único formato antes de qualquer análise.
 *
 * Nada aqui toca banco/rede — permite teste unitário isolado.
 */
import { z } from "zod";

export const TRAFFIC_SOURCES = [
  "meta",
  "google",
  "tiktok",
  "pinterest",
  "taboola",
  "organic",
  "email",
  "direct",
  "referral",
  "other",
] as const;
export type TrafficSource = (typeof TRAFFIC_SOURCES)[number];

export const EVENT_CATEGORIES = [
  "page",
  "engagement",
  "intent",
  "commerce",
  "lead",
  "other",
] as const;
export type EventCategory = (typeof EVENT_CATEGORIES)[number];

/** Payload cru aceito pelo ingest (pixel, server-to-server ou import). */
export const rawEventSchema = z.object({
  key: z.string().min(1).max(128),
  event: z.string().min(1).max(64),
  vid: z.string().max(128).nullable().optional(),
  sid: z.string().max(128).nullable().optional(),
  url: z.string().max(2048).nullable().optional(),
  ref: z.string().max(2048).nullable().optional(),
  ts: z.number().int().nonnegative().optional(),
  utm: z.record(z.string(), z.unknown()).optional(),
  props: z.record(z.string(), z.unknown()).optional(),
  behavior: z.record(z.string(), z.unknown()).optional(),
  identity: z.record(z.string(), z.unknown()).optional(),
  device: z.record(z.string(), z.unknown()).optional(),
  value: z.number().optional(),
  currency: z.string().max(8).optional(),
  ingest_source: z.string().max(32).optional(),
  event_id: z.string().max(128).optional(),
});
export type RawEvent = z.infer<typeof rawEventSchema>;

export type NormalizedEvent = {
  pixel_key: string;
  event_name: string;
  event_category: EventCategory;
  source: TrafficSource;
  medium: string | null;
  campaign: string | null;
  content: string | null;
  term: string | null;
  click_ids: Record<string, string>;
  url: string | null;
  page_path: string | null;
  referrer: string | null;
  value: number | null;
  currency: string | null;
  props: Record<string, unknown>;
  behavior: Record<string, unknown>;
  ingest_source: string;
  dedupe_key: string;
  occurred_at: string;
  vid: string | null;
  sid: string | null;
};

const CLICK_ID_KEYS = [
  "fbclid",
  "gclid",
  "gbraid",
  "wbraid",
  "ttclid",
  "epik",
  "tblci",
  "msclkid",
  "li_fat_id",
] as const;

const CLICK_ID_SOURCE: Record<string, TrafficSource> = {
  fbclid: "meta",
  gclid: "google",
  gbraid: "google",
  wbraid: "google",
  msclkid: "google",
  ttclid: "tiktok",
  epik: "pinterest",
  tblci: "taboola",
};

const SOURCE_ALIASES: Record<string, TrafficSource> = {
  meta: "meta",
  facebook: "meta",
  fb: "meta",
  ig: "meta",
  instagram: "meta",
  "facebook.com": "meta",
  "instagram.com": "meta",
  google: "google",
  adwords: "google",
  "google-ads": "google",
  youtube: "google",
  "google.com": "google",
  "youtube.com": "google",
  tiktok: "tiktok",
  "tiktok.com": "tiktok",
  pinterest: "pinterest",
  "pinterest.com": "pinterest",
  taboola: "taboola",
  "taboola.com": "taboola",
  email: "email",
  "e-mail": "email",
  newsletter: "email",
  klaviyo: "email",
  mailchimp: "email",
  organic: "organic",
  "organic-search": "organic",
  direct: "direct",
  "(direct)": "direct",
};

const ORGANIC_REFERRER_HOSTS = ["google.", "bing.", "duckduckgo.", "yahoo.", "ecosia."];

const EVENT_CATEGORY_MAP: Record<string, EventCategory> = {
  pageview: "page",
  page_view: "page",
  scroll: "engagement",
  hover: "engagement",
  rage_click: "engagement",
  exit_intent: "intent",
  time_on_section: "engagement",
  mouse_move: "engagement",
  click: "engagement",
  view_content: "intent",
  add_to_cart: "commerce",
  initiate_checkout: "commerce",
  add_payment_info: "commerce",
  purchase: "commerce",
  lead: "lead",
  signup: "lead",
  subscribe: "lead",
};

export function normalizeEventName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_")
    .replace(/[^a-z0-9_]/g, "")
    .slice(0, 64);
}

export function categorizeEvent(eventName: string): EventCategory {
  return EVENT_CATEGORY_MAP[normalizeEventName(eventName)] ?? "other";
}

function str(v: unknown): string | null {
  if (typeof v === "string" && v.trim()) return v.trim().slice(0, 512);
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  return null;
}

function hostOf(url: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return null;
  }
}

export function extractClickIds(
  utm: Record<string, unknown> | undefined,
  url: string | null,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of CLICK_ID_KEYS) {
    const v = str(utm?.[k]);
    if (v) out[k] = v;
  }
  if (url) {
    try {
      const q = new URL(url).searchParams;
      for (const k of CLICK_ID_KEYS) {
        const v = q.get(k);
        if (v && !out[k]) out[k] = v.slice(0, 512);
      }
    } catch {
      /* url inválida: ignora */
    }
  }
  return out;
}

/**
 * Resolve a origem canônica: click id > utm_source > referrer > direto.
 */
export function resolveSource(input: {
  utm?: Record<string, unknown>;
  url?: string | null;
  referrer?: string | null;
  clickIds?: Record<string, string>;
}): TrafficSource {
  const clickIds = input.clickIds ?? extractClickIds(input.utm, input.url ?? null);
  for (const [k, source] of Object.entries(CLICK_ID_SOURCE)) {
    if (clickIds[k]) return source;
  }

  const utmSource = str(input.utm?.utm_source)?.toLowerCase();
  if (utmSource) {
    const alias = SOURCE_ALIASES[utmSource];
    if (alias) return alias;
    const medium = str(input.utm?.utm_medium)?.toLowerCase() ?? "";
    if (medium.includes("email")) return "email";
    if (medium.includes("organic")) return "organic";
    return "other";
  }

  const refHost = hostOf(input.referrer ?? null);
  const selfHost = hostOf(input.url ?? null);
  if (!refHost) return "direct";
  if (selfHost && refHost === selfHost) return "direct";
  const alias = SOURCE_ALIASES[refHost];
  if (alias) return alias === "google" && ORGANIC_REFERRER_HOSTS.some((h) => refHost.startsWith(h))
    ? "organic"
    : alias;
  if (ORGANIC_REFERRER_HOSTS.some((h) => refHost.startsWith(h))) return "organic";
  return "referral";
}

function pagePathOf(url: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).pathname.slice(0, 512);
  } catch {
    return null;
  }
}

/** Chave determinística que evita gravar o mesmo evento duas vezes. */
export function buildDedupeKey(input: {
  pixelKey: string;
  eventName: string;
  vid: string | null;
  occurredAt: string;
  explicitId?: string | null;
}): string {
  if (input.explicitId) return `${input.pixelKey}:${input.explicitId}`.slice(0, 200);
  return `${input.pixelKey}:${input.vid ?? "anon"}:${input.eventName}:${input.occurredAt}`.slice(
    0,
    200,
  );
}

/** Converte um payload cru validado no formato único do Event Engine. */
export function normalizeEvent(raw: RawEvent): NormalizedEvent {
  const utm = raw.utm ?? {};
  const url = str(raw.url);
  const referrer = str(raw.ref);
  const clickIds = extractClickIds(utm, url);
  const source = resolveSource({ utm, url, referrer, clickIds });
  const eventName = normalizeEventName(raw.event) || "unknown";
  const occurredAt = new Date(
    typeof raw.ts === "number" && raw.ts > 0 ? raw.ts : Date.now(),
  ).toISOString();

  return {
    pixel_key: raw.key,
    event_name: eventName,
    event_category: categorizeEvent(eventName),
    source,
    medium: str(utm.utm_medium),
    campaign: str(utm.utm_campaign),
    content: str(utm.utm_content),
    term: str(utm.utm_term),
    click_ids: clickIds,
    url,
    page_path: pagePathOf(url),
    referrer,
    value: typeof raw.value === "number" && Number.isFinite(raw.value) ? raw.value : null,
    currency: str(raw.currency),
    props: (raw.props ?? {}) as Record<string, unknown>,
    behavior: (raw.behavior ?? {}) as Record<string, unknown>,
    ingest_source: raw.ingest_source ?? "pixel",
    dedupe_key: buildDedupeKey({
      pixelKey: raw.key,
      eventName,
      vid: str(raw.vid),
      occurredAt,
      explicitId: raw.event_id ?? null,
    }),
    occurred_at: occurredAt,
    vid: str(raw.vid),
    sid: str(raw.sid),
  };
}
