import { describe, it, expect } from "vitest";
import {
  DELIVERY_ID_LOG_MAX,
  normalizeFiscalDeepLink,
  normalizeFiscalDeepLinkFromSearch,
} from "@/lib/fiscal-deeplink";

describe("normalizeFiscalDeepLink", () => {
  it("aceita params válidos e retorna safe values sem erros", () => {
    const r = normalizeFiscalDeepLink(
      { deliveryId: "abc-123", deliveryIdMode: "contains", onlyErrors: "true" },
      { deliveryId: true, deliveryIdMode: true, onlyErrors: true },
    );
    expect(r.errors).toEqual([]);
    expect(r.invalid).toEqual({ deliveryId: false, deliveryIdMode: false, onlyErrors: false });
    expect(r.safe).toEqual({ deliveryId: "abc-123", deliveryIdMode: "contains", onlyErrors: true });
    expect(r.received.deliveryId).toBe("abc-123");
  });

  it("rejeita deliveryId vazio ou só com espaços", () => {
    const r1 = normalizeFiscalDeepLink({ deliveryId: "" }, { deliveryId: true, deliveryIdMode: false, onlyErrors: false });
    expect(r1.invalid.deliveryId).toBe(true);
    expect(r1.errors[0]).toMatch(/vazio/);
    const r2 = normalizeFiscalDeepLink({ deliveryId: "   " }, { deliveryId: true, deliveryIdMode: false, onlyErrors: false });
    expect(r2.invalid.deliveryId).toBe(true);
    expect(r2.safe.deliveryId).toBe("");
  });

  it("rejeita deliveryId com charset inválido", () => {
    const r = normalizeFiscalDeepLink(
      { deliveryId: "<script>" },
      { deliveryId: true, deliveryIdMode: false, onlyErrors: false },
    );
    expect(r.invalid.deliveryId).toBe(true);
    expect(r.errors[0]).toMatch(/permitido apenas/);
    expect(r.safe.deliveryId).toBe("");
  });

  it("trunca deliveryId muito longo no received (log-safe)", () => {
    const long = "a".repeat(500);
    const r = normalizeFiscalDeepLink(
      { deliveryId: long },
      { deliveryId: true, deliveryIdMode: false, onlyErrors: false },
    );
    expect(r.received.deliveryId.length).toBeLessThanOrEqual(DELIVERY_ID_LOG_MAX + 1); // +1 do "…"
    expect(r.received.deliveryId.endsWith("…")).toBe(true);
    expect(r.invalid.deliveryId).toBe(true); // >128 falha o RE
  });

  it("normaliza chars de controle no received", () => {
    const r = normalizeFiscalDeepLink(
      { deliveryId: "ab\u0000c\u001F" },
      { deliveryId: true, deliveryIdMode: false, onlyErrors: false },
    );
    expect(r.received.deliveryId).toBe("abc");
  });

  it("rejeita deliveryIdMode fora do enum", () => {
    const r = normalizeFiscalDeepLink(
      { deliveryIdMode: "weird" },
      { deliveryId: false, deliveryIdMode: true, onlyErrors: false },
    );
    expect(r.invalid.deliveryIdMode).toBe(true);
    expect(r.safe.deliveryIdMode).toBe("exact");
  });

  it("rejeita onlyErrors fora de true/false", () => {
    const r = normalizeFiscalDeepLink(
      { onlyErrors: "maybe" },
      { deliveryId: false, deliveryIdMode: false, onlyErrors: true },
    );
    expect(r.invalid.onlyErrors).toBe(true);
    expect(r.safe.onlyErrors).toBe(false);
  });

  it("ignora params ausentes sem gerar erro", () => {
    const r = normalizeFiscalDeepLink({}, { deliveryId: false, deliveryIdMode: false, onlyErrors: false });
    expect(r.errors).toEqual([]);
    expect(r.received).toEqual({});
    expect(r.safe).toEqual({ deliveryId: "", deliveryIdMode: "exact", onlyErrors: false });
  });

  it("normalizeFiscalDeepLinkFromSearch: lê URLSearchParams e detecta invalid", () => {
    const sp = new URLSearchParams("deliveryId=<x>&deliveryIdMode=weird&onlyErrors=maybe");
    const r = normalizeFiscalDeepLinkFromSearch(sp);
    expect(r.invalid).toEqual({ deliveryId: true, deliveryIdMode: true, onlyErrors: true });
    expect(r.errors).toHaveLength(3);
  });

  it("normalizeFiscalDeepLinkFromSearch: params ausentes → sem erro", () => {
    const r = normalizeFiscalDeepLinkFromSearch(new URLSearchParams(""));
    expect(r.errors).toEqual([]);
  });
});
