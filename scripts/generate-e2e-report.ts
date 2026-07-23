#!/usr/bin/env bun
/**
 * Consolida um resultado de `playwright test --reporter=json` em:
 *   - {outDir}/e2e-report.json  (agrupado por feature/spec, com paths dos artefatos)
 *   - {outDir}/e2e-report.html  (visual, com links para trace/screenshot/vídeo)
 *
 * Uso:
 *   bun scripts/generate-e2e-report.ts <playwright.json> [outDir]
 *
 * A "feature" é derivada do nome do spec: `admin-offline-downloads.spec.ts`
 * vira "admin / offline-downloads".
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { basename, dirname, relative, resolve } from "node:path";

type Attachment = { name: string; path?: string; contentType?: string };
type Result = { status: string; duration?: number; error?: { message?: string; stack?: string }; attachments?: Attachment[]; retry?: number };
type Test = { results: Result[]; projectName?: string };
type Spec = { title: string; file?: string; line?: number; tests: Test[] };
type Suite = { title: string; file?: string; specs?: Spec[]; suites?: Suite[] };
type Report = { config?: unknown; suites: Suite[]; stats: { startTime: string; duration: number; expected: number; skipped: number; unexpected: number; flaky: number } };

const [, , inputPath, outDirArg] = process.argv;
if (!inputPath) {
  console.error("uso: bun scripts/generate-e2e-report.ts <playwright.json> [outDir]");
  process.exit(2);
}
const outDir = resolve(outDirArg ?? "e2e-report-out");
mkdirSync(outDir, { recursive: true });

const raw = readFileSync(inputPath, "utf8");
const report = JSON.parse(raw) as Report;

function walkSpecs(suite: Suite, acc: Spec[] = []): Spec[] {
  for (const s of suite.suites ?? []) walkSpecs(s, acc);
  for (const sp of suite.specs ?? []) acc.push(sp);
  return acc;
}
const allSpecs: Spec[] = [];
for (const s of report.suites) walkSpecs(s, allSpecs);

function featureOf(file?: string): { area: string; feature: string } {
  const b = basename(file ?? "unknown").replace(/\.spec\.[tj]sx?$/, "");
  const parts = b.split("-");
  const area = parts[0] ?? "misc";
  const feature = parts.slice(1).join("-") || "root";
  return { area, feature };
}

type Row = {
  file: string; area: string; feature: string;
  title: string; status: string; duration: number;
  error?: string; attachments: Attachment[]; retries: number;
};
const rows: Row[] = [];
for (const sp of allSpecs) {
  const { area, feature } = featureOf(sp.file);
  for (const t of sp.tests) {
    const last = t.results[t.results.length - 1];
    if (!last) continue;
    rows.push({
      file: sp.file ?? "",
      area, feature,
      title: sp.title,
      status: last.status,
      duration: last.duration ?? 0,
      error: last.error?.message,
      attachments: (last.attachments ?? []).filter((a) => a.path),
      retries: t.results.length - 1,
    });
  }
}

const byFeature = new Map<string, Row[]>();
for (const r of rows) {
  const k = `${r.area} / ${r.feature}`;
  if (!byFeature.has(k)) byFeature.set(k, []);
  byFeature.get(k)!.push(r);
}

const totals = {
  total: rows.length,
  passed: rows.filter((r) => r.status === "passed").length,
  failed: rows.filter((r) => r.status === "failed" || r.status === "timedOut").length,
  skipped: rows.filter((r) => r.status === "skipped").length,
  flaky: rows.filter((r) => r.retries > 0 && r.status === "passed").length,
  durationMs: rows.reduce((a, r) => a + r.duration, 0),
};

const jsonSummary = {
  generatedAt: new Date().toISOString(),
  totals,
  features: Array.from(byFeature.entries()).map(([name, list]) => ({
    name,
    total: list.length,
    passed: list.filter((r) => r.status === "passed").length,
    failed: list.filter((r) => r.status === "failed" || r.status === "timedOut").length,
    skipped: list.filter((r) => r.status === "skipped").length,
    tests: list.map((r) => ({
      title: r.title,
      status: r.status,
      durationMs: r.duration,
      retries: r.retries,
      error: r.error ?? null,
      artifacts: r.attachments.map((a) => ({
        name: a.name,
        contentType: a.contentType,
        path: a.path,
        relPath: a.path ? relative(dirname(inputPath), a.path) : undefined,
      })),
    })),
  })),
};
writeFileSync(resolve(outDir, "e2e-report.json"), JSON.stringify(jsonSummary, null, 2));

// ---- HTML ----------------------------------------------------------------
function esc(s?: string) {
  return (s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
}
const statusBadge = (s: string) => {
  const color =
    s === "passed" ? "#059669" :
    s === "failed" || s === "timedOut" ? "#dc2626" :
    s === "skipped" ? "#6b7280" : "#d97706";
  return `<span style="background:${color};color:#fff;padding:2px 8px;border-radius:9999px;font-size:11px;font-weight:600;">${esc(s)}</span>`;
};

const featureBlocks = Array.from(byFeature.entries()).sort().map(([name, list]) => {
  const testsHtml = list.map((r) => {
    const artifacts = r.attachments.map((a) => {
      const rel = a.path ? relative(outDir, a.path) : "";
      return `<a href="${esc(rel)}" style="margin-right:8px;text-decoration:none;color:#2563eb;">📎 ${esc(a.name)}</a>`;
    }).join("");
    return `<tr style="border-top:1px solid #e5e7eb;">
      <td style="padding:8px;vertical-align:top;">${statusBadge(r.status)}</td>
      <td style="padding:8px;font-family:ui-monospace,monospace;font-size:12px;">${esc(r.title)}</td>
      <td style="padding:8px;color:#6b7280;font-size:12px;">${Math.round(r.duration)}ms${r.retries ? ` · retries: ${r.retries}` : ""}</td>
      <td style="padding:8px;">${artifacts || "<span style='color:#9ca3af;font-size:11px;'>—</span>"}</td>
    </tr>
    ${r.error ? `<tr><td colspan="4" style="padding:0 8px 8px 40px;"><pre style="background:#fef2f2;color:#991b1b;padding:10px;border-radius:6px;font-size:11px;white-space:pre-wrap;margin:0;">${esc(r.error)}</pre></td></tr>` : ""}`;
  }).join("");
  const failed = list.filter((r) => r.status === "failed" || r.status === "timedOut").length;
  return `<section style="margin:24px 0;border:1px solid #e5e7eb;border-radius:8px;overflow:hidden;">
    <header style="background:${failed ? "#fef2f2" : "#f9fafb"};padding:12px 16px;display:flex;justify-content:space-between;align-items:center;">
      <h2 style="margin:0;font-size:15px;">${esc(name)}</h2>
      <div style="font-size:12px;color:#6b7280;">${list.length} testes · ${failed} falhas</div>
    </header>
    <table style="width:100%;border-collapse:collapse;font-size:13px;">${testsHtml}</table>
  </section>`;
}).join("");

const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">
<title>Relatório E2E — Playwright</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>body{font-family:system-ui,sans-serif;max-width:1100px;margin:24px auto;padding:0 16px;color:#111827}
h1{margin:0 0 8px 0}.metric{display:inline-block;margin-right:24px;font-size:14px}.metric b{font-size:20px;display:block}
</style></head><body>
<h1>Relatório consolidado — E2E Playwright</h1>
<p style="color:#6b7280;font-size:13px;">Gerado em ${esc(jsonSummary.generatedAt)} · Duração total: ${Math.round(totals.durationMs / 1000)}s</p>
<div style="background:#f9fafb;padding:16px;border-radius:8px;margin:16px 0;">
  <span class="metric"><b style="color:#111827;">${totals.total}</b>total</span>
  <span class="metric"><b style="color:#059669;">${totals.passed}</b>passed</span>
  <span class="metric"><b style="color:#dc2626;">${totals.failed}</b>failed</span>
  <span class="metric"><b style="color:#6b7280;">${totals.skipped}</b>skipped</span>
  <span class="metric"><b style="color:#d97706;">${totals.flaky}</b>flaky</span>
</div>
${featureBlocks || "<p style='color:#6b7280'>Nenhum spec no relatório.</p>"}
</body></html>`;
writeFileSync(resolve(outDir, "e2e-report.html"), html);

console.log(JSON.stringify({
  ok: true,
  outDir,
  totals,
  files: ["e2e-report.json", "e2e-report.html"],
  hasHtmlReport: existsSync(resolve(outDir, "e2e-report.html")),
}));
