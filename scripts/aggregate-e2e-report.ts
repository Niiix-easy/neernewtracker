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

const [, , inputPath, outDirArg] = process.argv;
if (!inputPath) {
  console.error("uso: bun scripts/aggregate-e2e-report.ts <playwright.json> [outDir]");
  process.exit(2);
}
const outDir = resolve(outDirArg ?? "e2e-aggregated-out");
mkdirSync(outDir, { recursive: true });

const report = JSON.parse(readFileSync(inputPath, "utf8")) as Report;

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

const totals = {
  total: rows.length,
  passed: rows.filter((r) => r.status === "passed").length,
  failed: rows.filter((r) => r.status === "failed" || r.status === "timedOut").length,
  skipped: rows.filter((r) => r.status === "skipped").length,
  totalDurationMs: rows.reduce((a, r) => a + r.durationMs, 0),
  withCorrelationId: rows.filter((r) => r.correlationIds.length > 0).length,
  withDownloads: rows.filter((r) => r.downloads.length > 0).length,
};

const json = { generatedAt: new Date().toISOString(), totals, tests: rows };
writeFileSync(resolve(outDir, "e2e-aggregated.json"), JSON.stringify(json, null, 2));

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

const rowsHtml = rows
  .map((r) => {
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
    return `<tr style="border-top:1px solid #e5e7eb;">
      <td style="padding:8px;vertical-align:top;">${badge(r.status)}</td>
      <td style="padding:8px;font-family:ui-monospace,monospace;font-size:12px;">${esc(basename(r.file))}<br><span style="color:#6b7280;">${esc(r.title)}</span></td>
      <td style="padding:8px;color:#6b7280;font-size:12px;">${r.durationMs}ms${r.retries ? ` · retries ${r.retries}` : ""}</td>
      <td style="padding:8px;">${cids}</td>
      <td style="padding:8px;">${dls}</td>
    </tr>${r.error ? `<tr><td colspan="5" style="padding:0 8px 8px 40px;"><pre style="background:#fef2f2;color:#991b1b;padding:10px;border-radius:6px;font-size:11px;white-space:pre-wrap;margin:0;">${esc(r.error)}</pre></td></tr>` : ""}`;
  })
  .join("");

const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">
<title>Relatório agregado — E2E</title>
<style>body{font-family:system-ui,sans-serif;max-width:1200px;margin:24px auto;padding:0 16px;color:#111827}
.metric{display:inline-block;margin-right:24px;font-size:14px}.metric b{font-size:20px;display:block}
table{width:100%;border-collapse:collapse;font-size:13px;background:#fff;border:1px solid #e5e7eb;border-radius:8px;overflow:hidden}
th{text-align:left;padding:10px 8px;background:#f9fafb;font-size:12px;color:#374151;border-bottom:1px solid #e5e7eb}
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
<table><thead><tr><th>Status</th><th>Teste</th><th>Duração</th><th>correlationId</th><th>Downloads</th></tr></thead>
<tbody>${rowsHtml || `<tr><td colspan="5" style="padding:16px;color:#6b7280;">Sem testes.</td></tr>`}</tbody></table>
</body></html>`;
writeFileSync(resolve(outDir, "e2e-aggregated.html"), html);

console.log(
  JSON.stringify({
    ok: true,
    outDir,
    totals,
    files: ["e2e-aggregated.json", "e2e-aggregated.html"],
  }),
);
