import { describe, expect, it } from "vitest";
import {
  describeDeadLetter,
  filterDeadLetters,
  groupDeadLetters,
  isDeadLetter,
  summarizeDeadLetters,
  type DeadLetterRow,
} from "./security-dead-letters";

const base = (over: Partial<DeadLetterRow>): DeadLetterRow => ({
  id: over.id ?? "1",
  correlation_id: over.correlation_id ?? "sec-1",
  kind: over.kind ?? "scan",
  channel: over.channel ?? "slack",
  status: over.status ?? "dead_letter",
  attempt: over.attempt ?? 5,
  created_at: over.created_at ?? "2026-01-01T00:00:00.000Z",
  error: over.error ?? "limite atingido",
});

describe("security-dead-letters", () => {
  it("reconhece variações de status", () => {
    expect(isDeadLetter({ status: "dead_letter" })).toBe(true);
    expect(isDeadLetter({ status: "DEAD-LETTER" })).toBe(true);
    expect(isDeadLetter({ status: "failed" })).toBe(false);
  });

  it("agrupa por correlation id e marca recuperação", () => {
    const rows = [
      base({ id: "a", correlation_id: "c1" }),
      base({ id: "b", correlation_id: "c1", channel: "webhook", created_at: "2026-01-01T01:00:00.000Z" }),
      base({
        id: "c",
        correlation_id: "c1",
        status: "sent",
        created_at: "2026-01-01T02:00:00.000Z",
      }),
      base({ id: "d", correlation_id: "c2", created_at: "2026-01-02T00:00:00.000Z" }),
    ];
    const groups = groupDeadLetters(rows);
    expect(groups.map((g) => g.correlation_id)).toEqual(["c2", "c1"]);
    const c1 = groups.find((g) => g.correlation_id === "c1")!;
    expect(c1.channels).toEqual(["slack", "webhook"]);
    expect(c1.recovered).toBe(true);
    expect(groups.find((g) => g.correlation_id === "c2")!.recovered).toBe(false);
  });

  it("filtra e resume", () => {
    const groups = groupDeadLetters([
      base({ id: "a", correlation_id: "abc-1" }),
      base({ id: "b", correlation_id: "xyz-2", channel: "webhook" }),
    ]);
    expect(filterDeadLetters(groups, { correlationId: "abc" })).toHaveLength(1);
    expect(filterDeadLetters(groups, { channel: "webhook" })).toHaveLength(1);
    expect(summarizeDeadLetters(groups)).toMatchObject({ total: 2, open: 2, recovered: 0 });
    expect(describeDeadLetter(groups[0])).toContain("tentativa");
  });
});
