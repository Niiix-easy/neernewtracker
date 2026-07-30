import { describe, expect, it } from "vitest";
import {
  describePreset,
  generateShareToken,
  normalizePresetFilters,
  presetShareUrl,
  presetToSearch,
  readShareToken,
  samePresetFilters,
  searchToPreset,
  validatePresetName,
} from "@/lib/filter-presets";

describe("presets de filtros", () => {
  it("mantém apenas chaves conhecidas do escopo", () => {
    const out = normalizePresetFilters("retention-runs", {
      from: "2026-01-01",
      hack: "x",
      status: " error ",
      to: "",
    });
    expect(out).toEqual({ from: "2026-01-01", status: "error" });
  });

  it("escopo desconhecido devolve vazio", () => {
    expect(normalizePresetFilters("qualquer", { from: "x" })).toEqual({});
  });

  it("valida nome do preset", () => {
    expect(validatePresetName(" a ").ok).toBe(false);
    expect(validatePresetName("Últimos 7 dias")).toEqual({ ok: true, name: "Últimos 7 dias" });
    expect(validatePresetName("x".repeat(61)).ok).toBe(false);
  });

  it("gera token url-safe de 24 caracteres", () => {
    const t = generateShareToken(() => 0.5);
    expect(t).toHaveLength(24);
    expect(t).toMatch(/^[a-z0-9]+$/);
  });

  it("monta e lê o link compartilhado", () => {
    const url = presetShareUrl("https://app.com/", "/admin/retention-runs", "abc123");
    expect(url).toBe("https://app.com/admin/retention-runs?preset=abc123");
    expect(readShareToken("?preset=abc123")).toBe("abc123");
    expect(readShareToken({ preset: "tok" })).toBe("tok");
    expect(readShareToken("?x=1")).toBeNull();
  });

  it("converte preset <-> query string de forma estável", () => {
    const qs = presetToSearch("retention-runs", { status: "error", from: "2026-01-01" });
    expect(qs).toBe("?from=2026-01-01&status=error");
    expect(searchToPreset("retention-runs", qs)).toEqual({ from: "2026-01-01", status: "error" });
  });

  it("compara filtros normalizados", () => {
    expect(
      samePresetFilters("retention-runs", { status: "error" }, { status: "error", hack: "x" }),
    ).toBe(true);
    expect(samePresetFilters("retention-runs", { status: "error" }, { status: "partial" })).toBe(false);
  });

  it("descreve o preset", () => {
    expect(describePreset({ filters: {} })).toBe("sem filtros");
    expect(describePreset({ filters: { status: "error" } })).toBe("status=error");
  });
});
