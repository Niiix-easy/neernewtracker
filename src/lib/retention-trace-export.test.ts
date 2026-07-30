import { describe, expect, it } from "vitest";
import type { RetentionRunRow } from "@/lib/retention-metrics";
import {
  aggregateByTable,
  buildTraceExport,
  traceRowsForRun,
  traceRowsForRuns,
  traceRowsToCsv,
} from "@/lib/retention-trace-export";

const run = (id: string, traces: unknown[]): RetentionRunRow =>
  ({
    id,
    correlation_id: `cid-${id}`,
    source: "cron",
    status: "success",
    started_at: "2026-07-30T12:00:00.000Z",
    finished_at: "2026-07-30T12:00:02.000Z",
    duration_ms: 2000,
    deleted_total: 10,
    tables_ok: 2,
    tables_failed: 0,
    metrics: { traces },
    error: null,
    actor_id: null,
    created_at: "2026-07-30T12:00:00.000Z",
  }) as unknown as RetentionRunRow;

const trace = (table: string, durationMs: number, rows: number, status = "ok") => ({
  table,
  startedAt: "2026-07-30T12:00:00.000Z",
  durationMs,
  rows,
  status,
  error: status === "error" ? "boom" : null,
});

describe("exportação do tracing por tabela", () => {
  it("achata spans em linhas com participação e linhas/segundo", () => {
    const rows = traceRowsForRun(run("r1", [trace("a", 800, 80), trace("b", 200, 10)]));
    expect(rows).toHaveLength(2);
    expect(rows[0].share_pct).toBe(80);
    expect(rows[0].rows_per_second).toBe(100);
    expect(rows[0].bottleneck).toBe(true);
    expect(rows[1].bottleneck).toBe(false);
  });

  it("execução sem traces não gera linhas", () => {
    expect(traceRowsForRun(run("r2", []))).toEqual([]);
  });

  it("agrega por tabela ordenando pelo tempo total", () => {
    const rows = traceRowsForRuns([
      run("r1", [trace("a", 500, 10), trace("b", 100, 1)]),
      run("r2", [trace("a", 300, 5, "error")]),
    ]);
    const agg = aggregateByTable(rows);
    expect(agg[0].table).toBe("a");
    expect(agg[0].runs).toBe(2);
    expect(agg[0].totalDurationMs).toBe(800);
    expect(agg[0].errors).toBe(1);
  });

  it("CSV tem cabeçalho e escapa vírgulas", () => {
    const csv = traceRowsToCsv(traceRowsForRun(run("r1", [trace("a,b", 100, 1)])));
    expect(csv.split("\n")[0]).toContain("run_id,correlation_id");
    expect(csv).toContain('"a,b"');
  });

  it("gera JSON com agregados e nome de arquivo com correlation id", () => {
    const out = buildTraceExport([run("r1", [trace("a", 100, 1)])], "json", {
      correlationId: "cid-x",
      generatedAt: "2026-07-30T12:00:00.000Z",
    });
    expect(out.filename).toBe("retention-traces-cid-x-2026-07-30T12-00-00-000Z.json");
    expect(out.mimeType).toBe("application/json");
    const parsed = JSON.parse(out.content);
    expect(parsed.aggregates[0].table).toBe("a");
    expect(out.rows).toBe(1);
  });
});
