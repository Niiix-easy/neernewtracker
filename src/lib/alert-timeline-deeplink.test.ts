/**
 * Testes do deep link do card de alertas para a timeline de entrega.
 * Garante que correlation_id e motivo chegam com os mesmos nomes de
 * parâmetro que a página da timeline lê.
 */
import { describe, it, expect } from "vitest";
import {
  buildTimelineDeepLink,
  parseTimelineDeepLink,
  TIMELINE_PATH,
} from "./alert-timeline-deeplink";

describe("buildTimelineDeepLink", () => {
  it("inclui correlação, motivo, canal e janela", () => {
    const href = buildTimelineDeepLink({
      correlationId: "corr-123",
      reason: "export_rate_limited_pct",
      channel: "webhook",
      windowHours: 12,
    });
    expect(href.startsWith(`${TIMELINE_PATH}?`)).toBe(true);
    const p = new URLSearchParams(href.split("?")[1]);
    expect(p.get("correlationId")).toBe("corr-123");
    expect(p.get("reason")).toBe("export_rate_limited_pct");
    expect(p.get("channel")).toBe("webhook");
    expect(p.get("windowHours")).toBe("12");
  });

  it("omite parâmetros vazios e usa janela padrão de 24h", () => {
    const p = new URLSearchParams(
      buildTimelineDeepLink({ correlationId: null, reason: null }).split("?")[1],
    );
    expect(p.get("windowHours")).toBe("24");
    expect(p.has("correlationId")).toBe(false);
    expect(p.has("reason")).toBe(false);
    expect(p.has("channel")).toBe(false);
  });

  it("faz encode de valores com caracteres especiais", () => {
    const href = buildTimelineDeepLink({ correlationId: "a b&c=d", reason: "429 / timeout" });
    expect(href).not.toContain("a b&c=d");
    expect(parseTimelineDeepLink(href.split("?")[1]).correlationId).toBe("a b&c=d");
    expect(parseTimelineDeepLink(href.split("?")[1]).reason).toBe("429 / timeout");
  });

  it("round-trip: parse devolve exatamente o que build gerou", () => {
    const input = {
      correlationId: "corr-9",
      reason: "streaming",
      channel: "email",
      windowHours: 48,
    };
    expect(parseTimelineDeepLink(buildTimelineDeepLink(input).split("?")[1])).toEqual(input);
  });

  it("normaliza janelas fora do intervalo permitido", () => {
    expect(buildTimelineDeepLink({ windowHours: 0 })).toContain("windowHours=1");
    expect(buildTimelineDeepLink({ windowHours: 5000 })).toContain("windowHours=720");
    expect(parseTimelineDeepLink("windowHours=abc").windowHours).toBe(24);
  });
});
