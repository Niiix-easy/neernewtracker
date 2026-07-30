import { describe, expect, it } from "vitest";
import {
  applyAllowlist,
  buildBeforeAfterReport,
  buildNewFindingsMessage,
  detectNewFindings,
  findingKey,
  parseAllowlist,
} from "@/lib/security-allowlist";

const f = (internal_id: string, patch: Record<string, unknown> = {}) => ({
  scanner_name: "agent_security",
  internal_id,
  finding_name: `nome ${internal_id}`,
  severity: "error",
  status: "open",
  ...patch,
});

describe("modo allowlist de achados de segurança", () => {
  it("normaliza allowlist com vírgulas, espaços e linhas", () => {
    expect(parseAllowlist("a, b\nc  c2;d\n\na")).toEqual(["a", "b", "c", "c2", "d"]);
    expect(parseAllowlist(null)).toEqual([]);
  });

  it("seleciona só os ids da allowlist e aponta ausentes", () => {
    const res = applyAllowlist([f("a"), f("b")], "a, z");
    expect(res.selected.map((x) => x.internal_id)).toEqual(["a"]);
    expect(res.skipped.map((x) => x.internal_id)).toEqual(["b"]);
    expect(res.missing).toEqual(["z"]);
  });

  it("allowlist vazia não seleciona nada", () => {
    const res = applyAllowlist([f("a")], "");
    expect(res.selected).toEqual([]);
    expect(res.skipped).toHaveLength(1);
  });

  it("relatório antes/depois classifica correções e regressões", () => {
    const before = [f("a", { status: "open" }), f("b", { status: "open" }), f("c", { status: "fixed" })];
    const after = [f("a", { status: "fixed" }), f("b", { status: "ignored" }), f("c", { status: "open" })];
    const { entries, summary } = buildBeforeAfterReport(before, after, "a,b,c,d");
    expect(summary.fixed).toBe(1);
    expect(summary.ignored).toBe(1);
    expect(summary.regressed).toBe(1);
    expect(entries.find((e) => e.internal_id === "d")?.change).toBe("unchanged");
  });

  it("detecta achados novos fora da linha de base e das exceções", () => {
    const alerts = detectNewFindings(
      [f("a"), f("b"), f("c"), f("d", { severity: "info" })],
      [{ scanner_name: "agent_security", internal_id: "a" }],
      [{ scanner_name: "agent_security", internal_id: "b" }],
    );
    expect(alerts.map((a) => a.internal_id)).toEqual(["c"]);
  });

  it("ignora achados já corrigidos/ignorados", () => {
    const alerts = detectNewFindings([f("x", { status: "fixed" })], [], []);
    expect(alerts).toEqual([]);
  });

  it("monta mensagem com correlation id e link", () => {
    const msg = buildNewFindingsMessage(
      [{ scanner_name: "s", internal_id: "x", finding_name: "N", severity: "error" }],
      "sec-1",
      "https://app.com/",
    );
    expect(msg.subject).toContain("1 novo");
    expect(msg.text).toContain("sec-1");
    expect(msg.text).toContain("https://app.com/admin/security-findings");
  });

  it("chave do achado combina scanner e internal_id", () => {
    expect(findingKey({ scanner_name: "s", internal_id: "i" })).toBe("s:i");
  });
});
