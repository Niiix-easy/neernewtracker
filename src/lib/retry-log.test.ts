import { describe, it, expect } from "vitest";
import {
  filterRetryLog,
  groupRetryLog,
  jobKindLabel,
  retryLogToCsv,
  summarizeRetryLog,
  type RetryLogRow,
} from "./retry-log";

let n = 0;
const attempt = (o: Partial<RetryLogRow> = {}): RetryLogRow => ({
  id: `a-${++n}`,
  job_kind: "rollup_requeue",
  job_ref: "job-1",
  alert_id: null,
  attempt_no: 1,
  status: "failed",
  outcome: null,
  error: "timeout",
  last_error: null,
  backoff_ms: 1000,
  duration_ms: 200,
  next_attempt_at: "2026-01-01T04:00:00Z",
  created_at: "2026-01-01T03:00:00Z",
  ...o,
});

describe("retry-log", () => {
  it("rotula tipos de job", () => {
    expect(jobKindLabel("rollup_requeue")).toContain("rollup");
    expect(jobKindLabel("campaign_export_job")).toContain("Exporta");
    expect(jobKindLabel("x")).toBe("x");
  });

  it("filtra por tipo, situação e busca", () => {
    const rows = [attempt(), attempt({ job_kind: "campaign_export_job", status: "succeeded", error: null })];
    expect(filterRetryLog(rows, { jobKind: "campaign_export_job" })).toHaveLength(1);
    expect(filterRetryLog(rows, { status: "succeeded" })).toHaveLength(1);
    expect(filterRetryLog(rows, { search: "timeout" })).toHaveLength(1);
  });

  it("agrupa tentativas por job somando o backoff aplicado", () => {
    const rows = [
      attempt({ attempt_no: 1, created_at: "2026-01-01T03:00:00Z", backoff_ms: 1000 }),
      attempt({ attempt_no: 2, created_at: "2026-01-01T03:05:00Z", backoff_ms: 2000 }),
    ];
    const [g] = groupRetryLog(rows);
    expect(g.attemptsCount).toBe(2);
    expect(g.totalBackoffMs).toBe(3000);
    expect(g.lastFailureCause).toBe("timeout");
    expect(g.status).toBe("aguardando");
  });

  it("marca job como resolvido e como bloqueado", () => {
    const ok = groupRetryLog([attempt({ status: "succeeded", error: null, next_attempt_at: null })]);
    expect(ok[0].status).toBe("resolvido");

    const blocked = groupRetryLog([
      attempt({ status: "skipped", outcome: "max_retries", error: null, next_attempt_at: null }),
    ]);
    expect(blocked[0].status).toBe("bloqueado");
  });

  it("resume tentativas e jobs bloqueados", () => {
    const rows = [attempt(), attempt({ status: "succeeded", error: null, job_ref: "job-2" })];
    const s = summarizeRetryLog(rows, groupRetryLog(rows));
    expect(s.attempts).toBe(2);
    expect(s.jobs).toBe(2);
    expect(s.failed).toBe(1);
    expect(s.failureRatePct).toBe(50);
  });

  it("exporta CSV com identificadores de job e tentativa", () => {
    const csv = retryLogToCsv([attempt()]);
    expect(csv.split("\n")[0]).toContain("attempt_id");
    expect(csv).toContain("job-1");
  });
});
