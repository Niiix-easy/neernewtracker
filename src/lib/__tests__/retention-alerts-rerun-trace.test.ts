import { describe, expect, it } from "vitest";
import {
  buildRerunAuditRow,
  buildRerunClaimKey,
  decideRerun,
  rerunBlockedMessage,
} from "@/lib/retention-rerun";
import {
  decideRetentionDispatch,
  groupKeyForRun,
  normalizeAlertSettings,
  severityForRun,
  severityLabel,
} from "@/lib/retention-alert-policy";
import { createTraceCollector, summarizeTraces } from "@/lib/retention-trace";
import { redactStructuredLog, toExportRow } from "@/lib/retention-export-job";
import type { RetentionRunRow } from "@/lib/retention-metrics";

function run(over: Partial<RetentionRunRow> = {}): RetentionRunRow {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    correlation_id: "ret-cron-abc",
    source: "cron",
    status: "error",
    started_at: "2026-07-30T10:00:00.000Z",
    finished_at: "2026-07-30T10:00:02.000Z",
    duration_ms: 2000,
    deleted_total: 5,
    tables_ok: 2,
    tables_failed: 1,
    metrics: { tables: [{ table: "audit", deleted: 5, ok: true }] },
    error: "falhou em audit",
    actor_id: null,
    created_at: "2026-07-30T10:00:02.000Z",
    ...over,
  } as RetentionRunRow;
}

describe("idempotência da reexecução", () => {
  it("gera a mesma chave dentro da janela e chave nova fora dela", () => {
    const a = buildRerunClaimKey("r1", "u1", new Date("2026-07-30T10:00:00Z"), 5);
    const b = buildRerunClaimKey("r1", "u1", new Date("2026-07-30T10:04:00Z"), 5);
    const c = buildRerunClaimKey("r1", "u1", new Date("2026-07-30T10:31:00Z"), 5);
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });

  it("bloqueia claim em andamento e duplicata concluída", () => {
    expect(decideRerun(null).proceed).toBe(true);
    const running = decideRerun({
      claim_key: "k",
      status: "running",
      correlation_id: null,
      created_at: "now",
    });
    expect(running.proceed).toBe(false);
    if (!running.proceed) expect(rerunBlockedMessage(running)).toMatch(/andamento/);

    const done = decideRerun({
      claim_key: "k",
      status: "done",
      correlation_id: "ret-manual-x",
      created_at: "now",
    });
    expect(done.proceed).toBe(false);
    if (!done.proceed) expect(rerunBlockedMessage(done)).toMatch(/ret-manual-x/);
  });

  it("monta linha de auditoria com correlation id e resultado", () => {
    const row = buildRerunAuditRow({
      actorId: "u1",
      runId: "r1",
      claimKey: "k",
      correlationId: "ret-manual-1",
      outcome: "success",
      summary: { audit: 3 },
    });
    expect(row.action).toBe("retention_rerun_success");
    expect((row.payload as Record<string, unknown>).correlation_id).toBe("ret-manual-1");
  });
});

describe("política de alertas", () => {
  it("aplica severidade, limiar e cooldown", () => {
    const settings = normalizeAlertSettings({
      enabled: true,
      min_severity: "warning",
      failure_threshold: 2,
      cooldown_minutes: 30,
      group_window_minutes: 60,
    });
    expect(severityLabel(severityForRun(run(), 1, settings))).toBeTruthy();

    const below = decideRetentionDispatch({ row: run(), settings, occurrences: 1, lastSentAt: null });
    expect(below.send).toBe(false);

    const ok = decideRetentionDispatch({ row: run(), settings, occurrences: 3, lastSentAt: null });
    expect(ok.send).toBe(true);

    const cooling = decideRetentionDispatch({
      row: run(),
      settings,
      occurrences: 3,
      lastSentAt: new Date(Date.now() - 60_000).toISOString(),
    });
    expect(cooling.send).toBe(false);
  });

  it("agrupa execuções semelhantes na mesma chave", () => {
    const settings = normalizeAlertSettings(null);
    const k1 = groupKeyForRun(run(), settings);
    const k2 = groupKeyForRun(run({ id: "outro", correlation_id: "ret-cron-xyz" }), settings);
    expect(k1).toBe(k2);
  });

  it("não alerta execuções saudáveis", () => {
    const settings = normalizeAlertSettings({ enabled: true, failure_threshold: 1 });
    const d = decideRetentionDispatch({
      row: run({ status: "success", tables_failed: 0, error: null }),
      settings,
      occurrences: 1,
      lastSentAt: null,
    });
    expect(d.send).toBe(false);
  });
});

describe("tracing por tabela", () => {
  it("mede duração, linhas e status e aponta gargalo", async () => {
    const tracer = createTraceCollector();
    await tracer.span("audit", async () => ({ rows: 10, error: null }));
    await tracer.span("fiscal", async () => ({ rows: 0, error: "boom" }));
    const traces = tracer.traces();
    expect(traces).toHaveLength(2);
    expect(traces[0].status).toBe("ok");
    expect(traces[1].status).toBe("error");
    const stats = summarizeTraces(traces);
    expect(stats.slowest).toBeTruthy();
    expect(stats.totalRows).toBe(10);
  });
});

describe("exportação do histórico", () => {
  it("redige URLs, e-mails e uuids do log estruturado", () => {
    const out = redactStructuredLog({
      msg: "erro em https://x.com/a com joao@empresa.com e 11111111-1111-4111-8111-111111111111",
      token: "abc123",
    }) as Record<string, string>;
    expect(out.msg).not.toMatch(/https?:\/\//);
    expect(out.msg).not.toMatch(/@empresa/);
    expect(out.token).toBe("[redigido]");
  });

  it("achata a execução para CSV com gargalos", () => {
    const row = toExportRow(
      run({
        metrics: {
          tables: [],
          traces: [
            { table: "audit", durationMs: 900, rows: 3, status: "ok", error: null },
            { table: "fiscal", durationMs: 100, rows: 1, status: "ok", error: null },
          ],
        } as never,
      }),
    );
    expect(row.correlation_id).toBe("ret-cron-abc");
    expect(row.slowest_table).toBe("audit");
  });
});
