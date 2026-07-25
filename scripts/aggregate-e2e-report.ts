#!/usr/bin/env bun
/**
 * Agrega o JSON do Playwright (`--reporter=json`) em um relatório
 * consolidado que inclui, por teste:
 *   - status
 *   - durationMs
 *   - correlationId(s) extraídos de anotações e stdout do teste
 *   - lista de downloads anexados (name, path, contentType)
 *
 * Saída:
 *   {outDir}/e2e-aggregated.json
 *   {outDir}/e2e-aggregated.html
 *
 * Uso:
 *   bun scripts/aggregate-e2e-report.ts <playwright.json> [outDir]
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { basename, resolve, relative, dirname } from "node:path";

type Attachment = { name: string; path?: string; contentType?: string };
type StdioChunk = { text?: string };
type Annotation = { type: string; description?: string };
type Result = {
  status: string;
  duration?: number;
  error?: { message?: string };
  attachments?: Attachment[];
  stdout?: StdioChunk[];
  stderr?: StdioChunk[];
  retry?: number;
};
type Test = { results: Result[]; annotations?: Annotation[] };
type Spec = { title: string; file?: string; tests: Test[] };
type Suite = { title: string; file?: string; specs?: Spec[]; suites?: Suite[] };
type Report = { suites: Suite[] };

const argv = process.argv.slice(2);
const positional = argv.filter((a) => !a.startsWith("--"));
const flags = Object.fromEntries(
  argv
    .filter((a) => a.startsWith("--"))
    .map((a) => {
      const [k, ...rest] = a.replace(/^--/, "").split("=");
      return [k, rest.join("=") || "true"];
    }),
) as Record<string, string>;
const inputPath = positional[0];
const outDirArg = positional[1];
const prevPath = flags.prev;
if (!inputPath) {
  console.error(
    "uso: bun scripts/aggregate-e2e-report.ts <playwright.json> [outDir] [--prev=<prev-aggregated.json>]",
  );
  process.exit(2);
}
const outDir = resolve(outDirArg ?? "e2e-aggregated-out");
mkdirSync(outDir, { recursive: true });

const report = JSON.parse(readFileSync(inputPath, "utf8")) as Report;
type PrevAggregated = {
  generatedAt?: string;
  totals?: { byKind?: Record<string, { failed: number; avgDurationMs: number }> };
  tests?: { file: string; title: string; status: string; durationMs: number }[];
};
let prev: PrevAggregated | null = null;
if (prevPath) {
  try {
    prev = JSON.parse(readFileSync(resolve(prevPath), "utf8")) as PrevAggregated;
  } catch (e) {
    console.error(`aviso: falha ao ler --prev=${prevPath}: ${(e as Error).message}`);
  }
}

// Histórico: array de summaries anteriores (mais antigo -> mais recente) OU
// um objeto com { runs: [...] }. Cada item deve conter { generatedAt, totals }.
type HistoryRun = {
  generatedAt?: string;
  totals?: {
    failed?: number;
    byKind?: Record<string, { failed: number; avgDurationMs: number }>;
  };
};
let history: HistoryRun[] = [];
if (flags.history) {
  try {
    const raw = JSON.parse(readFileSync(resolve(flags.history), "utf8"));
    history = Array.isArray(raw) ? raw : (raw.runs ?? []);
  } catch (e) {
    console.error(`aviso: falha ao ler --history=${flags.history}: ${(e as Error).message}`);
  }
}
const historyLimit = Number(flags.historyLimit ?? "10");


function walk(s: Suite, acc: Spec[] = []): Spec[] {
  for (const sub of s.suites ?? []) walk(sub, acc);
  for (const sp of s.specs ?? []) acc.push(sp);
  return acc;
}
const specs: Spec[] = [];
for (const s of report.suites) walk(s, specs);

const CID_RX = /(?:correlationId|cid[-_])[=:]?\s*["']?([A-Za-z0-9][\w:-]{6,})/g;

function extractCorrelationIds(t: Test, r: Result): string[] {
  const ids = new Set<string>();
  const push = (text?: string) => {
    if (!text) return;
    for (const m of text.matchAll(CID_RX)) ids.add(m[1]);
  };
  for (const a of t.annotations ?? []) {
    if (a.type === "correlationId" && a.description) ids.add(a.description);
    else push(a.description);
  }
  for (const c of r.stdout ?? []) push(c.text);
  for (const c of r.stderr ?? []) push(c.text);
  push(r.error?.message);
  for (const att of r.attachments ?? []) {
    push(att.name);
    push(att.path);
  }
  return [...ids];
}

type Row = {
  file: string;
  title: string;
  status: string;
  durationMs: number;
  retries: number;
  correlationIds: string[];
  downloads: { name: string; path?: string; relPath?: string; contentType?: string }[];
  diagnostics: {
    traces: { name: string; relPath?: string }[];
    videos: { name: string; relPath?: string }[];
    screenshots: { name: string; relPath?: string }[];
  };
  error?: string;
  // Preenchidos após comparação com o run anterior (podem ficar 0/undefined
  // quando não há --prev).
  prevDurationMs?: number;
  prevStatus?: string;
  durationDeltaMs?: number;
  durationDeltaPct?: number;
  newFailure?: boolean;
  fixed?: boolean;
};


function relOf(p?: string) {
  return p ? relative(dirname(inputPath), p) : undefined;
}
function classify(a: Attachment): "trace" | "video" | "screenshot" | "download" | "other" {
  const n = (a.name ?? "").toLowerCase();
  const ct = (a.contentType ?? "").toLowerCase();
  const path = (a.path ?? "").toLowerCase();
  if (n === "trace" || path.endsWith("trace.zip") || ct === "application/zip") return "trace";
  if (n === "video" || ct.startsWith("video/") || /\.(webm|mp4)$/i.test(path)) return "video";
  if (n.startsWith("screenshot") || n.startsWith("banner-") || ct === "image/png" || ct === "image/jpeg")
    return "screenshot";
  if (
    n.startsWith("download") ||
    n.includes("envelope-") ||
    /\.(csv|json|pdf)$/i.test(n) ||
    ct.includes("csv") ||
    ct.includes("pdf") ||
    ct === "application/json"
  )
    return "download";
  return "other";
}

const rows: Row[] = [];
for (const sp of specs) {
  for (const t of sp.tests) {
    const r = t.results[t.results.length - 1];
    if (!r) continue;
    const downloads: Row["downloads"] = [];
    const traces: Row["diagnostics"]["traces"] = [];
    const videos: Row["diagnostics"]["videos"] = [];
    const screenshots: Row["diagnostics"]["screenshots"] = [];
    for (const a of r.attachments ?? []) {
      const kind = classify(a);
      const entry = { name: a.name, relPath: relOf(a.path) };
      if (kind === "trace") traces.push(entry);
      else if (kind === "video") videos.push(entry);
      else if (kind === "screenshot") screenshots.push(entry);
      else if (kind === "download")
        downloads.push({ ...entry, path: a.path, contentType: a.contentType });
    }
    rows.push({
      file: sp.file ?? "",
      title: sp.title,
      status: r.status,
      durationMs: Math.round(r.duration ?? 0),
      retries: t.results.length - 1,
      correlationIds: extractCorrelationIds(t, r),
      downloads,
      diagnostics: { traces, videos, screenshots },
      error: r.error?.message,
    });
  }
}

// Stable per-row anchor id (usado no índice navegável).
function anchorOf(r: Row, idx: number) {
  return `t-${idx}-${(basename(r.file) + "-" + r.title)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 80)}`;
}
const anchors = rows.map((r, i) => anchorOf(r, i));

// Classifica o tipo de export a partir do título/arquivo do teste.
function kindOf(r: Row): "csv" | "json" | "other" {
  const hay = `${r.title} ${r.file}`.toLowerCase();
  const hasCsv = /\bcsv\b/.test(hay);
  const hasJson = /\bjson\b/.test(hay);
  if (hasCsv && !hasJson) return "csv";
  if (hasJson && !hasCsv) return "json";
  if (hasCsv && hasJson) return "other";
  return "other";
}
function summarize(list: Row[]) {
  const failed = list.filter((r) => r.status === "failed" || r.status === "timedOut");
  const avg = list.length
    ? Math.round(list.reduce((a, r) => a + r.durationMs, 0) / list.length)
    : 0;
  return { total: list.length, failed: failed.length, avgDurationMs: avg };
}
const byKind = {
  csv: summarize(rows.filter((r) => kindOf(r) === "csv")),
  json: summarize(rows.filter((r) => kindOf(r) === "json")),
  other: summarize(rows.filter((r) => kindOf(r) === "other")),
};

const totals = {
  total: rows.length,
  passed: rows.filter((r) => r.status === "passed").length,
  failed: rows.filter((r) => r.status === "failed" || r.status === "timedOut").length,
  skipped: rows.filter((r) => r.status === "skipped").length,
  totalDurationMs: rows.reduce((a, r) => a + r.durationMs, 0),
  withCorrelationId: rows.filter((r) => r.correlationIds.length > 0).length,
  withDownloads: rows.filter((r) => r.downloads.length > 0).length,
  byKind,
};

// Payload de falhas pronto para pipelines (sem HTML, com o essencial).
const failuresSummary = rows
  .filter((r) => r.status === "failed" || r.status === "timedOut")
  .map((r) => ({
    file: basename(r.file),
    title: r.title,
    status: r.status,
    durationMs: r.durationMs,
    retries: r.retries,
    correlationIds: r.correlationIds,
    error: r.error,
    traces: r.diagnostics.traces.map((t) => t.relPath).filter(Boolean),
    videos: r.diagnostics.videos.map((v) => v.relPath).filter(Boolean),
    screenshots: r.diagnostics.screenshots.map((s) => s.relPath).filter(Boolean),
  }));

// Comparação com run anterior para destacar regressões.
type Diff = {
  prevGeneratedAt: string | null;
  failuresDelta: number;
  byKindDelta: Record<"csv" | "json" | "other", { failedDelta: number; avgDurationMsDelta: number }>;
  regressions: {
    testId: string;
    file: string;
    title: string;
    prevDurationMs: number;
    durationMs: number;
    durationDeltaMs: number;
    durationDeltaPct: number;
    statusChanged: boolean;
    prevStatus?: string;
    status: string;
  }[];
  newFailures: string[];
  fixed: string[];
};
const REGRESSION_MIN_MS = Number(flags.regressionMinMs ?? "150");
const REGRESSION_MIN_PCT = Number(flags.regressionMinPct ?? "20");
function testIdOf(t: { file: string; title: string }) {
  return `${basename(t.file)} :: ${t.title}`;
}
let diff: Diff | null = null;
if (prev?.tests) {
  const prevByKey = new Map(prev.tests.map((t) => [testIdOf(t), t] as const));
  const prevTotals = prev.totals?.byKind ?? {};
  const kd = (k: "csv" | "json" | "other") => ({
    failedDelta: byKind[k].failed - (prevTotals[k]?.failed ?? 0),
    avgDurationMsDelta: byKind[k].avgDurationMs - (prevTotals[k]?.avgDurationMs ?? 0),
  });
  const regressions: Diff["regressions"] = [];
  const newFailures: string[] = [];
  const fixed: string[] = [];
  const seenNow = new Set<string>();
  for (const r of rows) {
    const id = testIdOf(r);
    seenNow.add(id);
    const p = prevByKey.get(id);
    const isFail = r.status === "failed" || r.status === "timedOut";
    const prevFail = p ? p.status === "failed" || p.status === "timedOut" : false;
    if (isFail && !prevFail) newFailures.push(id);
    if (!isFail && prevFail) fixed.push(id);
    if (p && p.durationMs > 0) {
      const delta = r.durationMs - p.durationMs;
      const pct = (delta / p.durationMs) * 100;
      r.prevDurationMs = p.durationMs;
      r.prevStatus = p.status;
      r.durationDeltaMs = delta;
      r.durationDeltaPct = Math.round(pct * 10) / 10;
      if (delta >= REGRESSION_MIN_MS && pct >= REGRESSION_MIN_PCT) {
        regressions.push({
          testId: id,
          file: basename(r.file),
          title: r.title,
          prevDurationMs: p.durationMs,
          durationMs: r.durationMs,
          durationDeltaMs: delta,
          durationDeltaPct: Math.round(pct * 10) / 10,
          statusChanged: p.status !== r.status,
          prevStatus: p.status,
          status: r.status,
        });
      }
    }
    r.newFailure = isFail && !prevFail;
    r.fixed = !isFail && prevFail;

  }
  regressions.sort((a, b) => b.durationDeltaMs - a.durationDeltaMs);
  const prevFailedTotal = (prevTotals.csv?.failed ?? 0) + (prevTotals.json?.failed ?? 0) + (prevTotals.other?.failed ?? 0);
  diff = {
    prevGeneratedAt: prev.generatedAt ?? null,
    failuresDelta: totals.failed - prevFailedTotal,
    byKindDelta: { csv: kd("csv"), json: kd("json"), other: kd("other") },
    regressions,
    newFailures,
    fixed,
  };
}

const json = {
  $schema: "./e2e-aggregated.schema.json",
  generatedAt: new Date().toISOString(),
  previousRunAt: prev?.generatedAt ?? null,
  totals,
  diff,
  failures: failuresSummary,
  tests: rows,
};
writeFileSync(resolve(outDir, "e2e-aggregated.json"), JSON.stringify(json, null, 2));
// Alias com apenas o essencial para consumo simples em CI/CD.
writeFileSync(
  resolve(outDir, "e2e-aggregated.failures.json"),
  JSON.stringify(
    {
      $schema: "./e2e-aggregated.failures.schema.json",
      generatedAt: json.generatedAt,
      totals,
      diff,
      failures: failuresSummary,
    },
    null,
    2,
  ),
);

// ============================================================
// Tendência: últimos N runs do histórico + o run atual.
// ============================================================
type TrendPoint = { at: string; failed: number; csvMs: number; jsonMs: number; otherMs: number; csvFailed: number; jsonFailed: number; otherFailed: number };
const trend: TrendPoint[] = [
  ...history.slice(-Math.max(0, historyLimit - 1)).map((h) => ({
    at: h.generatedAt ?? "",
    failed: h.totals?.failed ?? 0,
    csvMs: h.totals?.byKind?.csv?.avgDurationMs ?? 0,
    jsonMs: h.totals?.byKind?.json?.avgDurationMs ?? 0,
    otherMs: h.totals?.byKind?.other?.avgDurationMs ?? 0,
    csvFailed: h.totals?.byKind?.csv?.failed ?? 0,
    jsonFailed: h.totals?.byKind?.json?.failed ?? 0,
    otherFailed: h.totals?.byKind?.other?.failed ?? 0,
  })),
  {
    at: json.generatedAt,
    failed: totals.failed,
    csvMs: byKind.csv.avgDurationMs,
    jsonMs: byKind.json.avgDurationMs,
    otherMs: byKind.other.avgDurationMs,
    csvFailed: byKind.csv.failed,
    jsonFailed: byKind.json.failed,
    otherFailed: byKind.other.failed,
  },
];

// ============================================================
// summary.json + summary.md (comentário formatado para GitHub)
// ============================================================
const topRegressions = (diff?.regressions ?? []).slice(0, 10);
const summary = {
  generatedAt: json.generatedAt,
  previousRunAt: prev?.generatedAt ?? null,
  totals: {
    total: totals.total,
    passed: totals.passed,
    failed: totals.failed,
    skipped: totals.skipped,
  },
  byKind,
  diff: diff
    ? {
        failuresDelta: diff.failuresDelta,
        byKindDelta: diff.byKindDelta,
        topRegressions: topRegressions.map((r) => ({
          testId: r.testId,
          prevDurationMs: r.prevDurationMs,
          durationMs: r.durationMs,
          durationDeltaMs: r.durationDeltaMs,
          durationDeltaPct: r.durationDeltaPct,
        })),
        newFailures: diff.newFailures,
        fixed: diff.fixed,
      }
    : null,
  trend,
};
writeFileSync(resolve(outDir, "summary.json"), JSON.stringify(summary, null, 2));

function sign(n: number) {
  return n > 0 ? `+${n}` : `${n}`;
}
const kindLine = (label: string, k: "csv" | "json" | "other") => {
  const d = diff?.byKindDelta?.[k];
  const dd = d ? ` (Δ falhas ${sign(d.failedDelta)}, Δ média ${sign(d.avgDurationMsDelta)}ms)` : "";
  return `- **${label}** — ${byKind[k].total} testes · ${byKind[k].failed} falhas · média ${byKind[k].avgDurationMs}ms${dd}`;
};
const mdLines: string[] = [];
mdLines.push(`## 🧪 E2E Playwright — resumo`);
mdLines.push(``);
mdLines.push(
  `**${totals.total}** testes · ✅ ${totals.passed} · ❌ ${totals.failed} · ⏭️ ${totals.skipped}` +
    (diff ? ` · Δ falhas vs. run anterior: **${sign(diff.failuresDelta)}**` : ""),
);
mdLines.push(``);
mdLines.push(`### Por tipo de export`);
mdLines.push(kindLine("CSV", "csv"));
mdLines.push(kindLine("JSON", "json"));
mdLines.push(kindLine("Outros / misto", "other"));
if (topRegressions.length) {
  // Índice: testId -> Row (para puxar correlationId e trace/video no markdown).
  const rowById = new Map(rows.map((r) => [testIdOf(r), r] as const));
  mdLines.push(``);
  mdLines.push(`<details>`);
  mdLines.push(`<summary><strong>🐢 Top regressões de <code>durationMs</code> (${topRegressions.length})</strong> — clique para expandir</summary>`);
  mdLines.push(``);
  mdLines.push(`| # | Teste | correlationId | Antes | Agora | Δ ms | Δ % | Diagnóstico |`);
  mdLines.push(`| ---: | --- | --- | ---: | ---: | ---: | ---: | --- |`);
  topRegressions.forEach((r, i) => {
    const row = rowById.get(r.testId);
    const cids = row?.correlationIds.length ? row.correlationIds.map((c) => `\`${c}\``).join(" ") : "—";
    const traceLinks = (row?.diagnostics.traces ?? [])
      .map((t) => (t.relPath ? `[trace](${t.relPath})` : ""))
      .filter(Boolean)
      .join(" · ");
    const videoLinks = (row?.diagnostics.videos ?? [])
      .map((v) => (v.relPath ? `[video](${v.relPath})` : ""))
      .filter(Boolean)
      .join(" · ");
    const diag = [traceLinks, videoLinks].filter(Boolean).join(" · ") || "—";
    mdLines.push(
      `| ${i + 1} | \`${r.testId}\` | ${cids} | ${r.prevDurationMs}ms | ${r.durationMs}ms | +${r.durationDeltaMs} | +${r.durationDeltaPct}% | ${diag} |`,
    );
  });
  mdLines.push(``);
  mdLines.push(`</details>`);
}

if (diff?.newFailures?.length) {
  mdLines.push(``);
  mdLines.push(`### 🆕 Novas falhas`);
  for (const f of diff.newFailures) mdLines.push(`- \`${f}\``);
}
if (diff?.fixed?.length) {
  mdLines.push(``);
  mdLines.push(`### ✅ Corrigidos desde o último run`);
  for (const f of diff.fixed) mdLines.push(`- \`${f}\``);
}
if (trend.length > 1) {
  const spark = (vals: number[]) => {
    const chars = "▁▂▃▄▅▆▇█";
    const max = Math.max(...vals, 1);
    return vals.map((v) => chars[Math.min(chars.length - 1, Math.round((v / max) * (chars.length - 1)))]).join("");
  };
  mdLines.push(``);
  mdLines.push(`### 📈 Tendência (últimos ${trend.length} runs)`);
  mdLines.push(`- Falhas totais: \`${spark(trend.map((t) => t.failed))}\` (${trend.map((t) => t.failed).join(" · ")})`);
  mdLines.push(`- CSV média ms: \`${spark(trend.map((t) => t.csvMs))}\``);
  mdLines.push(`- JSON média ms: \`${spark(trend.map((t) => t.jsonMs))}\``);
}
writeFileSync(resolve(outDir, "summary.md"), mdLines.join("\n") + "\n");

// ============================================================
// GitHub workflow annotations (uma linha por falha).
// Consumir com: `while IFS= read -r l; do echo "$l"; done < annotations.txt`
// dentro de um step do workflow.
// ============================================================
function ghEscape(s: string) {
  return s.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
}
const annotations: string[] = [];
for (const r of rows) {
  if (r.status !== "failed" && r.status !== "timedOut") continue;
  const cids = r.correlationIds.join(", ") || "sem-cid";
  const traces = r.diagnostics.traces.map((t) => t.relPath).filter(Boolean).join(" ");
  const videos = r.diagnostics.videos.map((v) => v.relPath).filter(Boolean).join(" ");
  const parts = [
    `correlationId=${cids}`,
    r.durationMs ? `durationMs=${r.durationMs}` : "",
    traces ? `trace=${traces}` : "",
    videos ? `video=${videos}` : "",
    r.error ? `error=${r.error.split("\n")[0].slice(0, 200)}` : "",
  ].filter(Boolean);
  const msg = `${r.title} — ${parts.join(" | ")}`;
  const file = r.file || "e2e";
  annotations.push(
    `::error file=${ghEscape(file)},title=${ghEscape("E2E failure: " + basename(r.file))}::${ghEscape(msg)}`,
  );
}
writeFileSync(resolve(outDir, "annotations.txt"), annotations.join("\n") + (annotations.length ? "\n" : ""));


function esc(s?: string) {
  return (s ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );
}
const badge = (s: string) => {
  const c =
    s === "passed"
      ? "#059669"
      : s === "failed" || s === "timedOut"
        ? "#dc2626"
        : s === "skipped"
          ? "#6b7280"
          : "#d97706";
  return `<span style="background:${c};color:#fff;padding:2px 8px;border-radius:9999px;font-size:11px;font-weight:600;">${esc(s)}</span>`;
};

function diagLinks(r: Row): string {
  const parts: string[] = [];
  for (const t of r.diagnostics.traces)
    parts.push(
      `<a href="${esc(t.relPath ?? "")}" style="color:#7c3aed;text-decoration:none;font-size:12px;margin-right:8px;">🎞️ trace</a>`,
    );
  for (const v of r.diagnostics.videos)
    parts.push(
      `<a href="${esc(v.relPath ?? "")}" style="color:#0891b2;text-decoration:none;font-size:12px;margin-right:8px;">▶️ video</a>`,
    );
  for (const s of r.diagnostics.screenshots)
    parts.push(
      `<a href="${esc(s.relPath ?? "")}" style="color:#ea580c;text-decoration:none;font-size:12px;margin-right:8px;">🖼️ ${esc(s.name)}</a>`,
    );
  return parts.length
    ? parts.join("")
    : `<span style="color:#9ca3af;font-size:11px;">—</span>`;
}

const regressionIds = new Set((diff?.regressions ?? []).map((r) => r.testId));
function classnameOf(r: Row) {
  const b = basename(r.file);
  return b.replace(/\.[^.]+$/, "");
}
function suiteOf(r: Row) {
  const d = r.file ? dirname(r.file) : "";
  return d && d !== "." ? d : basename(r.file);
}
function isFlaky(r: Row) {
  // Playwright expõe status="flaky" quando um teste falha e passa em retry.
  // Fallback: retries > 0 e status final "passed" também é flakiness aparente.
  return r.status === "flaky" || (r.retries > 0 && r.status === "passed");
}
function dataAttrs(r: Row) {
  const attrs: string[] = [];
  attrs.push(`data-status="${esc(r.status)}"`);
  attrs.push(`data-kind="${kindOf(r)}"`);
  attrs.push(`data-duration-ms="${r.durationMs}"`);
  if (regressionIds.has(testIdOf(r))) attrs.push(`data-regression="1"`);
  if (typeof r.prevDurationMs === "number") attrs.push(`data-prev-ms="${r.prevDurationMs}"`);
  if (typeof r.durationDeltaMs === "number") attrs.push(`data-delta-ms="${r.durationDeltaMs}"`);
  if (typeof r.durationDeltaPct === "number") attrs.push(`data-delta-pct="${r.durationDeltaPct}"`);
  if (r.newFailure) attrs.push(`data-new-failure="1"`);
  if (r.fixed) attrs.push(`data-fixed="1"`);
  if (isFlaky(r)) attrs.push(`data-flaky="1"`);
  attrs.push(`data-test-id="${esc(testIdOf(r))}"`);
  attrs.push(`data-file="${esc(basename(r.file))}"`);
  attrs.push(`data-classname="${esc(classnameOf(r))}"`);
  attrs.push(`data-suite="${esc(suiteOf(r))}"`);
  attrs.push(`data-title="${esc(r.title)}"`);
  attrs.push(`data-correlation-ids="${esc(r.correlationIds.join(","))}"`);
  attrs.push(`data-traces="${esc(r.diagnostics.traces.map((t) => t.relPath ?? "").filter(Boolean).join("|"))}"`);
  attrs.push(`data-videos="${esc(r.diagnostics.videos.map((v) => v.relPath ?? "").filter(Boolean).join("|"))}"`);
  return " " + attrs.join(" ");
}
function regFlag(r: Row) {
  return regressionIds.has(testIdOf(r)) ? ' data-regression="1"' : "";
}

const rowsHtml = rows
  .map((r, i) => {
    const anchor = anchors[i];
    const cids = r.correlationIds.length
      ? r.correlationIds
          .map(
            (c) =>
              `<code style="font-size:11px;background:#f3f4f6;padding:1px 6px;border-radius:4px;margin-right:4px;">${esc(c)}</code>`,
          )
          .join("")
      : `<span style="color:#9ca3af;font-size:11px;">—</span>`;
    const dls = r.downloads.length
      ? r.downloads
          .map(
            (d) =>
              `<a href="${esc(d.relPath ?? d.path ?? "")}" style="margin-right:8px;color:#2563eb;text-decoration:none;font-size:12px;">📎 ${esc(d.name)}</a>`,
          )
          .join("")
      : `<span style="color:#9ca3af;font-size:11px;">—</span>`;
    const isFailed = r.status === "failed" || r.status === "timedOut";
    const inlineShots = isFailed
      ? r.diagnostics.screenshots
          .map(
            (s) =>
              `<a href="${esc(s.relPath ?? "")}"><img src="${esc(s.relPath ?? "")}" alt="${esc(s.name)}" style="max-width:280px;max-height:180px;border:1px solid #e5e7eb;border-radius:6px;margin:4px 4px 0 0;"></a>`,
          )
          .join("")
      : "";
    const deltaCell =
      typeof r.durationDeltaMs === "number"
        ? `<span class="delta-cell" style="color:${r.durationDeltaMs > 0 ? "#dc2626" : r.durationDeltaMs < 0 ? "#059669" : "#6b7280"};font-weight:600;">${r.durationDeltaMs > 0 ? "+" : ""}${r.durationDeltaMs}ms${typeof r.durationDeltaPct === "number" ? ` <span style="font-weight:400;font-size:11px;">(${r.durationDeltaPct > 0 ? "+" : ""}${r.durationDeltaPct}%)</span>` : ""}</span>`
        : `<span style="color:#9ca3af;font-size:11px;">—</span>`;
    return `<tr id="${esc(anchor)}"${dataAttrs(r)} class="test-row" style="border-top:1px solid #e5e7eb;scroll-margin-top:16px;">
      <td style="padding:8px;vertical-align:top;">${badge(r.status)}<span class="reg-badge" style="display:${regressionIds.has(testIdOf(r)) ? "inline-block" : "none"};background:#fde68a;color:#92400e;padding:1px 6px;border-radius:9999px;font-size:10px;font-weight:600;margin-left:4px;" title="regressão de durationMs">↑ reg</span>${r.newFailure ? ` <span style="background:#fecaca;color:#7f1d1d;padding:1px 6px;border-radius:9999px;font-size:10px;font-weight:600;margin-left:4px;" title="nova falha">🆕 fail</span>` : ""}</td>
      <td style="padding:8px;font-family:ui-monospace,monospace;font-size:12px;">${esc(basename(r.file))}<br><span style="color:#6b7280;">${esc(r.title)}</span></td>
      <td style="padding:8px;color:#6b7280;font-size:12px;">${r.durationMs}ms${r.retries ? ` · retries ${r.retries}` : ""}${typeof r.prevDurationMs === "number" ? `<br><span style="font-size:11px;color:#9ca3af;">antes ${r.prevDurationMs}ms · Δ ${deltaCell}</span>` : ""}</td>
      <td style="padding:8px;">${cids}</td>
      <td style="padding:8px;">${dls}</td>
      <td style="padding:8px;">${diagLinks(r)}</td>
    </tr>${
      r.error
        ? `<tr${dataAttrs(r)} class="test-row-error"><td colspan="6" style="padding:0 8px 8px 40px;"><pre style="background:#fef2f2;color:#991b1b;padding:10px;border-radius:6px;font-size:11px;white-space:pre-wrap;margin:0;">${esc(r.error)}</pre>${inlineShots ? `<div style="margin-top:6px;">${inlineShots}</div>` : ""}</td></tr>`
        : ""
    }`;
  })
  .join("");

// Índice navegável: liga cada teste ao seu trace/video, preservando o
// correlationId no texto do link para facilitar rastreio.
const indexRowsHtml = rows
  .map((r, i) => {
    const anchor = anchors[i];
    const cidLabel = r.correlationIds[0] ?? "sem-cid";
    const traceLinks = r.diagnostics.traces
      .map(
        (t) =>
          `<a href="${esc(t.relPath ?? "")}" style="color:#7c3aed;text-decoration:none;margin-right:8px;">🎞️ trace · <code style="background:#f3e8ff;padding:0 4px;border-radius:3px;">${esc(cidLabel)}</code></a>`,
      )
      .join("");
    const videoLinks = r.diagnostics.videos
      .map(
        (v) =>
          `<a href="${esc(v.relPath ?? "")}" style="color:#0891b2;text-decoration:none;margin-right:8px;">▶️ video · <code style="background:#cffafe;padding:0 4px;border-radius:3px;">${esc(cidLabel)}</code></a>`,
      )
      .join("");
    const links = [traceLinks, videoLinks].filter(Boolean).join("");
    return `<tr${dataAttrs(r)} class="index-row" style="border-top:1px solid #e5e7eb;">
      <td style="padding:6px 8px;">${badge(r.status)}</td>
      <td style="padding:6px 8px;font-size:12px;"><a href="#${esc(anchor)}" style="color:#2563eb;text-decoration:none;">${esc(basename(r.file))} — ${esc(r.title)}</a></td>
      <td style="padding:6px 8px;font-size:12px;">${links || `<span style="color:#9ca3af;">sem trace/video</span>`}</td>
    </tr>`;
  })
  .join("");

const indexBlock = rows.length
  ? `<details open style="background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;padding:12px 16px;margin:16px 0;">
      <summary style="cursor:pointer;font-weight:600;font-size:14px;">Índice navegável (${rows.length}) — clique para abrir trace/video</summary>
      <table style="width:100%;margin-top:8px;font-size:12px;">
        <thead><tr style="color:#374151;text-align:left;">
          <th style="padding:4px 8px;">Status</th><th style="padding:4px 8px;">Teste</th><th style="padding:4px 8px;">Diagnóstico (correlationId)</th>
        </tr></thead>
        <tbody>${indexRowsHtml}</tbody>
      </table>
    </details>`
  : "";

function kindCard(label: string, s: { total: number; failed: number; avgDurationMs: number }) {
  const color = s.failed > 0 ? "#dc2626" : "#059669";
  return `<div style="flex:1;min-width:180px;background:#fff;border:1px solid #e5e7eb;border-radius:8px;padding:12px 16px;">
    <div style="font-size:12px;color:#6b7280;text-transform:uppercase;letter-spacing:.04em;">${esc(label)}</div>
    <div style="display:flex;gap:16px;margin-top:6px;font-size:13px;">
      <span><b style="font-size:18px;">${s.total}</b> total</span>
      <span style="color:${color};"><b style="font-size:18px;">${s.failed}</b> falhas</span>
      <span><b style="font-size:18px;">${s.avgDurationMs}</b>ms média</span>
    </div>
  </div>`;
}
const byKindBlock = `<section style="display:flex;gap:12px;flex-wrap:wrap;margin:16px 0;">
  ${kindCard("Export CSV", byKind.csv)}
  ${kindCard("Export JSON", byKind.json)}
  ${kindCard("Outros / misto", byKind.other)}
</section>`;

function deltaBadge(n: number, invert = false) {
  if (n === 0) return `<span style="color:#6b7280;">±0</span>`;
  const bad = invert ? n < 0 : n > 0;
  const color = bad ? "#dc2626" : "#059669";
  const sign = n > 0 ? "+" : "";
  return `<span style="color:${color};font-weight:600;">${sign}${n}</span>`;
}
const diffBlock = diff
  ? `<section style="background:#fffbeb;border:1px solid #fde68a;border-radius:8px;padding:12px 16px;margin:16px 0;">
      <h2 style="margin:0 0 8px 0;font-size:14px;color:#92400e;">Comparação com run anterior${diff.prevGeneratedAt ? ` (${esc(diff.prevGeneratedAt)})` : ""}</h2>
      <div style="display:flex;gap:16px;flex-wrap:wrap;font-size:13px;margin-bottom:8px;">
        <span>Falhas totais: ${deltaBadge(diff.failuresDelta)}</span>
        <span>CSV falhas: ${deltaBadge(diff.byKindDelta.csv.failedDelta)} · duração média: ${deltaBadge(diff.byKindDelta.csv.avgDurationMsDelta)}ms</span>
        <span>JSON falhas: ${deltaBadge(diff.byKindDelta.json.failedDelta)} · duração média: ${deltaBadge(diff.byKindDelta.json.avgDurationMsDelta)}ms</span>
        <span>Outros falhas: ${deltaBadge(diff.byKindDelta.other.failedDelta)} · duração média: ${deltaBadge(diff.byKindDelta.other.avgDurationMsDelta)}ms</span>
      </div>
      ${
        diff.regressions.length
          ? `<details open><summary style="cursor:pointer;font-weight:600;">Regressões de durationMs (${diff.regressions.length})</summary>
              <table style="width:100%;font-size:12px;margin-top:6px;">
                <thead><tr style="text-align:left;color:#78350f;">
                  <th style="padding:4px 8px;">Teste</th><th style="padding:4px 8px;">Anterior</th><th style="padding:4px 8px;">Atual</th><th style="padding:4px 8px;">Δ ms</th><th style="padding:4px 8px;">Δ %</th>
                </tr></thead>
                <tbody>${diff.regressions
                  .map(
                    (rg) => `<tr>
                    <td style="padding:4px 8px;">${esc(rg.file)} — ${esc(rg.title)}</td>
                    <td style="padding:4px 8px;">${rg.prevDurationMs}ms</td>
                    <td style="padding:4px 8px;">${rg.durationMs}ms</td>
                    <td style="padding:4px 8px;color:#dc2626;font-weight:600;">+${rg.durationDeltaMs}</td>
                    <td style="padding:4px 8px;color:#dc2626;font-weight:600;">+${rg.durationDeltaPct}%</td>
                  </tr>`,
                  )
                  .join("")}</tbody>
              </table>
            </details>`
          : `<div style="color:#6b7280;font-size:12px;">Nenhuma regressão de durationMs acima do limiar (≥${REGRESSION_MIN_MS}ms e ≥${REGRESSION_MIN_PCT}%).</div>`
      }
      ${
        diff.newFailures.length
          ? `<div style="margin-top:8px;color:#991b1b;font-size:12px;"><b>Novas falhas:</b> ${diff.newFailures.map(esc).join(", ")}</div>`
          : ""
      }
      ${
        diff.fixed.length
          ? `<div style="margin-top:4px;color:#065f46;font-size:12px;"><b>Corrigidos desde o último run:</b> ${diff.fixed.map(esc).join(", ")}</div>`
          : ""
      }
    </section>`
  : "";


const failed = rows.filter((r) => r.status === "failed" || r.status === "timedOut");
const failedBlock = failed.length
  ? `<section style="background:#fef2f2;border:1px solid #fecaca;border-radius:8px;padding:16px;margin:16px 0;">
      <h2 style="margin:0 0 8px 0;color:#991b1b;font-size:15px;">Falhas (${failed.length})</h2>
      <table style="width:100%;font-size:12px;">
        <thead><tr style="color:#7f1d1d;text-align:left;">
          <th style="padding:4px 8px;">Teste</th><th style="padding:4px 8px;">durationMs</th><th style="padding:4px 8px;">correlationId</th><th style="padding:4px 8px;">Diagnóstico</th>
        </tr></thead>
        <tbody>${failed
          .map(
            (r) => `<tr>
            <td style="padding:4px 8px;">${esc(basename(r.file))} — ${esc(r.title)}</td>
            <td style="padding:4px 8px;">${r.durationMs}</td>
            <td style="padding:4px 8px;">${r.correlationIds.map((c) => `<code>${esc(c)}</code>`).join(" ") || "—"}</td>
            <td style="padding:4px 8px;">${diagLinks(r)}</td>
          </tr>`,
          )
          .join("")}</tbody>
      </table>
    </section>`
  : "";

// Sparkline SVG a partir de uma série numérica.
function sparklineSvg(vals: number[], color: string, w = 140, h = 28): string {
  if (!vals.length) return "";
  const max = Math.max(...vals, 1);
  const min = Math.min(...vals, 0);
  const range = Math.max(1, max - min);
  const step = vals.length > 1 ? w / (vals.length - 1) : 0;
  const pts = vals
    .map((v, i) => `${(i * step).toFixed(1)},${(h - ((v - min) / range) * (h - 4) - 2).toFixed(1)}`)
    .join(" ");
  const last = vals[vals.length - 1];
  const lastY = h - ((last - min) / range) * (h - 4) - 2;
  const lastX = (vals.length - 1) * step;
  return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" style="vertical-align:middle;">
    <polyline fill="none" stroke="${color}" stroke-width="1.5" points="${pts}"/>
    <circle cx="${lastX.toFixed(1)}" cy="${lastY.toFixed(1)}" r="2.5" fill="${color}"/>
  </svg>`;
}
const trendBlock = trend.length > 1
  ? `<section aria-label="Tendência (histórico + run atual)" style="background:#f0f9ff;border:1px solid #bae6fd;border-radius:8px;padding:12px 16px;margin:16px 0;">
      <h2 style="margin:0 0 8px 0;font-size:14px;color:#075985;">📈 Tendência — últimos ${trend.length} runs</h2>
      <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:12px;font-size:12px;">
        <div><div style="color:#6b7280;">Falhas totais</div>${sparklineSvg(trend.map((t) => t.failed), "#dc2626")}<div>agora: <b>${totals.failed}</b> · min ${Math.min(...trend.map((t) => t.failed))} · max ${Math.max(...trend.map((t) => t.failed))}</div></div>
        <div><div style="color:#6b7280;">CSV — duração média (ms)</div>${sparklineSvg(trend.map((t) => t.csvMs), "#2563eb")}<div>agora: <b>${byKind.csv.avgDurationMs}</b>ms</div></div>
        <div><div style="color:#6b7280;">JSON — duração média (ms)</div>${sparklineSvg(trend.map((t) => t.jsonMs), "#7c3aed")}<div>agora: <b>${byKind.json.avgDurationMs}</b>ms</div></div>
        <div><div style="color:#6b7280;">CSV — falhas</div>${sparklineSvg(trend.map((t) => t.csvFailed), "#dc2626")}<div>agora: <b>${byKind.csv.failed}</b></div></div>
        <div><div style="color:#6b7280;">JSON — falhas</div>${sparklineSvg(trend.map((t) => t.jsonFailed), "#dc2626")}<div>agora: <b>${byKind.json.failed}</b></div></div>
      </div>
    </section>`
  : "";


const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">
<title>Relatório agregado — E2E</title>
<style>body{font-family:system-ui,sans-serif;max-width:1200px;margin:24px auto;padding:0 16px;color:#111827}
.metric{display:inline-block;margin-right:24px;font-size:14px}.metric b{font-size:20px;display:block}
table{width:100%;border-collapse:collapse;font-size:13px;background:#fff;border:1px solid #e5e7eb;border-radius:8px;overflow:hidden}
th{text-align:left;padding:10px 8px;background:#f9fafb;font-size:12px;color:#374151;border-bottom:1px solid #e5e7eb}
body.only-failed tr.test-row[data-status="passed"],
body.only-failed tr.test-row[data-status="skipped"],
body.only-failed tr.test-row-error[data-status="passed"],
body.only-failed tr.test-row-error[data-status="skipped"],
body.only-failed tr.index-row[data-status="passed"],
body.only-failed tr.index-row[data-status="skipped"]{display:none}
body.only-regressions tr.test-row:not([data-regression="1"]),
body.only-regressions tr.test-row-error:not([data-regression="1"]),
body.only-regressions tr.index-row:not([data-regression="1"]){display:none}
.filter-bar{display:flex;align-items:center;gap:12px;margin:12px 0;font-size:13px;flex-wrap:wrap}
.filter-bar label{cursor:pointer;user-select:none;display:inline-flex;align-items:center;gap:6px;background:#f3f4f6;padding:6px 10px;border-radius:6px;border:1px solid #e5e7eb}
.filter-bar label:hover{background:#e5e7eb}
mark.search-hit{background:#fde68a;color:#78350f;padding:0 2px;border-radius:2px}
kbd{font-family:ui-monospace,Menlo,monospace;background:#f3f4f6;border:1px solid #d1d5db;border-bottom-width:2px;border-radius:4px;padding:0 4px;font-size:11px;color:#374151}
tr.test-row{cursor:pointer}tr.test-row:hover{background:#f9fafb}
.col-sel{width:32px;text-align:center}
#detail-modal{position:fixed;inset:0;background:rgba(15,23,42,.55);display:none;align-items:center;justify-content:center;z-index:9999;padding:16px}
#detail-modal[open]{display:flex}
#detail-modal .box{background:#fff;border-radius:10px;max-width:820px;width:100%;max-height:90vh;overflow:auto;padding:20px;box-shadow:0 20px 40px rgba(0,0,0,.2)}
#detail-modal h2{margin:0 0 8px 0;font-size:16px}
#detail-modal dl{display:grid;grid-template-columns:180px 1fr;gap:6px 12px;font-size:13px;margin:12px 0}
#detail-modal dt{color:#6b7280}#detail-modal dd{margin:0;font-family:ui-monospace,monospace}
#detail-modal .close{float:right;background:#f3f4f6;border:1px solid #d1d5db;border-radius:6px;padding:4px 10px;cursor:pointer;font-size:12px}
</style></head><body>
<h1 style="margin:0 0 8px 0;">Relatório agregado — E2E Playwright</h1>
<p style="color:#6b7280;font-size:13px;">Gerado em ${esc(json.generatedAt)} · duração total ${Math.round(totals.totalDurationMs / 1000)}s</p>
<div style="background:#f9fafb;padding:16px;border-radius:8px;margin:16px 0;">
  <span class="metric"><b>${totals.total}</b>total</span>
  <span class="metric"><b style="color:#059669;">${totals.passed}</b>passed</span>
  <span class="metric"><b style="color:#dc2626;">${totals.failed}</b>failed</span>
  <span class="metric"><b style="color:#6b7280;">${totals.skipped}</b>skipped</span>
  <span class="metric"><b>${totals.withCorrelationId}</b>com correlationId</span>
  <span class="metric"><b>${totals.withDownloads}</b>com downloads</span>
</div>
<div class="filter-bar" role="group" aria-label="Filtros e ordenação do relatório">
  <label><input type="checkbox" id="only-failed"> Mostrar apenas falhas</label>
  <label><input type="checkbox" id="only-regressions"> Apenas regressões</label>
  <label><input type="checkbox" id="collapse-passed" checked> Colapsar passed (esconder linhas de erro vazias)</label>
  <label>Δ mínimo ms <input type="number" id="min-ms" min="0" step="10" value="${REGRESSION_MIN_MS}" style="width:78px;padding:2px 4px;font-size:12px;"></label>
  <label>Δ mínimo % <input type="number" id="min-pct" min="0" step="1" value="${REGRESSION_MIN_PCT}" style="width:64px;padding:2px 4px;font-size:12px;"></label>
  <label>Ordenar por
    <select id="sort-by" style="padding:2px 4px;font-size:12px;">
      <option value="default">Ordem original</option>
      <option value="deltaMs">Maior Δ durationMs</option>
      <option value="deltaFail">Maior Δ falhas (novas antes)</option>
      <option value="durationMs">Maior durationMs</option>
      <option value="regPct">Maior aumento % (regressão)</option>
      <option value="regMag">Maior magnitude de regressão (Δms×%)</option>
      <option value="regDrop">Maior queda de durationMs (melhoria)</option>
    </select>
  </label>
  <label>Buscar <input type="search" id="search-q" placeholder="file, título ou testId" style="width:220px;padding:2px 6px;font-size:12px;" aria-label="Buscar por file, título ou testId"></label>
  <span role="group" aria-label="Filtrar por kind" style="display:inline-flex;align-items:center;gap:6px;background:#f3f4f6;padding:6px 10px;border-radius:6px;border:1px solid #e5e7eb;">
    <span style="font-size:12px;color:#374151;">Kind:</span>
    <label style="background:transparent;border:0;padding:0;"><input type="checkbox" class="kind-cb" value="csv" checked> csv</label>
    <label style="background:transparent;border:0;padding:0;"><input type="checkbox" class="kind-cb" value="json" checked> json</label>
    <label style="background:transparent;border:0;padding:0;"><input type="checkbox" class="kind-cb" value="other" checked> other</label>
  </span>
  <span role="group" aria-label="Filtrar por status" style="display:inline-flex;align-items:center;gap:6px;background:#f3f4f6;padding:6px 10px;border-radius:6px;border:1px solid #e5e7eb;">
    <span style="font-size:12px;color:#374151;">Status:</span>
    <label style="background:transparent;border:0;padding:0;"><input type="checkbox" class="status-cb" value="passed" checked> passed</label>
    <label style="background:transparent;border:0;padding:0;"><input type="checkbox" class="status-cb" value="failed" checked> failed</label>
    <label style="background:transparent;border:0;padding:0;"><input type="checkbox" class="status-cb" value="flaky" checked> flaky</label>
    <label style="background:transparent;border:0;padding:0;"><input type="checkbox" class="status-cb" value="skipped" checked> skipped</label>
  </span>
  <button type="button" id="share-link" style="background:#eef2ff;border:1px solid #c7d2fe;color:#3730a3;padding:6px 10px;border-radius:6px;cursor:pointer;font-size:12px;" title="Copia a URL atual com todos os filtros, ordenação e thresholds">🔗 Copiar link atual</button>
  <button type="button" id="download-csv" style="background:#ecfdf5;border:1px solid #a7f3d0;color:#065f46;padding:6px 10px;border-radius:6px;cursor:pointer;font-size:12px;">⬇️ CSV (visíveis)</button>
  <button type="button" id="download-xlsx" style="background:#ecfdf5;border:1px solid #6ee7b7;color:#065f46;padding:6px 10px;border-radius:6px;cursor:pointer;font-size:12px;" title="Baixa XLSX (Excel) com filtros/ordenação atuais e mesmas colunas do CSV (atalho: e)">📊 XLSX (visíveis)</button>
  <button type="button" id="download-json" style="background:#eff6ff;border:1px solid #bfdbfe;color:#1e40af;padding:6px 10px;border-radius:6px;cursor:pointer;font-size:12px;">⬇️ JSON (visíveis)</button>
  <button type="button" id="preview-export" style="background:#fefce8;border:1px solid #fde68a;color:#854d0e;padding:6px 10px;border-radius:6px;cursor:pointer;font-size:12px;" title="Ver prévia das linhas e colunas antes de baixar (atalho: v)">👁️ Preview</button>
  <button type="button" id="download-snapshot" style="background:#fdf4ff;border:1px solid #f5d0fe;color:#86198f;padding:6px 10px;border-radius:6px;cursor:pointer;font-size:12px;" title="Baixa HTML estático com filtros/ordenação e destaques aplicados, sem scripts, para compartilhar offline">💾 Snapshot HTML</button>
  <button type="button" id="copy-selection" style="background:#f0fdfa;border:1px solid #99f6e4;color:#115e59;padding:6px 10px;border-radius:6px;cursor:pointer;font-size:12px;" disabled title="Copia correlationId + trace/video das linhas selecionadas (atalho: y)">📋 Copiar seleção (<span id="sel-count">0</span>)</button>
  <button type="button" id="download-selection-csv" style="background:#f0fdfa;border:1px solid #99f6e4;color:#115e59;padding:6px 10px;border-radius:6px;cursor:pointer;font-size:12px;" disabled title="Baixa CSV apenas com os testes selecionados (atalho: s)">⬇️ CSV (seleção)</button>
  <button type="button" id="download-selection-xlsx" style="background:#f0fdfa;border:1px solid #5eead4;color:#115e59;padding:6px 10px;border-radius:6px;cursor:pointer;font-size:12px;" disabled title="Baixa XLSX apenas com os testes selecionados (atalho: E)">📊 XLSX (seleção)</button>
  <button type="button" id="download-selection-xml" style="background:#f0fdfa;border:1px solid #99f6e4;color:#115e59;padding:6px 10px;border-radius:6px;cursor:pointer;font-size:12px;" disabled title="Baixa XML apenas com os testes selecionados (atalho: X)">⬇️ XML (seleção)</button>
  <button type="button" id="download-selection-pdf" style="background:#f0fdfa;border:1px solid #99f6e4;color:#115e59;padding:6px 10px;border-radius:6px;cursor:pointer;font-size:12px;" disabled title="Abre PDF (via print) apenas com os testes selecionados (atalho: p)">🧾 PDF (seleção)</button>
  <button type="button" id="download-selection-json" style="background:#f0fdfa;border:1px solid #99f6e4;color:#115e59;padding:6px 10px;border-radius:6px;cursor:pointer;font-size:12px;" disabled title="Baixa JSON apenas com os testes selecionados (atalho: k)">⬇️ JSON (seleção)</button>
  <button type="button" id="share-selection-link" style="background:#f0fdfa;border:1px solid #99f6e4;color:#115e59;padding:6px 10px;border-radius:6px;cursor:pointer;font-size:12px;" disabled title="Copia link compartilhável com filtros, ordenação e seleção atuais (atalho: L)">🔗 Link (seleção)</button>
  <button type="button" id="open-columns-picker" style="background:#f5f3ff;border:1px solid #ddd6fe;color:#5b21b6;padding:6px 10px;border-radius:6px;cursor:pointer;font-size:12px;" title="Escolhe quais colunas aparecem nas exportações CSV/XLSX (atalho: h)">🧩 Colunas</button>
  <button type="button" id="open-preset-manager" style="background:#eef2ff;border:1px solid #c7d2fe;color:#3730a3;padding:6px 10px;border-radius:6px;cursor:pointer;font-size:12px;" title="Gerenciar presets: renomear, excluir, importar/exportar (atalho: m)">📚 Gerenciar presets</button>
  <label for="import-selection-file" style="background:#fff7ed;border:1px solid #fed7aa;color:#9a3412;padding:6px 10px;border-radius:6px;cursor:pointer;font-size:12px;" title="Importa JSON exportado deste relatório e restaura seleção + filtros/busca/ordenação">📥 Importar JSON</label>
  <input type="file" id="import-selection-file" accept="application/json,.json" style="position:absolute;left:-9999px;" aria-label="Arquivo JSON de seleção">
  <input type="file" id="import-presets-file" accept="application/json,.json" style="position:absolute;left:-9999px;" aria-label="Arquivo JSON de presets">
  <span role="search" aria-label="Buscar correlationId" style="display:inline-flex;align-items:center;gap:6px;background:#f3f4f6;padding:6px 10px;border-radius:6px;border:1px solid #e5e7eb;">
    <span style="font-size:12px;color:#374151;">cid:</span>
    <input type="search" id="cid-search" placeholder="ex: cid-abc123" style="padding:2px 6px;font-size:12px;width:180px;" aria-label="Buscar correlationId no relatório (Enter próximo, Shift+Enter anterior)">
    <button type="button" id="cid-search-prev" style="background:transparent;border:0;cursor:pointer;font-size:12px;color:#1d4ed8;" title="Anterior (Shift+Enter ou N)" aria-label="correlationId anterior">◀</button>
    <button type="button" id="cid-search-next" style="background:transparent;border:0;cursor:pointer;font-size:12px;color:#1d4ed8;" title="Próximo (Enter ou n)" aria-label="Próximo correlationId">▶</button>
    <span id="cid-search-status" style="font-size:11px;color:#6b7280;min-width:60px;" aria-live="polite"></span>
  </span>
  <span id="selection-hint" role="status" aria-live="polite" style="font-size:11px;color:#9a3412;background:#fff7ed;border:1px solid #fed7aa;padding:2px 8px;border-radius:9999px;">Selecione ao menos 1 teste para habilitar exportações</span>
  <button type="button" id="reset-filters" style="background:#fef2f2;border:1px solid #fecaca;color:#991b1b;padding:6px 10px;border-radius:6px;cursor:pointer;font-size:12px;" title="Restaura filtros, busca e ordenação para o padrão e limpa a URL">↺ Resetar</button>
  <button type="button" id="clear-all" style="background:#fef2f2;border:1px solid #fca5a5;color:#7f1d1d;padding:6px 10px;border-radius:6px;cursor:pointer;font-size:12px;" title="Limpa seleção, filtros, busca, ordenação e cid-search">🧹 Limpar tudo</button>
  <span role="group" aria-label="Presets de filtros" style="display:inline-flex;align-items:center;gap:6px;background:#f3f4f6;padding:6px 10px;border-radius:6px;border:1px solid #e5e7eb;">
    <span style="font-size:12px;color:#374151;">Preset:</span>
    <select id="preset-select" style="padding:2px 4px;font-size:12px;max-width:180px;" aria-label="Carregar preset salvo"><option value="">— selecione —</option></select>
    <button type="button" id="preset-save" style="background:transparent;border:0;cursor:pointer;font-size:12px;color:#1d4ed8;" title="Salvar filtros/ordenação atuais como preset">💾 Salvar</button>
    <button type="button" id="preset-share" style="background:transparent;border:0;cursor:pointer;font-size:12px;color:#3730a3;" title="Copiar link compartilhável do preset selecionado" disabled>🔗</button>
    <button type="button" id="preset-delete" style="background:transparent;border:0;cursor:pointer;font-size:12px;color:#b91c1c;" title="Excluir preset selecionado" disabled>🗑</button>
  </span>
  <span id="filter-counter" style="color:#6b7280;font-size:12px;" aria-live="polite"></span>
  <span id="share-feedback" style="color:#059669;font-size:12px;" aria-live="polite"></span>
  <span id="threshold-label" style="color:#92400e;font-size:12px;background:#fef3c7;padding:2px 8px;border-radius:9999px;" aria-live="polite">regressão: Δ ≥ ${REGRESSION_MIN_MS}ms e ≥ ${REGRESSION_MIN_PCT}%</span>
  <span style="color:#6b7280;font-size:11px;">Atalhos: <kbd>/</kbd> busca · <kbd>f</kbd> falhas · <kbd>r</kbd> regressões · <kbd>g</kbd> colapsar · <kbd>c</kbd> CSV · <kbd>e</kbd> XLSX · <kbd>j</kbd> JSON · <kbd>l</kbd> link · <kbd>a</kbd>/<kbd>A</kbd> (des)selecionar · <kbd>y</kbd> copiar · <kbd>s</kbd> CSV sel · <kbd>E</kbd> XLSX sel · <kbd>X</kbd> XML sel · <kbd>k</kbd> JSON sel · <kbd>p</kbd> PDF sel · <kbd>L</kbd> link sel · <kbd>P</kbd> salvar preset · <kbd>m</kbd> gerenciar presets · <kbd>1</kbd>..<kbd>9</kbd> carregar preset · <kbd>h</kbd> colunas · <kbd>n</kbd>/<kbd>N</kbd> cid próx/ant · <kbd>x</kbd> resetar · <kbd>q</kbd> limpar tudo · <kbd>Esc</kbd> limpar busca</span>
</div>
<div id="sr-live" role="status" aria-live="polite" aria-atomic="true" style="position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden;"></div>
<script>
(function(){
  var body=document.body;
  var onlyFailed=document.getElementById('only-failed');
  var onlyReg=document.getElementById('only-regressions');
  var collapse=document.getElementById('collapse-passed');
  var minMsEl=document.getElementById('min-ms');
  var minPctEl=document.getElementById('min-pct');
  var sortEl=document.getElementById('sort-by');
  var counter=document.getElementById('filter-counter');
  var share=document.getElementById('share-link');
  var shareFb=document.getElementById('share-feedback');
  var thresholdLabel=document.getElementById('threshold-label');
  var dlBtn=document.getElementById('download-csv');
  var dlJsonBtn=document.getElementById('download-json');
  var searchEl=document.getElementById('search-q');
  var resetBtn=document.getElementById('reset-filters');
  var presetSel=document.getElementById('preset-select');
  var presetSave=document.getElementById('preset-save');
  var presetShare=document.getElementById('preset-share');
  var presetDelete=document.getElementById('preset-delete');
  var kindCbs=Array.prototype.slice.call(document.querySelectorAll('.kind-cb'));
  var statusCbs=Array.prototype.slice.call(document.querySelectorAll('.status-cb'));
  var clearAllBtn=document.getElementById('clear-all');
  var PRESETS_KEY='e2e-report.presets.v1';
  var params=new URLSearchParams(location.search);
  if(params.get('failed')==='1') onlyFailed.checked=true;
  if(params.get('regressions')==='1') onlyReg.checked=true;
  if(params.get('collapsed')==='0') collapse.checked=false;
  if(params.get('minMs')!==null) minMsEl.value=params.get('minMs');
  if(params.get('minPct')!==null) minPctEl.value=params.get('minPct');
  if(params.get('sort')) sortEl.value=params.get('sort');
  if(params.get('q')) searchEl.value=params.get('q');
  if(params.get('kinds')){
    var allowed=params.get('kinds').split(',').filter(Boolean);
    kindCbs.forEach(function(cb){ cb.checked=allowed.indexOf(cb.value)>=0; });
  }
  if(params.get('statuses')){
    var allowedSt=params.get('statuses').split(',').filter(Boolean);
    statusCbs.forEach(function(cb){ cb.checked=allowedSt.indexOf(cb.value)>=0; });
  }
  var defaultMinMs=${REGRESSION_MIN_MS}, defaultMinPct=${REGRESSION_MIN_PCT};
  function selectedKinds(){ return kindCbs.filter(function(cb){return cb.checked;}).map(function(cb){return cb.value;}); }
  function selectedStatuses(){ return statusCbs.filter(function(cb){return cb.checked;}).map(function(cb){return cb.value;}); }
  function statusBucket(r){
    if(r.getAttribute('data-flaky')==='1') return 'flaky';
    var s=r.getAttribute('data-status')||'';
    if(s==='failed'||s==='timedOut') return 'failed';
    if(s==='skipped') return 'skipped';
    if(s==='flaky') return 'flaky';
    return 'passed';
  }
  function syncUrl(){
    var p=new URLSearchParams(location.search);
    if(onlyFailed.checked) p.set('failed','1'); else p.delete('failed');
    if(onlyReg.checked) p.set('regressions','1'); else p.delete('regressions');
    if(!collapse.checked) p.set('collapsed','0'); else p.delete('collapsed');
    if(Number(minMsEl.value)!==defaultMinMs) p.set('minMs', String(minMsEl.value)); else p.delete('minMs');
    if(Number(minPctEl.value)!==defaultMinPct) p.set('minPct', String(minPctEl.value)); else p.delete('minPct');
    if(sortEl.value && sortEl.value!=='default') p.set('sort', sortEl.value); else p.delete('sort');
    var q=(searchEl.value||'').trim();
    if(q) p.set('q', q); else p.delete('q');
    var ks=selectedKinds();
    if(ks.length && ks.length<kindCbs.length) p.set('kinds', ks.join(',')); else p.delete('kinds');
    var sts=selectedStatuses();
    if(sts.length && sts.length<statusCbs.length) p.set('statuses', sts.join(',')); else p.delete('statuses');
    var qs=p.toString();
    history.replaceState(null,'', location.pathname + (qs?('?'+qs):'') + location.hash);
  }
  function recomputeRegressions(){
    var minMs=Number(minMsEl.value)||0, minPct=Number(minPctEl.value)||0;
    thresholdLabel.textContent='regressão: Δ ≥ '+minMs+'ms e ≥ '+minPct+'%';
    document.querySelectorAll('tr.test-row').forEach(function(r){
      var dMs=Number(r.getAttribute('data-delta-ms'));
      var dPct=Number(r.getAttribute('data-delta-pct'));
      var isReg=!Number.isNaN(dMs)&&!Number.isNaN(dPct)&&dMs>=minMs&&dPct>=minPct;
      if(isReg) r.setAttribute('data-regression','1'); else r.removeAttribute('data-regression');
      var badge=r.querySelector('.reg-badge');
      if(badge) badge.style.display=isReg?'inline-block':'none';
      var next=r.nextElementSibling;
      if(next && next.classList.contains('test-row-error')){
        if(isReg) next.setAttribute('data-regression','1'); else next.removeAttribute('data-regression');
      }
    });
    document.querySelectorAll('tr.index-row').forEach(function(r){
      var dMs=Number(r.getAttribute('data-delta-ms'));
      var dPct=Number(r.getAttribute('data-delta-pct'));
      var isReg=!Number.isNaN(dMs)&&!Number.isNaN(dPct)&&dMs>=minMs&&dPct>=minPct;
      if(isReg) r.setAttribute('data-regression','1'); else r.removeAttribute('data-regression');
    });
  }
  function sortRows(){
    var mode=sortEl.value;
    if(!mode||mode==='default') return;
    var tbody=document.querySelector('table tbody');
    if(!tbody) return;
    var pairs=[];
    var trs=Array.prototype.slice.call(tbody.children);
    for(var i=0;i<trs.length;i++){
      var t=trs[i];
      if(!t.classList.contains('test-row')) continue;
      var err=(t.nextElementSibling && t.nextElementSibling.classList.contains('test-row-error'))?t.nextElementSibling:null;
      pairs.push({row:t, err:err});
    }
    function key(p){
      var r=p.row;
      var dMs=Number(r.getAttribute('data-delta-ms'))||0;
      var dPct=Number(r.getAttribute('data-delta-pct'))||0;
      if(mode==='deltaMs') return -dMs;
      if(mode==='durationMs') return -(Number(r.getAttribute('data-duration-ms'))||0);
      if(mode==='regPct') return -dPct;
      if(mode==='regMag'){ var mag=(dMs>0&&dPct>0)?(dMs*dPct):-1; return -mag; }
      if(mode==='regDrop') return dMs; // mais negativo (maior queda) primeiro
      if(mode==='deltaFail'){
        if(r.getAttribute('data-new-failure')==='1') return -1e12 - dMs;
        if(r.getAttribute('data-fixed')==='1') return 1e11;
        return -dMs;
      }
      return 0;
    }
    pairs.sort(function(a,b){return key(a)-key(b);});
    pairs.forEach(function(p){ tbody.appendChild(p.row); if(p.err) tbody.appendChild(p.err); });
  }
  function applySearchKind(){
    var q=(searchEl.value||'').trim().toLowerCase();
    var ks=selectedKinds();
    var kset={}; ks.forEach(function(k){kset[k]=1;});
    var sts=selectedStatuses();
    var sset={}; sts.forEach(function(s){sset[s]=1;});
    document.querySelectorAll('tr.test-row').forEach(function(r){
      var kind=r.getAttribute('data-kind')||'other';
      var passKind=!!kset[kind];
      var passStatus=!!sset[statusBucket(r)];
      var hay=((r.getAttribute('data-file')||'')+' '+(r.getAttribute('data-title')||'')+' '+(r.getAttribute('data-test-id')||'')+' '+(r.getAttribute('data-classname')||'')+' '+(r.getAttribute('data-suite')||'')).toLowerCase();
      var passQ=!q || hay.indexOf(q)>=0;
      var show=passKind && passStatus && passQ;
      r.style.display=show?'':'none';
      var next=r.nextElementSibling;
      if(next && next.classList.contains('test-row-error')) next.style.display=show?'':'none';
    });
  }
  function csvEscape(v){
    var s=String(v==null?'':v);
    if(/[",\n\r]/.test(s)) return '"'+s.replace(/"/g,'""')+'"';
    return s;
  }
  function visibleRows(){
    return Array.prototype.filter.call(document.querySelectorAll('tr.test-row'), function(r){
      if(onlyReg.checked && r.getAttribute('data-regression')!=='1') return false;
      if(onlyFailed.checked){
        var st=r.getAttribute('data-status');
        if(st!=='failed'&&st!=='timedOut') return false;
      }
      var cs=window.getComputedStyle(r);
      if(cs.display==='none') return false;
      return true;
    });
  }
  function rowToObj(r){
    return {
      status:r.getAttribute('data-status')||'',
      kind:r.getAttribute('data-kind')||'',
      file:r.getAttribute('data-file')||'',
      classname:r.getAttribute('data-classname')||'',
      suite:r.getAttribute('data-suite')||'',
      flaky:r.getAttribute('data-flaky')==='1',
      title:r.getAttribute('data-title')||'',
      testId:r.getAttribute('data-test-id')||'',
      durationMs:Number(r.getAttribute('data-duration-ms'))||0,
      prevDurationMs:r.getAttribute('data-prev-ms')?Number(r.getAttribute('data-prev-ms')):null,
      durationDeltaMs:r.getAttribute('data-delta-ms')?Number(r.getAttribute('data-delta-ms')):null,
      durationDeltaPct:r.getAttribute('data-delta-pct')?Number(r.getAttribute('data-delta-pct')):null,
      regression:r.getAttribute('data-regression')==='1',
      newFailure:r.getAttribute('data-new-failure')==='1',
      correlationIds:(r.getAttribute('data-correlation-ids')||'').split(',').filter(Boolean),
      traces:(r.getAttribute('data-traces')||'').split('|').filter(Boolean),
      videos:(r.getAttribute('data-videos')||'').split('|').filter(Boolean),
    };
  }
  var EXT_HEADER=['status','flaky','kind','suite','classname','file','title','testId','durationMs','prevDurationMs','durationDeltaMs','durationDeltaPct','regression','newFailure','correlationIds','traces','videos'];
  function currentCols(){ return (typeof activeCols!=='undefined' && activeCols && activeCols.length)?activeCols:EXT_HEADER; }
  function rowToCsvCells(o){
    return currentCols().map(function(k){
      var v=o[k];
      if(Array.isArray(v)) return v.join('|');
      if(v===true) return '1'; if(v===false) return '0';
      return v==null?'':v;
    }).map(csvEscape).join(',');
  }
  function triggerDownload(blob, name){
    var url=URL.createObjectURL(blob);
    var a=document.createElement('a');
    a.href=url; a.download=name;
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    setTimeout(function(){URL.revokeObjectURL(url);},1000);
  }
  function downloadCsv(){
    var lines=[currentCols().join(',')];
    var visible=visibleRows();
    visible.forEach(function(r){ lines.push(rowToCsvCells(rowToObj(r))); });
    var blob=new Blob([lines.join('\\n')+'\\n'],{type:'text/csv;charset=utf-8'});
    triggerDownload(blob,'e2e-visible-'+new Date().toISOString().replace(/[:.]/g,'-')+'.csv');
    shareFb.textContent='CSV gerado com '+visible.length+' testes';
    setTimeout(function(){shareFb.textContent='';},2500);
  }
  function downloadJson(){
    var visible=visibleRows();
    var payload={generatedAt:new Date().toISOString(),query:location.search,count:visible.length,tests:visible.map(rowToObj)};
    var blob=new Blob([JSON.stringify(payload,null,2)],{type:'application/json'});
    triggerDownload(blob,'e2e-visible-'+new Date().toISOString().replace(/[:.]/g,'-')+'.json');
    shareFb.textContent='JSON gerado com '+visible.length+' testes';
    setTimeout(function(){shareFb.textContent='';},2500);
  }
  function clearHighlights(){
    document.querySelectorAll('mark.search-hit').forEach(function(m){
      var t=document.createTextNode(m.textContent||'');
      m.parentNode.replaceChild(t,m);
    });
    document.querySelectorAll('td').forEach(function(td){ td.normalize && td.normalize(); });
  }
  function escapeRx(s){ return s.replace(/[.*+?^\${}()|[\\]\\\\]/g,'\\\\$&'); }
  function highlightSearch(){
    clearHighlights();
    var q=(searchEl.value||'').trim();
    if(!q) return;
    var rx=new RegExp(escapeRx(q),'ig');
    document.querySelectorAll('tr.test-row').forEach(function(r){
      if(r.style.display==='none') return;
      var tds=r.querySelectorAll('td');
      for(var i=0;i<tds.length && i<3;i++){
        var td=tds[i];
        var walker=document.createTreeWalker(td, NodeFilter.SHOW_TEXT, null);
        var nodes=[]; var n;
        while((n=walker.nextNode())){ if(n.nodeValue && n.parentNode && n.parentNode.nodeName!=='SCRIPT' && n.parentNode.nodeName!=='STYLE') nodes.push(n); }
        nodes.forEach(function(node){
          var txt=node.nodeValue; if(!txt || !rx.test(txt)) { rx.lastIndex=0; return; }
          rx.lastIndex=0;
          var frag=document.createDocumentFragment();
          var last=0, m;
          while((m=rx.exec(txt))){
            if(m.index>last) frag.appendChild(document.createTextNode(txt.slice(last,m.index)));
            var mark=document.createElement('mark');
            mark.className='search-hit';
            mark.textContent=m[0];
            frag.appendChild(mark);
            last=m.index+m[0].length;
            if(m.index===rx.lastIndex) rx.lastIndex++;
          }
          if(last<txt.length) frag.appendChild(document.createTextNode(txt.slice(last)));
          node.parentNode.replaceChild(frag,node);
        });
      }
    });
  }
  function refreshPresetSelect(){
    var list=[]; try{ list=JSON.parse(localStorage.getItem(PRESETS_KEY)||'[]'); }catch(e){}
    if(!Array.isArray(list)) list=[];
    var prev=presetSel.value;
    presetSel.innerHTML='<option value="">— selecione —</option>';
    list.sort(function(a,b){return (b.createdAt||0)-(a.createdAt||0);}).forEach(function(p){
      var o=document.createElement('option'); o.value=p.name; o.textContent=p.name; o.setAttribute('data-query',p.query||'');
      presetSel.appendChild(o);
    });
    if(prev) presetSel.value=prev;
    var has=!!presetSel.value;
    presetShare.disabled=!has; presetDelete.disabled=!has;
    return list;
  }
  function readPresets(){ try{ var l=JSON.parse(localStorage.getItem(PRESETS_KEY)||'[]'); return Array.isArray(l)?l:[]; }catch(e){ return []; } }
  function writePresets(l){ try{ localStorage.setItem(PRESETS_KEY, JSON.stringify(l)); }catch(e){} }
  function currentQuery(){
    var p=new URLSearchParams(location.search);
    return p.toString();
  }
  function applyQuery(qs){
    var p=new URLSearchParams(qs||'');
    onlyFailed.checked=p.get('failed')==='1';
    onlyReg.checked=p.get('regressions')==='1';
    collapse.checked=p.get('collapsed')!=='0';
    minMsEl.value=p.get('minMs')!==null?p.get('minMs'):String(defaultMinMs);
    minPctEl.value=p.get('minPct')!==null?p.get('minPct'):String(defaultMinPct);
    sortEl.value=p.get('sort')||'default';
    searchEl.value=p.get('q')||'';
    var ks=p.get('kinds'); var allowed=ks?ks.split(',').filter(Boolean):null;
    kindCbs.forEach(function(cb){ cb.checked=allowed?allowed.indexOf(cb.value)>=0:true; });
    var sts=p.get('statuses'); var allowedSt=sts?sts.split(',').filter(Boolean):null;
    statusCbs.forEach(function(cb){ cb.checked=allowedSt?allowedSt.indexOf(cb.value)>=0:true; });
    // Restaurar seleção via ?sel=
    var selRaw=p.get('sel');
    document.querySelectorAll('.row-sel').forEach(function(cb){ cb.checked=false; });
    if(selRaw){
      var sids={}; selRaw.split(',').filter(Boolean).forEach(function(id){sids[id]=1;});
      document.querySelectorAll('tr.test-row').forEach(function(r){
        var id=r.getAttribute('data-test-id')||'';
        var cb=r.querySelector('.row-sel');
        if(cb && sids[id]) cb.checked=true;
      });
    }
    apply();
    if(typeof updateSelection==='function') updateSelection();
  }
  function resetAll(){
    history.replaceState(null,'',location.pathname+location.hash);
    applyQuery('');
    shareFb.textContent='Filtros resetados'; announce('Filtros, busca e ordenação resetados');
    setTimeout(function(){shareFb.textContent='';},1800);
  }
  function clearAll(){
    // Zera seleção + filtros + busca + ordenação + cid-search
    document.querySelectorAll('.row-sel').forEach(function(cb){ cb.checked=false; });
    var selAll=document.getElementById('sel-all'); if(selAll) selAll.checked=false;
    if(cidSearch){ cidSearch.value=''; }
    cidMatches=[]; cidCursor=-1; clearCidHighlights();
    if(cidStatus) cidStatus.textContent='';
    history.replaceState(null,'',location.pathname+location.hash);
    applyQuery('');
    if(typeof updateSelection==='function') updateSelection();
    shareFb.textContent='Tudo limpo'; announce('Seleção, filtros, busca e ordenação limpos — relatório restaurado ao estado inicial');
    setTimeout(function(){shareFb.textContent='';},2200);
  }
  function copyText(text, msg){
    var announceMsg=msg||'Copiado';
    var done=function(){ shareFb.textContent=announceMsg; if(document.getElementById('sr-live')) document.getElementById('sr-live').textContent=announceMsg; setTimeout(function(){shareFb.textContent='';},2000); };
    if(navigator.clipboard&&navigator.clipboard.writeText){ navigator.clipboard.writeText(text).then(done).catch(function(){shareFb.textContent=text;}); }
    else{ shareFb.textContent=text; }
  }
  function apply(){
    recomputeRegressions();
    sortRows();
    applySearchKind();
    body.classList.toggle('only-failed', !!onlyFailed.checked);
    body.classList.toggle('only-regressions', !!onlyReg.checked);
    document.querySelectorAll('tr.test-row-error[data-status="passed"], tr.test-row-error[data-status="skipped"]').forEach(function(r){
      if(r.style.display!=='none') r.style.display=collapse.checked?'none':'';
    });
    highlightSearch();
    var visible=visibleRows();
    var totalCount=document.querySelectorAll('tr.test-row').length;
    var regCount=visible.filter(function(r){return r.getAttribute('data-regression')==='1';}).length;
    var failedCount=visible.filter(function(r){var s=r.getAttribute('data-status');return s==='failed'||s==='timedOut';}).length;
    var label='Exibindo '+visible.length+' de '+totalCount+' testes';
    if(onlyReg.checked) label+=' · '+regCount+' regressão';
    if(onlyFailed.checked) label+=' · '+failedCount+' falha';
    counter.textContent=label;
    syncUrl();
  }
  onlyFailed.addEventListener('change',apply);
  onlyReg.addEventListener('change',apply);
  collapse.addEventListener('change',apply);
  minMsEl.addEventListener('input',apply);
  minPctEl.addEventListener('input',apply);
  sortEl.addEventListener('change',apply);
  searchEl.addEventListener('input',apply);
  kindCbs.forEach(function(cb){cb.addEventListener('change',apply);});
  statusCbs.forEach(function(cb){cb.addEventListener('change',apply);});
  share.addEventListener('click',function(){ copyText(location.href,'Link copiado'); });
  dlBtn.addEventListener('click',downloadCsv);
  dlJsonBtn.addEventListener('click',downloadJson);
  resetBtn.addEventListener('click',resetAll);
  if(clearAllBtn) clearAllBtn.addEventListener('click',clearAll);
  presetSel.addEventListener('change',function(){
    var name=presetSel.value;
    presetShare.disabled=!name; presetDelete.disabled=!name;
    if(!name) return;
    var p=readPresets().find(function(x){return x.name===name;});
    if(p){ applyQuery(p.query||''); shareFb.textContent='Preset "'+name+'" carregado'; setTimeout(function(){shareFb.textContent='';},2000); }
  });
  presetSave.addEventListener('click',function(){
    var name=prompt('Nome do preset:'); if(!name) return;
    name=name.trim().slice(0,60); if(!name) return;
    var list=readPresets().filter(function(x){return x.name!==name;});
    list.push({name:name, query:currentQuery(), createdAt:Date.now()});
    writePresets(list); refreshPresetSelect(); presetSel.value=name;
    presetShare.disabled=false; presetDelete.disabled=false;
    shareFb.textContent='Preset "'+name+'" salvo'; setTimeout(function(){shareFb.textContent='';},2000);
  });
  presetShare.addEventListener('click',function(){
    var name=presetSel.value; if(!name) return;
    var p=readPresets().find(function(x){return x.name===name;}); if(!p) return;
    var url=location.origin+location.pathname+(p.query?('?'+p.query):'')+'#preset='+encodeURIComponent(name);
    copyText(url,'Link do preset copiado');
  });
  presetDelete.addEventListener('click',function(){
    var name=presetSel.value; if(!name) return;
    if(!confirm('Excluir preset "'+name+'"?')) return;
    writePresets(readPresets().filter(function(x){return x.name!==name;}));
    refreshPresetSelect(); presetSel.value=''; presetShare.disabled=true; presetDelete.disabled=true;
    shareFb.textContent='Preset excluído'; setTimeout(function(){shareFb.textContent='';},2000);
  });
  document.addEventListener('keydown',function(e){
    var tgt=e.target, tag=(tgt&&tgt.tagName)||'';
    var typing=tag==='INPUT'||tag==='TEXTAREA'||tag==='SELECT'||(tgt&&tgt.isContentEditable);
    if(e.key==='Escape' && tgt===searchEl){ searchEl.value=''; apply(); return; }
    if(typing) return;
    if(e.ctrlKey||e.metaKey||e.altKey) return;
    if(e.key==='/'){ e.preventDefault(); searchEl.focus(); searchEl.select(); return; }
    if(e.key==='f'){ e.preventDefault(); onlyFailed.checked=!onlyFailed.checked; apply(); return; }
    if(e.key==='r'){ e.preventDefault(); onlyReg.checked=!onlyReg.checked; apply(); return; }
    if(e.key==='g'){ e.preventDefault(); collapse.checked=!collapse.checked; apply(); return; }
    if(e.key==='c'){ e.preventDefault(); downloadCsv(); return; }
    if(e.key==='j'){ e.preventDefault(); downloadJson(); return; }
    if(e.key==='l'){ e.preventDefault(); copyText(location.href,'Link copiado'); return; }
    if(e.key==='x'){ e.preventDefault(); resetAll(); return; }
    if(e.key==='a'){ e.preventDefault(); toggleSelectAllVisible(true); return; }
    if(e.key==='A'){ e.preventDefault(); toggleSelectAllVisible(false); return; }
    if(e.key==='y'){ e.preventDefault(); copySelection(); return; }
    if(e.key==='s'){ e.preventDefault(); downloadSelectionCsv(); return; }
    if(e.key==='X'){ e.preventDefault(); downloadSelectionXml(); return; }
    if(e.key==='p'){ e.preventDefault(); downloadSelectionPdf(); return; }
    if(e.key==='k'){ e.preventDefault(); downloadSelectionJson(); return; }
    if(e.key==='L'){ e.preventDefault(); shareSelectionLink(); return; }
    if(e.key==='n'){ e.preventDefault(); nextCidMatch(); return; }
    if(e.key==='N'){ e.preventDefault(); prevCidMatch(); return; }
    if(e.key==='q'){ e.preventDefault(); clearAll(); return; }
    if(e.key==='e'){ e.preventDefault(); if(typeof downloadXlsx==='function') downloadXlsx(); return; }
    if(e.key==='E'){ e.preventDefault(); if(typeof downloadSelectionXlsx==='function') downloadSelectionXlsx(); return; }
    if(e.key==='h'){ e.preventDefault(); if(typeof openColsModal==='function') openColsModal(); return; }
    if(e.key==='m'){ e.preventDefault(); if(typeof openPresetMgr==='function') openPresetMgr(); return; }
    if(e.key==='P'){
      e.preventDefault();
      var name=prompt('Nome do preset:'); if(!name) return;
      name=name.trim().slice(0,60); if(!name) return;
      var list=readPresets().filter(function(x){return x.name!==name;});
      list.push({name:name, query:currentQuery(), createdAt:Date.now()});
      writePresets(list); refreshPresetSelect();
      if(presetSel) presetSel.value=name;
      if(typeof renderPresetMgr==='function') renderPresetMgr();
      setFb('Preset "'+name+'" salvo');
      return;
    }
    if(/^[1-9]$/.test(e.key)){
      e.preventDefault();
      var idx=parseInt(e.key,10)-1;
      var list2=readPresets().slice().sort(function(a,b){return (b.createdAt||0)-(a.createdAt||0);});
      var p=list2[idx];
      if(!p){ announce('Nenhum preset na posição '+e.key); setFb('Nenhum preset na posição '+e.key); return; }
      applyQuery(p.query||''); refreshPresetSelect();
      if(presetSel) presetSel.value=p.name;
      if(presetShare) presetShare.disabled=false;
      if(presetDelete) presetDelete.disabled=false;
      setFb('Preset #'+e.key+' "'+p.name+'" carregado');
      return;
    }
  });

  // ============ Seleção múltipla + coluna de checkbox ============
  var snapshotBtn=document.getElementById('download-snapshot');
  var copySelBtn=document.getElementById('copy-selection');
  var selCountEl=document.getElementById('sel-count');
  function ensureSelectionColumn(){
    var mainTable=Array.prototype.slice.call(document.querySelectorAll('table')).filter(function(t){
      return t.querySelector('tr.test-row');
    })[0];
    if(!mainTable) return;
    var headRow=mainTable.querySelector('thead tr');
    if(headRow && !headRow.querySelector('.col-sel')){
      var th=document.createElement('th');
      th.className='col-sel';
      th.innerHTML='<input type="checkbox" id="sel-all" aria-label="Selecionar todos os visíveis">';
      headRow.insertBefore(th, headRow.firstChild);
    }
    Array.prototype.forEach.call(mainTable.querySelectorAll('tr.test-row'),function(r){
      if(r.querySelector('.col-sel')) return;
      var td=document.createElement('td');
      td.className='col-sel';
      td.style.padding='8px';
      td.innerHTML='<input type="checkbox" class="row-sel" aria-label="Selecionar teste">';
      r.insertBefore(td, r.firstChild);
    });
    Array.prototype.forEach.call(mainTable.querySelectorAll('tr.test-row-error'),function(r){
      var first=r.querySelector('td');
      if(first && first.getAttribute('colspan')==='6') first.setAttribute('colspan','7');
    });
    var selAll=document.getElementById('sel-all');
    if(selAll && !selAll.dataset.bound){
      selAll.dataset.bound='1';
      selAll.addEventListener('change',function(){
        visibleRows().forEach(function(r){
          var cb=r.querySelector('.row-sel'); if(cb) cb.checked=selAll.checked;
        });
        updateSelection();
      });
    }
    document.querySelectorAll('.row-sel').forEach(function(cb){
      if(cb.dataset.bound) return; cb.dataset.bound='1';
      cb.addEventListener('change',updateSelection);
      cb.addEventListener('click',function(e){ e.stopPropagation(); });
    });
  }
  function selectedRows(){
    return Array.prototype.filter.call(document.querySelectorAll('tr.test-row'),function(r){
      var cb=r.querySelector('.row-sel'); return cb && cb.checked;
    });
  }
  var srLive=document.getElementById('sr-live');
  function announce(msg){ if(!srLive) return; srLive.textContent=''; setTimeout(function(){ srLive.textContent=msg; },30); }
  function xmlEscape(v){ return String(v==null?'':v).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c];}); }
  function setFb(msg){ shareFb.textContent=msg; announce(msg); setTimeout(function(){shareFb.textContent='';},2500); }
  var dlSelXmlBtn=document.getElementById('download-selection-xml');
  var dlSelPdfBtn=document.getElementById('download-selection-pdf');
  var dlSelJsonBtn=document.getElementById('download-selection-json');
  var shareSelBtn=document.getElementById('share-selection-link');
  var selHint=document.getElementById('selection-hint');
  function updateSelection(){
    var sel=selectedRows();
    var empty=sel.length===0;
    selCountEl.textContent=String(sel.length);
    copySelBtn.disabled=empty;
    if(dlSelCsvBtn) dlSelCsvBtn.disabled=empty;
    if(dlSelXmlBtn) dlSelXmlBtn.disabled=empty;
    if(dlSelPdfBtn) dlSelPdfBtn.disabled=empty;
    if(dlSelJsonBtn) dlSelJsonBtn.disabled=empty;
    if(shareSelBtn) shareSelBtn.disabled=empty;
    if(selHint){
      selHint.style.display=empty?'':'none';
      selHint.textContent=empty?'Selecione ao menos 1 teste para habilitar exportações':(sel.length+' teste(s) selecionado(s)');
    }
    syncSelectionUrl();
  }
  function syncSelectionUrl(){
    var p=new URLSearchParams(location.search);
    var ids=selectedRows().map(function(r){return r.getAttribute('data-test-id')||'';}).filter(Boolean);
    if(ids.length){ p.set('sel', ids.join(',')); } else { p.delete('sel'); }
    var qs=p.toString();
    history.replaceState(null,'', location.pathname + (qs?('?'+qs):'') + location.hash);
  }
  function restoreSelectionFromUrl(){
    var raw=new URLSearchParams(location.search).get('sel');
    if(!raw) return;
    var ids={}; raw.split(',').filter(Boolean).forEach(function(id){ids[id]=1;});
    document.querySelectorAll('tr.test-row').forEach(function(r){
      var id=r.getAttribute('data-test-id')||'';
      var cb=r.querySelector('.row-sel');
      if(cb && ids[id]) cb.checked=true;
    });
  }
  function copySelection(){
    var sel=selectedRows();
    if(!sel.length){ announce("Seleção vazia — selecione ao menos 1 teste"); return; }
    var lines=sel.map(function(r){
      var o=rowToObj(r);
      var cids=o.correlationIds.join(', ')||'sem-cid';
      var trace=o.traces[0]?(' · trace: '+o.traces[0]):'';
      var video=o.videos[0]?(' · video: '+o.videos[0]):'';
      return '- '+o.file+' — '+o.title+' [cid: '+cids+']'+trace+video;
    });
    copyText(lines.join('\\n'),sel.length+' teste(s) copiado(s) para a área de transferência');
  }
  var dlSelCsvBtn=document.getElementById('download-selection-csv');
  function downloadSelectionCsv(){
    var sel=selectedRows();
    if(!sel.length){ announce("Seleção vazia — selecione ao menos 1 teste"); return; }
    var lines=[currentCols().join(',')];
    sel.forEach(function(r){ lines.push(rowToCsvCells(rowToObj(r))); });
    var blob=new Blob([lines.join('\\n')+'\\n'],{type:'text/csv;charset=utf-8'});
    triggerDownload(blob,'e2e-selection-'+new Date().toISOString().replace(/[:.]/g,'-')+'.csv');
    setFb('CSV gerado com '+sel.length+' teste(s) selecionado(s) · colunas: '+currentCols().join(', '));
  }
  function downloadSelectionXml(){
    var sel=selectedRows();
    if(!sel.length){ announce("Seleção vazia — selecione ao menos 1 teste"); return; }
    var parts=['<?xml version="1.0" encoding="UTF-8"?>','<e2eSelection generatedAt="'+new Date().toISOString()+'" count="'+sel.length+'">'];
    // Índice de correlationId → testId para busca rápida no arquivo
    var idxEntries=[];
    sel.forEach(function(r){
      var o=rowToObj(r);
      o.correlationIds.forEach(function(c){ idxEntries.push({cid:c,testId:o.testId,file:o.file,title:o.title}); });
    });
    parts.push('  <correlationIndex count="'+idxEntries.length+'">');
    idxEntries.forEach(function(e){
      parts.push('    <entry correlationId="'+xmlEscape(e.cid)+'" testId="'+xmlEscape(e.testId)+'" file="'+xmlEscape(e.file)+'" title="'+xmlEscape(e.title)+'"/>');
    });
    parts.push('  </correlationIndex>');
    parts.push('  <tests>');
    sel.forEach(function(r){
      var o=rowToObj(r);
      parts.push('  <test status="'+xmlEscape(o.status)+'" kind="'+xmlEscape(o.kind)+'" durationMs="'+o.durationMs+'"'+(o.prevDurationMs!=null?(' prevDurationMs="'+o.prevDurationMs+'"'):'')+(o.durationDeltaMs!=null?(' durationDeltaMs="'+o.durationDeltaMs+'"'):'')+(o.durationDeltaPct!=null?(' durationDeltaPct="'+o.durationDeltaPct+'"'):'')+' regression="'+(o.regression?'1':'0')+'" newFailure="'+(o.newFailure?'1':'0')+'">');
      parts.push('    <file>'+xmlEscape(o.file)+'</file>');
      parts.push('    <title>'+xmlEscape(o.title)+'</title>');
      parts.push('    <testId>'+xmlEscape(o.testId)+'</testId>');
      if(o.correlationIds.length){
        parts.push('    <correlationIds>');
        o.correlationIds.forEach(function(c){ parts.push('      <correlationId>'+xmlEscape(c)+'</correlationId>'); });
        parts.push('    </correlationIds>');
      }
      if(o.traces.length){
        parts.push('    <traces>');
        o.traces.forEach(function(t){ parts.push('      <trace url="'+xmlEscape(t)+'"/>'); });
        parts.push('    </traces>');
      }
      if(o.videos.length){
        parts.push('    <videos>');
        o.videos.forEach(function(v){ parts.push('      <video url="'+xmlEscape(v)+'"/>'); });
        parts.push('    </videos>');
      }
      parts.push('  </test>');
    });
    parts.push('  </tests>');
    parts.push('</e2eSelection>');
    var blob=new Blob([parts.join('\\n')+'\\n'],{type:'application/xml;charset=utf-8'});
    triggerDownload(blob,'e2e-selection-'+new Date().toISOString().replace(/[:.]/g,'-')+'.xml');
    setFb('XML gerado com '+sel.length+' teste(s) selecionado(s) · '+idxEntries.length+' correlationId(s) no índice');
  }
  function downloadSelectionJson(){
    var sel=selectedRows();
    if(!sel.length){ announce("Seleção vazia — selecione ao menos 1 teste"); return; }
    var tests=sel.map(function(r){
      var o=rowToObj(r);
      return {
        status:o.status, kind:o.kind, file:o.file, title:o.title, testId:o.testId,
        durationMs:o.durationMs, prevDurationMs:o.prevDurationMs,
        durationDeltaMs:o.durationDeltaMs, durationDeltaPct:o.durationDeltaPct,
        regression:!!o.regression, newFailure:!!o.newFailure,
        correlationIds:o.correlationIds, traces:o.traces, videos:o.videos
      };
    });
    var index={};
    tests.forEach(function(t){ t.correlationIds.forEach(function(c){ (index[c]=index[c]||[]).push(t.testId); }); });
    var payload={ generatedAt:new Date().toISOString(), count:tests.length, urlState:currentQuery(), correlationIndex:index, tests:tests };
    var blob=new Blob([JSON.stringify(payload,null,2)+'\\n'],{type:'application/json;charset=utf-8'});
    triggerDownload(blob,'e2e-selection-'+new Date().toISOString().replace(/[:.]/g,'-')+'.json');
    setFb('JSON gerado com '+tests.length+' teste(s) selecionado(s)');
  }
  function shareSelectionLink(){
    if(!selectedRows().length){ announce('Seleção vazia — selecione ao menos 1 teste'); setFb('Seleção vazia'); return; }
    // syncUrl() e syncSelectionUrl() já mantêm filtros+ordenação+seleção na URL atual
    syncUrl(); syncSelectionUrl();
    copyText(location.href, 'Link com filtros e seleção copiado');
  }
  function downloadSelectionPdf(){
    var sel=selectedRows();
    if(!sel.length){ announce("Seleção vazia — selecione ao menos 1 teste"); return; }
    var rowsHtml=sel.map(function(r){
      var o=rowToObj(r);
      var links=[];
      o.traces.forEach(function(t){ links.push('<li>trace: <a href="'+xmlEscape(t)+'">'+xmlEscape(t)+'</a></li>'); });
      o.videos.forEach(function(v){ links.push('<li>video: <a href="'+xmlEscape(v)+'">'+xmlEscape(v)+'</a></li>'); });
      return '<article style="page-break-inside:avoid;border:1px solid #e5e7eb;border-radius:6px;padding:12px;margin:0 0 12px 0;">'+
        '<h2 style="font-size:14px;margin:0 0 6px 0;">'+xmlEscape(o.title||o.testId)+'</h2>'+
        '<div style="font-size:11px;color:#6b7280;margin-bottom:6px;">'+xmlEscape(o.file)+' · '+xmlEscape(o.status)+' · '+o.durationMs+'ms'+(o.durationDeltaMs!=null?(' (Δ '+(o.durationDeltaMs>0?'+':'')+o.durationDeltaMs+'ms)'):'')+'</div>'+
        '<div style="font-size:11px;"><b>correlationId:</b> '+xmlEscape(o.correlationIds.join(', ')||'—')+'</div>'+
        (links.length?('<ul style="font-size:11px;margin:6px 0 0 16px;">'+links.join('')+'</ul>'):'<div style="font-size:11px;color:#9ca3af;">sem trace/video</div>')+
      '</article>';
    }).join('');
    var doc='<!doctype html><html><head><meta charset="utf-8"><title>E2E — Seleção ('+sel.length+' testes)</title>'+
      '<style>body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Arial,sans-serif;padding:16px;color:#111827;} @media print{ a{color:#1d4ed8;} } h1{font-size:16px;margin:0 0 12px 0;}</style>'+
      '</head><body><h1>Relatório E2E — '+sel.length+' teste(s) selecionado(s)</h1>'+
      '<div style="font-size:11px;color:#6b7280;margin-bottom:12px;">Gerado em '+new Date().toISOString()+'</div>'+
      rowsHtml+
      '<script>window.addEventListener("load",function(){setTimeout(function(){window.print();},250);});<\/script>'+
      '</body></html>';
    var w=window.open('', '_blank');
    if(!w){ setFb('Bloqueado pelo navegador — permita pop-ups para gerar PDF'); return; }
    w.document.open(); w.document.write(doc); w.document.close();
    setFb('PDF (seleção) aberto para impressão — '+sel.length+' teste(s)');
  }
  function toggleSelectAllVisible(checked){
    visibleRows().forEach(function(r){
      var cb=r.querySelector('.row-sel'); if(cb) cb.checked=checked;
    });
    var selAll=document.getElementById('sel-all'); if(selAll) selAll.checked=checked;
    updateSelection();
  }
  copySelBtn.addEventListener('click',copySelection);
  if(dlSelCsvBtn) dlSelCsvBtn.addEventListener('click',downloadSelectionCsv);
  if(dlSelXmlBtn) dlSelXmlBtn.addEventListener('click',downloadSelectionXml);
  if(dlSelPdfBtn) dlSelPdfBtn.addEventListener('click',downloadSelectionPdf);
  if(dlSelJsonBtn) dlSelJsonBtn.addEventListener('click',downloadSelectionJson);
  if(shareSelBtn) shareSelBtn.addEventListener('click',shareSelectionLink);

  // ============ Importar JSON de seleção ============
  var importFile=document.getElementById('import-selection-file');
  if(importFile){
    importFile.addEventListener('change',function(){
      var f=importFile.files && importFile.files[0];
      if(!f){ return; }
      var reader=new FileReader();
      reader.onload=function(){
        try{
          var data=JSON.parse(String(reader.result||''));
          var tests=Array.isArray(data.tests)?data.tests:[];
          if(!tests.length && !data.urlState){ throw new Error('JSON inválido: sem tests[] nem urlState'); }
          if(typeof data.urlState==='string' && data.urlState.length){ applyQuery(data.urlState); }
          // limpar seleção atual
          document.querySelectorAll('.row-sel').forEach(function(cb){ cb.checked=false; });
          var ids={}; tests.forEach(function(t){ if(t && t.testId) ids[t.testId]=1; });
          var matched=0;
          document.querySelectorAll('tr.test-row').forEach(function(r){
            var id=r.getAttribute('data-test-id')||'';
            if(ids[id]){ var cb=r.querySelector('.row-sel'); if(cb){ cb.checked=true; matched++; } }
          });
          updateSelection();
          setFb('JSON importado — '+matched+' de '+Object.keys(ids).length+' teste(s) restaurados · filtros aplicados');
        }catch(err){
          setFb('Falha ao importar JSON: '+(err && err.message ? err.message : 'formato inválido'));
        }finally{
          importFile.value='';
        }
      };
      reader.onerror=function(){ setFb('Não foi possível ler o arquivo'); importFile.value=''; };
      reader.readAsText(f);
    });
  }

  // ============ Seletor de colunas (CSV/XLSX) ============
  var COLS_KEY='e2e-report.cols.v1';
  function readCols(){
    try{ var l=JSON.parse(localStorage.getItem(COLS_KEY)||'null'); if(Array.isArray(l)&&l.length) return l.filter(function(k){return EXT_HEADER.indexOf(k)>=0;}); }catch(e){}
    return EXT_HEADER.slice();
  }
  function writeCols(l){ try{ localStorage.setItem(COLS_KEY,JSON.stringify(l)); }catch(e){} }
  var activeCols=readCols();
  function pickCells(o){
    return activeCols.map(function(k){
      var v=o[k];
      if(Array.isArray(v)) return v.join('|');
      if(v===true) return '1'; if(v===false) return '0';
      return v==null?'':v;
    });
  }
  function rowToCsvCellsPicked(o){ return pickCells(o).map(csvEscape).join(','); }
  var colsModal=document.createElement('div');
  colsModal.id='cols-modal';
  colsModal.style.cssText='display:none;position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:9999;align-items:center;justify-content:center;';
  colsModal.innerHTML='<div role="dialog" aria-modal="true" aria-labelledby="cols-title" style="background:#fff;max-width:520px;width:92%;max-height:80vh;overflow:auto;border-radius:8px;padding:16px;box-shadow:0 20px 40px rgba(0,0,0,.25);">'+
    '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">'+
      '<h2 id="cols-title" style="margin:0;font-size:16px;">Colunas de exportação (CSV/XLSX)</h2>'+
      '<button type="button" id="cols-close" style="background:transparent;border:0;font-size:14px;cursor:pointer;" aria-label="Fechar">✕</button>'+
    '</div>'+
    '<p style="font-size:12px;color:#6b7280;margin:0 0 10px 0;">Escolha os campos que aparecem em CSV e XLSX (visíveis + seleção). A ordem é preservada.</p>'+
    '<div id="cols-list" style="display:grid;grid-template-columns:1fr 1fr;gap:6px;font-size:13px;"></div>'+
    '<div style="display:flex;gap:8px;margin-top:12px;">'+
      '<button type="button" id="cols-all" style="background:#eef2ff;border:1px solid #c7d2fe;color:#3730a3;padding:6px 10px;border-radius:6px;cursor:pointer;font-size:12px;">Marcar todas</button>'+
      '<button type="button" id="cols-none" style="background:#fef2f2;border:1px solid #fecaca;color:#991b1b;padding:6px 10px;border-radius:6px;cursor:pointer;font-size:12px;">Desmarcar</button>'+
      '<button type="button" id="cols-reset" style="background:#f3f4f6;border:1px solid #d1d5db;color:#111827;padding:6px 10px;border-radius:6px;cursor:pointer;font-size:12px;">Padrão</button>'+
      '<div style="flex:1"></div>'+
      '<button type="button" id="cols-save" style="background:#059669;border:1px solid #059669;color:#fff;padding:6px 12px;border-radius:6px;cursor:pointer;font-size:12px;">Salvar</button>'+
    '</div>'+
  '</div>';
  document.body.appendChild(colsModal);
  function renderColsList(){
    var wrap=colsModal.querySelector('#cols-list'); wrap.innerHTML='';
    EXT_HEADER.forEach(function(k){
      var id='col-cb-'+k;
      var lbl=document.createElement('label');
      lbl.style.cssText='display:flex;gap:6px;align-items:center;padding:4px 6px;border:1px solid #e5e7eb;border-radius:4px;';
      lbl.innerHTML='<input type="checkbox" id="'+id+'" data-col="'+k+'" '+(activeCols.indexOf(k)>=0?'checked':'')+'><span style="font-family:monospace;font-size:12px;">'+k+'</span>';
      wrap.appendChild(lbl);
    });
  }
  function openColsModal(){ renderColsList(); colsModal.style.display='flex'; setTimeout(function(){var b=colsModal.querySelector('#cols-close');if(b)b.focus();},0); }
  function closeColsModal(){ colsModal.style.display='none'; }
  colsModal.addEventListener('click',function(e){ if(e.target===colsModal) closeColsModal(); });
  colsModal.querySelector('#cols-close').addEventListener('click',closeColsModal);
  colsModal.querySelector('#cols-all').addEventListener('click',function(){ colsModal.querySelectorAll('input[data-col]').forEach(function(cb){cb.checked=true;}); });
  colsModal.querySelector('#cols-none').addEventListener('click',function(){ colsModal.querySelectorAll('input[data-col]').forEach(function(cb){cb.checked=false;}); });
  colsModal.querySelector('#cols-reset').addEventListener('click',function(){ activeCols=EXT_HEADER.slice(); renderColsList(); });
  colsModal.querySelector('#cols-save').addEventListener('click',function(){
    var picked=[]; EXT_HEADER.forEach(function(k){ var cb=colsModal.querySelector('input[data-col="'+k+'"]'); if(cb&&cb.checked) picked.push(k); });
    if(!picked.length){ setFb('Selecione ao menos uma coluna'); return; }
    activeCols=picked; writeCols(activeCols); closeColsModal();
    setFb(activeCols.length+' coluna(s) selecionada(s) para CSV/XLSX');
  });
  var openColsBtn=document.getElementById('open-columns-picker');
  if(openColsBtn) openColsBtn.addEventListener('click',openColsModal);

  // ============ Gerenciador de presets ============
  var presetModal=document.createElement('div');
  presetModal.id='preset-modal';
  presetModal.style.cssText='display:none;position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:9999;align-items:center;justify-content:center;';
  presetModal.innerHTML='<div role="dialog" aria-modal="true" aria-labelledby="preset-mgr-title" style="background:#fff;max-width:720px;width:94%;max-height:82vh;overflow:auto;border-radius:8px;padding:16px;box-shadow:0 20px 40px rgba(0,0,0,.25);">'+
    '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">'+
      '<h2 id="preset-mgr-title" style="margin:0;font-size:16px;">Gerenciar presets</h2>'+
      '<button type="button" id="preset-mgr-close" style="background:transparent;border:0;font-size:14px;cursor:pointer;" aria-label="Fechar">✕</button>'+
    '</div>'+
    '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px;align-items:center;">'+
      '<button type="button" id="preset-mgr-save" style="background:#eef2ff;border:1px solid #c7d2fe;color:#3730a3;padding:6px 10px;border-radius:6px;cursor:pointer;font-size:12px;" title="Salva o estado atual (atalho: Shift+P)">💾 Salvar atual</button>'+
      '<button type="button" id="preset-mgr-export" style="background:#ecfdf5;border:1px solid #a7f3d0;color:#065f46;padding:6px 10px;border-radius:6px;cursor:pointer;font-size:12px;">⬇️ Exportar JSON</button>'+
      '<label for="import-presets-file" style="background:#fff7ed;border:1px solid #fed7aa;color:#9a3412;padding:6px 10px;border-radius:6px;cursor:pointer;font-size:12px;">📥 Importar JSON</label>'+
    '</div>'+
    '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px;align-items:center;">'+
      '<input type="search" id="preset-mgr-search" placeholder="🔍 Buscar por nome…" aria-label="Buscar presets por nome" style="flex:1;min-width:180px;padding:5px 8px;border:1px solid #e5e7eb;border-radius:6px;font-size:12px;">'+
      '<label style="font-size:12px;color:#374151;display:inline-flex;gap:4px;align-items:center;">Ordenar:'+
        '<select id="preset-mgr-sort" style="padding:3px 6px;font-size:12px;border:1px solid #e5e7eb;border-radius:4px;" aria-label="Ordenar presets">'+
          '<option value="favDate">★ Favoritos + recentes</option>'+
          '<option value="date">Mais recentes</option>'+
          '<option value="dateAsc">Mais antigos</option>'+
          '<option value="name">Nome (A→Z)</option>'+
          '<option value="nameDesc">Nome (Z→A)</option>'+
        '</select>'+
      '</label>'+
      '<label style="font-size:12px;color:#374151;display:inline-flex;gap:4px;align-items:center;"><input type="checkbox" id="preset-mgr-only-fav"> só favoritos</label>'+
      '<span id="preset-mgr-count" aria-live="polite" style="font-size:11px;color:#6b7280;"></span>'+
    '</div>'+
    '<div id="preset-mgr-list" style="display:flex;flex-direction:column;gap:6px;"></div>'+
    '<p id="preset-mgr-empty" style="font-size:12px;color:#6b7280;display:none;">Nenhum preset encontrado.</p>'+
    '<p style="font-size:11px;color:#6b7280;margin-top:10px;">Atalhos: <kbd>1</kbd>..<kbd>9</kbd> carrega preset por posição · <kbd>Shift+P</kbd> salva atual · ★ marca favorito.</p>'+
  '</div>';
  document.body.appendChild(presetModal);
  function pmgState(){
    return {
      q:((presetModal.querySelector('#preset-mgr-search')||{}).value||'').trim().toLowerCase(),
      sort:((presetModal.querySelector('#preset-mgr-sort')||{}).value||'favDate'),
      onlyFav:!!((presetModal.querySelector('#preset-mgr-only-fav')||{}).checked)
    };
  }
  function pmgState(){
    return {
      q:((presetModal.querySelector('#preset-mgr-search')||{}).value||'').trim().toLowerCase(),
      sort:((presetModal.querySelector('#preset-mgr-sort')||{}).value||'favDate'),
      onlyFav:!!((presetModal.querySelector('#preset-mgr-only-fav')||{}).checked)
    };
  }
  function renderPresetMgr(){
    var s=pmgState();
    var list=readPresets().slice();
    if(s.q) list=list.filter(function(p){return (p.name||'').toLowerCase().indexOf(s.q)>=0;});
    if(s.onlyFav) list=list.filter(function(p){return !!p.favorite;});
    list.sort(function(a,b){
      if(s.sort==='favDate'){
        var fa=a.favorite?1:0, fb=b.favorite?1:0; if(fa!==fb) return fb-fa;
        return (b.createdAt||0)-(a.createdAt||0);
      }
      if(s.sort==='date') return (b.createdAt||0)-(a.createdAt||0);
      if(s.sort==='dateAsc') return (a.createdAt||0)-(b.createdAt||0);
      if(s.sort==='name') return (a.name||'').localeCompare(b.name||'');
      if(s.sort==='nameDesc') return (b.name||'').localeCompare(a.name||'');
      return 0;
    });
    var wrap=presetModal.querySelector('#preset-mgr-list'); wrap.innerHTML='';
    var empty=presetModal.querySelector('#preset-mgr-empty'); empty.style.display=list.length?'none':'';
    var count=presetModal.querySelector('#preset-mgr-count'); if(count) count.textContent=list.length+' preset(s)';
    list.forEach(function(p,i){
      var row=document.createElement('div');
      row.style.cssText='display:flex;gap:6px;align-items:center;border:1px solid #e5e7eb;border-radius:6px;padding:6px 8px;';
      var pos=(i+1<=9)?('<span style="font-family:monospace;font-size:11px;background:#f3f4f6;padding:2px 5px;border-radius:9999px;color:#374151;">#'+(i+1)+'</span>'):'';
      var favIcon=p.favorite?'★':'☆';
      var favTitle=p.favorite?'Remover dos favoritos':'Marcar como favorito';
      row.innerHTML=pos+
        ' <button type="button" class="pmg-fav" data-name="'+xmlEscape(p.name)+'" aria-label="'+favTitle+'" aria-pressed="'+(p.favorite?'true':'false')+'" title="'+favTitle+'" style="background:transparent;border:0;cursor:pointer;font-size:16px;color:'+(p.favorite?'#f59e0b':'#9ca3af')+';">'+favIcon+'</button>'+
        ' <b style="flex:1;font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="'+xmlEscape(p.name)+'">'+xmlEscape(p.name)+'</b>'+
        '<span style="font-size:11px;color:#6b7280;">'+(p.createdAt?new Date(p.createdAt).toLocaleString():'')+'</span>'+
        '<button type="button" class="pmg-load" data-name="'+xmlEscape(p.name)+'" style="background:#eff6ff;border:1px solid #bfdbfe;color:#1e40af;padding:3px 8px;border-radius:4px;cursor:pointer;font-size:11px;">Carregar</button>'+
        '<button type="button" class="pmg-rename" data-name="'+xmlEscape(p.name)+'" style="background:#f5f3ff;border:1px solid #ddd6fe;color:#5b21b6;padding:3px 8px;border-radius:4px;cursor:pointer;font-size:11px;">Renomear</button>'+
        '<button type="button" class="pmg-share" data-name="'+xmlEscape(p.name)+'" style="background:#f0fdfa;border:1px solid #99f6e4;color:#115e59;padding:3px 8px;border-radius:4px;cursor:pointer;font-size:11px;">🔗</button>'+
        '<button type="button" class="pmg-delete" data-name="'+xmlEscape(p.name)+'" style="background:#fef2f2;border:1px solid #fecaca;color:#991b1b;padding:3px 8px;border-radius:4px;cursor:pointer;font-size:11px;">Excluir</button>';
      wrap.appendChild(row);
    });
  }
  function openPresetMgr(){ renderPresetMgr(); presetModal.style.display='flex'; setTimeout(function(){var s=presetModal.querySelector('#preset-mgr-search');if(s)s.focus();},0); }
  function closePresetMgr(){ presetModal.style.display='none'; }
  ['#preset-mgr-search','#preset-mgr-sort','#preset-mgr-only-fav'].forEach(function(sel){
    var el=presetModal.querySelector(sel); if(el) el.addEventListener('input',renderPresetMgr);
    if(el) el.addEventListener('change',renderPresetMgr);
  });
  presetModal.addEventListener('click',function(e){
    if(e.target===presetModal){ closePresetMgr(); return; }
    var t=e.target;
    if(!t.dataset) return;
    var name=t.dataset.name;
    if(t.classList.contains('pmg-fav')){
      var list=readPresets(); list.forEach(function(x){ if(x.name===name){ x.favorite=!x.favorite; }});
      writePresets(list); renderPresetMgr();
    } else if(t.classList.contains('pmg-load')){
      var p=readPresets().find(function(x){return x.name===name;});
      if(p){ applyQuery(p.query||''); refreshPresetSelect(); presetSel.value=name; presetShare.disabled=false; presetDelete.disabled=false; setFb('Preset "'+name+'" carregado'); closePresetMgr(); }
    } else if(t.classList.contains('pmg-rename')){
      var nn=prompt('Novo nome:',name); if(!nn) return; nn=nn.trim().slice(0,60); if(!nn||nn===name) return;
      var list=readPresets();
      if(list.some(function(x){return x.name===nn;})){ alert('Já existe um preset com esse nome.'); return; }
      list.forEach(function(x){ if(x.name===name){ x.name=nn; x.updatedAt=Date.now(); } });
      writePresets(list); refreshPresetSelect(); renderPresetMgr(); setFb('Preset renomeado para "'+nn+'"');
    } else if(t.classList.contains('pmg-share')){
      var p2=readPresets().find(function(x){return x.name===name;}); if(!p2) return;
      var url=location.origin+location.pathname+(p2.query?('?'+p2.query):'')+'#preset='+encodeURIComponent(name);
      copyText(url,'Link do preset copiado');
    } else if(t.classList.contains('pmg-delete')){
      if(!confirm('Excluir preset "'+name+'"?')) return;
      writePresets(readPresets().filter(function(x){return x.name!==name;}));
      refreshPresetSelect(); renderPresetMgr(); setFb('Preset "'+name+'" excluído');
    }
  });
  presetModal.querySelector('#preset-mgr-close').addEventListener('click',closePresetMgr);
  presetModal.querySelector('#preset-mgr-save').addEventListener('click',function(){
    var name=prompt('Nome do preset:'); if(!name) return;
    name=name.trim().slice(0,60); if(!name) return;
    var list=readPresets().filter(function(x){return x.name!==name;});
    list.push({name:name, query:currentQuery(), createdAt:Date.now()});
    writePresets(list); refreshPresetSelect(); presetSel.value=name; renderPresetMgr(); setFb('Preset "'+name+'" salvo');
  });
  presetModal.querySelector('#preset-mgr-export').addEventListener('click',function(){
    var list=readPresets();
    var payload={ generatedAt:new Date().toISOString(), version:1, count:list.length, presets:list };
    var blob=new Blob([JSON.stringify(payload,null,2)+'\\n'],{type:'application/json;charset=utf-8'});
    triggerDownload(blob,'e2e-report-presets-'+new Date().toISOString().replace(/[:.]/g,'-')+'.json');
    setFb('Exportado '+list.length+' preset(s)');
  });
  var importPresetsInput=document.getElementById('import-presets-file');
  if(importPresetsInput){
    importPresetsInput.addEventListener('change',function(){
      var f=importPresetsInput.files && importPresetsInput.files[0]; if(!f) return;
      var reader=new FileReader();
      reader.onload=function(){
        try{
          var raw=String(reader.result||'');
          if(raw.length>2*1024*1024) throw new Error('arquivo excede 2MB');
          var data=JSON.parse(raw);
          // Schema: { version:number, presets:[{ name:string(1..60), query:string(<=4KB), createdAt?:number, favorite?:boolean }] }
          if(!data || typeof data!=='object' || Array.isArray(data)) throw new Error('raiz deve ser objeto');
          if(data.version!=null && typeof data.version!=='number') throw new Error('campo version inválido');
          if(!Array.isArray(data.presets)) throw new Error('campo "presets" ausente ou não é array');
          if(data.presets.length>500) throw new Error('máximo 500 presets por arquivo');
          var errors=[];
          var validated=[];
          data.presets.forEach(function(p,idx){
            if(!p || typeof p!=='object'){ errors.push('#'+idx+': item não é objeto'); return; }
            if(typeof p.name!=='string' || !p.name.trim()){ errors.push('#'+idx+': name inválido'); return; }
            if(typeof p.query!=='string'){ errors.push('#'+idx+': query inválido'); return; }
            if(p.query.length>4096){ errors.push('#'+idx+': query excede 4KB'); return; }
            if(p.createdAt!=null && typeof p.createdAt!=='number'){ errors.push('#'+idx+': createdAt inválido'); return; }
            if(p.favorite!=null && typeof p.favorite!=='boolean'){ errors.push('#'+idx+': favorite inválido'); return; }
            validated.push({
              name:p.name.trim().slice(0,60),
              query:p.query,
              createdAt:typeof p.createdAt==='number'?p.createdAt:Date.now(),
              favorite:!!p.favorite
            });
          });
          if(!validated.length) throw new Error('nenhum preset válido'+(errors.length?' ('+errors.slice(0,3).join('; ')+')':''));
          var current=readPresets();
          var byName={}; current.forEach(function(p){byName[p.name]=p;});
          var added=0, replaced=0;
          validated.forEach(function(p){
            if(byName[p.name]){
              if(confirm('Preset "'+p.name+'" já existe — substituir?')){ byName[p.name].query=p.query; byName[p.name].favorite=p.favorite; byName[p.name].updatedAt=Date.now(); replaced++; }
            } else {
              current.push(p); added++;
            }
          });
          writePresets(current); refreshPresetSelect(); renderPresetMgr();
          var msg='Importado: '+added+' novo(s), '+replaced+' substituído(s)';
          if(errors.length) msg+=' · '+errors.length+' inválido(s) ignorado(s)';
          setFb(msg); announce(msg);
        }catch(err){
          var em='Falha ao importar presets: '+(err&&err.message?err.message:'formato inválido');
          setFb(em); announce(em);
        }finally{ importPresetsInput.value=''; }
      };
      reader.onerror=function(){ setFb('Não foi possível ler o arquivo'); importPresetsInput.value=''; };
      reader.readAsText(f);
    });
  }
  var openPresetMgrBtn=document.getElementById('open-preset-manager');
  if(openPresetMgrBtn) openPresetMgrBtn.addEventListener('click',openPresetMgr);

  // ============ Modal de prévia de exportação ============
  var previewModal=document.createElement('div');
  previewModal.id='preview-modal';
  previewModal.style.cssText='display:none;position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:9999;align-items:center;justify-content:center;';
  previewModal.innerHTML='<div role="dialog" aria-modal="true" aria-labelledby="preview-title" style="background:#fff;max-width:960px;width:96%;max-height:88vh;overflow:auto;border-radius:8px;padding:16px;box-shadow:0 20px 40px rgba(0,0,0,.25);">'+
    '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;gap:8px;">'+
      '<h2 id="preview-title" style="margin:0;font-size:16px;">Prévia da exportação</h2>'+
      '<button type="button" id="preview-close" style="background:transparent;border:0;font-size:14px;cursor:pointer;" aria-label="Fechar">✕</button>'+
    '</div>'+
    '<div id="preview-summary" style="font-size:12px;color:#374151;margin-bottom:8px;" aria-live="polite"></div>'+
    '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px;align-items:center;">'+
      '<label style="font-size:12px;color:#374151;">Escopo:'+
        '<select id="preview-scope" style="margin-left:4px;padding:3px 6px;font-size:12px;border:1px solid #e5e7eb;border-radius:4px;">'+
          '<option value="visible">Visíveis (filtrados)</option>'+
          '<option value="selection">Seleção</option>'+
        '</select>'+
      '</label>'+
      '<label style="font-size:12px;color:#374151;">Mostrar:'+
        '<select id="preview-rows" style="margin-left:4px;padding:3px 6px;font-size:12px;border:1px solid #e5e7eb;border-radius:4px;">'+
          '<option value="10">10 linhas</option>'+
          '<option value="25" selected>25 linhas</option>'+
          '<option value="50">50 linhas</option>'+
          '<option value="100">100 linhas</option>'+
        '</select>'+
      '</label>'+
      '<button type="button" id="preview-do-csv" style="background:#ecfdf5;border:1px solid #a7f3d0;color:#065f46;padding:6px 10px;border-radius:6px;cursor:pointer;font-size:12px;">⬇️ Baixar CSV</button>'+
      '<button type="button" id="preview-do-xlsx" style="background:#ecfdf5;border:1px solid #6ee7b7;color:#065f46;padding:6px 10px;border-radius:6px;cursor:pointer;font-size:12px;">📊 Baixar XLSX</button>'+
    '</div>'+
    '<div style="overflow:auto;max-height:56vh;border:1px solid #e5e7eb;border-radius:6px;">'+
      '<table id="preview-table" style="border-collapse:collapse;font-size:12px;width:100%;"><thead></thead><tbody></tbody></table>'+
    '</div>'+
    '<p style="font-size:11px;color:#6b7280;margin-top:8px;">Amostra dos dados que serão exportados com as colunas escolhidas em 🧩 Colunas. Hyperlinks (traces/videos) aparecem como links azuis; o XLSX preserva o primeiro link de cada célula.</p>'+
  '</div>';
  document.body.appendChild(previewModal);
  function truncate(v,max){ v=String(v==null?'':v); return v.length>max?(v.slice(0,max-1)+'…'):v; }
  function previewRows(){
    var scope=(previewModal.querySelector('#preview-scope')||{}).value||'visible';
    if(scope==='selection' && typeof selectedRows==='function'){ return selectedRows(); }
    return visibleRows();
  }
  function renderPreview(){
    var rows=previewRows();
    var limit=Number((previewModal.querySelector('#preview-rows')||{}).value||25);
    var cols=currentCols();
    var summary=previewModal.querySelector('#preview-summary');
    var scope=(previewModal.querySelector('#preview-scope')||{}).value||'visible';
    summary.textContent=(scope==='selection'?'Seleção':'Visíveis')+': '+rows.length+' linha(s) · '+cols.length+' coluna(s) · exibindo '+Math.min(limit,rows.length);
    var thead=previewModal.querySelector('#preview-table thead');
    var tbody=previewModal.querySelector('#preview-table tbody');
    thead.innerHTML='<tr>'+cols.map(function(c){return '<th style="text-align:left;padding:4px 6px;background:#f9fafb;border-bottom:1px solid #e5e7eb;position:sticky;top:0;">'+xmlEscape(c)+'</th>';}).join('')+'</tr>';
    var slice=rows.slice(0,limit);
    tbody.innerHTML=slice.map(function(r){
      var o=rowToObj(r);
      return '<tr>'+cols.map(function(k){
        var v=o[k];
        if((k==='traces'||k==='videos') && Array.isArray(v) && v.length){
          return '<td style="padding:4px 6px;border-bottom:1px solid #f3f4f6;">'+v.slice(0,3).map(function(u,i){return '<a href="'+xmlEscape(u)+'" target="_blank" rel="noopener" style="color:#1d4ed8;">#'+(i+1)+'</a>';}).join(' ')+(v.length>3?' +'+(v.length-3):'')+'</td>';
        }
        if(Array.isArray(v)) v=v.join('|');
        if(v===true) v='true'; else if(v===false) v='false';
        return '<td style="padding:4px 6px;border-bottom:1px solid #f3f4f6;white-space:nowrap;">'+xmlEscape(truncate(v,80))+'</td>';
      }).join('')+'</tr>';
    }).join('') || '<tr><td colspan="'+cols.length+'" style="padding:12px;text-align:center;color:#6b7280;">Nenhuma linha para exibir</td></tr>';
  }
  function openPreview(){ renderPreview(); previewModal.style.display='flex'; setTimeout(function(){var b=previewModal.querySelector('#preview-close');if(b)b.focus();},0); announce('Prévia da exportação aberta'); }
  function closePreview(){ previewModal.style.display='none'; }
  previewModal.addEventListener('click',function(e){ if(e.target===previewModal) closePreview(); });
  previewModal.querySelector('#preview-close').addEventListener('click',closePreview);
  previewModal.querySelector('#preview-scope').addEventListener('change',renderPreview);
  previewModal.querySelector('#preview-rows').addEventListener('change',renderPreview);
  previewModal.querySelector('#preview-do-csv').addEventListener('click',function(){
    var scope=(previewModal.querySelector('#preview-scope')||{}).value||'visible';
    closePreview();
    if(scope==='selection' && typeof downloadSelectionCsv==='function'){ downloadSelectionCsv(); }
    else { downloadCsv(); }
  });
  previewModal.querySelector('#preview-do-xlsx').addEventListener('click',function(){
    var scope=(previewModal.querySelector('#preview-scope')||{}).value||'visible';
    closePreview();
    if(scope==='selection'){ downloadSelectionXlsx(); } else { downloadXlsx(); }
  });
  var previewBtn=document.getElementById('preview-export');
  if(previewBtn) previewBtn.addEventListener('click',openPreview);

  // ============ Exportação XLSX (SpreadsheetML 2003 XML) ============
  // Formato XML compatível com Excel/Sheets/Numbers, preserva hyperlinks reais
  // (traces/videos) via ss:HRef. Extensão .xls é aceita por todos e evita a
  // complexidade de escrever um zip .xlsx dentro do navegador.
  function xmlAttr(v){ return xmlEscape(v); }
  function xmlCell(v, isNumber, href){
    var t=isNumber?'Number':'String';
    var val = isNumber ? v : xmlEscape(String(v==null?'':v));
    if(href){
      return '<Cell ss:HRef="'+xmlAttr(href)+'"><Data ss:Type="String">'+val+'</Data></Cell>';
    }
    return '<Cell><Data ss:Type="'+t+'">'+val+'</Data></Cell>';
  }
  var XLSX_NUMERIC=['durationMs','prevDurationMs','durationDeltaMs','durationDeltaPct'];
  function rowToXlsxCells(o){
    return activeCols.map(function(k){
      var v=o[k];
      if(k==='traces'||k==='videos'){
        var arr=Array.isArray(v)?v:[]; var first=arr[0]||'';
        return xmlCell(arr.join(' | '), false, first||undefined);
      }
      if(Array.isArray(v)) return xmlCell(v.join('|'), false);
      if(v===true) return xmlCell(1,true); if(v===false) return xmlCell(0,true);
      if(XLSX_NUMERIC.indexOf(k)>=0 && v!=null && v!=='' && !isNaN(Number(v))) return xmlCell(Number(v), true);
      return xmlCell(v==null?'':v, false);
    }).join('');
  }
  function buildXlsx(rows, sheetName){
    var head='<?xml version="1.0"?>\\n<?mso-application progid="Excel.Sheet"?>\\n'+
      '<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet" xmlns:x="urn:schemas-microsoft-com:office:excel">'+
      '<Styles><Style ss:ID="hdr"><Font ss:Bold="1"/><Interior ss:Color="#F3F4F6" ss:Pattern="Solid"/></Style></Styles>'+
      '<Worksheet ss:Name="'+xmlAttr(sheetName||'E2E')+'"><Table>';
    var headerRow='<Row>'+activeCols.map(function(k){return '<Cell ss:StyleID="hdr"><Data ss:Type="String">'+xmlEscape(k)+'</Data></Cell>';}).join('')+'</Row>';
    var body=rows.map(function(r){ return '<Row>'+rowToXlsxCells(rowToObj(r))+'</Row>'; }).join('');
    return head+headerRow+body+'</Table></Worksheet></Workbook>';
  }
  function downloadXlsxRows(rows, base){
    if(!rows.length){ announce('Nada para exportar'); setFb('Nada para exportar'); return; }
    var xml=buildXlsx(rows, base);
    // Extensão .xls porque o corpo é SpreadsheetML 2003 XML (Excel/Sheets abrem
    // nativamente); usar .xlsx com este corpo dispara warning no Excel moderno.
    var blob=new Blob(['\\ufeff'+xml],{type:'application/vnd.ms-excel'});
    triggerDownload(blob,'e2e-'+base+'-'+new Date().toISOString().replace(/[:.]/g,'-')+'.xls');
    setFb('XLSX gerado com '+rows.length+' teste(s) · '+activeCols.length+' coluna(s)');
  }
  function downloadXlsx(){ downloadXlsxRows(visibleRows(), 'visible'); }
  function downloadSelectionXlsx(){
    var sel=selectedRows();
    if(!sel.length){ announce('Seleção vazia — selecione ao menos 1 teste'); return; }
    downloadXlsxRows(sel, 'selection');
  }
  var xlsxBtn=document.getElementById('download-xlsx');
  var xlsxSelBtn=document.getElementById('download-selection-xlsx');
  if(xlsxBtn) xlsxBtn.addEventListener('click',downloadXlsx);
  if(xlsxSelBtn) xlsxSelBtn.addEventListener('click',downloadSelectionXlsx);
  // Atualizar tooltip do CSV para refletir seletor de colunas
  if(dlBtn) dlBtn.title='CSV com as colunas selecionadas em 🧩 Colunas (atalho: c)';

  // ============ Busca por correlationId no relatório ============
  var cidSearch=document.getElementById('cid-search');
  var cidSearchNext=document.getElementById('cid-search-next');
  var cidStatus=document.getElementById('cid-search-status');
  var cidMatches=[]; var cidCursor=-1;
  function clearCidHighlights(){
    document.querySelectorAll('tr.test-row.cid-match').forEach(function(r){
      r.classList.remove('cid-match'); r.style.outline=''; r.style.background='';
    });
  }
  function runCidSearch(){
    if(!cidSearch) return;
    clearCidHighlights();
    var q=(cidSearch.value||'').trim().toLowerCase();
    cidMatches=[]; cidCursor=-1;
    if(!q){ if(cidStatus) cidStatus.textContent=''; return; }
    document.querySelectorAll('tr.test-row').forEach(function(r){
      var cids=(r.getAttribute('data-correlation-ids')||r.getAttribute('data-cids')||'').toLowerCase();
      var txt=cids || (r.textContent||'').toLowerCase();
      if(txt.indexOf(q)>=0){
        cidMatches.push(r);
        r.classList.add('cid-match');
        r.style.outline='2px solid #f59e0b';
        r.style.background='#fef3c7';
      }
    });
    if(cidStatus) cidStatus.textContent=cidMatches.length?(cidMatches.length+' encontrado(s)'):'nenhum';
    announce(cidMatches.length?(cidMatches.length+' correlationId(s) encontrados'):'Nenhum correlationId encontrado');
    if(cidMatches.length){ cidCursor=0; scrollToCidMatch(); }
  }
  function scrollToCidMatch(){
    if(!cidMatches.length) return;
    var r=cidMatches[cidCursor];
    if(!r) return;
    // garante visibilidade (se estava oculto por filtro)
    if(window.getComputedStyle(r).display==='none'){ r.style.display=''; }
    r.scrollIntoView({behavior:'smooth', block:'center'});
    if(cidStatus) cidStatus.textContent=(cidCursor+1)+'/'+cidMatches.length;
  }
  function nextCidMatch(){
    if(!cidMatches.length){ runCidSearch(); if(!cidMatches.length){ announce('Nenhum correlationId encontrado'); return; } }
    cidCursor=(cidCursor+1)%cidMatches.length;
    scrollToCidMatch();
    announce('correlationId '+(cidCursor+1)+' de '+cidMatches.length);
  }
  function prevCidMatch(){
    if(!cidMatches.length){ runCidSearch(); if(!cidMatches.length){ announce('Nenhum correlationId encontrado'); return; } }
    cidCursor=(cidCursor-1+cidMatches.length)%cidMatches.length;
    scrollToCidMatch();
    announce('correlationId '+(cidCursor+1)+' de '+cidMatches.length);
  }
  var cidSearchPrev=document.getElementById('cid-search-prev');
  if(cidSearch){
    cidSearch.addEventListener('input',runCidSearch);
    cidSearch.addEventListener('keydown',function(e){
      if(e.key==='Enter'){ e.preventDefault(); if(e.shiftKey) prevCidMatch(); else nextCidMatch(); }
      if(e.key==='Escape'){ cidSearch.value=''; runCidSearch(); }
    });
  }
  if(cidSearchNext) cidSearchNext.addEventListener('click',nextCidMatch);
  if(cidSearchPrev) cidSearchPrev.addEventListener('click',prevCidMatch);



  // ============ Modal de detalhes ============
  var modal=document.createElement('div');
  modal.id='detail-modal';
  modal.setAttribute('role','dialog');
  modal.setAttribute('aria-modal','true');
  modal.setAttribute('aria-labelledby','detail-title');
  modal.innerHTML='<div class="box"><button class="close" type="button" aria-label="Fechar">✕ Fechar</button><h2 id="detail-title">Detalhes do teste</h2><div id="detail-body"></div></div>';
  document.body.appendChild(modal);
  var modalBody=modal.querySelector('#detail-body');
  var modalTitle=modal.querySelector('#detail-title');
  var lastFocused=null;
  function focusableIn(container){
    return Array.prototype.slice.call(container.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'));
  }
  function closeModal(){
    modal.removeAttribute('open');
    if(lastFocused && typeof lastFocused.focus==='function') lastFocused.focus();
  }
  modal.addEventListener('click',function(e){ if(e.target===modal) closeModal(); });
  modal.querySelector('.close').addEventListener('click',closeModal);
  modal.addEventListener('keydown',function(e){
    if(!modal.hasAttribute('open')) return;
    if(e.key==='Escape'){ e.preventDefault(); closeModal(); return; }
    if(e.key==='Tab'){
      var f=focusableIn(modal); if(!f.length) return;
      var first=f[0], last=f[f.length-1];
      if(e.shiftKey && document.activeElement===first){ e.preventDefault(); last.focus(); }
      else if(!e.shiftKey && document.activeElement===last){ e.preventDefault(); first.focus(); }
    }
  });
  function fmtDelta(o){
    if(o.durationDeltaMs==null) return 'sem baseline';
    var sign=o.durationDeltaMs>0?'+':'';
    var pct=o.durationDeltaPct==null?'':(' ('+(o.durationDeltaPct>0?'+':'')+o.durationDeltaPct+'%)');
    return sign+o.durationDeltaMs+'ms'+pct;
  }
  function renderLinks(list, color){
    return list.map(function(u){ return '<li class="mdl-link" data-url="'+xmlEscape(u)+'"><a href="'+xmlEscape(u)+'" style="color:'+color+';">'+xmlEscape(u)+'</a></li>'; }).join('');
  }
  function applyModalLinkFilter(){
    var q=(modal.querySelector('#mdl-search')?modal.querySelector('#mdl-search').value:'').trim().toLowerCase();
    var shown=0, total=0;
    modal.querySelectorAll('.mdl-link').forEach(function(li){
      total++;
      var hay=(li.getAttribute('data-url')||'').toLowerCase();
      var pass=!q || hay.indexOf(q)>=0;
      li.style.display=pass?'':'none';
      if(pass) shown++;
    });
    var st=modal.querySelector('#mdl-search-status');
    if(st){ st.textContent=q?('Mostrando '+shown+' de '+total+' links'):(total+' link(s)'); }
  }
  function openDetail(row){
    var o=rowToObj(row);
    modalTitle.textContent=o.title||o.testId||'Detalhes';
    var traceLis=o.traces.length?renderLinks(o.traces,'#7c3aed'):'';
    var videoLis=o.videos.length?renderLinks(o.videos,'#0891b2'):'';
    var cids=o.correlationIds.join(', ')||'—';
    var errRow=row.nextElementSibling;
    var errTxt=(errRow && errRow.classList.contains('test-row-error'))?(errRow.querySelector('pre')?errRow.querySelector('pre').textContent:''):'';
    modalBody.innerHTML=
      '<div style="margin:0 0 10px 0;display:flex;gap:8px;align-items:center;flex-wrap:wrap;">'+
        '<label style="font-size:12px;color:#374151;">Filtrar traces/videos <input type="search" id="mdl-search" placeholder="filtrar por URL, cid…" style="padding:2px 6px;font-size:12px;width:220px;" aria-label="Filtrar traces e videos"></label>'+
        '<span id="mdl-search-status" role="status" aria-live="polite" style="font-size:11px;color:#6b7280;"></span>'+
      '</div>'+
      '<dl>'+
      '<dt>Arquivo</dt><dd>'+xmlEscape(o.file)+'</dd>'+
      '<dt>Status</dt><dd>'+xmlEscape(o.status)+(o.newFailure?' · 🆕 nova falha':'')+(o.regression?' · ↑ regressão':'')+'</dd>'+
      '<dt>Kind</dt><dd>'+xmlEscape(o.kind)+'</dd>'+
      '<dt>Duração</dt><dd>'+o.durationMs+'ms'+(o.prevDurationMs!=null?(' (antes '+o.prevDurationMs+'ms)'):'')+'</dd>'+
      '<dt>Δ vs baseline</dt><dd>'+fmtDelta(o)+'</dd>'+
      '<dt>correlationId</dt><dd>'+xmlEscape(cids)+'</dd>'+
      '<dt>Traces</dt><dd>'+(traceLis?('<ul style="margin:0;padding-left:18px;">'+traceLis+'</ul>'):'—')+'</dd>'+
      '<dt>Videos</dt><dd>'+(videoLis?('<ul style="margin:0;padding-left:18px;">'+videoLis+'</ul>'):'—')+'</dd>'+
      '<dt>testId</dt><dd style="font-size:11px;color:#6b7280;">'+xmlEscape(o.testId)+'</dd>'+
    '</dl>'+(errTxt?'<h3 style="font-size:13px;margin-top:12px;">Erro</h3><pre style="background:#fef2f2;color:#991b1b;padding:10px;border-radius:6px;font-size:11px;white-space:pre-wrap;max-height:260px;overflow:auto;">'+errTxt.replace(/[&<>]/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;'}[c];})+'</pre>':'');
    var mdlSearch=modal.querySelector('#mdl-search');
    if(mdlSearch){ mdlSearch.addEventListener('input',applyModalLinkFilter); }
    applyModalLinkFilter();
    lastFocused=document.activeElement;
    modal.setAttribute('open','');
    var closeBtn=modal.querySelector('.close'); if(closeBtn) closeBtn.focus();
  }
  document.addEventListener('click',function(e){
    var tgt=e.target;
    if(tgt.closest && (tgt.closest('a')||tgt.closest('button')||tgt.closest('input')||tgt.closest('label')||tgt.closest('#detail-modal'))) return;
    var row=tgt.closest && tgt.closest('tr.test-row');
    if(row) openDetail(row);
  });

  // ============ Snapshot HTML estático ============
  snapshotBtn.addEventListener('click',function(){
    // Aplicar filtros ao DOM e limpar linhas ocultas para snapshot
    var clone=document.documentElement.cloneNode(true);
    // remover scripts (torna estático) e o modal
    Array.prototype.forEach.call(clone.querySelectorAll('script'),function(s){s.remove();});
    var m=clone.querySelector('#detail-modal'); if(m) m.remove();
    // marcar contexto: banner de snapshot
    var banner=clone.ownerDocument.createElement('div');
    banner.innerHTML='<div style="background:#fdf4ff;border:1px solid #f5d0fe;color:#86198f;padding:8px 12px;border-radius:6px;margin:12px 0;font-size:12px;">📎 Snapshot estático gerado em '+new Date().toISOString()+' — filtros e ordenação atuais preservados. Interatividade desativada.</div>';
    var bodyEl=clone.querySelector('body');
    if(bodyEl) bodyEl.insertBefore(banner.firstChild, bodyEl.firstChild);
    // Remover linhas ocultas para snapshot mais leve
    Array.prototype.forEach.call(clone.querySelectorAll('tr.test-row, tr.test-row-error, tr.index-row'),function(r){
      var orig=document.getElementById(r.id) || r;
      // Encontrar linha correspondente por testId
      var tid=r.getAttribute('data-test-id');
      var live=tid?document.querySelector('tr.test-row[data-test-id="'+tid.replace(/"/g,'\\\\"')+'"]'):null;
      if(live && window.getComputedStyle(live).display==='none' && r.classList.contains('test-row')) r.remove();
    });
    // Desabilitar controles no snapshot
    Array.prototype.forEach.call(clone.querySelectorAll('input,select,button'),function(el){
      if(el.closest('.filter-bar')||el.closest('table')) el.setAttribute('disabled','disabled');
    });
    var html='<!doctype html>'+clone.outerHTML;
    var blob=new Blob([html],{type:'text/html;charset=utf-8'});
    triggerDownload(blob,'e2e-snapshot-'+new Date().toISOString().replace(/[:.]/g,'-')+'.html');
    shareFb.textContent='Snapshot HTML gerado'; setTimeout(function(){shareFb.textContent='';},2500);
  });

  ensureSelectionColumn();
  restoreSelectionFromUrl();
  updateSelection();

  refreshPresetSelect();
  // Carregar preset via #preset=<nome>
  if(location.hash.indexOf('#preset=')===0){
    var pname=decodeURIComponent(location.hash.slice(8));
    var p=readPresets().find(function(x){return x.name===pname;});
    if(p){ presetSel.value=pname; applyQuery(p.query||''); presetShare.disabled=false; presetDelete.disabled=false; }
  }
  apply();
})();
</script>
${trendBlock}
${diffBlock}
${byKindBlock}
${indexBlock}
${failedBlock}
<table><thead><tr><th>Status</th><th>Teste</th><th>Duração</th><th>correlationId</th><th>Downloads</th><th>Diagnóstico</th></tr></thead>
<tbody>${rowsHtml || `<tr><td colspan="6" style="padding:16px;color:#6b7280;">Sem testes.</td></tr>`}</tbody></table>
</body></html>`;
writeFileSync(resolve(outDir, "e2e-aggregated.html"), html);

console.log(
  JSON.stringify({
    ok: true,
    outDir,
    totals,
    failures: failuresSummary.length,
    diff: diff
      ? {
          failuresDelta: diff.failuresDelta,
          regressions: diff.regressions.length,
          newFailures: diff.newFailures.length,
          fixed: diff.fixed.length,
        }
      : null,
    files: [
      "e2e-aggregated.json",
      "e2e-aggregated.failures.json",
      "e2e-aggregated.html",
      "summary.json",
      "summary.md",
      "annotations.txt",
    ],
  }),
);
