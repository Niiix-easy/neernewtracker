import { describe, expect, it } from "vitest";
import {
  buildScanNotifyMessage,
  buildSlackPayload,
  buildWebhookPayload,
  deepLink,
  selectNewFindings,
} from "./security-scan-notify";

describe("security-scan-notify", () => {
  it("só dispara alerta de scan quando há achados novos", () => {
    const none = buildScanNotifyMessage({ kind: "scan_completed", correlationId: "c1", remaining: 2, total: 5 });
    expect(none.shouldSend).toBe(false);
    const some = buildScanNotifyMessage({
      kind: "scan_completed",
      correlationId: "c1",
      remaining: 2,
      total: 5,
      newFindings: [{ internal_id: "novo_x", severity: "error" }],
    });
    expect(some.shouldSend).toBe(true);
    expect(some.severity).toBe("error");
    expect(some.text).toContain("novo_x");
  });

  it("monta mensagem de aceite e de revogação", () => {
    const accepted = buildScanNotifyMessage({
      kind: "finding_accepted",
      correlationId: "c2",
      internalIds: ["a", "b"],
      actor: "admin@x.com",
      rationale: "Comportamento intencional",
    });
    expect(accepted.subject).toContain("2 achado(s)");
    expect(accepted.severity).toBe("warn");
    const revoked = buildScanNotifyMessage({ kind: "finding_unaccepted", correlationId: "c3", internalIds: ["a"] });
    expect(revoked.severity).toBe("info");
    expect(revoked.shouldSend).toBe(true);
  });

  it("não envia aceite sem internal_ids", () => {
    expect(
      buildScanNotifyMessage({ kind: "finding_accepted", correlationId: "c", internalIds: [] }).shouldSend,
    ).toBe(false);
  });

  it("gera deep link com e sem base", () => {
    expect(deepLink("https://app.com/")).toBe("https://app.com/admin/security-exceptions");
    expect(deepLink()).toBe("/admin/security-exceptions");
  });

  it("monta payloads de Slack e webhook", () => {
    const msg = buildScanNotifyMessage({
      kind: "scan_completed",
      correlationId: "c9",
      newFindings: [{ internal_id: "x", severity: "warn" }],
    });
    const slack = buildSlackPayload(msg, deepLink("https://app.com"));
    expect(slack.blocks).toHaveLength(3);
    expect(slack.text).toContain(msg.subject);
    const hook = buildWebhookPayload(
      { kind: "scan_completed", correlationId: "c9", newFindings: [{ internal_id: "x", severity: "warn" }] },
      msg,
    );
    expect(hook.internal_ids).toEqual(["x"]);
    expect(hook.event).toBe("scan_completed");
  });

  it("seleciona apenas achados fora da linha de base e não aceitos", () => {
    const news = selectNewFindings(
      [
        { internal_id: "conhecido", severity: "warn" },
        { internal_id: "novo", severity: "error" },
        { internal_id: "aceito", severity: "error", accepted: true },
      ],
      ["Conhecido"],
    );
    expect(news).toEqual([{ internal_id: "novo", severity: "error" }]);
  });
});
