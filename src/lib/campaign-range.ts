/**
 * MÓDULO INDEPENDENTE — Recálculo incremental de campaign_metrics.
 *
 * Lógica pura de janelas de datas: normalização, validação e fatiamento em
 * blocos (chunks) para reduzir a carga por chamada. Sem dependência de banco.
 */

export const MAX_RANGE_DAYS = 180;

export type DateRange = { from: string; to: string };

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

export function isIsoDay(v: string): boolean {
  return ISO_DAY.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00.000Z`));
}

export function toDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function addDays(day: string, n: number): string {
  const t = Date.parse(`${day}T00:00:00.000Z`) + n * 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
}

export function daysInRange(range: DateRange): number {
  const a = Date.parse(`${range.from}T00:00:00.000Z`);
  const b = Date.parse(`${range.to}T00:00:00.000Z`);
  return Math.round(Math.abs(b - a) / 86_400_000) + 1;
}

/** Ordena a janela e valida formato/limite. Lança Error com mensagem em pt-BR. */
export function normalizeRange(from: string, to: string): DateRange {
  if (!isIsoDay(from) || !isIsoDay(to)) throw new Error("Datas inválidas (use AAAA-MM-DD).");
  const range: DateRange = Date.parse(from) <= Date.parse(to) ? { from, to } : { from: to, to: from };
  if (daysInRange(range) > MAX_RANGE_DAYS) {
    throw new Error(`Janela maior que ${MAX_RANGE_DAYS} dias.`);
  }
  return range;
}

/**
 * Fatia a janela em blocos de no máximo `chunkDays` dias, permitindo recalcular
 * períodos longos sem uma única transação pesada.
 */
export function chunkRange(range: DateRange, chunkDays = 7): DateRange[] {
  const size = Math.max(1, Math.trunc(chunkDays));
  const out: DateRange[] = [];
  let cursor = range.from;
  while (Date.parse(cursor) <= Date.parse(range.to)) {
    const end = addDays(cursor, size - 1);
    const to = Date.parse(end) > Date.parse(range.to) ? range.to : end;
    out.push({ from: cursor, to });
    cursor = addDays(to, 1);
  }
  return out;
}

/** Janela dos últimos N dias (inclusive hoje), em UTC. */
export function lastNDays(n: number, now: Date = new Date()): DateRange {
  const to = toDay(now);
  return { from: addDays(to, -(Math.max(1, n) - 1)), to };
}
