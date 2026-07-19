/**
 * Server-only persistence para idempotência e rate-limit de webhooks.
 *
 * Modo padrão: Cloud (Postgres via service role) — consistente entre workers.
 * Fallback: memória (definido em webhook-store.ts) — usado em testes e no
 * modo demo (`WEBHOOK_STORE_MODE=memory`).
 *
 * As funções são best-effort: se o Cloud falhar (rede/DB down), caímos no
 * store em memória para não derrubar a ingestão.
 */
import {
  checkRate as memCheckRate,
  isDuplicate as memIsDuplicate,
  markProcessed as memMarkProcessed,
  type RateResult,
} from "@/lib/webhook-store";

const RATE_WINDOW_MS = 60_000;
const RATE_MAX = 60;
const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

function mode(): "cloud" | "memory" {
  const m = (process.env.WEBHOOK_STORE_MODE ?? "cloud").toLowerCase();
  return m === "memory" ? "memory" : "cloud";
}

async function admin() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

export async function isDuplicateCloud(provider: string, key: string): Promise<boolean> {
  if (mode() === "memory") return memIsDuplicate(key);
  try {
    const db = await admin();
    const { data } = await db
      .from("webhook_idempotency")
      .select("id, expires_at")
      .eq("provider", provider)
      .eq("idempotency_key", key)
      .maybeSingle();
    if (!data) return false;
    if (new Date(data.expires_at).getTime() < Date.now()) return false;
    return true;
  } catch (e) {
    console.warn("isDuplicateCloud fallback:", (e as Error).message);
    return memIsDuplicate(key);
  }
}

export async function markProcessedCloud(provider: string, key: string): Promise<void> {
  memMarkProcessed(key);
  if (mode() === "memory") return;
  try {
    const db = await admin();
    await db.from("webhook_idempotency").upsert(
      {
        provider,
        idempotency_key: key,
        processed_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + IDEMPOTENCY_TTL_MS).toISOString(),
      },
      { onConflict: "provider,idempotency_key" },
    );
  } catch (e) {
    console.warn("markProcessedCloud fallback:", (e as Error).message);
  }
}

export async function checkRateCloud(provider: string, ip: string): Promise<RateResult> {
  if (mode() === "memory") return memCheckRate(provider, ip);
  try {
    const db = await admin();
    const since = new Date(Date.now() - RATE_WINDOW_MS).toISOString();
    // conta hits recentes na janela
    const { count } = await db
      .from("webhook_rate_limits")
      .select("id", { count: "exact", head: true })
      .eq("provider", provider)
      .eq("ip", ip)
      .gte("hit_at", since);
    const used = count ?? 0;
    if (used >= RATE_MAX) {
      // pega o hit mais antigo para calcular reset
      const { data: oldest } = await db
        .from("webhook_rate_limits")
        .select("hit_at")
        .eq("provider", provider)
        .eq("ip", ip)
        .gte("hit_at", since)
        .order("hit_at", { ascending: true })
        .limit(1)
        .maybeSingle();
      const oldestMs = oldest ? new Date(oldest.hit_at).getTime() : Date.now();
      return {
        allowed: false,
        remaining: 0,
        resetInMs: RATE_WINDOW_MS - (Date.now() - oldestMs),
      };
    }
    await db.from("webhook_rate_limits").insert({ provider, ip });
    return { allowed: true, remaining: RATE_MAX - used - 1, resetInMs: RATE_WINDOW_MS };
  } catch (e) {
    console.warn("checkRateCloud fallback:", (e as Error).message);
    return memCheckRate(provider, ip);
  }
}

/** Snapshot para painel admin. Filtra por período (from/to ISO). */
export async function getWebhookStorageSnapshot(opts: {
  from?: string;
  to?: string;
  provider?: string;
} = {}): Promise<{
  mode: "cloud" | "memory";
  idempotency: { total: number; byProvider: Array<{ provider: string; count: number }>; recent: Array<{ provider: string; idempotency_key: string; processed_at: string; expires_at: string }> };
  rateLimits: { total: number; byProviderIp: Array<{ provider: string; ip: string; count: number }>; recent: Array<{ provider: string; ip: string; hit_at: string }> };
}> {
  const m = mode();
  if (m === "memory") {
    return {
      mode: "memory",
      idempotency: { total: 0, byProvider: [], recent: [] },
      rateLimits: { total: 0, byProviderIp: [], recent: [] },
    };
  }
  const db = await admin();
  const from = opts.from ?? new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const to = opts.to ?? new Date().toISOString();

  let idemQ = db
    .from("webhook_idempotency")
    .select("provider, idempotency_key, processed_at, expires_at", { count: "exact" })
    .gte("processed_at", from)
    .lte("processed_at", to)
    .order("processed_at", { ascending: false })
    .limit(50);
  if (opts.provider) idemQ = idemQ.eq("provider", opts.provider);
  const { data: idemRows, count: idemCount } = await idemQ;

  let rlQ = db
    .from("webhook_rate_limits")
    .select("provider, ip, hit_at", { count: "exact" })
    .gte("hit_at", from)
    .lte("hit_at", to)
    .order("hit_at", { ascending: false })
    .limit(100);
  if (opts.provider) rlQ = rlQ.eq("provider", opts.provider);
  const { data: rlRows, count: rlCount } = await rlQ;

  const byProvider = new Map<string, number>();
  for (const r of idemRows ?? []) byProvider.set(r.provider, (byProvider.get(r.provider) ?? 0) + 1);

  const byPI = new Map<string, { provider: string; ip: string; count: number }>();
  for (const r of rlRows ?? []) {
    const k = `${r.provider}|${r.ip}`;
    const cur = byPI.get(k);
    if (cur) cur.count++;
    else byPI.set(k, { provider: r.provider, ip: r.ip, count: 1 });
  }

  return {
    mode: "cloud",
    idempotency: {
      total: idemCount ?? 0,
      byProvider: Array.from(byProvider, ([provider, count]) => ({ provider, count })).sort((a, b) => b.count - a.count),
      recent: (idemRows ?? []).slice(0, 20),
    },
    rateLimits: {
      total: rlCount ?? 0,
      byProviderIp: Array.from(byPI.values()).sort((a, b) => b.count - a.count).slice(0, 20),
      recent: (rlRows ?? []).slice(0, 20),
    },
  };
}

export const __webhookPersistenceForTests = {
  RATE_MAX,
  RATE_WINDOW_MS,
  IDEMPOTENCY_TTL_MS,
};
