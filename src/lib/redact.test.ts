import { describe, it, expect, beforeEach } from "vitest";
import {
  DEFAULT_REDACT_KEYS,
  loadRedactKeys,
  redactDeep,
  redactString,
  saveRedactKeys,
} from "@/lib/redact";

beforeEach(() => window.localStorage.clear());

describe("redactDeep", () => {
  it("mascara valores de chaves sensíveis (case-insensitive)", () => {
    const out = redactDeep({
      email: "a@b.com",
      Password: "hunter2",
      nested: { token: "abc", ok: 1 },
      arr: [{ ApiKey: "k" }, { safe: "value" }],
    });
    expect(out).toEqual({
      email: "a@b.com",
      Password: "[REDACTED]",
      nested: { token: "[REDACTED]", ok: 1 },
      arr: [{ ApiKey: "[REDACTED]" }, { safe: "value" }],
    });
  });

  it("mascara strings tipo JWT em qualquer campo", () => {
    const jwt = "aaaaaaaaaaaaaaaaaaaa.bbbbbbbbbbbbbbbbbbbb.cccccccccccccccccccc";
    const out = redactDeep({ ct: jwt, safe: "short" });
    expect(out).toEqual({ ct: "[REDACTED]", safe: "short" });
  });

  it("respeita chaves customizadas", () => {
    const out = redactDeep({ ssn: "123", email: "x@x" }, ["ssn"]);
    expect(out).toEqual({ ssn: "[REDACTED]", email: "x@x" });
  });

  it("aguenta ciclos sem estourar", () => {
    const a: Record<string, unknown> = { x: 1 };
    a.self = a;
    const out = redactDeep(a) as Record<string, unknown>;
    expect(out.x).toBe(1);
    expect(out.self).toBe("[Circular]");
  });
});

describe("redactString", () => {
  it("mascara pares chave=valor sensíveis", () => {
    const s = 'user=bob password=hunter2 token="abc"';
    expect(redactString(s)).toContain("password=[REDACTED]");
    expect(redactString(s)).toContain("token=[REDACTED]");
    expect(redactString(s)).toContain("user=bob");
  });

  it("mascara strings JWT-like inteiras", () => {
    const jwt = "aaaaaaaaaaaaaaaaaaaa.bbbbbbbbbbbbbbbbbbbb.cccccccccccccccccccc";
    expect(redactString(jwt)).toBe("[REDACTED]");
  });
});

describe("persistência das chaves", () => {
  it("carrega defaults quando vazio", () => {
    expect(loadRedactKeys()).toEqual(DEFAULT_REDACT_KEYS);
  });
  it("salva e carrega normalizado (lowercase, único, sem espaço)", () => {
    saveRedactKeys([" Foo ", "foo", "BAR", ""]);
    expect(loadRedactKeys()).toEqual(["foo", "bar"]);
  });
});
