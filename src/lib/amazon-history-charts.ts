/**
 * MÓDULO INDEPENDENTE — KPIs e séries para gráficos do histórico
 * "Testar conexão" da Amazon.
 *
 * Lógica pura: recebe as linhas já filtradas pelo período e devolve KPIs
 * (taxa de sucesso/erro, tempo médio/p95) e as distribuições por dia,
 * por conta e por resultado. Sem banco, rede ou React.
 */
import type { ConnectionTestRow } from "@/lib/marketplace-connection-tests";

export type HistoryKpis = {
  total: number;
  ok: number;
  failed: number;
  successRatePct: number;
  failureRatePct: number;
  avgDurationMs: number | null;
  p95DurationMs: number | null;
  accounts: number;
  lastAt: string | null;
};

function durations(rows: ConnectionTestRow[]): number[] {
  return rows
    .map((r) => r.duration_ms)
    .filter((d): d is number => typeof d === "number" && Number.isFinite(d) && d >= 0)
    .sort((a, b) => a - b);
}

export function percentile(sorted: number[], p: number): number | null {
  if (!sorted.length) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Math.round(sorted[idx]);
}

function pct(part: number, total: number): number {
  return total ? Math.round((part / total) * 1000) / 10 : 0;
}

export function computeHistoryKpis(rows: ConnectionTestRow[]): HistoryKpis {
  const total = rows.length;
  const ok = rows.filter((r) => r.ok).length;
  const failed = total - ok;
  const ds = durations(rows);
  const accounts = new Set(rows.map((r) => r.account_label ?? "—")).size;
  const lastAt = rows.reduce<string | null>((acc, r) => {
    if (!r.created_at) return acc;
    if (!acc) return r.created_at;
    return new Date(r.created_at) > new Date(acc) ? r.created_at : acc;
  }, null);
  return {
    total,
    ok,
    failed,
    successRatePct: pct(ok, total),
    failureRatePct: pct(failed, total),
    avgDurationMs: ds.length ? Math.round(ds.reduce((a, b) => a + b, 0) / ds.length) : null,
    p95DurationMs: percentile(ds, 95),
    accounts: total ? accounts : 0,
    lastAt,
  };
}

export type DayPoint = { day: string; ok: number; failed: number; total: number; avgMs: number | null };

/** Série diária (ordem crescente) de sucesso/falha e tempo médio. */
export function historyByDay(rows: ConnectionTestRow[]): DayPoint[] {
  const map = new Map<string, { ok: number; failed: number; ms: number[] }>();
  for (const r of rows) {
    const day = (r.created_at ?? "").slice(0, 10);
    if (!day) continue;
    const cur = map.get(day) ?? { ok: 0, failed: 0, ms: [] };
    if (r.ok) cur.ok += 1;
    else cur.failed += 1;
    if (typeof r.duration_ms === "number" && r.duration_ms >= 0) cur.ms.push(r.duration_ms);
    map.set(day, cur);
  }
  return [...map.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([day, v]) => ({
      day,
      ok: v.ok,
      failed: v.failed,
      total: v.ok + v.failed,
      avgMs: v.ms.length ? Math.round(v.ms.reduce((a, b) => a + b, 0) / v.ms.length) : null,
    }));
}

export type AccountPoint = {
  account: string;
  total: number;
  ok: number;
  failed: number;
  successRatePct: number;
  avgMs: number | null;
};

/** Distribuição por conta, ordenada por volume (desc). */
export function historyByAccount(rows: ConnectionTestRow[], limit = 10): AccountPoint[] {
  const map = new Map<string, { ok: number; failed: number; ms: number[] }>();
  for (const r of rows) {
    const account = (r.account_label ?? "").trim() || "—";
    const cur = map.get(account) ?? { ok: 0, failed: 0, ms: [] };
    if (r.ok) cur.ok += 1;
    else cur.failed += 1;
    if (typeof r.duration_ms === "number" && r.duration_ms >= 0) cur.ms.push(r.duration_ms);
    map.set(account, cur);
  }
  return [...map.entries()]
    .map(([account, v]) => ({
      account,
      total: v.ok + v.failed,
      ok: v.ok,
      failed: v.failed,
      successRatePct: pct(v.ok, v.ok + v.failed),
      avgMs: v.ms.length ? Math.round(v.ms.reduce((a, b) => a + b, 0) / v.ms.length) : null,
    }))
    .sort((a, b) => b.total - a.total || (a.account < b.account ? -1 : 1))
    .slice(0, limit);
}

export type ResultSlice = { name: string; value: number; key: "ok" | "failed" };

export function historyByResult(rows: ConnectionTestRow[]): ResultSlice[] {
  const ok = rows.filter((r) => r.ok).length;
  return [
    { name: "Sucesso", value: ok, key: "ok" },
    { name: "Falha", value: rows.length - ok, key: "failed" },
  ];
}
