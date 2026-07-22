/**
 * Diff PDF ≡ CSV ≡ JSON com tolerâncias configuráveis por reason.
 *
 * Modos de comparação:
 *   • "strict"   — diferença zero (padrão histórico).
 *   • "absolute" — |Δ| ≤ tolerance (unidades absolutas).
 *   • "relative" — |Δ|/max(1,json) ≤ tolerance (fração, ex. 0.05 = 5%).
 *
 * A tolerância é resolvida por reason: `perReason[reason]` sobrepõe o
 * `defaultTolerance`. Registramos `withinTolerance` em cada linha para
 * auditoria — divergências dentro do limite NÃO marcam `hasDivergence`.
 */
import type { TestInfo } from "@playwright/test";

export type ReasonCounts = Record<string, number>;

export type ComparisonMode = "strict" | "absolute" | "relative";

export interface ToleranceConfig {
  mode?: ComparisonMode;
  /** Aplicado quando não há entrada em `perReason`. */
  defaultTolerance?: number;
  /** Override por reason (ex.: `{ timeout: 2 }`). */
  perReason?: Record<string, number>;
}

const DEFAULT_TOLERANCE: Required<ToleranceConfig> = {
  mode: "strict",
  defaultTolerance: 0,
  perReason: {},
};

export interface ReasonDiffInput {
  pdf: ReasonCounts;
  csv: ReasonCounts;
  json: ReasonCounts;
  tolerance?: ToleranceConfig;
}

export interface ReasonDiffRow {
  reason: string;
  pdf: number;
  csv: number;
  json: number;
  deltaPdf: number;
  deltaCsv: number;
  toleranceApplied: number;
  mode: ComparisonMode;
  /** Formatos com diferença observada (independente da tolerância). */
  disagreesWithJson: Array<"pdf" | "csv">;
  /** Diferenças que ficaram DENTRO do limite tolerado. */
  withinTolerance: Array<"pdf" | "csv">;
  /** Diferenças que EXCEDERAM o limite — as que quebram o teste. */
  outsideTolerance: Array<"pdf" | "csv">;
}

export interface ReasonDiffResult {
  hasDivergence: boolean;
  rows: ReasonDiffRow[];
  /** Linhas com `outsideTolerance.length > 0` (as que reprovam). */
  divergent: ReasonDiffRow[];
  /** Linhas com diferença observada mas dentro do limite. */
  tolerated: ReasonDiffRow[];
  summary: string;
  toleranceConfig: Required<ToleranceConfig>;
}

function resolveTolerance(
  cfg: Required<ToleranceConfig>,
  reason: string,
): number {
  const t = cfg.perReason[reason];
  return typeof t === "number" ? t : cfg.defaultTolerance;
}

function isWithin(mode: ComparisonMode, delta: number, tol: number, jsonVal: number): boolean {
  if (mode === "strict") return delta === 0;
  const abs = Math.abs(delta);
  if (mode === "absolute") return abs <= tol;
  // relative
  const denom = Math.max(1, Math.abs(jsonVal));
  return abs / denom <= tol;
}

export function buildReasonDiff(input: ReasonDiffInput): ReasonDiffResult {
  const cfg: Required<ToleranceConfig> = {
    ...DEFAULT_TOLERANCE,
    ...(input.tolerance ?? {}),
    perReason: { ...(input.tolerance?.perReason ?? {}) },
  };
  const keys = new Set<string>([
    ...Object.keys(input.pdf),
    ...Object.keys(input.csv),
    ...Object.keys(input.json),
  ]);
  const rows: ReasonDiffRow[] = [...keys].sort().map((reason) => {
    const pdf = input.pdf[reason] ?? 0;
    const csv = input.csv[reason] ?? 0;
    const json = input.json[reason] ?? 0;
    const dPdf = pdf - json;
    const dCsv = csv - json;
    const tol = resolveTolerance(cfg, reason);
    const disagrees: Array<"pdf" | "csv"> = [];
    const within: Array<"pdf" | "csv"> = [];
    const outside: Array<"pdf" | "csv"> = [];
    for (const [fmt, delta] of [
      ["pdf", dPdf] as const,
      ["csv", dCsv] as const,
    ]) {
      if (delta !== 0) {
        disagrees.push(fmt);
        if (isWithin(cfg.mode, delta, tol, json)) within.push(fmt);
        else outside.push(fmt);
      }
    }
    return {
      reason,
      pdf,
      csv,
      json,
      deltaPdf: dPdf,
      deltaCsv: dCsv,
      toleranceApplied: tol,
      mode: cfg.mode,
      disagreesWithJson: disagrees,
      withinTolerance: within,
      outsideTolerance: outside,
    };
  });
  const divergent = rows.filter((r) => r.outsideTolerance.length > 0);
  const tolerated = rows.filter(
    (r) => r.withinTolerance.length > 0 && r.outsideTolerance.length === 0,
  );
  const summary = divergent.length
    ? `Fora da tolerância em ${divergent.length} reason(s) [modo=${cfg.mode}, default=${cfg.defaultTolerance}]: ${divergent
        .map(
          (r) =>
            `${r.reason} [pdf=${r.pdf}(Δ${r.deltaPdf}), csv=${r.csv}(Δ${r.deltaCsv}), json=${r.json}, tol=${r.toleranceApplied}]`,
        )
        .join("; ")}`
    : tolerated.length
      ? `Todas as ${tolerated.length} diferença(s) ficaram dentro da tolerância [modo=${cfg.mode}].`
      : "Contagens por reason idênticas em PDF, CSV e JSON.";
  return {
    hasDivergence: divergent.length > 0,
    rows,
    divergent,
    tolerated,
    summary,
    toleranceConfig: cfg,
  };
}

