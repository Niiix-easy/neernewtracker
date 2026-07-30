import { describe, it, expect } from "vitest";
import {
  groupDeliveries,
  isRetryable,
  dedupeRetryable,
  nextAttemptNumber,
  filterGroups,
  normalizeStatus,
  describeGroup,
  type DeliveryRow,
} from "./security-notify-deliveries";

const row = (p: Partial<DeliveryRow>): DeliveryRow => ({
  id: p.id ?? crypto.randomUUID(),
  correlation_id: p.correlation_id ?? "sec-1",
  kind: p.kind ?? "scan_completed",
  channel: p.channel ?? "slack",
  status: p.status ?? "sent",
  attempt: p.attempt ?? 1,
  created_at: p.created_at ?? "2026-07-30T10:00:00.000Z",
  ...p,
});

describe("security-notify-deliveries", () => {
  it("normaliza status equivalentes", () => {
    expect(normalizeStatus("ok")).toBe("sent");
    expect(normalizeStatus("error")).toBe("failed");
    expect(normalizeStatus("ignored")).toBe("skipped");
    expect(normalizeStatus(undefined)).toBe("pending");
  });

  it("marca reenvio somente para falhas/pendentes em canais conhecidos", () => {
    expect(isRetryable(row({ status: "failed" }))).toBe(true);
    expect(isRetryable(row({ status: "pending" }))).toBe(true);
    expect(isRetryable(row({ status: "sent" }))).toBe(false);
    expect(isRetryable(row({ status: "failed", channel: "sms" }))).toBe(false);
  });

  it("agrupa por correlation id com contagens e status agregado", () => {
    const groups = groupDeliveries([
      row({ correlation_id: "a", channel: "slack", status: "failed", created_at: "2026-07-30T10:00:00Z" }),
      row({ correlation_id: "a", channel: "webhook", status: "sent", created_at: "2026-07-30T10:01:00Z" }),
      row({ correlation_id: "b", channel: "slack", status: "sent", created_at: "2026-07-30T11:00:00Z" }),
    ]);
    expect(groups[0].correlation_id).toBe("b");
    const a = groups.find((g) => g.correlation_id === "a")!;
    expect(a.attempts).toBe(2);
    expect(a.status).toBe("failed");
    expect(a.channels).toEqual(["slack", "webhook"]);
    expect(a.retryable).toHaveLength(1);
    expect(describeGroup(a)).toContain("2 tentativa");
  });

  it("dedupe mantém apenas a última falha por canal e descarta canal já entregue", () => {
    const out = dedupeRetryable([
      row({ channel: "slack", status: "failed", created_at: "2026-07-30T10:00:00Z" }),
      row({ channel: "slack", status: "failed", created_at: "2026-07-30T10:05:00Z", id: "last" }),
      row({ channel: "webhook", status: "failed", created_at: "2026-07-30T10:00:00Z" }),
      row({ channel: "webhook", status: "sent", created_at: "2026-07-30T10:06:00Z" }),
    ]);
    expect(out).toHaveLength(1);
    expect(out[0].id).toBe("last");
  });

  it("calcula o próximo número de tentativa por canal", () => {
    const rows = [row({ channel: "slack", attempt: 1 }), row({ channel: "slack", attempt: 3 })];
    expect(nextAttemptNumber(rows, "slack")).toBe(4);
    expect(nextAttemptNumber(rows, "webhook")).toBe(1);
  });

  it("filtra grupos por correlation, canal e status", () => {
    const groups = groupDeliveries([
      row({ correlation_id: "sec-abc", channel: "slack", status: "failed" }),
      row({ correlation_id: "sec-xyz", channel: "webhook", status: "sent" }),
    ]);
    expect(filterGroups(groups, { correlationId: "abc" })).toHaveLength(1);
    expect(filterGroups(groups, { channel: "webhook" })).toHaveLength(1);
    expect(filterGroups(groups, { status: "failed" })).toHaveLength(1);
    expect(filterGroups(groups, { status: "all" })).toHaveLength(2);
  });
});
