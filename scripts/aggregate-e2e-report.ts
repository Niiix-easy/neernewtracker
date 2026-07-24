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
  mdLines.push(``);
  mdLines.push(`### 🐢 Top regressões de \`durationMs\``);
  mdLines.push(``);
  mdLines.push(`| Teste | Antes | Agora | Δ ms | Δ % |`);
  mdLines.push(`| --- | ---: | ---: | ---: | ---: |`);
  for (const r of topRegressions) {
    mdLines.push(
      `| \`${r.testId}\` | ${r.prevDurationMs}ms | ${r.durationMs}ms | +${r.durationDeltaMs} | +${r.durationDeltaPct}% |`,
    );
  }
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
  attrs.push(`data-test-id="${esc(testIdOf(r))}"`);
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
    return `<tr data-status="${esc(r.status)}"${regFlag(r)} class="index-row" style="border-top:1px solid #e5e7eb;">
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
<div class="filter-bar" role="group" aria-label="Filtros do relatório">
  <label><input type="checkbox" id="only-failed"> Mostrar apenas falhas</label>
  <label><input type="checkbox" id="only-regressions"> Apenas regressões (Δ≥${REGRESSION_MIN_MS}ms e Δ≥${REGRESSION_MIN_PCT}%)</label>
  <label><input type="checkbox" id="collapse-passed" checked> Colapsar passed (esconder linhas de erro vazias)</label>
  <button type="button" id="share-link" style="background:#eef2ff;border:1px solid #c7d2fe;color:#3730a3;padding:6px 10px;border-radius:6px;cursor:pointer;font-size:12px;">🔗 Copiar link filtrado</button>
  <span id="filter-counter" style="color:#6b7280;font-size:12px;" aria-live="polite"></span>
  <span id="share-feedback" style="color:#059669;font-size:12px;" aria-live="polite"></span>
</div>
<script>
(function(){
  var body=document.body;
  var onlyFailed=document.getElementById('only-failed');
  var onlyReg=document.getElementById('only-regressions');
  var collapse=document.getElementById('collapse-passed');
  var counter=document.getElementById('filter-counter');
  var share=document.getElementById('share-link');
  var shareFb=document.getElementById('share-feedback');
  var params=new URLSearchParams(location.search);
  if(params.get('failed')==='1') onlyFailed.checked=true;
  if(params.get('regressions')==='1') onlyReg.checked=true;
  if(params.get('collapsed')==='0') collapse.checked=false;
  function syncUrl(){
    var p=new URLSearchParams(location.search);
    if(onlyFailed.checked) p.set('failed','1'); else p.delete('failed');
    if(onlyReg.checked) p.set('regressions','1'); else p.delete('regressions');
    if(!collapse.checked) p.set('collapsed','0'); else p.delete('collapsed');
    var qs=p.toString();
    history.replaceState(null,'', location.pathname + (qs?('?'+qs):'') + location.hash);
  }
  function apply(){
    body.classList.toggle('only-failed', !!onlyFailed.checked);
    body.classList.toggle('only-regressions', !!onlyReg.checked);
    document.querySelectorAll('tr.test-row-error[data-status="passed"], tr.test-row-error[data-status="skipped"]').forEach(function(r){
      r.style.display=collapse.checked?'none':'';
    });
    var failedCount=document.querySelectorAll('tr.test-row[data-status="failed"], tr.test-row[data-status="timedOut"]').length;
    var regCount=document.querySelectorAll('tr.test-row[data-regression="1"]').length;
    var totalCount=document.querySelectorAll('tr.test-row').length;
    var label;
    if(onlyReg.checked) label='Exibindo '+regCount+' testes com regressão';
    else if(onlyFailed.checked) label='Exibindo '+failedCount+' testes com falha';
    else label=totalCount+' testes no relatório';
    counter.textContent=label;
    syncUrl();
  }
  onlyFailed.addEventListener('change',apply);
  onlyReg.addEventListener('change',apply);
  collapse.addEventListener('change',apply);
  share.addEventListener('click',function(){
    var url=location.href;
    var done=function(){shareFb.textContent='Link copiado';setTimeout(function(){shareFb.textContent='';},2000);};
    if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(url).then(done).catch(function(){shareFb.textContent=url;});}
    else{shareFb.textContent=url;}
  });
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
