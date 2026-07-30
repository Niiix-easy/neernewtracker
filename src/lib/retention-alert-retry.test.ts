import { describe, expect, it } from "vitest";
import {
  RETENTION_RETRY_BASE_MS,
  RETENTION_RETRY_MAX_MS,
  applyAttempt,
  groupByCorrelation,
  isDue,
  retryBackoffMs,
  retryScheduleMs,
  retryStatusLabel,
  summarizeRetryQueue,
  type RetryQueueItem,
} from "@/lib/retention-alert-retry";

const item = (patch: Partial<RetryQueueItem> = {}): RetryQueueItem => ({
  id: "1",
  correlation_id: "ret-1",
  group_key: "g",
  channel: "slack",
  severity: "error",
  subject: "s",
  body: "b",
  attempt_no: 1,
  max_attempts: 3,
  status: "pending",
  next_attempt_at: new Date("2026-07-30T12:00:00Z").toISOString(),
  backoff_ms: 0,
  last_error: null,
  simulated: false,
  created_at: new Date("2026-07-30T11:00:00Z").toISOString(),
  updated_at: new Date("2026-07-30T11:00:00Z").toISOString(),
  ...patch,
});

describe("retentativas de alerta com backoff", () => {
  it("backoff cresce exponencialmente e respeita o teto", () => {
    expect(retryBackoffMs(1)).toBe(RETENTION_RETRY_BASE_MS);
    expect(retryBackoffMs(2)).toBe(RETENTION_RETRY_BASE_MS * 2);
    expect(retryBackoffMs(20)).toBe(RETENTION_RETRY_MAX_MS);
  });

  it("gera a agenda completa de tentativas", () => {
    expect(retryScheduleMs(3)).toEqual([30_000, 60_000, 120_000]);
  });

  it("madura apenas quando pendente e no horário", () => {
    const now = new Date("2026-07-30T12:00:01Z");
    expect(isDue(item(), now)).toBe(true);
    expect(isDue(item({ status: "sent" }), now)).toBe(false);
    expect(isDue(item({ next_attempt_at: "2026-07-30T13:00:00Z" }), now)).toBe(false);
  });

  it("sucesso encerra o item", () => {
    const patch = applyAttempt(item(), { ok: true });
    expect(patch.status).toBe("sent");
    expect(patch.last_error).toBeNull();
  });

  it("falha reagenda com backoff até esgotar", () => {
    const now = new Date("2026-07-30T12:00:00Z");
    const first = applyAttempt(item({ attempt_no: 1 }), { ok: false, error: "HTTP 500" }, now);
    expect(first.status).toBe("pending");
    expect(first.attempt_no).toBe(2);
    expect(first.backoff_ms).toBe(60_000);
    expect(Date.parse(first.next_attempt_at)).toBe(now.getTime() + 60_000);

    const last = applyAttempt(item({ attempt_no: 3, max_attempts: 3 }), { ok: false }, now);
    expect(last.status).toBe("exhausted");
  });

  it("resume a fila com maduras, entregues e taxa de sucesso", () => {
    const now = new Date("2026-07-30T12:00:01Z");
    const stats = summarizeRetryQueue(
      [item({ id: "a" }), item({ id: "b", status: "sent" }), item({ id: "c", status: "exhausted" })],
      now,
    );
    expect(stats.total).toBe(3);
    expect(stats.pending).toBe(1);
    expect(stats.due).toBe(1);
    expect(stats.successPct).toBe(50);
  });

  it("agrupa por correlation id", () => {
    const groups = groupByCorrelation([
      item({ id: "a", correlation_id: "x", channel: "slack" }),
      item({ id: "b", correlation_id: "x", channel: "internal", status: "sent" }),
      item({ id: "c", correlation_id: "y" }),
    ]);
    expect(groups).toHaveLength(2);
    expect(groups.find((g) => g.correlationId === "x")?.channels).toEqual(["slack", "internal"]);
  });

  it("traduz status para pt-BR", () => {
    expect(retryStatusLabel("exhausted")).toBe("Tentativas esgotadas");
  });
});
