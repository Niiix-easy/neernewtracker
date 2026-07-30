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
      vid: "v1",
      identity: { email: "joao@example.com", phone: "11988887777", fingerprint: "fp1" },
      clickIds: { fbclid: "F1" },
    });
    const email = claims.find((c) => c.kind === "email");
    expect(email?.value).toBe(sha256("joao@example.com"));
    expect(email?.value).not.toContain("@");
    const phone = claims.find((c) => c.kind === "phone");
    expect(phone?.value).toBe(sha256("5511988887777"));
    expect(claims.length).toBeGreaterThanOrEqual(4);
  });

  it("escolhe a chave canônica pela precedência mais forte", () => {
    const claims = extractIdentityClaims({ vid: "v", identity: { email: "a@b.com" } });
    expect(pickCanonicalKey(claims)).toBe(`email:${sha256("a@b.com")}`);
    const weak = extractIdentityClaims({ vid: "v" });
    expect(pickCanonicalKey(weak)).toContain("v");
    expect(pickCanonicalKey([])).toBeNull();
  });

  it("identifica device a partir do user agent", () => {
    const d = parseDevice({
      ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1",
      device: { timezone: "America/Sao_Paulo", language: "pt-BR" },
    });
    expect(d.device_type).toBe("mobile");
    expect(d.os).toBe("iOS");
    expect(d.browser).toBe("Safari");
    expect(d.device_hash).toHaveLength(40);
  });

  it("reaproveita a sessão dentro da janela e abre nova depois do timeout", () => {
    const now = new Date("2026-01-01T10:00:00Z");
    const recent = new Date(now.getTime() - 60_000).toISOString();
    const stale = new Date(now.getTime() - SESSION_TIMEOUT_MS - 1000).toISOString();

    const a = resolveSessionKey({
      visitorKey: "v",
      occurredAt: now.toISOString(),
      lastEventAt: recent,
      currentSessionKey: "S1",
    });
    expect(a).toEqual({ sessionKey: "S1", isNew: false });

    const b = resolveSessionKey({
      visitorKey: "v",
      occurredAt: now.toISOString(),
      lastEventAt: stale,
      currentSessionKey: "S1",
    });
    expect(b.isNew).toBe(true);
    expect(b.sessionKey).not.toBe("S1");
  });

  it("respeita o session id informado pelo cliente", () => {
    const r = resolveSessionKey({ visitorKey: "v", sid: "abc", occurredAt: new Date().toISOString() });
    expect(r.sessionKey).toBe("sid:abc");
  });
});
