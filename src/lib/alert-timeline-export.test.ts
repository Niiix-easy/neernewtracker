import { describe, expect, it } from "vitest";
import { timelineToCsv, timelineToJson, timelineExportFilename } from "@/lib/alert-timeline-export";
import { buildAlertTimeline, type AttemptRow } from "@/lib/alert-delivery-timeline";
import { alertTimelineLinks } from "@/lib/export-failure-alerts";

const attempt = (o: Partial<AttemptRow>): AttemptRow => ({
  id: crypto.randomUUID(),
  channel: "webhook",
  metric: "export_truncated_pct",
  correlation_id: "corr-1",
  attempt_no: 1,
  status: "retrying",
  http_status: 429,
  latency_ms: 120,
  backoff_ms: 1000,
  next_attempt_at: null,
  error: "rate limited",
  created_at: "2026-01-01T00:00:00.000Z",
  mode: "initial",
  ...o,
});

describe("exportação da timeline de alertas", () => {
  const groups = buildAlertTimeline([
    attempt({}),
    attempt({ attempt_no: 2, created_at: "2026-01-01T00:00:02.000Z", status: "delivered", http_status: 200, error: null }),
  ]);

  it("gera CSV com uma linha por tentativa e cabeçalho", () => {
    const csv = timelineToCsv(groups);
    const lines = csv.trim().split("\n");
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain("correlation_id");
    expect(csv).toContain("429");
  });

  it("escapa campos com vírgula ou aspas", () => {
    const csv = timelineToCsv(buildAlertTimeline([attempt({ error: 'falhou, "grave"' })]));
    expect(csv).toContain('"falhou, ""grave"""');
  });

  it("inclui filtros e totais no JSON", () => {
    const filters = {
      windowHours: 24, channel: "webhook", correlationId: null,
      reason: "timeout", onlyRateLimited: true, onlyReplays: false,
    };
    const parsed = JSON.parse(timelineToJson(groups, filters, "2026-01-01T00:00:00.000Z"));
    expect(parsed.filters.reason).toBe("timeout");
    expect(parsed.totals.attempts).toBe(2);
    expect(parsed.totals.rateLimited).toBe(1);
  });

  it("nomeia o arquivo com canal, motivo e janela", () => {
    const name = timelineExportFilename("csv", {
      windowHours: 6, channel: "email", correlationId: null,
      reason: "timeout", onlyRateLimited: false, onlyReplays: false,
    });
    expect(name).toMatch(/^alert-timeline_email_motivo-timeout_6h_.*\.csv$/);
  });
});

describe("links de alerta para a timeline", () => {
  it("cria um link por correlação com canal aplicado", () => {
    const links = alertTimelineLinks({ channel: "webhook", correlationIds: ["a", "b"] });
    expect(links).toHaveLength(2);
    expect(links[0].href).toContain("channel=webhook");
    expect(links[0].href).toContain("correlationId=a");
  });

  it("cai para o filtro de canal quando não há correlações", () => {
    const links = alertTimelineLinks({ channel: "email", correlationIds: [] });
    expect(links).toEqual([
      { correlationId: null, href: "/admin/alert-delivery-timeline?windowHours=24&channel=email" },
    ]);
  });
});
