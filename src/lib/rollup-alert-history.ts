/**
 * MÓDULO INDEPENDENTE — Histórico de alertas do rollup diário.
 *
 * Lógica pura de filtragem (período, tipo, origem/campanha, situação) e
 * resumo do histórico de falhas/atrasos. Sem dependência de banco ou React:
 * uma falha aqui não afeta os demais módulos de Campaign Intelligence.
 */

export type RollupAlertHistoryRow = {
  id: string;
  kind: string;
  detail: string | null;
  last_success_at: string | null;
  delay_hours: number | null;
  requeued: boolean;
  requeue_result: string | null;
  resolved_at: string | null;
  acknowledged_at: string | null;
  acknowledged_by: string | null;
  ack_note: string | null;
  scope_source: string | null;
  scope_campaign: string | null;
  retry_count: number;
  notified_at: string | null;
  created_at: string;
};

export type RollupAlertFilters = {
  /** ISO date (YYYY-MM-DD) inclusive. */
  from?: string;
  /** ISO date (YYYY-MM-DD) inclusive. */
  to?: string;
  kind?: "all" | "failure" | "delay";
  source?: string;
  campaign?: string;
  status?: "all" | "open" | "acknowledged" | "resolved";
  search?: string;
};

export const DEFAULT_ROLLUP_ALERT_FILTERS: RollupAlertFilters = {
  kind: "all",
  status: "all",
};

function inPeriod(iso: string, from?: string, to?: string): boolean {
  const day = iso.slice(0, 10);
  if (from && day < from) return false;
  if (to && day > to) return false;
  return true;
}

export function alertStatus(
  row: RollupAlertHistoryRow,
): "open" | "acknowledged" | "resolved" {
  if (row.resolved_at) return "resolved";
  if (row.acknowledged_at) return "acknowledged";
  return "open";
}

export function filterRollupAlerts(
  rows: RollupAlertHistoryRow[],
  filters: RollupAlertFilters = DEFAULT_ROLLUP_ALERT_FILTERS,
): RollupAlertHistoryRow[] {
  const term = filters.search?.trim().toLowerCase();
  return rows.filter((r) => {
    if (!inPeriod(r.created_at, filters.from, filters.to)) return false;
    if (filters.kind && filters.kind !== "all" && r.kind !== filters.kind) return false;
    if (filters.source && (r.scope_source ?? "") !== filters.source) return false;
    if (filters.campaign && (r.scope_campaign ?? "") !== filters.campaign) return false;
    if (filters.status && filters.status !== "all" && alertStatus(r) !== filters.status) return false;
    if (term) {
      const hay = `${r.detail ?? ""} ${r.requeue_result ?? ""} ${r.ack_note ?? ""}`.toLowerCase();
      if (!hay.includes(term)) return false;
    }
    return true;
  });
}

export type RollupAlertSummary = {
  total: number;
  open: number;
  acknowledged: number;
  resolved: number;
  failures: number;
  delays: number;
  retries: number;
};

export function summarizeRollupAlerts(rows: RollupAlertHistoryRow[]): RollupAlertSummary {
  return rows.reduce<RollupAlertSummary>(
    (acc, r) => {
      acc.total += 1;
      acc[alertStatus(r)] += 1;
      if (r.kind === "failure") acc.failures += 1;
      if (r.kind === "delay") acc.delays += 1;
      acc.retries += r.retry_count ?? 0;
      return acc;
    },
    { total: 0, open: 0, acknowledged: 0, resolved: 0, failures: 0, delays: 0, retries: 0 },
  );
}

/** Valores distintos para popular os selects de origem/campanha. */
export function alertFacets(rows: RollupAlertHistoryRow[]): {
  sources: string[];
  campaigns: string[];
} {
  const sources = new Set<string>();
  const campaigns = new Set<string>();
  for (const r of rows) {
    if (r.scope_source) sources.add(r.scope_source);
    if (r.scope_campaign) campaigns.add(r.scope_campaign);
  }
  return { sources: [...sources].sort(), campaigns: [...campaigns].sort() };
}
