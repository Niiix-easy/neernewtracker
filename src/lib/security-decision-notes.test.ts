import { describe, it, expect } from "vitest";
import {
  sanitizeNote,
  validateNote,
  resolveNotes,
  indexNotes,
  attachNotes,
  describeNotes,
  NOTE_MAX,
} from "./security-decision-notes";

describe("security-decision-notes", () => {
  it("sanitiza e limita a nota", () => {
    expect(sanitizeNote("  ok  ")).toBe("ok");
    expect(sanitizeNote(null)).toBe("");
    expect(sanitizeNote("a".repeat(NOTE_MAX + 50)).length).toBe(NOTE_MAX);
  });

  it("valida somente tamanho absurdo", () => {
    expect(validateNote("curta")).toBeNull();
    expect(validateNote("a".repeat(NOTE_MAX * 4 + 1))).toMatch(/muito longa/);
  });

  it("resolve nota própria com prioridade sobre a compartilhada", () => {
    const notes = resolveNotes({
      internalIds: ["a", "b", "c", "a"],
      perItem: { a: "nota a" },
      shared: "nota geral",
    });
    expect(notes).toEqual([
      { internal_id: "a", note: "nota a" },
      { internal_id: "b", note: "nota geral" },
      { internal_id: "c", note: "nota geral" },
    ]);
  });

  it("omite itens sem qualquer nota", () => {
    expect(resolveNotes({ internalIds: ["a"], shared: "" })).toEqual([]);
  });

  it("indexa e anexa notas às linhas", () => {
    const map = indexNotes([{ internal_id: "a", note: "x" }, { internal_id: "b", note: "" }]);
    expect(map.get("a")).toBe("x");
    const rows = attachNotes([{ internal_id: "a" }, { internal_id: "b" }], map);
    expect(rows[0].note).toBe("x");
    expect(rows[1].note).toBe("");
  });

  it("descreve o total de notas", () => {
    expect(describeNotes([])).toMatch(/sem notas/);
    expect(describeNotes([{ internal_id: "a", note: "x" }])).toMatch(/1 nota/);
  });
});
