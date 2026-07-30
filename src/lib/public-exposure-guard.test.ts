import { describe, expect, it } from "vitest";
import {
  assertNoInternalLeak,
  checkPublicWindowShape,
  findInternalLeaks,
  INTERNAL_ONLY_FIELDS,
} from "@/lib/public-exposure-guard";

describe("public-exposure-guard", () => {
  it("aceita a forma pública correta da janela promocional", () => {
    const row = {
      id: "1",
      plan_slug: "pro",
      starts_at: "2026-07-01T00:00:00Z",
      ends_at: "2026-07-31T00:00:00Z",
      public_label: "Semana grátis",
    };
    expect(checkPublicWindowShape(row)).toEqual({ ok: true, problems: [] });
    expect(() => assertNoInternalLeak(row, "listActiveWindows")).not.toThrow();
  });

  it("detecta o motivo interno vazando para o público", () => {
    const row = { public_label: "Semana grátis", reason: "campanha interna de retenção" };
    const check = checkPublicWindowShape(row);
    expect(check.ok).toBe(false);
    expect(check.problems).toContain("campo interno exposto: reason");
  });

  it("exige public_label na resposta pública", () => {
    expect(checkPublicWindowShape({ plan_slug: "pro" }).problems).toContain(
      "public_label ausente",
    );
  });

  it("varre listas e objetos aninhados", () => {
    const payload = { plans: [{ __promo_window: { created_by: "u1" } }] };
    expect(findInternalLeaks(payload).map((l) => l.field)).toEqual(["created_by"]);
  });

  it("nunca inclui o valor sensível na mensagem de erro", () => {
    try {
      assertNoInternalLeak({ reason: "SEGREDO-INTERNO" }, "listPublicPlans");
      throw new Error("deveria ter lançado");
    } catch (e) {
      const msg = e instanceof Error ? e.message : "";
      expect(msg).toContain("reason");
      expect(msg).not.toContain("SEGREDO-INTERNO");
    }
  });

  it("cobre os campos internos conhecidos", () => {
    expect(INTERNAL_ONLY_FIELDS).toContain("reason");
    expect(INTERNAL_ONLY_FIELDS).toContain("created_by");
  });
});