/** Snapshot completo dos filtros aplicados na UI — vai no diff e no artifact. */
export interface FilterSnapshot {
  jobId: string;
  from: string;
  to: string;
  reasons: string[];
  pageSize: number;
  /** URL exata montada para a UI (query string). */
  url?: string;
  /** Query params expandidos como pares — reflete valores enviados. */
  queryParams?: Record<string, string | string[]>;
  /** Metadados livres (nome da matriz, browser, etc). */
  extra?: Record<string, unknown>;
}

export interface AttachReasonDiffOptions {
  diff: ReasonDiffResult;
  filters: FilterSnapshot;
  checksums?: Record<string, { md5?: string | null; sha256?: string | null; filename?: string }>;
  slug?: string;
  /** Caminhos relativos dos artefatos baixados para linkar no HTML. */
  artifactLinks?: Record<"pdf" | "csv" | "json", string | undefined>;
}

/** Anexa o diff completo como `reason-diff-<slug>.json` ao TestInfo. */
export async function attachReasonDiff(
  testInfo: TestInfo,
  opts: AttachReasonDiffOptions,
): Promise<void> {
  const slug = (opts.slug ?? "default").replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 60);
  const payload = {
    generatedAt: new Date().toISOString(),
    filtersSnapshot: opts.filters,
    comparisonMode: opts.diff.toleranceConfig.mode,
    toleranceConfig: opts.diff.toleranceConfig,
    checksums: opts.checksums ?? null,
    artifactLinks: opts.artifactLinks ?? null,
    hasDivergence: opts.diff.hasDivergence,
    summary: opts.diff.summary,
    divergent: opts.diff.divergent,
    tolerated: opts.diff.tolerated,
    rows: opts.diff.rows,
  };
  await testInfo.attach(`reason-diff-${slug}.json`, {
    body: Buffer.from(JSON.stringify(payload, null, 2), "utf8"),
    contentType: "application/json",
  });
  await testInfo.attach(`reason-diff-${slug}.html`, {
    body: Buffer.from(renderReasonDiffHtml(payload), "utf8"),
    contentType: "text/html",
  });
}

/**
 * Renderiza um HTML legível do diff — tabela por reason com deltas,
 * tolerância aplicada, snapshot dos filtros e links para os artefatos.
 * Exportado para reuso no replay offline.
 */
