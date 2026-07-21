/**
 * Testes do payload Slack do monitor de duplicatas.
 * Verifica que a mensagem inclui:
 *   - % de duplicatas (formato "X.X%")
 *   - limite configurado
 *   - link filtrado para /admin/duplicate-monitor com runFrom/runTo/status
 *   - link para /admin/stripe-deliveries com duplicateOnly=1
 */
import { describe, it, expect } from "vitest";
import { buildSlackAlert, type DuplicateRateResult } from "./duplicate-rate-monitor.server";

const baseResult: DuplicateRateResult = {
  window: 200,
  duplicates: 80,
  rate: 0.4,
  threshold: 0.25,
  triggered: true,
  sampleEventIds: ["evt_a", "evt_b"],
  sampleCorrelationIds: ["swh_real_a", "swh_real_b"],
};

describe("buildSlackAlert", () => {
  it("inclui % de duplicatas, limite e links filtrados no monitor e deliveries", () => {
    const now = new Date("2026-07-21T12:00:00Z").getTime();
    const alert = buildSlackAlert(baseResult, "https://app.example.com", now);

    expect(alert.pct).toBe("40.0");
    expect(alert.thr).toBe("25.0");

    // Link do monitor: aponta pra /admin/duplicate-monitor com janela e status
    expect(alert.monitorLink).toContain("https://app.example.com/admin/duplicate-monitor");
    expect(alert.monitorLink).toContain("runFrom=");
    expect(alert.monitorLink).toContain("runTo=");
    expect(alert.monitorLink).toContain("status=triggered");
    // A janela deve ser de ~1h antes até 5min depois de `now`
    const fromIso = new Date(now - 60 * 60_000).toISOString();
    expect(alert.monitorLink).toContain(encodeURIComponent(fromIso));

    // Link de deliveries: só duplicatas, a partir do mesmo `from`
    expect(alert.deliveriesLink).toContain("/admin/stripe-deliveries");
    expect(alert.deliveriesLink).toContain("duplicateOnly=1");
    expect(alert.deliveriesLink).toContain(`from=${encodeURIComponent(fromIso)}`);
  });

  it("mensagem principal contém % de duplicatas e limite", () => {
    const alert = buildSlackAlert(baseResult, "https://app.example.com");
    expect(alert.body.text).toContain("40.0%");
    expect(alert.body.text).toContain("25.0%");
  });

  it("fields do bloco Slack mencionam janela, duplicatas com %, limite e filtro", () => {
    const alert = buildSlackAlert(
      { ...baseResult, correlationFilter: "swh_real_" },
      "https://app.example.com",
    );
    const section = alert.body.blocks.find((b: any) => b.type === "section" && Array.isArray(b.fields)) as any;
    const flat = section.fields.map((f: any) => f.text).join(" | ");
    expect(flat).toContain("Janela avaliada");
    expect(flat).toContain("200");
    expect(flat).toContain("Duplicatas");
    expect(flat).toContain("40.0%");
    expect(flat).toContain("Limite configurado");
    expect(flat).toContain("25.0%");
    expect(flat).toContain("swh_real_");
  });

  it("botão do bloco actions leva ao mesmo monitorLink filtrado", () => {
    const alert = buildSlackAlert(baseResult, "https://app.example.com");
    const actions = alert.body.blocks.find((b: any) => b.type === "actions") as any;
    const primary = actions.elements.find((e: any) => e.style === "primary");
    expect(primary.url).toBe(alert.monitorLink);
    const secondary = actions.elements.find((e: any) => !e.style);
    expect(secondary.url).toBe(alert.deliveriesLink);
  });
});
