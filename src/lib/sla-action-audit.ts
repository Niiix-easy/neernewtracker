/**
 * MÓDULO INDEPENDENTE — Auditoria das ações de ack/resolução de SLA (lógica pura).
 *
 * Normaliza e formata os metadados de rastreio de cada ação: usuário,
 * origem (IP), navegador (user agent), fuso horário do operador e origem
 * da ação (tela individual ou lote). Sem banco, rede ou React.
 */

export type ActionKind = "ack" | "resolve";
export type ActionSource = "ui" | "bulk" | "api" | "cron";

export type ActorContext = {
  /** IP de origem já extraído dos cabeçalhos. */
  ip: string | null;
  userAgent: string | null;
  /** IANA time zone, ex.: "America/Sao_Paulo". */
  timezone: string | null;
  /** Offset em minutos conforme `Date.getTimezoneOffset()` invertido (BRT = -180). */
  tzOffsetMinutes: number | null;
  email: string | null;
  source: ActionSource;
};

export type AuditTrace = {
  actorEmail: string | null;
  ip: string | null;
  userAgent: string | null;
  timezone: string | null;
  tzOffsetMinutes: number | null;
  source: ActionSource;
};

const IANA_RE = /^[A-Za-z][A-Za-z0-9+_-]*(?:\/[A-Za-z0-9+._-]+){0,2}$/;

/** Extrai o IP real considerando proxies/CDN. */
export function pickClientIp(headers: Record<string, string | null | undefined>): string | null {
  const get = (k: string) => headers[k] ?? headers[k.toLowerCase()] ?? null;
  const candidates = [
    get("cf-connecting-ip"),
    get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
    get("x-real-ip"),
    get("true-client-ip"),
  ];
  const found = candidates.find((v) => !!v && v.trim().length > 0);
  return found ? found.trim().slice(0, 100) : null;
}

export function sanitizeUserAgent(ua: string | null | undefined): string | null {
  const t = (ua ?? "").trim();
  return t ? t.slice(0, 400) : null;
}

export function sanitizeTimezone(tz: string | null | undefined): string | null {
  const t = (tz ?? "").trim();
  if (!t || t.length > 64 || !IANA_RE.test(t)) return null;
  return t;
}

export function sanitizeTzOffset(offset: number | null | undefined): number | null {
  if (typeof offset !== "number" || !Number.isFinite(offset)) return null;
  const rounded = Math.round(offset);
  return rounded >= -840 && rounded <= 840 ? rounded : null;
}

/** Monta o traço de auditoria a partir do contexto bruto. */
export function buildAuditTrace(ctx: Partial<ActorContext>): AuditTrace {
  return {
    actorEmail: (ctx.email ?? "").trim().slice(0, 200) || null,
    ip: ctx.ip ? ctx.ip.trim().slice(0, 100) : null,
    userAgent: sanitizeUserAgent(ctx.userAgent),
    timezone: sanitizeTimezone(ctx.timezone),
    tzOffsetMinutes: sanitizeTzOffset(ctx.tzOffsetMinutes),
    source: ctx.source ?? "ui",
  };
}

/** Colunas de banco correspondentes ao traço, por tipo de ação. */
export function auditColumns(kind: ActionKind, trace: AuditTrace): Record<string, unknown> {
  const p = kind === "ack" ? "ack" : "resolve";
  return {
    [`${p}_actor_email`]: trace.actorEmail,
    [`${p}_ip`]: trace.ip,
    [`${p}_user_agent`]: trace.userAgent,
    [`${p}_timezone`]: trace.timezone,
    [`${p}_tz_offset_minutes`]: trace.tzOffsetMinutes,
    [`${p}_source`]: trace.source,
  };
}

export function offsetLabel(offsetMinutes: number | null | undefined): string {
  if (typeof offsetMinutes !== "number" || !Number.isFinite(offsetMinutes)) return "—";
  const sign = offsetMinutes < 0 ? "-" : "+";
  const abs = Math.abs(Math.round(offsetMinutes));
  const hh = String(Math.floor(abs / 60)).padStart(2, "0");
  const mm = String(abs % 60).padStart(2, "0");
  return `UTC${sign}${hh}:${mm}`;
}

/** Data/hora formatada no fuso registrado do operador (com fallback seguro). */
export function formatInTimezone(iso: string | null, timezone: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const tz = sanitizeTimezone(timezone);
  try {
    return new Intl.DateTimeFormat("pt-BR", {
      dateStyle: "short",
      timeStyle: "medium",
      timeZone: tz ?? "UTC",
      timeZoneName: "short",
    }).format(d);
  } catch {
    return d.toISOString();
  }
}

/** Resumo curto do navegador, para caber na tabela. */
export function shortUserAgent(ua: string | null | undefined): string {
  const t = (ua ?? "").trim();
  if (!t) return "—";
  const browser =
    /Edg\//.test(t) ? "Edge" :
    /OPR\//.test(t) ? "Opera" :
    /Chrome\//.test(t) ? "Chrome" :
    /Firefox\//.test(t) ? "Firefox" :
    /Safari\//.test(t) ? "Safari" : "Outro";
  const os =
    /Windows/.test(t) ? "Windows" :
    /Android/.test(t) ? "Android" :
    /iPhone|iPad|iOS/.test(t) ? "iOS" :
    /Mac OS X|Macintosh/.test(t) ? "macOS" :
    /Linux/.test(t) ? "Linux" : "—";
  return `${browser} · ${os}`;
}

export function sourceLabel(source: string | null | undefined): string {
  switch (source) {
    case "bulk":
      return "Ação em lote";
    case "ui":
      return "Tela do Admin";
    case "api":
      return "API";
    case "cron":
      return "Rotina automática";
    default:
      return "—";
  }
}

/** Detecta o fuso do navegador (usado só no cliente). */
export function detectBrowserTimezone(): { timezone: string | null; tzOffsetMinutes: number | null } {
  try {
    const timezone = sanitizeTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone);
    return { timezone, tzOffsetMinutes: -new Date().getTimezoneOffset() };
  } catch {
    return { timezone: null, tzOffsetMinutes: null };
  }
}
