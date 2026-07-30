import { describe, expect, it } from "vitest";
import {
  buildRetentionRunRow,
  classifyRun,
  newRetentionCorrelationId,
  retentionLogLine,
  retentionStatusLabel,
  summarizeRetentionRuns,
  toTableMetrics,
  type RetentionRunRow,
} from "@/lib/retention-metrics";
import {
  TEST_HISTORY_COLUMNS,
  buildTestHistoryJson,
  filterTestHistory,
  testHistoryFilename,
} from "@/lib/amazon-test-history";
import type { ConnectionTestRow } from "@/lib/marketplace-connection-tests";

const ctx = {
  source: "cron" as const,
  correlationId: "ret-cron-x",
  startedAt: "2026-07-30T10:00:00.000Z",
  durationMs: 1500,
};

describe("retention-metrics", () => {
  it("classifica sucesso, parcial, erro e ignorado", () => {
    expect(classifyRun({ audit: 3, export_jobs: 0 })).toBe("success");
    expect(classifyRun({ audit: 3, export_jobs: -1 })).toBe("partial");
    expect(classifyRun({ audit: -1 })).toBe("error");
    expect(classifyRun({ skipped: 1 })).toBe("skipped");
    expect(classifyRun({ audit: 1 }, "boom")).toBe("error");
  });

  it("gera métricas por tabela tratando -1 como falha", () => {
    const m = toTableMetrics({ audit: 5, fiscal_documents: -1 });
    expect(m).toEqual([
      { table: "audit", deleted: 5, ok: true },
      { table: "fiscal_documents", deleted: 0, ok: false },
    ]);
  });

  it("monta a linha de execução com totais e janela de tempo", () => {
    const row = buildRetentionRunRow({ audit: 4, export_jobs: -1 }, ctx) as any;
    expect(row.status).toBe("partial");
    expect(row.deleted_total).toBe(4);
    expect(row.tables_ok).toBe(1);
    expect(row.tables_failed).toBe(1);
    expect(row.duration_ms).toBe(1500);
    expect(row.finished_at).toBe("2026-07-30T10:00:01.500Z");
    expect(row.correlation_id).toBe("ret-cron-x");
  });

  it("emite log estruturado em JSON com correlation id", () => {
    const parsed = JSON.parse(retentionLogLine({ audit: 2 }, ctx));
    expect(parsed.evt).toBe("retention_cleanup");
    expect(parsed.correlation_id).toBe("ret-cron-x");
    expect(parsed.tables).toEqual({ audit: 2 });
  });

  it("correlation id é único e prefixado pela origem", () => {
    const a = newRetentionCorrelationId("cron");
    const b = newRetentionCorrelationId("cron");
    expect(a.startsWith("ret-cron-")).toBe(true);
    expect(a).not.toBe(b);
  });

  it("agrega histórico com taxa de falha e duração média", () => {
    const rows = [
      { status: "error", duration_ms: 100, deleted_total: 0, started_at: "2026-07-30T12:00:00Z" },
      { status: "success", duration_ms: 300, deleted_total: 10, started_at: "2026-07-29T12:00:00Z" },
    ] as RetentionRunRow[];
    const s = summarizeRetentionRuns(rows);
    expect(s.total).toBe(2);
    expect(s.errors).toBe(1);
    expect(s.failureRatePct).toBe(50);
    expect(s.avgDurationMs).toBe(200);
    expect(s.deletedTotal).toBe(10);
    expect(s.lastStatus).toBe("error");
  });

  it("traduz status", () => {
    expect(retentionStatusLabel("partial")).toBe("Parcial");
  });
});

const row = (over: Partial<ConnectionTestRow>): ConnectionTestRow => ({
  id: over.id ?? "1",
  connection_id: over.connection_id ?? "c1",
  platform: "amazon",
  account_label: over.account_label ?? "Loja BR",
  ok: over.ok ?? true,
  summary: over.summary ?? "Tudo certo",
  checks: over.checks ?? [{ id: "lwa", label: "LWA", status: "ok", detail: "ok", duration_ms: 12 }],
  duration_ms: over.duration_ms ?? 900,
  started_at: over.started_at ?? "2026-07-20T10:00:00Z",
  finished_at: over.finished_at ?? "2026-07-20T10:00:01Z",
  created_at: over.created_at ?? "2026-07-20T10:00:01Z",
});

describe("amazon-test-history", () => {
  const rows = [
    row({ id: "1", created_at: "2026-07-20T10:00:00Z" }),
    row({ id: "2", account_label: "Loja US", ok: false, created_at: "2026-07-25T10:00:00Z", summary: "LWA falhou" }),
  ];

  it("filtra por conta", () => {
    expect(filterTestHistory(rows, { account: "us" }).map((r) => r.id)).toEqual(["2"]);
  });

  it("filtra por período inclusivo", () => {
    expect(filterTestHistory(rows, { from: "2026-07-25", to: "2026-07-25" }).map((r) => r.id)).toEqual(["2"]);
    expect(filterTestHistory(rows, { from: "2026-07-01", to: "2026-07-31" })).toHaveLength(2);
  });

  it("filtra por resultado e busca livre", () => {
    expect(filterTestHistory(rows, { result: "failed" }).map((r) => r.id)).toEqual(["2"]);
    expect(filterTestHistory(rows, { result: "ok" }).map((r) => r.id)).toEqual(["1"]);
    expect(filterTestHistory(rows, { search: "lwa falhou" }).map((r) => r.id)).toEqual(["2"]);
  });

  it("exporta colunas legíveis com etapas resumidas", () => {
    const etapas = TEST_HISTORY_COLUMNS.find((c) => c.key === "checks")!;
    expect(etapas.value(rows[0])).toBe("lwa=ok");
    const resultado = TEST_HISTORY_COLUMNS.find((c) => c.key === "ok")!;
    expect(resultado.value(rows[1])).toBe("falha");
  });

  it("monta envelope JSON com filtros e totais", () => {
    const json = buildTestHistoryJson(rows, { account: "loja", result: "any" }, "2026-07-30T00:00:00Z") as any;
    expect(json.totals).toEqual({ rows: 2, ok: 1, failed: 1 });
    expect(json.filters.account).toBe("loja");
    expect(json.rows[0].connection_id).toBe("c1");
  });

  it("gera nome de arquivo com conta e período", () => {
    const name = testHistoryFilename("csv", { account: "Loja BR", from: "2026-07-01", to: "2026-07-31" }, new Date("2026-07-30T10:00:00Z"));
    expect(name).toContain("loja-br");
    expect(name).toContain("2026-07-01_2026-07-31");
    expect(name.endsWith(".csv")).toBe(true);
  });
});
