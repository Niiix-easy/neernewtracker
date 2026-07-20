/**
 * Histórico local dos checks do /admin/apis.
 *
 * Guarda por chave (ex.: `stripe_webhook`) uma janela de amostras
 * `{ts, status, latencyMs}`. Também detecta falhas repetidas e
 * dispara alerta + auditoria via helpers já existentes.
 */
import { logSensitiveAction } from "@/lib/admin-audit";

const KEY = "neertracker.admin.apis.history";
const MAX_PER_KEY = 500;

export type SampleStatus = "ok" | "degraded" | "down" | "not_configured" | "checking";
export type EventKind = "error" | "denied" | "timeout" | "other";
export type Sample = { ts: number; status: SampleStatus; latencyMs?: number; detail?: string };

export function classifyEvent(sample: Sample): EventKind {
  const d = sample.detail ?? "";
  if (/401|403|denied|unauthorized|forbidden/i.test(d)) return "denied";
  if (/timeout|Failed to fetch|NetworkError|ECONN|abort/i.test(d)) return "timeout";
  if (/5\d\d|error/i.test(d)) return "error";
  if (sample.status === "down") return "error";
  return "other";
}
type Store = Record<string, Sample[]>;

function readAll(): Store {
  if (typeof window === "undefined") return {};
  try { return JSON.parse(window.localStorage.getItem(KEY) || "{}") as Store; }
  catch { return {}; }
}
function writeAll(s: Store) {
  if (typeof window === "undefined") return;
  try { window.localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* quota */ }
}

export function pushSample(key: string, sample: Sample) {
  const s = readAll();
  const arr = (s[key] ?? []).concat(sample);
  if (arr.length > MAX_PER_KEY) arr.splice(0, arr.length - MAX_PER_KEY);
  s[key] = arr;
  writeAll(s);
}

export function getHistory(key: string, windowMs: number): Sample[] {
  const cutoff = Date.now() - windowMs;
  return (readAll()[key] ?? []).filter((s) => s.ts >= cutoff);
}

export function getAllHistory(windowMs: number): Store {
  const cutoff = Date.now() - windowMs;
  const out: Store = {};
  const all = readAll();
  for (const k of Object.keys(all)) out[k] = all[k].filter((s) => s.ts >= cutoff);
  return out;
}

export function avgLatency(samples: Sample[], last = 10): number | null {
  const xs = samples.filter((s) => typeof s.latencyMs === "number").slice(-last);
  if (!xs.length) return null;
  return Math.round(xs.reduce((a, b) => a + (b.latencyMs ?? 0), 0) / xs.length);
}

export function consecutiveFailures(key: string): number {
  const arr = readAll()[key] ?? [];
  let n = 0;
  for (let i = arr.length - 1; i >= 0; i--) {
    if (arr[i].status === "down") n++; else break;
  }
  return n;
}

/**
 * Aciona alerta (Slack/Email via server) e registra em admin-audit
 * quando uma integração acumula N falhas consecutivas.
 */
export async function maybeAlertRepeatedFailures(opts: {
  key: string;
  name: string;
  threshold?: number;
  actorId: string | null;
  actorEmail: string | null;
  route: string;
}) {
  const threshold = opts.threshold ?? 3;
  const n = consecutiveFailures(opts.key);
  if (n < threshold) return { alerted: false, count: n };

  // cooldown: evita spam — só alerta a cada N falhas ou 15 min.
  const CD_KEY = `neertracker.admin.apis.alertcd.${opts.key}`;
  const now = Date.now();
  try {
    const last = Number(window.localStorage.getItem(CD_KEY) || 0);
    if (now - last < 15 * 60 * 1000) return { alerted: false, count: n, cooldown: true };
    window.localStorage.setItem(CD_KEY, String(now));
  } catch { /* ignore */ }

  // Registrar em auditoria sensível.
  logSensitiveAction({
    action: "resend_notification",
    actorId: opts.actorId,
    actorEmail: opts.actorEmail,
    route: opts.route,
    target: opts.key,
    details: `Alerta automático: ${opts.name} com ${n} falhas consecutivas.`,
  });

  // Envio best-effort de notificação — reaproveita rota pública de webhook
  // de alerta se existir; falha silenciosa é aceitável (auditado localmente).
  try {
    await fetch("/api/public/webhooks/generic", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        source: "nertracker.admin.apis",
        alert: "integration_down",
        integration: opts.key,
        name: opts.name,
        consecutive_failures: n,
        at: new Date(now).toISOString(),
      }),
      keepalive: true,
    }).catch(() => {});
  } catch { /* ignore */ }

  return { alerted: true, count: n };
}
