#!/usr/bin/env bun
/**
 * Agrega os diffs de um run E2E:
 *   • Varre um diretório à procura de `reason-diff-*.json` (fonte da
 *     verdade — o HTML pode ter sido regenerado sem os dados).
 *   • Gera `index.html` com uma tabela navegável para cada combo, com
 *     links para o HTML individual e para os artefatos PDF/CSV/JSON.
 *   • Gera `resumo.md` com contagem dentro/fora da tolerância, lista dos
 *     motivos divergentes e links diretos para diff HTML + checksums.
 *
 * Uso:
 *   bun scripts/aggregate-diff-index.ts --dir test-results/ [--out .]
 */
import { readdir, readFile, writeFile, stat } from "node:fs/promises";
import { join, relative, resolve, dirname, basename } from "node:path";

interface DiffRow {
  reason: string;
  pdf: number;
  csv: number;
  json: number;
  deltaPdf: number;
  deltaCsv: number;
  toleranceApplied: number;
  outsideTolerance: string[];
  withinTolerance: string[];
}

interface DiffFile {
  path: string;
  slug: string;
  hasDivergence: boolean;
  summary: string;
  generatedAt: string;
  comparisonMode: string;
  toleranceConfig: { mode: string; defaultTolerance: number; perReason: Record<string, number> };
  filtersSnapshot: Record<string, unknown>;
  divergent: DiffRow[];
  tolerated: DiffRow[];
  rows: DiffRow[];
  htmlPath?: string;
  checksumsPath?: string;
  artifactLinks?: Record<string, string | undefined>;
}

function parseArgs(argv: string[]): { dir: string; out: string } {
  const args: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) args[a.slice(2)] = argv[++i] ?? "";
  }
  if (!args.dir) {
    console.error("Uso: aggregate-diff-index.ts --dir <run-dir> [--out <dir>]");
    process.exit(2);
  }
  return { dir: resolve(args.dir), out: resolve(args.out ?? args.dir) };
}

async function walk(dir: string, depth = 4): Promise<string[]> {
  const out: string[] = [];
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const e of entries) {
    const p = join(dir, e.name);
    if (e.isDirectory() && depth > 0) out.push(...(await walk(p, depth - 1)));
    else if (e.isFile()) out.push(p);
  }
  return out;
}

async function loadDiff(path: string): Promise<DiffFile | null> {
  try {
    const raw = JSON.parse(await readFile(path, "utf8")) as Omit<DiffFile, "path" | "slug">;
    const name = basename(path);
    const slugMatch = name.match(/^reason-diff-(.+)\.json$/);
    const slug = slugMatch?.[1] ?? name;
    const siblings = await readdir(dirname(path)).catch(() => []);
    const htmlSib = siblings.find((f) => f === `reason-diff-${slug}.html`);
    const checksumsSib = siblings.find((f) => f === "checksums.md" || f === "checksums.json");
    return {
      ...raw,
      path,
      slug,
      htmlPath: htmlSib ? join(dirname(path), htmlSib) : undefined,
      checksumsPath: checksumsSib ? join(dirname(path), checksumsSib) : undefined,
    };
  } catch {
    return null;
  }
}

