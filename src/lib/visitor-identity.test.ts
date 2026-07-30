import { describe, it, expect } from "vitest";
import {
  normalizeEmail,
  normalizePhone,
  extractIdentityClaims,
  pickCanonicalKey,
  parseDevice,
  resolveSessionKey,
  sha256,
  SESSION_TIMEOUT_MS,
} from "./visitor-identity";

describe("Visitor Identity", () => {
  it("normaliza e-mail e telefone", () => {
    expect(normalizeEmail(" Joao@Example.COM ")).toBe("joao@example.com");
    expect(normalizeEmail("invalido")).toBeNull();
    expect(normalizePhone("(11) 98888-7777")).toBe("5511988887777");
    expect(normalizePhone("123")).toBeNull();
  });

  it("extrai claims com PII hasheada", () => {
    const claims = extractIdentityClaims({
      email: "joao@example.com",
      phone: "11988887777",
      fingerprint: "fp1",
      pixelKey: "px",
      vid: "v1",
      clickIds: { fbclid: "F1" },
    });
    const email = claims.find((c) => c.kind === "email");
    expect(email?.value).toBe(sha256("joao@example.com"));
    expect(email?.value).not.toContain("@");
    expect(claims.map((c) => c.kind)).toEqual(
      expect.arrayContaining(["email", "phone", "fingerprint", "cookie", "click_id"]),
    );
  });

  it("escolhe a chave canônica pela precedência mais forte", () => {
    const claims = extractIdentityClaims({ email: "a@b.com", fingerprint: "fp", vid: "v" });
    expect(pickCanonicalKey(claims)).toBe(`email:${sha256("a@b.com")}`);
    const weak = extractIdentityClaims({ vid: "v" });
    expect(pickCanonicalKey(weak)).toBe("cookie:v");
    expect(pickCanonicalKey([])).toBeNull();
  });

  it("identifica device a partir do user agent", () => {
    const d = parseDevice({
      ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1",
    });
    expect(d.device_type).toBe("mobile");
    expect(d.os).toBe("iOS");
    expect(d.browser).toBe("Safari");
  });

  it("reaproveita a sessão dentro da janela e abre nova depois do timeout", () => {
    const base = Date.parse("2026-01-01T10:00:00Z");
    const a = resolveSessionKey({ visitorKey: "v", now: base, lastEventAt: base - 60_000, currentSessionKey: "S1" });
    expect(a.sessionKey).toBe("S1");
    expect(a.isNew).toBe(false);
    const b = resolveSessionKey({
      visitorKey: "v",
      now: base,
      lastEventAt: base - SESSION_TIMEOUT_MS - 1,
      currentSessionKey: "S1",
    });
    expect(b.isNew).toBe(true);
    expect(b.sessionKey).not.toBe("S1");
  });
});
