#!/usr/bin/env bun
/**
 * Agrega os diffs de um run E2E:
 *   • Varre um diretório à procura de `reason-diff-*.json` (fonte da verdade).
 *   • Gera `index.html` com busca em tempo real e toggles "dentro/fora da
 *     tolerância", além de links para o HTML individual e artefatos
 *     PDF/CSV/JSON.
 *   • Gera `resumo.md` com contagem dentro/fora da tolerância, motivos
 *     divergentes e links diretos.
 *   • Gera `run-diff-summary.json` (consumo programático) com totais,
 *     razões divergentes, checksums e links por combo.
 *
 * Uso:
 *   bun scripts/aggregate-diff-index.ts --dir test-results/ [--out .] \
 *     [--fail-on-divergence] [--run-id <id>]
 *
 * Exit codes:
 *   0  sucesso (ou divergências apenas toleradas)
 *   1  erro inesperado
 *   4  --fail-on-divergence e há motivos fora da tolerância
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
  checksums?: Record<string, { md5?: string; sha256?: string }>;
  artifactLinks?: Record<string, string | undefined>;
}

interface Args {
  dir: string;
  out: string;
  failOnDivergence: boolean;
  runId?: string;
}

function parseArgs(argv: string[]): Args {
  const args: Record<string, string> = {};
  const flags = new Set<string>();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) continue;
    const key = a.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith("--")) {
      flags.add(key);
    } else {
      args[key] = next;
      i++;
    }
  }
  if (!args.dir) {
    console.error(
      "Uso: aggregate-diff-index.ts --dir <run-dir> [--out <dir>] [--fail-on-divergence] [--run-id <id>]",
    );
    process.exit(2);
  }
  return {
    dir: resolve(args.dir),
    out: resolve(args.out ?? args.dir),
    failOnDivergence: flags.has("fail-on-divergence"),
    runId: args["run-id"],
  };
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
    const checksumsSib = siblings.find((f) => f === "checksums.json");
    const checksumsMdSib = siblings.find((f) => f === "checksums.md");
    let checksums: DiffFile["checksums"] | undefined;
    if (checksumsSib) {
      try {
        checksums = JSON.parse(await readFile(join(dirname(path), checksumsSib), "utf8"));
      } catch {
        /* ignore */
      }
    }
    return {
      ...raw,
      path,
      slug,
      htmlPath: htmlSib ? join(dirname(path), htmlSib) : undefined,
      checksumsPath: checksumsSib
        ? join(dirname(path), checksumsSib)
        : checksumsMdSib
          ? join(dirname(path), checksumsMdSib)
          : undefined,
      checksums,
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

function renderIndexHtml(diffs: DiffFile[], outDir: string, runId?: string): string {
  const rel = (p?: string) => (p ? relative(outDir, p) : "");
  const artifactLinks = (d: DiffFile) =>
    (["pdf", "csv", "json"] as const)
      .map((k) => {
        const p = d.artifactLinks?.[k];
        if (!p) return `<span title="ausente">${k.toUpperCase()}</span>`;
        const href = p.startsWith("/") ? relative(outDir, p) : p;
        return `<a href="${esc(href)}">${k.toUpperCase()}</a>`;
      })
      .join(" · ");

  const rows = diffs
    .map((d) => {
      const statusClass = d.hasDivergence ? "out" : d.tolerated.length ? "within" : "ok";
      const statusLabel = d.hasDivergence
        ? `<span class="badge fail">${d.divergent.length} FORA</span>`
        : d.tolerated.length
          ? `<span class="badge warn">${d.tolerated.length} TOLERADA</span>`
          : `<span class="badge ok">OK</span>`;
      const allReasons = [...d.divergent, ...d.tolerated].map((r) => r.reason).join(" ");
      const divReasons = d.divergent.map((r) => esc(r.reason)).join(", ") || "—";
      const tolReasons = d.tolerated.map((r) => esc(r.reason)).join(", ") || "—";
      const search = `${d.slug} ${d.comparisonMode} ${allReasons}`.toLowerCase();
      return `<tr class="row status-${statusClass}"
        data-status="${statusClass}"
        data-search="${esc(search)}"
        data-divergent="${d.divergent.length}"
        data-tolerated="${d.tolerated.length}">
        <td><strong>${esc(d.slug)}</strong><br><small>${esc(d.generatedAt)}</small></td>
        <td>${statusLabel}</td>
        <td><code>${esc(d.comparisonMode)}</code> · def=${d.toleranceConfig.defaultTolerance}</td>
        <td class="reasons"><span class="lbl fail-lbl">Fora:</span> ${divReasons}<br>
            <span class="lbl warn-lbl">Toleradas:</span> ${tolReasons}</td>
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
  const title = runId
    ? `Cross-format diff — run ${esc(runId)} (${total} combos)`
    : `Cross-format diff — index (${total} combos)`;

  return `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8">
<title>${title}</title>
<style>
  body{font:14px/1.4 system-ui,-apple-system,Segoe UI,sans-serif;margin:24px;color:#111;}
  h1{margin:0 0 8px;font-size:20px;}
  .totals span{display:inline-block;padding:6px 10px;border-radius:6px;margin-right:6px;font-weight:600;}
  .ok{background:#e6ffed;color:#046c1a;} .warn{background:#fff8e1;color:#996500;}
  .fail{background:#ffe6e6;color:#a10000;}
  .toolbar{margin:16px 0;display:flex;gap:12px;flex-wrap:wrap;align-items:center;}
  .toolbar input[type=search]{padding:6px 10px;border:1px solid #ccc;border-radius:6px;min-width:280px;font-size:14px;}
  .toolbar label{display:inline-flex;gap:6px;align-items:center;cursor:pointer;user-select:none;}
  .toolbar .count{color:#555;font-size:12px;margin-left:auto;}
  table{border-collapse:collapse;width:100%;margin-top:8px;font-size:13px;}
  th,td{border:1px solid #ddd;padding:6px 8px;text-align:left;vertical-align:top;}
  th{background:#f6f8fa;} tr.status-out{background:#fff1f0;} tr.status-within{background:#fffbe6;}
  .badge{padding:2px 6px;border-radius:4px;font-size:12px;}
  code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;}
  .lbl{font-weight:600;font-size:11px;} .fail-lbl{color:#a10000;} .warn-lbl{color:#996500;}
  tr.hidden{display:none;} mark{background:#ffec99;padding:0 2px;border-radius:2px;}
</style></head><body>
  <h1>${title}</h1>
  <p class="totals">
    <span class="ok">OK: ${ok}</span>
    <span class="warn">Tolerada: ${tolerated}</span>
    <span class="fail">Fora da tolerância: ${failed}</span>
    <span>Total: ${total}</span>
  </p>

  <div class="toolbar" role="search">
    <input id="q" type="search" placeholder="Buscar por combo, modo ou motivo…" aria-label="Buscar">
    <label><input type="checkbox" id="show-out" checked> Fora da tolerância</label>
    <label><input type="checkbox" id="show-within" checked> Toleradas (dentro)</label>
    <label><input type="checkbox" id="show-ok" checked> OK (sem divergência)</label>
    <button id="clear" type="button">Limpar</button>
    <span class="count" id="count"></span>
  </div>

  <table id="grid">
    <thead><tr>
      <th>Combo / Gerado em</th><th>Status</th><th>Modo</th>
      <th>Motivos</th><th>Diff HTML</th><th>Checksums</th><th>Artefatos</th>
    </tr></thead>
    <tbody>${rows || `<tr><td colspan="7"><em>nenhum reason-diff-*.json encontrado</em></td></tr>`}</tbody>
  </table>

<script>
(function(){
  const q = document.getElementById('q');
  const cbOut = document.getElementById('show-out');
  const cbWithin = document.getElementById('show-within');
  const cbOk = document.getElementById('show-ok');
  const clearBtn = document.getElementById('clear');
  const countEl = document.getElementById('count');
  const rows = Array.from(document.querySelectorAll('tr.row'));

  function escapeReg(s){ return s.replace(/[.*+?^\${}()|[\\]\\\\]/g,'\\\\$&'); }

  function highlight(row, term){
    // remove marcações antigas
    row.querySelectorAll('mark').forEach(m => {
      const t = document.createTextNode(m.textContent || '');
      m.replaceWith(t);
    });
    if (!term) return;
    const re = new RegExp(escapeReg(term), 'ig');
    const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT, null);
    const nodes = [];
    let n; while ((n = walker.nextNode())) nodes.push(n);
    for (const node of nodes){
      const text = node.nodeValue || '';
      if (!re.test(text)) { re.lastIndex = 0; continue; }
      re.lastIndex = 0;
      const frag = document.createDocumentFragment();
      let last = 0, m;
      while ((m = re.exec(text))){
        if (m.index > last) frag.appendChild(document.createTextNode(text.slice(last, m.index)));
        const mk = document.createElement('mark');
        mk.textContent = m[0];
        frag.appendChild(mk);
        last = m.index + m[0].length;
        if (m[0].length === 0) re.lastIndex++;
      }
      if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
      node.parentNode && node.parentNode.replaceChild(frag, node);
    }
  }

  function apply(){
    const term = (q.value || '').trim().toLowerCase();
    const allow = { out: cbOut.checked, within: cbWithin.checked, ok: cbOk.checked };
    let visible = 0;
    for (const row of rows){
      const st = row.dataset.status;
      const search = row.dataset.search || '';
      const matches = !term || search.includes(term);
      const statusOk = allow[st];
      const show = matches && statusOk;
      row.classList.toggle('hidden', !show);
      if (show){ visible++; highlight(row, term); }
      else highlight(row, '');
    }
    countEl.textContent = visible + ' / ' + rows.length + ' visíveis';
    const url = new URL(window.location.href);
    if (term) url.searchParams.set('q', term); else url.searchParams.delete('q');
    url.searchParams.set('s', [allow.out?'o':'',allow.within?'w':'',allow.ok?'k':''].filter(Boolean).join(''));
    history.replaceState(null, '', url);
  }

  // restaura estado da URL
  (function restore(){
    const url = new URL(window.location.href);
    const term = url.searchParams.get('q'); if (term) q.value = term;
    const s = url.searchParams.get('s');
    if (s !== null){
      cbOut.checked = s.includes('o');
      cbWithin.checked = s.includes('w');
      cbOk.checked = s.includes('k');
    }
  })();

  q.addEventListener('input', apply);
  [cbOut, cbWithin, cbOk].forEach(cb => cb.addEventListener('change', apply));
  clearBtn.addEventListener('click', () => {
    q.value=''; cbOut.checked=true; cbWithin.checked=true; cbOk.checked=true; apply();
  });
  apply();
})();
</script>
</body></html>`;
}

function renderResumoMd(diffs: DiffFile[], outDir: string, runId?: string): string {
  const rel = (p?: string) => (p ? relative(outDir, p) : "");
  const total = diffs.length;
  const failed = diffs.filter((d) => d.hasDivergence).length;
  const tolerated = diffs.filter((d) => !d.hasDivergence && d.tolerated.length).length;
  const totalReasonsOut = diffs.reduce((n, d) => n + d.divergent.length, 0);
  const totalReasonsTolerated = diffs.reduce((n, d) => n + d.tolerated.length, 0);

  const lines = [
    "# Resumo — cross-format diff",
    "",
    runId ? `Run: \`${runId}\`  ·  Gerado em ${new Date().toISOString()}.` : `Gerado em ${new Date().toISOString()}.`,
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

function buildRunSummary(diffs: DiffFile[], outDir: string, runId?: string) {
  const rel = (p?: string) => (p ? relative(outDir, p) : undefined);
  const combos = diffs.map((d) => ({
    slug: d.slug,
    status: d.hasDivergence ? "out_of_tolerance" : d.tolerated.length ? "within_tolerance" : "ok",
    generatedAt: d.generatedAt,
    comparisonMode: d.comparisonMode,
    toleranceConfig: d.toleranceConfig,
    filtersSnapshot: d.filtersSnapshot,
    counts: {
      divergent: d.divergent.length,
      tolerated: d.tolerated.length,
      total: d.rows.length,
    },
    divergentReasons: d.divergent.map((r) => ({
      reason: r.reason,
      pdf: r.pdf,
      csv: r.csv,
      json: r.json,
      deltaPdf: r.deltaPdf,
      deltaCsv: r.deltaCsv,
      toleranceApplied: r.toleranceApplied,
    })),
    toleratedReasons: d.tolerated.map((r) => ({
      reason: r.reason,
      pdf: r.pdf,
      csv: r.csv,
      json: r.json,
      deltaPdf: r.deltaPdf,
      deltaCsv: r.deltaCsv,
      toleranceApplied: r.toleranceApplied,
    })),
    checksums: d.checksums ?? null,
    links: {
      diffJson: rel(d.path),
      diffHtml: rel(d.htmlPath),
      checksums: rel(d.checksumsPath),
      pdf: d.artifactLinks?.pdf,
      csv: d.artifactLinks?.csv,
      json: d.artifactLinks?.json,
    },
  }));

  const totals = {
    combos: diffs.length,
    ok: diffs.filter((d) => !d.hasDivergence && !d.tolerated.length).length,
    withinTolerance: diffs.filter((d) => !d.hasDivergence && d.tolerated.length).length,
    outOfTolerance: diffs.filter((d) => d.hasDivergence).length,
    reasonsOutOfTolerance: diffs.reduce((n, d) => n + d.divergent.length, 0),
    reasonsWithinTolerance: diffs.reduce((n, d) => n + d.tolerated.length, 0),
  };

  return {
    schema: "run-diff-summary/v1",
    runId: runId ?? null,
    generatedAt: new Date().toISOString(),
    totals,
    combos,
  };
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
  const runSummaryPath = join(args.out, "run-diff-summary.json");
  const summary = buildRunSummary(diffs, args.out, args.runId);
  await writeFile(indexPath, renderIndexHtml(diffs, args.out, args.runId));
  await writeFile(resumoPath, renderResumoMd(diffs, args.out, args.runId));
  await writeFile(runSummaryPath, JSON.stringify(summary, null, 2));

  const failed = summary.totals.outOfTolerance;
  console.log(
    `Encontrados ${diffs.length} diffs (${failed} fora da tolerância, ${summary.totals.withinTolerance} toleradas).`,
  );
  console.log(`  ${indexPath}`);
  console.log(`  ${resumoPath}`);
  console.log(`  ${runSummaryPath}`);

  if (args.failOnDivergence && failed > 0) {
    console.error(`::error::${failed} combo(s) fora da tolerância — falha exigida por --fail-on-divergence`);
    process.exit(4);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
