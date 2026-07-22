/**
 * Gera e anexa um relatório de diferenças (diff) quando as contagens por
 * reason não são idênticas entre PDF, CSV e JSON para o mesmo conjunto de
 * filtros. Salva um arquivo `reason-diff-<slug>.json` no TestInfo com as
 * divergências por motivo e o contexto (filtros, jobId, checksums).
 *
 * Uso típico em specs:
 *   const diff = buildReasonDiff({ pdf, csv, json });
 *   if (diff.hasDivergence) {
 *     await attachReasonDiff(testInfo, { diff, filters, checksums });
 *     expect(diff.hasDivergence, diff.summary).toBe(false);
 *   }
 */
import type { TestInfo } from "@playwright/test";

export type ReasonCounts = Record<string, number>;

export interface ReasonDiffInput {
  pdf: ReasonCounts;
  csv: ReasonCounts;
  json: ReasonCounts;
}

export interface ReasonDiffRow {
  reason: string;
  pdf: number;
  csv: number;
  json: number;
  /** Conjunto dos formatos que discordam do JSON (fonte de verdade). */
  disagreesWithJson: Array<"pdf" | "csv">;
}

export interface ReasonDiffResult {
  hasDivergence: boolean;
  rows: ReasonDiffRow[];
  divergent: ReasonDiffRow[];
  summary: string;
}

/** Une as chaves dos três mapas e produz a tabela linha-a-linha. */
export function buildReasonDiff(input: ReasonDiffInput): ReasonDiffResult {
  const keys = new Set<string>([
    ...Object.keys(input.pdf),
    ...Object.keys(input.csv),
    ...Object.keys(input.json),
  ]);
  const rows: ReasonDiffRow[] = [...keys].sort().map((reason) => {
    const pdf = input.pdf[reason] ?? 0;
    const csv = input.csv[reason] ?? 0;
    const json = input.json[reason] ?? 0;
    const disagreesWithJson: Array<"pdf" | "csv"> = [];
    if (pdf !== json) disagreesWithJson.push("pdf");
    if (csv !== json) disagreesWithJson.push("csv");
    return { reason, pdf, csv, json, disagreesWithJson };
  });
  const divergent = rows.filter((r) => r.disagreesWithJson.length > 0);
  const summary = divergent.length
    ? `Divergência em ${divergent.length} reason(s): ${divergent
        .map((r) => `${r.reason} [pdf=${r.pdf}, csv=${r.csv}, json=${r.json}]`)
        .join("; ")}`
    : "Contagens por reason idênticas em PDF, CSV e JSON.";
  return { hasDivergence: divergent.length > 0, rows, divergent, summary };
}

export interface AttachReasonDiffOptions {
  diff: ReasonDiffResult;
  filters: Record<string, unknown>;
  checksums?: Record<string, { md5?: string | null; sha256?: string | null }>;
  slug?: string;
}

/** Anexa o diff completo como `reason-diff-<slug>.json` ao TestInfo. */
export async function attachReasonDiff(
  testInfo: TestInfo,
  opts: AttachReasonDiffOptions,
): Promise<void> {
  const slug = (opts.slug ?? "default").replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 60);
  const payload = {
    generatedAt: new Date().toISOString(),
    filters: opts.filters,
    checksums: opts.checksums ?? null,
    hasDivergence: opts.diff.hasDivergence,
    summary: opts.diff.summary,
    divergent: opts.diff.divergent,
    rows: opts.diff.rows,
  };
  await testInfo.attach(`reason-diff-${slug}.json`, {
    body: Buffer.from(JSON.stringify(payload, null, 2), "utf8"),
    contentType: "application/json",
  });
}
