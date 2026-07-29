import { describe, it, expect } from "vitest";
import {
  buildAlertTimeline,
  summarizeTimeline,
  type AttemptRow,
  type DeadLetterRow,
} from "@/lib/alert-delivery-timeline";

const t0 = new Date("2026-07-01T10:00:00.000Z").getTime();
const at = (offsetMs: number) => new Date(t0 + offsetMs).toISOString();

const attempt = (over: Partial<AttemptRow>): AttemptRow => ({
  id: Math.random().toString(36).slice(2),
  channel: "webhook",
  metric: "queue_backlog",
  correlation_id: "corr-1",
  attempt_no: 1,
  status: "retrying",
  http_status: 500,
  latency_ms: 120,
  backoff_ms: 1000,
  next_attempt_at: null,
  error: "http_error",
  created_at: at(0),
  mode: "initial",
  ...over,
});

describe("buildAlertTimeline", () => {
  it("agrupa por correlação + canal e calcula atraso e desvio do backoff", () => {
    const groups = buildAlertTimeline([
      attempt({ attempt_no: 1, created_at: at(0), backoff_ms: 1000 }),
      attempt({ attempt_no: 2, created_at: at(1200), backoff_ms: 2000, http_status: 429 }),
      attempt({ attempt_no: 3, created_at: at(3200), status: "delivered", http_status: 200, backoff_ms: null, error: null }),
    ]);

    expect(groups).toHaveLength(1);
    const g = groups[0];
    expect(g.totalAttempts).toBe(3);
    expect(g.rateLimited).toBe(1);
    expect(g.finalStatus).toBe("delivered");
    expect(g.events[0].gapMs).toBeNull();
    expect(g.events[1].gapMs).toBe(1200);
    expect(g.events[1].driftMs).toBe(200); // atraso real - backoff previsto
    expect(g.events[2].gapMs).toBe(2000);
    expect(g.totalDurationMs).toBe(3200);
  });

  it("separa canais diferentes da mesma correlação", () => {
    const groups = buildAlertTimeline([
      attempt({ channel: "webhook" }),
      attempt({ channel: "email", created_at: at(500) }),
    ]);
    expect(groups.map((g) => g.channel).sort()).toEqual(["email", "webhook"]);
  });

  it("marca reprocessos manuais e automáticos", () => {
    const groups = buildAlertTimeline([
      attempt({ status: "dead_letter", created_at: at(0) }),
      attempt({ mode: "manual_replay", created_at: at(60_000), status: "retrying" }),
      attempt({ mode: "auto_replay", created_at: at(120_000), status: "delivered", http_status: 200 }),
    ]);
    expect(groups[0].manualReplays).toBe(1);
    expect(groups[0].autoReplays).toBe(1);
    expect(groups[0].events.filter((e) => e.isReplay)).toHaveLength(2);
  });

  it("usa o dead-letter resolvido como status final", () => {
    const dl: DeadLetterRow = {
      id: "dl-1",
      channel: "webhook",
      metric: "queue_backlog",
      correlation_id: "corr-1",
      status: "resolved",
      attempts: 4,
      last_error: "timeout",
      created_at: at(0),
      resolved_at: at(300_000),
    };
    const groups = buildAlertTimeline([attempt({ status: "dead_letter" })], [dl]);
    expect(groups[0].finalStatus).toBe("resolved");
    expect(groups[0].deadLettered).toBe(true);
    expect(groups[0].resolvedAt).toBe(at(300_000));
  });

  it("ordena grupos pela última tentativa (mais recente primeiro)", () => {
    const groups = buildAlertTimeline([
      attempt({ correlation_id: "antigo", created_at: at(0) }),
      attempt({ correlation_id: "recente", created_at: at(999_000) }),
    ]);
    expect(groups[0].correlationId).toBe("recente");
  });

  it("resume os totais da janela", () => {
    const groups = buildAlertTimeline([
      attempt({ correlation_id: "a", http_status: 429 }),
      attempt({ correlation_id: "b", status: "delivered", http_status: 200 }),
    ]);
    expect(summarizeTimeline(groups)).toMatchObject({
      groups: 2,
      attempts: 2,
      rateLimited: 1,
      delivered: 1,
    });
  });
});
