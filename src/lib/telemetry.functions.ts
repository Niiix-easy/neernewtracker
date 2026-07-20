/**
 * Telemetry — encaminha eventos client-side (SSE reconnect, falhas de
 * backfill, etc.) para Sentry e/ou Logtail. Endpoint público mas
 * silenciosamente descartado quando os secrets não estão configurados.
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

async function sendToSentry(dsn: string, payload: TelemetryEventInput) {
  const parsed = parseDsn(dsn);
  if (!parsed) return;
  const body = {
    event_id: crypto.randomUUID().replace(/-/g, ""),
    timestamp: new Date().toISOString(),
    platform: "javascript",
    level: payload.level ?? "info",
    logger: "nertracker.sse",
    message: payload.message ?? payload.event,
    tags: {
      route: payload.route ?? "unknown",
      event: payload.event,
    },
    extra: { ...(payload.context ?? {}), actorEmail: payload.actorEmail ?? null },
  };
  const url = `https://${parsed.host}/api/${parsed.projectId}/store/`;
  const auth = `Sentry sentry_version=7, sentry_key=${parsed.key}, sentry_client=nertracker/1.0`;
  await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Sentry-Auth": auth },
    body: JSON.stringify(body),
  }).catch(() => undefined);
}

async function sendToLogtail(token: string, payload: TelemetryEventInput) {
  await fetch("https://in.logs.betterstack.com", {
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
  }).catch(() => undefined);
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
    const tasks: Array<Promise<unknown>> = [];
    if (dsn) tasks.push(sendToSentry(dsn, data));
    if (logtail) tasks.push(sendToLogtail(logtail, data));
    if (!tasks.length) return { ok: true, dispatched: 0 as const };
    await Promise.allSettled(tasks);
    return { ok: true, dispatched: tasks.length };
  });

export const telemetryStatus = createServerFn({ method: "GET" }).handler(async () => ({
  sentry: Boolean(process.env.SENTRY_DSN),
  logtail: Boolean(process.env.LOGTAIL_SOURCE_TOKEN),
}));
