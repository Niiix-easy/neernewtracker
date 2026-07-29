/**
 * Linha do tempo de entrega de alertas (lógica pura, testável).
 *
 * Agrupa as tentativas de `alert_delivery_attempts` por correlation_id +
 * canal, calculando o atraso real entre retentativas, os códigos HTTP
 * (destacando 429), e cruza com o item de `alert_dead_letters` para mostrar
 * reprocessos manuais/automáticos até a resolução.
 */

export type AttemptRow = {
  id: string;
  channel: string;
  metric: string | null;
  correlation_id: string | null;
  attempt_no: number;
  status: string;
  http_status: number | null;
  latency_ms: number | null;
  backoff_ms: number | null;
  next_attempt_at: string | null;
  error: string | null;
  created_at: string;
  mode?: string | null;
  replay_of?: string | null;
  actor_user_id?: string | null;
};

export type DeadLetterRow = {
  id: string;
  channel: string;
  metric: string | null;
  correlation_id: string | null;
  status: string;
  attempts: number | null;
  last_error: string | null;
  created_at: string;
  resolved_at: string | null;
};

export type TimelineEvent = AttemptRow & {
  /** Atraso real desde a tentativa anterior do mesmo grupo (ms). */
  gapMs: number | null;
  /** Diferença entre o backoff planejado e o atraso observado (ms). */
  driftMs: number | null;
  isRateLimited: boolean;
  isReplay: boolean;
};

export type TimelineGroup = {
  key: string;
  correlationId: string;
  channel: string;
  metrics: string[];
  events: TimelineEvent[];
  firstAt: string;
  lastAt: string;
  totalAttempts: number;
  rateLimited: number;
  manualReplays: number;
  autoReplays: number;
  deadLettered: boolean;
  resolvedAt: string | null;
  finalStatus: "delivered" | "resolved" | "dead_letter" | "retrying" | "failed";
  totalDurationMs: number;
};

const ts = (s: string) => new Date(s).getTime();

export function buildAlertTimeline(
  attempts: AttemptRow[],
  deadLetters: DeadLetterRow[] = [],
): TimelineGroup[] {
  const groups = new Map<string, AttemptRow[]>();
  for (const a of attempts) {
    const cid = a.correlation_id ?? "(sem correlação)";
    const key = `${cid}::${a.channel}`;
    const list = groups.get(key);
    if (list) list.push(a);
    else groups.set(key, [a]);
  }

  const dlByKey = new Map<string, DeadLetterRow>();
  for (const d of deadLetters) {
    const key = `${d.correlation_id ?? "(sem correlação)"}::${d.channel}`;
    const cur = dlByKey.get(key);
    if (!cur || ts(d.created_at) > ts(cur.created_at)) dlByKey.set(key, d);
  }

  const out: TimelineGroup[] = [];
  for (const [key, rows] of groups) {
    const sorted = [...rows].sort((a, b) => ts(a.created_at) - ts(b.created_at));
    const events: TimelineEvent[] = sorted.map((row, i) => {
      const prev = i > 0 ? sorted[i - 1] : null;
      const gapMs = prev ? ts(row.created_at) - ts(prev.created_at) : null;
      const planned = prev?.backoff_ms ?? null;
      return {
        ...row,
        gapMs,
        driftMs: gapMs !== null && planned !== null ? gapMs - planned : null,
        isRateLimited: row.http_status === 429,
        isReplay: row.mode === "manual_replay" || row.mode === "auto_replay",
      };
    });

    const dl = dlByKey.get(key) ?? null;
    const last = events[events.length - 1];
    const delivered = events.some((e) => e.status === "delivered");
    const finalStatus: TimelineGroup["finalStatus"] = dl?.status === "resolved"
      ? "resolved"
      : delivered && last.status === "delivered"
        ? "delivered"
        : last.status === "dead_letter"
          ? "dead_letter"
          : last.status === "retrying"
            ? "retrying"
            : "failed";

    out.push({
      key,
      correlationId: sorted[0].correlation_id ?? "(sem correlação)",
      channel: sorted[0].channel,
      metrics: [...new Set(sorted.map((r) => r.metric).filter(Boolean) as string[])],
      events,
      firstAt: sorted[0].created_at,
      lastAt: last.created_at,
      totalAttempts: events.length,
      rateLimited: events.filter((e) => e.isRateLimited).length,
      manualReplays: events.filter((e) => e.mode === "manual_replay").length,
      autoReplays: events.filter((e) => e.mode === "auto_replay").length,
      deadLettered: !!dl,
      resolvedAt: dl?.resolved_at ?? null,
      finalStatus,
      totalDurationMs: ts(last.created_at) - ts(sorted[0].created_at),
    });
  }

  return out.sort((a, b) => ts(b.lastAt) - ts(a.lastAt));
}

export function summarizeTimeline(groups: TimelineGroup[]) {
  return {
    groups: groups.length,
    attempts: groups.reduce((s, g) => s + g.totalAttempts, 0),
    rateLimited: groups.reduce((s, g) => s + g.rateLimited, 0),
    manualReplays: groups.reduce((s, g) => s + g.manualReplays, 0),
    autoReplays: groups.reduce((s, g) => s + g.autoReplays, 0),
    resolved: groups.filter((g) => g.finalStatus === "resolved").length,
    deadLettered: groups.filter((g) => g.finalStatus === "dead_letter").length,
    delivered: groups.filter((g) => g.finalStatus === "delivered").length,
  };
}
