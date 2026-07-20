/**
 * Histórico dos checks do /admin/apis.
 *
 * Persistência primária: `public.api_status_history` no Lovable Cloud
 * (admins via RLS). O `localStorage` (chave `neertracker.admin.apis.history`)
 * é mantido apenas como cache de curto prazo — nunca como fonte
 * autoritativa. Após cada `pushSample()` disparamos escrita no Cloud
 * em background; leituras assíncronas hidratam o cache via
 * `loadApiHistory()`.
 */
import { logSensitiveAction } from "@/lib/admin-audit";
import {
  pushApiSampleCloud,
  listApiHistoryCloud,
  backfillApiHistoryCloud,
} from "@/lib/api-status-cloud.functions";

const KEY = "neertracker.admin.apis.history";
const BACKFILL_FLAG = "neertracker.admin.apis.backfilled";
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
type RemoteRow = {
  integration_key: string;
  status: SampleStatus;
  latency_ms: number | null;
  detail: string | null;
  ts: string;
};

function readAll(): Store {
  if (typeof window === "undefined") return {};
  try {
    return JSON.parse(window.localStorage.getItem(KEY) || "{}") as Store;
  } catch {
    return {};
  }
}

function writeAll(s: Store) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* quota */
  }
}

export function pushSample(key: string, sample: Sample) {
  const s = readAll();
  const arr = (s[key] ?? []).concat(sample);
  if (arr.length > MAX_PER_KEY) arr.splice(0, arr.length - MAX_PER_KEY);
  s[key] = arr;
  writeAll(s);
  // Persistência autoritativa no Cloud (fire-and-forget).
  void pushApiSampleCloud({
    data: {
      key,
      status: sample.status,
      latencyMs: sample.latencyMs ?? null,
      detail: sample.detail ?? null,
      ts: new Date(sample.ts).toISOString(),
    },
  }).catch(() => {
    /* mantém apenas cache local se offline / não-admin */
  });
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
    if (arr[i].status === "down") n++;
    else break;
  }
  return n;
}

/**
 * Carrega histórico do Cloud (janela em ms), hidrata cache local e retorna
 * o store completo. Ignora silenciosamente para não-admins.
 */
export async function loadApiHistory(windowMs: number): Promise<Store> {
  try {
    const rows = (await listApiHistoryCloud({ data: { windowMs } })) as RemoteRow[];
    const store: Store = {};
    for (const r of rows) {
      const arr = store[r.integration_key] ?? (store[r.integration_key] = []);
      arr.push({
        ts: new Date(r.ts).getTime(),
        status: r.status,
        latencyMs: r.latency_ms ?? undefined,
        detail: r.detail ?? undefined,
      });
    }
    // Ordena ascendente por ts (mesma convenção do cache local).
    for (const k of Object.keys(store)) store[k].sort((a, b) => a.ts - b.ts);
    writeAll(store);
    return store;
  } catch {
    return readAll();
  }
}

/**
 * Backfill único: envia amostras do `localStorage` para o Cloud e marca
 * a operação como concluída via flag em `localStorage`.
 */
export async function backfillApiHistoryFromLocal(): Promise<{ inserted: number; skipped: boolean }> {
  if (typeof window === "undefined") return { inserted: 0, skipped: true };
  try {
    if (window.localStorage.getItem(BACKFILL_FLAG) === "1") return { inserted: 0, skipped: true };
    const local = readAll();
    const samples: Array<{
      key: string;
      status: SampleStatus;
      latencyMs?: number | null;
      detail?: string | null;
      ts: string;
    }> = [];
    for (const [k, arr] of Object.entries(local)) {
      for (const s of arr) {
        samples.push({
          key: k,
          status: s.status,
          latencyMs: s.latencyMs ?? null,
          detail: s.detail ?? null,
          ts: new Date(s.ts).toISOString(),
        });
      }
    }
    if (!samples.length) {
      window.localStorage.setItem(BACKFILL_FLAG, "1");
      return { inserted: 0, skipped: true };
    }
    const chunkSize = 500;
    let inserted = 0;
    for (let i = 0; i < samples.length; i += chunkSize) {
      const chunk = samples.slice(i, i + chunkSize);
      const r = await backfillApiHistoryCloud({ data: { samples: chunk } });
      inserted += r.inserted;
    }
    window.localStorage.setItem(BACKFILL_FLAG, "1");
    return { inserted, skipped: false };
  } catch {
    return { inserted: 0, skipped: true };
  }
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

  const CD_KEY = `neertracker.admin.apis.alertcd.${opts.key}`;
  const now = Date.now();
  try {
    const last = Number(window.localStorage.getItem(CD_KEY) || 0);
    if (now - last < 15 * 60 * 1000) return { alerted: false, count: n, cooldown: true };
    window.localStorage.setItem(CD_KEY, String(now));
  } catch {
    /* ignore */
  }

  logSensitiveAction({
    action: "resend_notification",
    actorId: opts.actorId,
    actorEmail: opts.actorEmail,
    route: opts.route,
    target: opts.key,
    details: `Alerta automático: ${opts.name} com ${n} falhas consecutivas.`,
  });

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
  } catch {
    /* ignore */
  }

  return { alerted: true, count: n };
}
