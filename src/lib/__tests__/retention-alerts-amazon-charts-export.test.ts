import { describe, it, expect } from "vitest";
import {
  buildRetentionAlerts,
  retentionAlertHeadline,
  summarizeRetentionError,
} from "@/lib/retention-alerts";
import type { RetentionRunRow } from "@/lib/retention-metrics";
import {
  computeHistoryKpis,
  historyByAccount,
  historyByDay,
  historyByResult,
  percentile,
} from "@/lib/amazon-history-charts";
import type { ConnectionTestRow } from "@/lib/marketplace-connection-tests";
import {
  buildExportContent,
  estimateProgressPct,
  runAmazonHistoryExportJob,
} from "@/lib/amazon-history-export-job";

function run(over: Partial<RetentionRunRow> = {}): RetentionRunRow {
  return {
    id: "11111111-1111-1111-1111-111111111111",
    correlation_id: "ret-cron-20260730-abc123",
    source: "cron",
    status: "error",
    started_at: new Date().toISOString(),
    finished_at: new Date().toISOString(),
    duration_ms: 1200,
    deleted_total: 0,
    tables_ok: 1,
    tables_failed: 2,
    metrics: { tables: [{ table: "audit", ok: false }, { table: "fiscal_documents", ok: false }], raw: {} },
    error: null,
    actor_id: null,
    created_at: new Date().toISOString(),
    ...over,
  };
}

describe("retention alerts", () => {
  it("gera alerta com correlation id e erro resumido", () => {
    const alerts = buildRetentionAlerts([run({ error: "timeout ao deletar   audit" })]);
    expect(alerts).toHaveLength(1);
    expect(alerts[0].correlationId).toBe("ret-cron-20260730-abc123");
    expect(alerts[0].summary).toBe("timeout ao deletar audit");
    expect(alerts[0].severity).toBe("error");
  });

  it("resume falhas por tabela quando não há erro textual", () => {
    expect(summarizeRetentionError(run())).toContain("audit");
  });

  it("ignora sucessos, execuções antigas e alertas reconhecidos", () => {
    const old = run({ started_at: new Date(Date.now() - 200 * 3_600_000).toISOString() });
    expect(buildRetentionAlerts([run({ status: "success" })])).toHaveLength(0);
    expect(buildRetentionAlerts([old], { windowHours: 72 })).toHaveLength(0);
    const acked = buildRetentionAlerts([run()], { ackedKeys: ["ret-cron-20260730-abc123:error"] });
    expect(acked).toHaveLength(0);
  });

  it("classifica parcial como warning e resume o headline", () => {
    const alerts = buildRetentionAlerts([run({ status: "partial" })]);
    expect(alerts[0].severity).toBe("warning");
    expect(retentionAlertHeadline(alerts)).toContain("retention-cleanup");
    expect(retentionAlertHeadline([])).toContain("Nenhuma falha");
  });
});

function test(over: Partial<ConnectionTestRow> = {}): ConnectionTestRow {
  return {
    id: crypto.randomUUID(),
    connection_id: "c1",
    platform: "amazon",
    account_label: "Loja A",
    ok: true,
    summary: "ok",
    checks: [],
    duration_ms: 1000,
    started_at: "2026-07-01T10:00:00.000Z",
    finished_at: "2026-07-01T10:00:01.000Z",
    created_at: "2026-07-01T10:00:00.000Z",
    ...over,
  };
}

describe("amazon history charts", () => {
  const rows = [
    test(),
    test({ ok: false, duration_ms: 3000, created_at: "2026-07-01T12:00:00.000Z" }),
    test({ account_label: "Loja B", duration_ms: 2000, created_at: "2026-07-02T09:00:00.000Z" }),
  ];

  it("calcula KPIs de sucesso, erro e latência", () => {
    const k = computeHistoryKpis(rows);
    expect(k.total).toBe(3);
    expect(k.ok).toBe(2);
    expect(k.successRatePct).toBe(66.7);
    expect(k.failureRatePct).toBe(33.3);
    expect(k.avgDurationMs).toBe(2000);
    expect(k.p95DurationMs).toBe(3000);
    expect(k.accounts).toBe(2);
  });

  it("KPIs vazios não dividem por zero", () => {
    const k = computeHistoryKpis([]);
    expect(k.successRatePct).toBe(0);
    expect(k.avgDurationMs).toBeNull();
    expect(k.accounts).toBe(0);
  });

  it("agrupa por dia em ordem crescente", () => {
    const days = historyByDay(rows);
    expect(days.map((d) => d.day)).toEqual(["2026-07-01", "2026-07-02"]);
    expect(days[0]).toMatchObject({ ok: 1, failed: 1, total: 2, avgMs: 2000 });
  });

  it("agrupa por conta ordenando por volume", () => {
    const acc = historyByAccount(rows);
    expect(acc[0].account).toBe("Loja A");
    expect(acc[0].total).toBe(2);
    expect(acc[0].successRatePct).toBe(50);
  });

  it("distribui por resultado", () => {
    expect(historyByResult(rows)).toEqual([
      { name: "Sucesso", value: 2, key: "ok" },
      { name: "Falha", value: 1, key: "failed" },
    ]);
  });

  it("percentile lida com lista vazia", () => {
    expect(percentile([], 95)).toBeNull();
  });
});

describe("amazon history export job", () => {
  it("progresso é assintótico e fecha em 100%", () => {
    expect(estimateProgressPct(500, true, false)).toBeLessThan(100);
    expect(estimateProgressPct(120, false, false)).toBe(95);
    expect(estimateProgressPct(120, false, true)).toBe(100);
  });

  it("pagina até a última página e monta CSV", async () => {
    const page1 = Array.from({ length: 2 }, () => test());
    const calls: number[] = [];
    const res = await runAmazonHistoryExportJob({
      format: "csv",
      filters: { result: "any" },
      pageSize: 2,
      fetchPage: async ({ offset }) => {
        calls.push(offset);
        return { rows: offset === 0 ? page1 : [test()], error: null };
      },
    });
    expect(calls).toEqual([0, 2]);
    expect(res.status).toBe("done");
    expect(res.rows).toHaveLength(3);
    expect(res.content).toContain("created_at");
    expect(res.filename?.endsWith(".csv")).toBe(true);
  });

  it("respeita cancelamento", async () => {
    let canceled = false;
    const res = await runAmazonHistoryExportJob({
      format: "json",
      filters: {},
      pageSize: 1,
      isCanceled: () => canceled,
      fetchPage: async () => {
        canceled = true;
        return { rows: [test()], error: null };
      },
    });
    expect(res.status).toBe("canceled");
    expect(res.content).toBeNull();
  });

  it("propaga erro da página", async () => {
    const res = await runAmazonHistoryExportJob({
      format: "csv",
      filters: {},
      fetchPage: async () => ({ rows: [], error: "rls denied" }),
    });
    expect(res.status).toBe("error");
    expect(res.error).toBe("rls denied");
  });

  it("monta envelope JSON com filtros", () => {
    const built = buildExportContent([test()], { account: "Loja A", result: "ok" }, "json");
    expect(built.mimeType).toBe("application/json");
    expect(JSON.parse(built.content).filters.account).toBe("Loja A");
    expect(built.filename).toContain("loja-a");
  });
});