export function renderReasonDiffHtml(payload: {
  generatedAt: string;
  filtersSnapshot: FilterSnapshot;
  comparisonMode: ComparisonMode;
  toleranceConfig: Required<ToleranceConfig>;
  checksums?: Record<string, { md5?: string | null; sha256?: string | null; filename?: string }> | null;
  artifactLinks?: Record<"pdf" | "csv" | "json", string | undefined> | null;
  hasDivergence: boolean;
  summary: string;
  rows: ReasonDiffRow[];
}): string {
  const esc = (v: unknown) =>
    String(v ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  const cls = (r: ReasonDiffRow) =>
    r.outsideTolerance.length ? "out" : r.withinTolerance.length ? "within" : "ok";
  const link = (kind: "pdf" | "csv" | "json") => {
    const href = payload.artifactLinks?.[kind];
    const cks = payload.checksums?.[kind];
    const name = cks?.filename ?? kind.toUpperCase();
    if (!href) return `<span title="sem link">${esc(name)}</span>`;
    return `<a href="${esc(href)}">${esc(name)}</a>`;
  };
  const checksumRows = payload.checksums
    ? Object.entries(payload.checksums)
        .map(
          ([k, v]) =>
            `<tr><td>${esc(k)}</td><td>${esc(v.filename ?? "")}</td><td><code>${esc(v.md5 ?? "")}</code></td><td><code>${esc(v.sha256 ?? "")}</code></td></tr>`,
        )
        .join("")
    : "";
  const filterRows = Object.entries(payload.filtersSnapshot)
    .map(
      ([k, v]) =>
        `<tr><th>${esc(k)}</th><td><code>${esc(typeof v === "object" ? JSON.stringify(v) : v)}</code></td></tr>`,
    )
    .join("");
  const bodyRows = payload.rows
    .map(
      (r) => `
      <tr class="${cls(r)}">
        <td>${esc(r.reason)}</td>
        <td class="num">${r.pdf}</td>
        <td class="num delta">${r.deltaPdf >= 0 ? "+" : ""}${r.deltaPdf}</td>
        <td class="num">${r.csv}</td>
        <td class="num delta">${r.deltaCsv >= 0 ? "+" : ""}${r.deltaCsv}</td>
        <td class="num">${r.json}</td>
        <td class="num">${r.toleranceApplied}</td>
        <td>${esc(r.outsideTolerance.join(",") || r.withinTolerance.join(",") || "—")}</td>
      </tr>`,
    )
    .join("");
  return `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8">
<title>Reason Diff — ${esc(payload.filtersSnapshot.jobId)}</title>
<style>
  body{font:14px/1.4 system-ui,-apple-system,Segoe UI,sans-serif;margin:24px;color:#111;}
  h1,h2{margin:0 0 8px;} h1{font-size:20px;} h2{font-size:16px;margin-top:24px;}
  .status{padding:8px 12px;border-radius:6px;display:inline-block;font-weight:600;}
  .status.ok{background:#e6ffed;color:#046c1a;} .status.fail{background:#ffe6e6;color:#a10000;}
  table{border-collapse:collapse;width:100%;margin-top:8px;font-size:13px;}
  th,td{border:1px solid #ddd;padding:6px 8px;text-align:left;vertical-align:top;}
  th{background:#f6f8fa;} .num{text-align:right;font-variant-numeric:tabular-nums;}
  .delta{color:#666;} tr.out{background:#fff1f0;} tr.within{background:#fff8e1;}
  code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;}
  .grid{display:grid;grid-template-columns:1fr 1fr;gap:16px;}
</style></head><body>
  <h1>Reason Diff — ${esc(payload.filtersSnapshot.jobId)}</h1>
  <p><span class="status ${payload.hasDivergence ? "fail" : "ok"}">
    ${payload.hasDivergence ? "DIVERGENTE (fora da tolerância)" : "OK"}
  </span></p>
  <p><em>${esc(payload.summary)}</em></p>
  <p>Gerado em <code>${esc(payload.generatedAt)}</code>. Modo=<code>${esc(payload.comparisonMode)}</code>,
     default=<code>${esc(payload.toleranceConfig.defaultTolerance)}</code>,
     perReason=<code>${esc(JSON.stringify(payload.toleranceConfig.perReason))}</code>.</p>

  <div class="grid">
    <div>
      <h2>Snapshot de filtros (UI)</h2>
      <table><tbody>${filterRows}</tbody></table>
    </div>
    <div>
      <h2>Artefatos baixados</h2>
      <p>${link("pdf")} · ${link("csv")} · ${link("json")}</p>
      ${
        checksumRows
          ? `<table><thead><tr><th>Kind</th><th>Filename</th><th>MD5</th><th>SHA-256</th></tr></thead><tbody>${checksumRows}</tbody></table>`
          : "<p><em>sem checksums.</em></p>"
      }
    </div>
  </div>

  <h2>Divergências por motivo</h2>
  <table>
    <thead><tr>
      <th>Reason</th><th>PDF</th><th>Δ PDF</th><th>CSV</th><th>Δ CSV</th>
      <th>JSON</th><th>Tolerância</th><th>Status/Formatos</th>
    </tr></thead>
    <tbody>${bodyRows || `<tr><td colspan="8"><em>sem linhas</em></td></tr>`}</tbody>
  </table>
</body></html>`;
}
