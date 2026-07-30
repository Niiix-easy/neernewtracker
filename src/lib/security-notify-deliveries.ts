/**
 * MÓDULO INDEPENDENTE — Tentativas e status de entrega das notificações
 * de segurança (Slack / webhook / interno) agrupadas por correlation id.
 * Puro: sem I/O.
 */

export type DeliveryStatus = "pending" | "sent" | "failed" | "skipped";

export type DeliveryRow = {
  id: string;
  correlation_id: string;
  kind: string;
  channel: string;
  status: string;
  attempt: number;
  http_status?: number | null;
  error?: string | null;
  target?: string | null;
  internal_ids?: string[] | null;
  replay_of?: string | null;
  created_at: string;
};

export type DeliveryGroup = {
  correlation_id: string;
  kind: string;
  first_at: string;
  last_at: string;
  attempts: number;
  channels: string[];
  failed: number;
  sent: number;
  pending: number;
  skipped: number;
  status: DeliveryStatus;
  retryable: DeliveryRow[];
  rows: DeliveryRow[];
};

export function normalizeStatus(raw?: string | null): DeliveryStatus {
  const s = (raw ?? "").toLowerCase();
  if (s === "sent" || s === "ok" || s === "success") return "sent";
  if (s === "failed" || s === "error") return "failed";
  if (s === "skipped" || s === "ignored") return "skipped";
  return "pending";
}

/** Uma tentativa é reenviável quando falhou ou ficou pendente e tem canal externo. */
export function isRetryable(row: DeliveryRow): boolean {
  const st = normalizeStatus(row.status);
  if (st === "sent" || st === "skipped") return false;
  const ch = (row.channel ?? "").toLowerCase();
  return ch === "slack" || ch === "webhook" || ch === "internal";
}

/** Agrupa as tentativas por correlation id, mais recentes primeiro. */
export function groupDeliveries(rows: DeliveryRow[]): DeliveryGroup[] {
  const map = new Map<string, DeliveryRow[]>();
  for (const r of rows) {
    const key = (r.correlation_id ?? "").trim() || "sem-correlation";
    const list = map.get(key) ?? [];
    list.push(r);
    map.set(key, list);
  }

  const groups: DeliveryGroup[] = [];
  for (const [correlation_id, list] of map) {
    const sorted = [...list].sort((a, b) => a.created_at.localeCompare(b.created_at));
    const counts = { sent: 0, failed: 0, pending: 0, skipped: 0 };
    for (const r of sorted) counts[normalizeStatus(r.status)] += 1;
    const status: DeliveryStatus = counts.failed
      ? "failed"
      : counts.pending
        ? "pending"
        : counts.sent
          ? "sent"
          : "skipped";
    groups.push({
      correlation_id,
      kind: sorted[0]?.kind ?? "-",
      first_at: sorted[0]?.created_at ?? "",
      last_at: sorted[sorted.length - 1]?.created_at ?? "",
      attempts: sorted.length,
      channels: Array.from(new Set(sorted.map((r) => r.channel))).sort(),
      ...counts,
      status,
      retryable: dedupeRetryable(sorted),
      rows: sorted.reverse(),
    });
  }

  return groups.sort((a, b) => b.last_at.localeCompare(a.last_at));
}

/** Mantém apenas a última tentativa reenviável por canal. */
export function dedupeRetryable(rows: DeliveryRow[]): DeliveryRow[] {
  const byChannel = new Map<string, DeliveryRow>();
  for (const r of rows) {
    if (!isRetryable(r)) {
      byChannel.delete(r.channel);
      continue;
    }
    const prev = byChannel.get(r.channel);
    if (!prev || r.created_at >= prev.created_at) byChannel.set(r.channel, r);
  }
  return Array.from(byChannel.values());
}

/** Próxima tentativa a registrar ao reenviar. */
export function nextAttemptNumber(rows: DeliveryRow[], channel: string): number {
  const same = rows.filter((r) => r.channel === channel);
  return same.reduce((max, r) => Math.max(max, Number(r.attempt) || 1), 0) + 1;
}

export type DeliveryFilter = {
  correlationId?: string;
  channel?: string;
  status?: DeliveryStatus | "all";
};

export function filterGroups(groups: DeliveryGroup[], filter: DeliveryFilter): DeliveryGroup[] {
  const q = (filter.correlationId ?? "").trim().toLowerCase();
  const ch = (filter.channel ?? "").trim().toLowerCase();
  const st = filter.status && filter.status !== "all" ? filter.status : null;
  return groups.filter((g) => {
    if (q && !g.correlation_id.toLowerCase().includes(q)) return false;
    if (ch && !g.channels.some((c) => c.toLowerCase() === ch)) return false;
    if (st && g.status !== st) return false;
    return true;
  });
}

export function describeGroup(g: DeliveryGroup): string {
  return `${g.attempts} tentativa(s) · ${g.sent} enviada(s) · ${g.failed} com falha`;
}
