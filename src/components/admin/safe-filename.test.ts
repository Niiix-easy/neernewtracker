/**
 * Unit tests — safeFilename
 * Garante:
 *  - Sanitização de chars reservados de FS (Windows/POSIX) e controle
 *  - Truncamento determinístico ao limite configurado
 *  - Preservação da extensão mesmo após truncar
 *  - Fallback "download" para nomes vazios
 *  - Colisões evitadas via sufixo-hash quando ocorre truncamento
 */
import { describe, it, expect } from "vitest";
import { safeFilename } from "./bg-csv-history-panel";

const FORBIDDEN = /[\\/:*?"<>|\x00-\x1f\x7f]/;

describe("safeFilename", () => {
  it("remove chars reservados de FS e controle", () => {
    const out = safeFilename('a/b\\c:d*e?f"g<h>i|j\x01k.csv');
    expect(out).not.toMatch(FORBIDDEN);
    expect(out.endsWith(".csv")).toBe(true);
  });

  it("colapsa múltiplos '_' consecutivos após substituição", () => {
    const out = safeFilename('a///???b.csv');
    expect(out).not.toMatch(/_{2,}/);
    expect(out.endsWith(".csv")).toBe(true);
  });

  it("remove pontos/underscores/traços iniciais", () => {
    expect(safeFilename("..._-arquivo.json").startsWith("arquivo")).toBe(true);
  });

  it("retorna 'download' quando o nome sanitizado fica vazio", () => {
    expect(safeFilename("///:::")).toBe("download");
    expect(safeFilename("")).toBe("download");
  });

  it("é determinístico para a mesma entrada", () => {
    const a = safeFilename("x".repeat(500) + ".pdf");
    const b = safeFilename("x".repeat(500) + ".pdf");
    expect(a).toBe(b);
  });

  it("respeita o limite defensivo (≤ maxLen)", () => {
    const out = safeFilename("y".repeat(1000) + ".json", 200);
    expect(out.length).toBeLessThanOrEqual(200);
  });

  it("preserva a extensão ao truncar", () => {
    const out = safeFilename("z".repeat(1000) + ".pdf", 64);
    expect(out.length).toBeLessThanOrEqual(64);
    expect(out.endsWith(".pdf")).toBe(true);
  });

  it("aceita maxLen customizado", () => {
    const out = safeFilename("k".repeat(300) + ".csv", 50);
    expect(out.length).toBeLessThanOrEqual(50);
    expect(out.endsWith(".csv")).toBe(true);
  });

  it("preserva nomes curtos exatamente como sanitizados", () => {
    expect(safeFilename("relatorio-2025.csv")).toBe("relatorio-2025.csv");
  });

  it("evita colisão entre entradas longas que diferem só após o corte", () => {
    const base = "a".repeat(300);
    const n1 = safeFilename(base + "-alpha.pdf", 64);
    const n2 = safeFilename(base + "-beta.pdf", 64);
    expect(n1).not.toBe(n2);
    expect(n1.endsWith(".pdf")).toBe(true);
    expect(n2.endsWith(".pdf")).toBe(true);
  });

  it("evita colisão em nomes sem extensão que só diferem no fim", () => {
    const base = "b".repeat(500);
    expect(safeFilename(base + "X", 100)).not.toBe(safeFilename(base + "Y", 100));
  });

  it("mantém sanitização mesmo com sufixo-hash", () => {
    const out = safeFilename('/'.repeat(300) + 'x?y*.pdf', 80);
    expect(out).not.toMatch(FORBIDDEN);
    expect(out.endsWith(".pdf")).toBe(true);
    expect(out.length).toBeLessThanOrEqual(80);
  });

  // ── Truncamento + sufixo ~hash para nomes com chars reservados, espaços
  //    e prefixos longos: o sufixo aparece SÓ quando trunca, é determinístico
  //    e mantém extensão + limite de tamanho.

  it("aplica sufixo ~hash apenas quando ocorre truncamento", () => {
    const curto = safeFilename("relatorio 2025-06.csv", 200);
    expect(curto).not.toMatch(/~[0-9a-z]{7}/);
    const longo = safeFilename("a".repeat(400) + ".csv", 80);
    expect(longo).toMatch(/~[0-9a-z]{7}\.csv$/);
  });

  it("sufixo ~hash é determinístico entre invocações", () => {
    const nome = 'a b/c*d?e"f<g>h|i.pdf'.padEnd(400, "z");
    const a = safeFilename(nome, 60);
    const b = safeFilename(nome, 60);
    expect(a).toBe(b);
    expect(a).toMatch(/~[0-9a-z]{7}\.pdf$/);
  });

  it("sufixo ~hash muda quando o conteúdo pós-truncamento difere", () => {
    const base = "p".repeat(300);
    const n1 = safeFilename(base + " " + "alpha reservado?.pdf", 64);
    const n2 = safeFilename(base + " " + "beta reservado?.pdf", 64);
    expect(n1).not.toBe(n2);
    expect(n1).toMatch(/~[0-9a-z]{7}\.pdf$/);
    expect(n2).toMatch(/~[0-9a-z]{7}\.pdf$/);
    expect(n1).not.toMatch(FORBIDDEN);
    expect(n2).not.toMatch(FORBIDDEN);
  });

  it("com prefixo longo + reserved chars: sufixo aparece e nome fica válido", () => {
    const nome = "?".repeat(50) + " " + "x".repeat(400) + ".csv";
    const out = safeFilename(nome, 96);
    expect(out).not.toMatch(FORBIDDEN);
    expect(out).toMatch(/~[0-9a-z]{7}\.csv$/);
    expect(out.length).toBeLessThanOrEqual(96);
  });
});
