import { describe, it, expect } from "vitest";
import {
  normalizeEvent,
  normalizeEventName,
  categorizeEvent,
  resolveSource,
  extractClickIds,
  buildDedupeKey,
} from "./event-engine";

describe("Event Engine — normalização", () => {
  it("normaliza nomes de eventos", () => {
    expect(normalizeEventName(" Add To-Cart! ")).toBe("add_to_cart");
  });

  it("classifica categorias", () => {
    expect(categorizeEvent("purchase")).toBe("commerce");
    expect(categorizeEvent("pageview")).toBe("page");
    expect(categorizeEvent("exit_intent")).toBe("intent");
    expect(categorizeEvent("qualquer_coisa")).toBe("other");
  });

  it("resolve origem por click id", () => {
    expect(resolveSource({ utm: { fbclid: "abc" } })).toBe("meta");
    expect(resolveSource({ utm: { ttclid: "x" } })).toBe("tiktok");
    expect(resolveSource({ utm: { epik: "x" } })).toBe("pinterest");
    expect(resolveSource({ utm: { tblci: "x" } })).toBe("taboola");
    expect(resolveSource({ url: "https://loja.com/p?gclid=1" })).toBe("google");
  });

  it("resolve origem por utm_source e referrer", () => {
    expect(resolveSource({ utm: { utm_source: "newsletter" } })).toBe("email");
    expect(resolveSource({ referrer: "https://www.google.com/search" })).toBe("organic");
    expect(resolveSource({ referrer: "https://blog.parceiro.com" })).toBe("referral");
    expect(resolveSource({})).toBe("direct");
    expect(
      resolveSource({ url: "https://loja.com/a", referrer: "https://loja.com/b" }),
    ).toBe("direct");
  });

  it("extrai click ids de utm e da url", () => {
    const ids = extractClickIds({ fbclid: "a" }, "https://x.com/?gclid=b&ttclid=c");
    expect(ids).toEqual({ fbclid: "a", gclid: "b", ttclid: "c" });
  });

  it("gera dedupe key determinística e usa event_id quando existe", () => {
    const a = buildDedupeKey({ pixelKey: "k", eventName: "purchase", vid: "v", occurredAt: "t" });
    const b = buildDedupeKey({ pixelKey: "k", eventName: "purchase", vid: "v", occurredAt: "t" });
    expect(a).toBe(b);
    expect(
      buildDedupeKey({ pixelKey: "k", eventName: "x", vid: null, occurredAt: "t", explicitId: "E1" }),
    ).toBe("k:E1");
  });

  it("produz o formato único a partir de um payload cru", () => {
    const ev = normalizeEvent({
      key: "pix_1",
      event: "Purchase",
      vid: "v1",
      url: "https://loja.com/checkout?utm_source=tiktok&utm_campaign=black",
      ref: "https://tiktok.com/",
      ts: 1_700_000_000_000,
      utm: { utm_source: "tiktok", utm_campaign: "black", ttclid: "T1" },
      value: 199.9,
      currency: "BRL",
      behavior: { scrollPct: 80 },
    });
    expect(ev.source).toBe("tiktok");
    expect(ev.event_name).toBe("purchase");
    expect(ev.event_category).toBe("commerce");
    expect(ev.campaign).toBe("black");
    expect(ev.page_path).toBe("/checkout");
    expect(ev.value).toBe(199.9);
    expect(ev.click_ids.ttclid).toBe("T1");
    expect(ev.occurred_at).toBe(new Date(1_700_000_000_000).toISOString());
  });
});
