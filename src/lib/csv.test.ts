/**
 * Garante que o exporter CSV neutraliza fórmulas (CWE-1236) em todas
 * as colunas — auditoria e tentativas de webhook usam o mesmo helper,
 * então este teste cobre ambos os exports end-to-end.
 */
import { describe, it, expect } from "vitest";
import { toCsv, toCsvStream, type CsvColumn } from "@/lib/csv";

type Row = { a: string; b: string; c: string | number };
const cols: CsvColumn<Row>[] = [
  { key: "a", header: "A", value: (r) => r.a },
  { key: "b", header: "B", value: (r) => r.b },
  { key: "c", header: "C", value: (r) => r.c },
];

async function streamToString(s: ReadableStream<Uint8Array>): Promise<string> {
  const reader = s.getReader();
  const decoder = new TextDecoder();
  let out = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    out += decoder.decode(value, { stream: true });
  }
  out += decoder.decode();
  return out;
}

describe("CSV formula injection hardening", () => {
  const dangerous: Row[] = [
    { a: "=SUM(A1:A2)", b: "+CMD", c: "-2+3" },
    { a: "@evil", b: "\tTAB", c: "\rCR" },
    { a: "safe", b: 'has,"comma"', c: "linha\nquebra" },
  ];

  it("toCsv prefixa fórmulas com aspa simples", () => {
    const csv = toCsv(dangerous, cols);
    // Fórmulas neutralizadas
    expect(csv).toContain("'=SUM(A1:A2)");
    expect(csv).toContain("'+CMD");
    expect(csv).toContain("'-2+3");
    expect(csv).toContain("'@evil");
    expect(csv).toContain("'\tTAB");
    expect(csv).toContain("'\rCR");
    // Não deve aparecer nenhuma célula "acionável" (linha começando com = + - @).
    for (const line of csv.split("\n")) {
      for (const cell of line.split(",")) {
        const unquoted = cell.replace(/^"|"$/g, "");
        expect(/^[=+\-@]/.test(unquoted)).toBe(false);
      }
    }
  });

  it("toCsvStream aplica o mesmo escape via streaming", async () => {
    const csv = await streamToString(toCsvStream(dangerous, cols, { chunkSize: 1 }));
    // BOM inicial + header + linhas neutralizadas
    expect(csv.startsWith("\ufeff")).toBe(true);
    expect(csv).toContain("'=SUM(A1:A2)");
    expect(csv).toContain("'@evil");
    expect(csv).toContain("'\tTAB");
  });

  it("escape RFC 4180 preserva conteúdo com vírgula/aspas/quebra", () => {
    const csv = toCsv([{ a: 'x"y', b: "a,b", c: "l1\nl2" }], cols);
    expect(csv).toContain('"x""y"');
    expect(csv).toContain('"a,b"');
    expect(csv).toContain('"l1\nl2"');
  });
});
