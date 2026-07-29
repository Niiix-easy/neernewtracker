import { describe, it, expect } from "vitest";
import {
  classifyErrorType,
  countByErrorType,
  filterAttempts,
  toIsoBound,
} from "@/lib/notification-trail-filters";
import {
  resolveRetentionPlan,
  summarizeArchiveRun,
  DEFAULT_RETENTION,
} from "@/lib/notification-retention";
import type { AttemptEntry } from "@/lib/notification-thresholds";

function attempt(partial: Partial<AttemptEntry>): AttemptEntry {
  return {
    id: "a1",
    queueItemId: "q1",
    correlationId: "corr-1",
    kind: "export_ready",
    attemptNo: 1,
    outcome: "failed",
    statusAfter: "failed",
    backoffMs: 1000,
    nextAttemptAt: null,
    error: null,
    source: "cron",
    createdAt: "2026-01-01T00:00:00.000Z",
    ...partial,
  } as AttemptEntry;
}

describe("classifyErrorType", () => {
  it("retorna none quando não há erro", () => {
    expect(classifyErrorType(null)).toBe("none");
    expect(classifyErrorType("   ")).toBe("none");
  });

  it("classifica categorias conhecidas", () => {
    expect(classifyErrorType("Request timed out after 30s")).toBe("timeout");
    expect(classifyErrorType("fetch failed: ECONNRESET")).toBe("network");
    expect(classifyErrorType("429 Too Many Requests")).toBe("rate_limit");
    expect(classifyErrorType("401 unauthorized token")).toBe("auth");
    expect(classifyErrorType("invalid payload: zod parse")).toBe("validation");
    expect(classifyErrorType("duplicate key value violates constraint")).toBe("database");
    expect(classifyErrorType("something weird happened")).toBe("unknown");
  });
});

describe("filterAttempts", () => {
  const rows = [
    attempt({ id: "1", error: "timed out" }),
    attempt({ id: "2", error: "429 rate limit" }),
    attempt({ id: "3", error: null, outcome: "sent" }),
  ];

  it("filtra por tipo de erro", () => {
    expect(filterAttempts(rows, { errorTypes: ["timeout"] }).map((r) => r.id)).toEqual(["1"]);
  });

  it("filtra por busca livre", () => {
    expect(filterAttempts(rows, { search: "RATE" }).map((r) => r.id)).toEqual(["2"]);
  });

  it("sem filtros retorna tudo", () => {
    expect(filterAttempts(rows, {})).toHaveLength(3);
  });

  it("conta por categoria", () => {
    const counts = countByErrorType(rows);
    expect(counts.timeout).toBe(1);
    expect(counts.rate_limit).toBe(1);
    expect(counts.none).toBe(1);
  });
});

describe("toIsoBound", () => {
  it("normaliza datetime-local", () => {
    expect(toIsoBound("2026-01-02T03:04")).toMatch(/^2026-01-0[12]T/);
  });
  it("ignora valores inválidos", () => {
    expect(toIsoBound("xx")).toBeNull();
    expect(toIsoBound(null)).toBeNull();
  });
});

describe("retention policy", () => {
  const now = new Date("2026-06-01T00:00:00.000Z");

  it("usa defaults quando não configurado", () => {
    const plan = resolveRetentionPlan(null, now);
    expect(plan.attemptsDays).toBe(DEFAULT_RETENTION.attemptsDays);
    expect(plan.jobRunsDays).toBe(DEFAULT_RETENTION.jobRunsDays);
    expect(plan.enabled).toBe(true);
  });

  it("respeita valores configurados e calcula cortes", () => {
    const plan = resolveRetentionPlan(
      { notification_attempts_days: 30, notification_job_runs_days: 60, enabled: true },
      now,
    );
    expect(plan.attemptsDays).toBe(30);
    expect(plan.attemptsCutoff).toBe("2026-05-02T00:00:00.000Z");
    expect(plan.jobRunsCutoff).toBe("2026-04-02T00:00:00.000Z");
  });

  it("ignora valores inválidos e detecta desligado", () => {
    const plan = resolveRetentionPlan(
      { notification_attempts_days: 0, notification_job_runs_days: -5, enabled: false },
      now,
    );
    expect(plan.attemptsDays).toBe(DEFAULT_RETENTION.attemptsDays);
    expect(plan.enabled).toBe(false);
  });

  it("resume execução", () => {
    const plan = resolveRetentionPlan(null, now);
    expect(summarizeArchiveRun({ attemptsArchived: 0, jobRunsArchived: 0, plan, skipped: true })).toContain(
      "desabilitada",
    );
    expect(
      summarizeArchiveRun({ attemptsArchived: 5, jobRunsArchived: 2, plan, skipped: false }),
    ).toContain("Arquivados 5");
  });
});
