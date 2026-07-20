/**
 * Telemetry — encaminha eventos client-side (SSE reconnect, falhas de
 * backfill, etc.) para Sentry e/ou Logtail. Endpoint público mas
 * silenciosamente descartado quando os secrets não estão configurados.
 *
 * Reliability: cada destino tenta até 3× com backoff exponencial
 * (250ms, 750ms, 2250ms) para tolerar indisponibilidade transitória.
 */
import { createServerFn } from "@tanstack/react-start";

export type TelemetryLevel = "info" | "warning" | "error";

export type TelemetryEventInput = {
  event: string;
  level?: TelemetryLevel;
  message?: string;
  route?: string;
  actorEmail?: string | null;
  context?: Record<string, unknown>;
};

function parseDsn(dsn: string): { host: string; key: string; projectId: string } | null {
  try {
    const u = new URL(dsn);
    const key = u.username;
    const projectId = u.pathname.replace(/^\//, "").split("/").pop() ?? "";
    if (!key || !projectId) return null;
    return { host: u.host, key, projectId };
  } catch {
    return null;
  }
}

async function sleep(ms: number) {
  return new Promise((res) => setTimeout(res, ms));
}

/**
 * Retry com backoff exponencial. Considera falha:
 * - throw (network/DNS/timeout)
 * - status 5xx ou 429
 * Retorna `true` se ao menos uma tentativa foi 2xx.
 */
async function fetchWithRetry(
  url: string,
  init: RequestInit,
  { attempts = 3, baseDelayMs = 250 }: { attempts?: number; baseDelayMs?: number } = {},
): Promise<{ ok: boolean; attempts: number; lastStatus?: number; lastError?: string }> {
  let lastError: string | undefined;
  let lastStatus: number | undefined;
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(url, init);
      lastStatus = res.status;
      if (res.ok) return { ok: true, attempts: i + 1, lastStatus };
      // Retriable statuses
      if (res.status < 500 && res.status !== 429) {
        return { ok: false, attempts: i + 1, lastStatus };
      }
    } catch (e) {
      lastError = e instanceof Error ? e.message : String(e);
    }
    if (i < attempts - 1) await sleep(baseDelayMs * Math.pow(3, i));
  }
  return { ok: false, attempts, lastStatus, lastError };
}

async function sendToSentry(dsn: string, payload: TelemetryEventInput) {
  const parsed = parseDsn(dsn);
  if (!parsed) return { ok: false, attempts: 0 };
  const body = {
    event_id: crypto.randomUUID().replace(/-/g, ""),
    timestamp: new Date().toISOString(),
    platform: "javascript",
    level: payload.level ?? "info",
    logger: "nertracker.sse",
    message: payload.message ?? payload.event,
    tags: { route: payload.route ?? "unknown", event: payload.event },
    extra: { ...(payload.context ?? {}), actorEmail: payload.actorEmail ?? null },
  };
  const url = `https://${parsed.host}/api/${parsed.projectId}/store/`;
  const auth = `Sentry sentry_version=7, sentry_key=${parsed.key}, sentry_client=nertracker/1.0`;
  return fetchWithRetry(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Sentry-Auth": auth },
    body: JSON.stringify(body),
  });
}

async function sendToLogtail(token: string, payload: TelemetryEventInput) {
  return fetchWithRetry("https://in.logs.betterstack.com", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      dt: new Date().toISOString(),
      level: payload.level ?? "info",
      message: payload.message ?? payload.event,
      event: payload.event,
      route: payload.route ?? null,
      actorEmail: payload.actorEmail ?? null,
      context: payload.context ?? {},
      source: "nertracker.sse",
    }),
  });
}

export const reportTelemetryEvent = createServerFn({ method: "POST" })
  .inputValidator((data: TelemetryEventInput) => {
    if (!data || typeof data.event !== "string" || !data.event.length) {
      throw new Error("event obrigatório");
    }
    return data;
  })
  .handler(async ({ data }) => {
    const dsn = process.env.SENTRY_DSN;
    const logtail = process.env.LOGTAIL_SOURCE_TOKEN;
    const results: Record<string, { ok: boolean; attempts: number; lastStatus?: number; lastError?: string }> = {};
    const tasks: Array<Promise<unknown>> = [];
    if (dsn) tasks.push(sendToSentry(dsn, data).then((r) => { results.sentry = r; }));
    if (logtail) tasks.push(sendToLogtail(logtail, data).then((r) => { results.logtail = r; }));
    if (!tasks.length) return { ok: true, dispatched: 0, results };
    await Promise.allSettled(tasks);
    return { ok: true, dispatched: tasks.length, results };
  });

export const telemetryStatus = createServerFn({ method: "GET" }).handler(async () => ({
  sentry: Boolean(process.env.SENTRY_DSN),
  logtail: Boolean(process.env.LOGTAIL_SOURCE_TOKEN),
}));
