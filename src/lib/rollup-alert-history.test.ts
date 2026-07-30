import { describe, it, expect } from "vitest";
import {
  alertStatus,
  filterRollupAlerts,
  summarizeRollupAlerts,
  alertFacets,
  type RollupAlertHistoryRow,
} from "@/lib/rollup-alert-history";

function row(p: Partial<RollupAlertHistoryRow>): RollupAlertHistoryRow {
  return {
    id: p.id ?? crypto.randomUUID(),
    kind: p.kind ?? "failure",
    detail: p.detail ?? null,
    last_success_at: null,
    delay_hours: p.delay_hours ?? null,
    requeued: false,
    requeue_result: null,
    resolved_at: p.resolved_at ?? null,
    acknowledged_at: p.acknowledged_at ?? null,
    acknowledged_by: null,
    ack_note: p.ack_note ?? null,
    scope_source: p.scope_source ?? null,
    scope_campaign: p.scope_campaign ?? null,
    retry_count: p.retry_count ?? 0,
    notified_at: null,
    created_at: p.created_at ?? "2026-07-20T10:00:00Z",
  };
}

describe("rollup alert history", () => {
  it("classifica situação", () => {
    expect(alertStatus(row({}))).toBe("open");
    expect(alertStatus(row({ acknowledged_at: "2026-07-20T11:00:00Z" }))).toBe("acknowledged");
    expect(alertStatus(row({ resolved_at: "2026-07-20T12:00:00Z" }))).toBe("resolved");
  });

  it("filtra por período", () => {
    const rows = [row({ created_at: "2026-07-01T10:00:00Z" }), row({ created_at: "2026-07-20T10:00:00Z" })];
    expect(filterRollupAlerts(rows, { from: "2026-07-10" })).toHaveLength(1);
    expect(filterRollupAlerts(rows, { to: "2026-07-05" })).toHaveLength(1);
  });

  it("filtra por tipo, origem e situação", () => {
    const rows = [
      row({ kind: "delay", scope_source: "meta" }),
      row({ kind: "failure", scope_source: "google", acknowledged_at: "2026-07-20T11:00:00Z" }),
    ];
    expect(filterRollupAlerts(rows, { kind: "delay" })).toHaveLength(1);
    expect(filterRollupAlerts(rows, { source: "google" })).toHaveLength(1);
    expect(filterRollupAlerts(rows, { status: "acknowledged" })).toHaveLength(1);
  });

  it("busca no detalhe e na observação", () => {
    const rows = [row({ detail: "timeout no RPC" }), row({ ack_note: "investigando" })];
    expect(filterRollupAlerts(rows, { search: "timeout" })).toHaveLength(1);
    expect(filterRollupAlerts(rows, { search: "investig" })).toHaveLength(1);
  });

  it("resume e extrai facetas", () => {
    const rows = [
      row({ kind: "failure", retry_count: 2, scope_source: "meta" }),
      row({ kind: "delay", resolved_at: "2026-07-20T12:00:00Z", scope_campaign: "black" }),
    ];
    const s = summarizeRollupAlerts(rows);
    expect(s).toMatchObject({ total: 2, failures: 1, delays: 1, resolved: 1, open: 1, retries: 2 });
    expect(alertFacets(rows)).toEqual({ sources: ["meta"], campaigns: ["black"] });
  });
});