function esc(v: unknown): string {
  return String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderIndexHtml(diffs: DiffFile[], outDir: string): string {
  const rel = (p?: string) => (p ? relative(outDir, p) : "");
  const artifactLinks = (d: DiffFile) =>
    (["pdf", "csv", "json"] as const)
      .map((k) => {
        const p = d.artifactLinks?.[k];
        if (!p) return `<span title="ausente">${k.toUpperCase()}</span>`;
        // Muitas vezes o path já é relativo ao diretório do teste; se for
        // absoluto, converte relativo à saída.
        const href = p.startsWith("/") ? relative(outDir, p) : p;
        return `<a href="${esc(href)}">${k.toUpperCase()}</a>`;
      })
      .join(" · ");

  const rows = diffs
    .map((d) => {
      const status = d.hasDivergence
        ? `<span class="badge fail">${d.divergent.length} FORA</span>`
        : d.tolerated.length
          ? `<span class="badge warn">${d.tolerated.length} TOLERADA</span>`
          : `<span class="badge ok">OK</span>`;
      const divReasons = d.divergent.map((r) => esc(r.reason)).join(", ") || "—";
      return `<tr class="${d.hasDivergence ? "fail" : "ok"}">
        <td><strong>${esc(d.slug)}</strong><br><small>${esc(d.generatedAt)}</small></td>
        <td>${status}</td>
        <td><code>${esc(d.comparisonMode)}</code> · def=${d.toleranceConfig.defaultTolerance}</td>
        <td>${divReasons}</td>
        <td>${d.htmlPath ? `<a href="${esc(rel(d.htmlPath))}">diff.html</a>` : "—"}</td>
        <td>${d.checksumsPath ? `<a href="${esc(rel(d.checksumsPath))}">checksums</a>` : "—"}</td>
        <td>${artifactLinks(d)}</td>
      </tr>`;
    })
    .join("");

  const total = diffs.length;
  const failed = diffs.filter((d) => d.hasDivergence).length;
  const tolerated = diffs.filter((d) => !d.hasDivergence && d.tolerated.length).length;
  const ok = total - failed - tolerated;

  return `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8">
<title>Cross-format diff — index (${total} runs)</title>
<style>
  body{font:14px/1.4 system-ui,-apple-system,Segoe UI,sans-serif;margin:24px;color:#111;}
  h1{margin:0 0 8px;font-size:20px;}
  .totals span{display:inline-block;padding:6px 10px;border-radius:6px;margin-right:6px;font-weight:600;}
  .ok{background:#e6ffed;color:#046c1a;} .warn{background:#fff8e1;color:#996500;}
  .fail{background:#ffe6e6;color:#a10000;}
  table{border-collapse:collapse;width:100%;margin-top:16px;font-size:13px;}
  th,td{border:1px solid #ddd;padding:6px 8px;text-align:left;vertical-align:top;}
  th{background:#f6f8fa;} tr.fail{background:#fff1f0;}
  .badge{padding:2px 6px;border-radius:4px;font-size:12px;}
  code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;}
</style></head><body>
  <h1>Cross-format diff — index</h1>
  <p class="totals">
    <span class="ok">OK: ${ok}</span>
    <span class="warn">Tolerada: ${tolerated}</span>
    <span class="fail">Fora da tolerância: ${failed}</span>
    <span>Total: ${total}</span>
  </p>
  <table>
    <thead><tr>
      <th>Combo / Gerado em</th><th>Status</th><th>Modo</th>
      <th>Reasons divergentes</th><th>Diff HTML</th><th>Checksums</th><th>Artefatos</th>
    </tr></thead>
    <tbody>${rows || `<tr><td colspan="7"><em>nenhum reason-diff-*.json encontrado</em></td></tr>`}</tbody>
  </table>
</body></html>`;
}

function renderResumoMd(diffs: DiffFile[], outDir: string): string {
  const rel = (p?: string) => (p ? relative(outDir, p) : "");
  const total = diffs.length;
  const failed = diffs.filter((d) => d.hasDivergence).length;
  const tolerated = diffs.filter((d) => !d.hasDivergence && d.tolerated.length).length;
  const totalReasonsOut = diffs.reduce((n, d) => n + d.divergent.length, 0);
  const totalReasonsTolerated = diffs.reduce((n, d) => n + d.tolerated.length, 0);

  const lines = [
    "# Resumo — cross-format diff",
    "",
    `Gerado em ${new Date().toISOString()}.`,
    "",
    "## Totais",
    "",
    `- Combos analisados: **${total}**`,
    `- Combos OK: **${total - failed - tolerated}**`,
    `- Combos com divergências toleradas: **${tolerated}**`,
    `- Combos fora da tolerância: **${failed}**`,
    `- Motivos fora da tolerância (soma): **${totalReasonsOut}**`,
    `- Motivos tolerados (soma): **${totalReasonsTolerated}**`,
    "",
    "## Combos",
    "",
  ];
  for (const d of diffs) {
    const status = d.hasDivergence
      ? `❌ **${d.divergent.length} fora**`
      : d.tolerated.length
        ? `⚠️ ${d.tolerated.length} tolerada(s)`
        : "✅ OK";
    lines.push(`### ${d.slug} — ${status}`);
    lines.push("");
    lines.push(`- Modo: \`${d.comparisonMode}\` · default=\`${d.toleranceConfig.defaultTolerance}\``);
    if (d.htmlPath) lines.push(`- Diff HTML: [${basename(d.htmlPath)}](${rel(d.htmlPath)})`);
    if (d.checksumsPath) lines.push(`- Checksums: [${basename(d.checksumsPath)}](${rel(d.checksumsPath)})`);
    if (d.divergent.length) {
      lines.push("- Motivos divergentes:");
      for (const r of d.divergent) {
        lines.push(
          `  - \`${r.reason}\` — pdf=${r.pdf} (Δ${r.deltaPdf}), csv=${r.csv} (Δ${r.deltaCsv}), json=${r.json}, tol=${r.toleranceApplied}`,
        );
      }
    }
    lines.push("");
  }
  return lines.join("\n");
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  await stat(args.dir).catch(() => {
    console.error(`Diretório não encontrado: ${args.dir}`);
    process.exit(3);
  });

  const files = await walk(args.dir);
  const diffJsons = files.filter((f) => /reason-diff-.+\.json$/.test(basename(f)));
  const diffs: DiffFile[] = [];
  for (const p of diffJsons) {
    const d = await loadDiff(p);
    if (d) diffs.push(d);
  }
  diffs.sort((a, b) => a.slug.localeCompare(b.slug));

  const indexPath = join(args.out, "index.html");
  const resumoPath = join(args.out, "resumo.md");
  await writeFile(indexPath, renderIndexHtml(diffs, args.out));
  await writeFile(resumoPath, renderResumoMd(diffs, args.out));

  const failed = diffs.filter((d) => d.hasDivergence).length;
  console.log(`Encontrados ${diffs.length} diffs (${failed} fora da tolerância).`);
  console.log(`  ${indexPath}`);
  console.log(`  ${resumoPath}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
