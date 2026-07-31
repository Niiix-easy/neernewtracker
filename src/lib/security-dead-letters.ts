/**
 * MÓDULO INDEPENDENTE — Mensagens em dead-letter das notificações de
 * segurança, agrupadas por correlation id. Puro: sem I/O.
 *
 * Uma entrega vai para dead-letter quando o reenvio automático esgota o
 * limite de tentativas (`NOTIFY_RETRY.maxAttempts`). Este módulo apenas
 * organiza e resume essas linhas para o painel de revisão manual.
 */
import type { DeliveryRow } from "./security-notify-deliveries";

export type DeadLetterRow = DeliveryRow & { payload?: Record<string, unknown> | null };

export type DeadLetterGroup = {
  correlation_id: string;
  kind: string;
  channels: string[];
  attempts: number;
  first_at: string;
  last_at: string;
  lastError: string | null;
  rows: DeadLetterRow[];
  /** Já houve reenvio bem-sucedido depois do dead-letter? */
  recovered: boolean;
};

export function isDeadLetter(row: { status?: string | null }): boolean {
  const s = (row.status ?? "").toLowerCase();
  return s === "dead_letter" || s === "dead-letter" || s === "deadletter";
}

/**
 * Agrupa as linhas de dead-letter por correlation id. `allRows` pode conter
 * todas as entregas — usamos as demais só para marcar recuperação.
 */
export function groupDeadLetters(allRows: DeadLetterRow[]): DeadLetterGroup[] {
  const dead = allRows.filter(isDeadLetter);
  const map = new Map<string, DeadLetterRow[]>();
  for (const r of dead) {
    const key = (r.correlation_id ?? "").trim() || "sem-correlation";
    const list = map.get(key) ?? [];
    list.push(r);
    map.set(key, list);
  }

  const out: DeadLetterGroup[] = [];
  for (const [correlation_id, list] of map) {
    const sorted = [...list].sort((a, b) => a.created_at.localeCompare(b.created_at));
    const last = sorted[sorted.length - 1];
    const deadAt = Date.parse(last.created_at);
    const recovered = allRows.some(
      (r) =>
        (r.correlation_id ?? "") === correlation_id &&
        !isDeadLetter(r) &&
        (r.status ?? "").toLowerCase() === "sent" &&
        Date.parse(r.created_at) >= deadAt,
    );
    out.push({
      correlation_id,
      kind: last.kind,
      channels: Array.from(new Set(sorted.map((r) => r.channel))).sort(),
      attempts: sorted.reduce((m, r) => Math.max(m, Number(r.attempt) || 1), 1),
      first_at: sorted[0].created_at,
      last_at: last.created_at,
      lastError: last.error ?? null,
      rows: sorted,
      recovered,
    });
  }

  return out.sort((a, b) => b.last_at.localeCompare(a.last_at));
}

export function filterDeadLetters(
  groups: DeadLetterGroup[],
  opts: { correlationId?: string; channel?: string | null; onlyOpen?: boolean } = {},
): DeadLetterGroup[] {
  const q = (opts.correlationId ?? "").trim().toLowerCase();
  return groups.filter((g) => {
    if (q && !g.correlation_id.toLowerCase().includes(q) && !g.kind.toLowerCase().includes(q)) return false;
    if (opts.channel && !g.channels.includes(opts.channel)) return false;
    if (opts.onlyOpen && g.recovered) return false;
    return true;
  });
}

export function summarizeDeadLetters(groups: DeadLetterGroup[]) {
  return {
    total: groups.length,
    open: groups.filter((g) => !g.recovered).length,
    recovered: groups.filter((g) => g.recovered).length,
    channels: Array.from(new Set(groups.flatMap((g) => g.channels))).sort(),
  };
}

export function describeDeadLetter(g: DeadLetterGroup): string {
  if (g.recovered) return `Recuperada após reprocessamento (${g.attempts} tentativa(s)).`;
  return `${g.attempts} tentativa(s) sem sucesso · ${g.lastError ?? "sem detalhe de erro"}`;
}
