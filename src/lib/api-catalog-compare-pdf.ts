/**
 * PDF do comparativo cmpA/cmpB do catálogo de APIs.
 * Contém: cabeçalho (rota/método), resumo por lado, Δ status/viewport,
 * tabela de Δ headers e trecho de corpo — pronto para anexar em auditoria.
 */
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";

export type CompareEntryLite = {
  ranAt: number;
  status: number;
  ok: boolean;
  durationMs: number;
  attempts: number;
  viewport: string;
  timedOut?: boolean;
  changed?: boolean;
  recovered?: boolean;
  previousStatus?: number | null;
  expected?: string | null;
  notes?: string;
  tags?: string[];
  headers?: Record<string, string>;
  body?: string;
  source?: "local" | "cloud";
};

export type ComparePdfInput = {
  method: string;
  path: string;
  category?: string;
  auth?: string;
  a: CompareEntryLite; // mais recente
  b: CompareEntryLite; // anterior
};

function flagsOf(h: CompareEntryLite): string {
  const f: string[] = [];
  if (h.changed) f.push("changed");
  if (h.recovered) f.push("recovered");
  if (h.timedOut) f.push("timeout");
  if (!h.ok) f.push("error");
  if (!f.length) f.push("ok");
  return f.join(", ");
}

export function generateCompareReport(input: ComparePdfInput): Blob {
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  const now = new Date();

  doc.setFontSize(16);
  doc.text("NerTracker — Comparativo de execuções (API Catalog)", 40, 50);
  doc.setFontSize(10);
  doc.setTextColor(120);
  doc.text(
    `${input.method} ${input.path}  ·  ${input.category ?? "-"}  ·  auth: ${input.auth ?? "-"}  ·  gerado ${now.toLocaleString("pt-BR")}`,
    40, 68,
  );
  doc.setTextColor(0);

  autoTable(doc, {
    startY: 90,
    head: [["Lado", "Quando", "Viewport", "Status", "Duração", "Tentativas", "Flags", "Origem"]],
    body: [
      ["A (mais recente)", new Date(input.a.ranAt).toLocaleString("pt-BR"), input.a.viewport,
        String(input.a.status), `${input.a.durationMs}ms`, String(input.a.attempts),
        flagsOf(input.a), input.a.source ?? "local"],
      ["B (anterior)", new Date(input.b.ranAt).toLocaleString("pt-BR"), input.b.viewport,
        String(input.b.status), `${input.b.durationMs}ms`, String(input.b.attempts),
        flagsOf(input.b), input.b.source ?? "local"],
    ],
    styles: { fontSize: 9 },
    headStyles: { fillColor: [30, 41, 59] },
    theme: "grid",
  });

  let y = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 160;

  const deltas: string[][] = [
    ["Δ status", input.a.status === input.b.status ? `= (${input.a.status})` : `${input.b.status} → ${input.a.status}`],
    ["Δ viewport", input.a.viewport === input.b.viewport ? `= (${input.a.viewport})` : `${input.b.viewport} → ${input.a.viewport}`],
    ["Δ duração", `${input.b.durationMs}ms → ${input.a.durationMs}ms (${input.a.durationMs - input.b.durationMs > 0 ? "+" : ""}${input.a.durationMs - input.b.durationMs}ms)`],
    ["Notas A", input.a.notes ?? ""],
    ["Notas B", input.b.notes ?? ""],
    ["Tags A", (input.a.tags ?? []).join(", ")],
    ["Tags B", (input.b.tags ?? []).join(", ")],
  ];
  autoTable(doc, {
    startY: y + 16,
    head: [["Campo", "Valor"]],
    body: deltas,
    styles: { fontSize: 9 },
    headStyles: { fillColor: [51, 65, 85] },
    theme: "striped",
  });
  y = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 60;

  const headerKeys = Array.from(new Set([
    ...Object.keys(input.a.headers ?? {}),
    ...Object.keys(input.b.headers ?? {}),
  ])).sort();
  const headerRows = headerKeys.map((k) => {
    const va = input.a.headers?.[k] ?? "";
    const vb = input.b.headers?.[k] ?? "";
    const state = va === vb ? "=" : !vb ? "add" : !va ? "remove" : "change";
    return [k, vb || "—", va || "—", state];
  });
  if (headerRows.length) {
    autoTable(doc, {
      startY: y + 16,
      head: [["Header", "Anterior (B)", "Atual (A)", "Δ"]],
      body: headerRows,
      styles: { fontSize: 8 },
      headStyles: { fillColor: [71, 85, 105] },
      theme: "striped",
    });
    y = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 60;
  }

  const bodyChanged = (input.a.body ?? "") !== (input.b.body ?? "");
  doc.setFontSize(11);
  doc.text("Δ Corpo", 40, y + 26);
  doc.setFontSize(9);
  if (!bodyChanged) {
    doc.setTextColor(120);
    doc.text("= corpo idêntico", 40, y + 42);
    doc.setTextColor(0);
  } else {
    const wrap = (t: string) => doc.splitTextToSize((t || "(vazio)").slice(0, 2000), 500);
    doc.text("Anterior (B):", 40, y + 42);
    doc.text(wrap(input.b.body ?? ""), 40, y + 56);
    const afterB = y + 56 + Math.min(wrap(input.b.body ?? "").length, 20) * 10;
    doc.text("Atual (A):", 40, afterB + 10);
    doc.text(wrap(input.a.body ?? ""), 40, afterB + 24);
  }

  const pageCount = doc.getNumberOfPages();
  const w = doc.internal.pageSize.getWidth();
  const h = doc.internal.pageSize.getHeight();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setFontSize(8);
    doc.setTextColor(120);
    doc.text(`Gerado em ${now.toLocaleString("pt-BR")}`, 40, h - 20);
    doc.text(`Página ${i} de ${pageCount}`, w - 40, h - 20, { align: "right" });
    doc.setTextColor(0);
  }

  return doc.output("blob");
}
