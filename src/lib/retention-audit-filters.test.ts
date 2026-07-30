import { describe, expect, it } from "vitest";
import {
  auditReportFilename,
  buildAuditCsv,
  buildAuditJson,
  categoryOfAction,
  countByCategory,
  filterAuditRows,
} from "@/lib/retention-audit-filters";
import type { RetentionAuditRow } from "@/lib/retention-alert-audit";

const row = (over: Partial<RetentionAuditRow>): RetentionAuditRow => ({
  id: crypto.randomUUID(),
  actor_id: "u1",
  actor_email: "admin@nero.app",
  action: "retry_now",
  correlation_id: "ret-cron-1",
  channel: "slack",
  target_ids: [],
  details: null,
  created_at: "2026-07-20T12:00:00.000Z",
  ...over,
});

describe("categorias", () => {
  it("classifica as ações conhecidas", () => {
    expect(categoryOfAction("alert_simulation_send")).toBe("simulacao");
    expect(categoryOfAction("retry_now")).toBe("reenvio");
    expect(categoryOfAction("retry_cancel")).toBe("cancelamento");
    expect(categoryOfAction("export_download")).toBe("export");
    expect(categoryOfAction("desconhecida")).toBeNull();
  });

  it("conta por categoria", () => {
    const counts = countByCategory([
      row({ action: "retry_now" }),
      row({ action: "retry_cancel" }),
      row({ action: "retry_now" }),
    ]);
    expect(counts[0]).toMatchObject({ category: "reenvio", count: 2 });
  });
});

describe("filterAuditRows", () => {
  const rows = [
    row({ action: "retry_now", created_at: "2026-07-10T10:00:00.000Z", actor_email: "a@x.com" }),
    row({ action: "retry_cancel", created_at: "2026-07-20T10:00:00.000Z", actor_email: "b@x.com" }),
    row({ action: "export_download", created_at: "2026-07-25T10:00:00.000Z", correlation_id: "ret-9" }),
  ];

  it("filtra por categoria", () => {
    expect(filterAuditRows(rows, { categories: ["cancelamento"] })).toHaveLength(1);
    expect(filterAuditRows(rows, { categories: [] })).toHaveLength(3);
  });

  it("filtra por intervalo de datas inclusivo", () => {
    const out = filterAuditRows(rows, { from: "2026-07-20", to: "2026-07-20" });
    expect(out).toHaveLength(1);
    expect(out[0].action).toBe("retry_cancel");
  });

  it("filtra por usuário e correlation id", () => {
    expect(filterAuditRows(rows, { actor: "b@" })).toHaveLength(1);
    expect(filterAuditRows(rows, { correlationId: "ret-9" })).toHaveLength(1);
  });
});

describe("exportação", () => {
  it("gera CSV com cabeçalho e neutraliza fórmulas", () => {
    const csv = buildAuditCsv([row({ details: "=SUM(A1)" })]);
    const lines = csv.trim().split("\n");
    expect(lines[0]).toContain("correlation_id");
    expect(lines[1]).toContain("'=SUM(A1)");
  });

  it("gera JSON com filtros e correlations", () => {
    const json = buildAuditJson([row({})], { correlationId: "ret-cron-1" });
    expect(json.total).toBe(1);
    expect(json.correlations).toEqual(["ret-cron-1"]);
    expect(json.filters.correlationId).toBe("ret-cron-1");
  });

  it("nomeia o arquivo por correlation id e período", () => {
    const name = auditReportFilename("csv", { correlationId: "ret/1", from: "2026-07-01" }, new Date("2026-07-30T00:00:00Z"));
    expect(name.startsWith("retention-audit_ret-1_2026-07-01")).toBe(true);
    expect(name.endsWith(".csv")).toBe(true);
  });
});
