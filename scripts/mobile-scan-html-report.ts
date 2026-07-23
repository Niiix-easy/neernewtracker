/**
 * Agrega falhas da varredura mobile Playwright em um único HTML
 * autocontido (screenshots embutidas em base64) e um JSON companion.
 *
 * Uso:
 *   bun run scripts/mobile-scan-html-report.ts
 *
 * Lê `test-results/` procurando anexos `mobile-fail*.png` e
 * `mobile-fail*.json` produzidos por `e2e/mobile-viewport-scan.spec.ts`.
 * Também lê `mobile-scan-summary.json` quando presente.
 *
 * Saída:
 *   playwright-report/mobile-scan-report.html
 *   playwright-report/mobile-scan-report.json
 */
import { readdir, readFile, mkdir, writeFile, stat } from "node:fs/promises";
import { join, relative } from "node:path";

const ROOT = process.cwd();
const RESULTS_DIR = join(ROOT, "test-results");
const OUT_DIR = join(ROOT, "playwright-report");

type Failure = {
  route: string;
  scrollWidth?: number;
  innerWidth?: number;
  offenders?: Array<{ tag: string; text: string; rect: { x: number; y: number; w: number; h: number } }>;
  screenshot?: string; // base64 data URL
  sourceFile: string;
};

async function walk(dir: string): Promise<string[]> {
  let out: string[] = [];
  try {
    const entries = await readdir(dir);
    for (const name of entries) {
      const full = join(dir, name);
      const st = await stat(full).catch(() => null);
      if (!st) continue;
      if (st.isDirectory()) out = out.concat(await walk(full));
      else out.push(full);
    }
  } catch {
    /* ignore */
  }
  return out;
}

async function main() {
  await mkdir(OUT_DIR, { recursive: true });
  const files = await walk(RESULTS_DIR);
  const jsonFiles = files.filter((f) => /mobile-fail.*\.json$/.test(f));
  const pngFiles = files.filter((f) => /mobile-fail.*\.png$/.test(f));

  const failures: Failure[] = [];
  for (const jf of jsonFiles) {
    try {
      const raw = JSON.parse(await readFile(jf, "utf8"));
      const routeSlug = jf.replace(/.*mobile-fail/, "mobile-fail").replace(/\.json$/, "");
      const png = pngFiles.find((p) => p.includes(routeSlug.replace(/\.json$/, "")));
      let screenshot: string | undefined;
      if (png) {
        const bin = await readFile(png);
        screenshot = `data:image/png;base64,${bin.toString("base64")}`;
      }
      failures.push({ ...raw, screenshot, sourceFile: relative(ROOT, jf) });
    } catch (err) {
      console.warn(`skip ${jf}:`, err);
    }
  }

  // Tenta ler summary consolidado.
  const summaryFile = files.find((f) => f.endsWith("mobile-scan-summary.json"));
  let summary: unknown = null;
  if (summaryFile) {
    try {
      summary = JSON.parse(await readFile(summaryFile, "utf8"));
    } catch {
      /* ignore */
    }
  }

  const jsonOut = { generatedAt: new Date().toISOString(), totalFailures: failures.length, failures, summary };
  await writeFile(join(OUT_DIR, "mobile-scan-report.json"), JSON.stringify(jsonOut, null, 2), "utf8");

  const html = renderHtml(jsonOut);
  await writeFile(join(OUT_DIR, "mobile-scan-report.html"), html, "utf8");

  console.log(`Mobile scan report: ${failures.length} falhas → ${join(OUT_DIR, "mobile-scan-report.html")}`);
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
}

function renderHtml(data: { generatedAt: string; totalFailures: number; failures: Failure[]; summary: unknown }) {
  const tableRows = data.failures
    .map((f, idx) => {
      const anchor = `fail-${idx}`;
      const offCount = f.offenders?.length ?? 0;
      return `
        <tr data-route="${esc(f.route)}" data-viewport="${f.innerWidth ?? 0}" data-offenders="${offCount}">
          <td><a href="#${anchor}">${esc(f.route)}</a></td>
          <td class="num">${f.innerWidth ?? "?"}</td>
          <td class="num">${f.scrollWidth ?? "?"}</td>
          <td class="num">${offCount}</td>
          <td>${f.screenshot ? `<a href="#${anchor}">ver</a>` : `<span class="muted">—</span>`}</td>
        </tr>`;
    })
    .join("");

  const cards = data.failures
    .map((f, idx) => {
      const off = (f.offenders ?? [])
        .map(
          (o) =>
            `<li><code>${esc(o.tag)}</code> — ${esc(o.text || "(sem texto)")} <span class="muted">[${o.rect.x},${o.rect.y} · ${o.rect.w}×${o.rect.h}]</span></li>`,
        )
        .join("");
      const img = f.screenshot
        ? `<a href="${f.screenshot}" target="_blank" rel="noopener"><img loading="lazy" src="${f.screenshot}" alt="Screenshot ${esc(f.route)}" /></a>`
        : `<div class="muted">sem screenshot</div>`;
      return `
        <section class="card" id="fail-${idx}">
          <header>
            <h2>${esc(f.route)}</h2>
            <div class="meta">viewport ${f.innerWidth ?? "?"}px · scrollWidth ${f.scrollWidth ?? "?"}px · ${f.offenders?.length ?? 0} offenders</div>
          </header>
          <div class="grid">
            <div class="shot">${img}</div>
            <div class="details">
              <h3>Elementos que estouram</h3>
              <ul>${off || "<li class='muted'>—</li>"}</ul>
              <p class="muted">origem: <a href="${esc(f.sourceFile)}">${esc(f.sourceFile)}</a></p>
            </div>
          </div>
        </section>`;
    })
    .join("\n");

  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8" />
<title>Relatório de varredura mobile — NerTracker</title>
<meta name="viewport" content="width=device-width,initial-scale=1" />
<style>
  :root { color-scheme: light dark; }
  body { font: 14px/1.5 system-ui, sans-serif; margin: 0; padding: 24px; background: #0f172a; color: #e2e8f0; }
  h1 { margin-top: 0; }
  .summary { padding: 12px 16px; background: #1e293b; border-radius: 8px; margin-bottom: 24px; }
  .card { background: #1e293b; border: 1px solid #334155; border-radius: 8px; padding: 16px; margin-bottom: 16px; scroll-margin-top: 16px; }
  .card header { border-bottom: 1px solid #334155; padding-bottom: 8px; margin-bottom: 12px; }
  .card h2 { margin: 0; font-size: 16px; font-family: monospace; color: #f87171; }
  .meta { font-size: 12px; color: #94a3b8; margin-top: 4px; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
  @media (max-width: 900px) { .grid { grid-template-columns: 1fr; } }
  .shot img { width: 100%; max-width: 375px; border: 1px solid #334155; border-radius: 4px; cursor: zoom-in; }
  .details ul { padding-left: 20px; font-family: monospace; font-size: 12px; }
  .muted { color: #64748b; font-size: 12px; }
  .actions { margin: 16px 0; display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
  button { background: #3b82f6; color: white; border: 0; padding: 8px 14px; border-radius: 6px; cursor: pointer; font: inherit; }
  button:hover { background: #2563eb; }
  code { background: rgba(148,163,184,0.15); padding: 1px 4px; border-radius: 3px; }
  input[type="search"], select { background: #0f172a; color: #e2e8f0; border: 1px solid #334155; padding: 6px 10px; border-radius: 6px; font: inherit; }
  table.index { width: 100%; border-collapse: collapse; background: #1e293b; border-radius: 8px; overflow: hidden; margin-bottom: 24px; }
  table.index th, table.index td { padding: 8px 12px; border-bottom: 1px solid #334155; text-align: left; font-size: 13px; }
  table.index th { background: #0f172a; cursor: pointer; user-select: none; position: sticky; top: 0; }
  table.index th:hover { color: #60a5fa; }
  table.index th[data-sort="asc"]::after { content: " ▲"; }
  table.index th[data-sort="desc"]::after { content: " ▼"; }
  table.index td.num { text-align: right; font-variant-numeric: tabular-nums; }
  table.index a { color: #60a5fa; }
  table.index tr.hidden { display: none; }
</style>
</head>
<body>
  <h1>Varredura mobile — ${data.totalFailures} rota(s) com problema</h1>
  <div class="summary">
    <div>Gerado em <strong>${esc(data.generatedAt)}</strong></div>
    <div class="muted">Índice ordenável e filtrável. Clique nas colunas para ordenar; use a busca ou o seletor de viewport para restringir.</div>
  </div>
  <div class="actions">
    <input type="search" id="q" placeholder="Filtrar rota…" aria-label="Filtrar rota" />
    <select id="vp" aria-label="Filtrar viewport"><option value="">Todos viewports</option></select>
    <button onclick="downloadSelf()">Baixar HTML</button>
    <button onclick="downloadJson()">Baixar JSON (completo)</button>
    <button onclick="exportFilteredCsv()">Exportar CSV (filtrado)</button>
    <button onclick="exportFilteredJson()">Exportar JSON (filtrado)</button>
    <button onclick="exportFilteredZip()" data-testid="mobile-report-zip">Exportar ZIP (filtrado, com screenshots)</button>
    <span class="muted" id="count"></span>
  </div>

  ${data.totalFailures === 0 ? '<p class="muted">Nenhuma falha detectada 🎉</p>' : `
  <table class="index" id="index" aria-label="Índice de falhas">
    <thead>
      <tr>
        <th data-key="route">Rota</th>
        <th data-key="viewport" class="num">Viewport</th>
        <th data-key="scroll" class="num">scrollWidth</th>
        <th data-key="offenders" class="num">Offenders</th>
        <th>Screenshot</th>
      </tr>
    </thead>
    <tbody>${tableRows}</tbody>
  </table>
  ${cards}`}
<script id="report-json" type="application/json">${esc(JSON.stringify(data))}</script>
<script src="https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js"></script>
<script>
  function downloadSelf() {
    const blob = new Blob([document.documentElement.outerHTML], { type: 'text/html' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = 'mobile-scan-report.html'; a.click();
    URL.revokeObjectURL(url);
  }
  function downloadJson() {
    const data = document.getElementById('report-json').textContent;
    const blob = new Blob([data], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = 'mobile-scan-report.json'; a.click();
    URL.revokeObjectURL(url);
  }
  function visibleFailures() {
    const raw = JSON.parse(document.getElementById('report-json').textContent);
    const rows = Array.from(document.querySelectorAll('#index tbody tr'));
    const keep = new Set(rows.filter(r => !r.classList.contains('hidden')).map(r => r.dataset.route + '|' + r.dataset.viewport));
    return raw.failures.filter(f => keep.has(f.route + '|' + (f.innerWidth ?? 0)));
  }
  function csvEscape(v) {
    if (v == null) return '';
    const s = String(v);
    return /[",\n;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function exportFilteredCsv() {
    const list = visibleFailures();
    const header = ['route','viewport','scrollWidth','offenders','screenshotEmbedded','sourceFile','firstOffenderTag','firstOffenderText'];
    const lines = [header.join(',')];
    for (const f of list) {
      const first = (f.offenders || [])[0] || {};
      lines.push([
        f.route, f.innerWidth ?? '', f.scrollWidth ?? '', (f.offenders || []).length,
        f.screenshot ? 'yes' : 'no', f.sourceFile || '', first.tag || '', first.text || ''
      ].map(csvEscape).join(','));
    }
    const blob = new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = 'mobile-scan-filtered.csv'; a.click();
    URL.revokeObjectURL(url);
  }
  function exportFilteredJson() {
    const list = visibleFailures().map(f => ({
      route: f.route, viewport: f.innerWidth, scrollWidth: f.scrollWidth,
      offenders: f.offenders, screenshot: f.screenshot, sourceFile: f.sourceFile,
    }));
    const blob = new Blob([JSON.stringify({ generatedAt: new Date().toISOString(), total: list.length, failures: list }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = 'mobile-scan-filtered.json'; a.click();
    URL.revokeObjectURL(url);
  }
  function slugify(s) { return String(s || 'unknown').replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '') || 'root'; }
  function dataUrlToUint8(u) {
    const base64 = String(u).split(',')[1] || '';
    const bin = atob(base64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return arr;
  }
  async function exportFilteredZip() {
    if (typeof JSZip === 'undefined') { alert('Falha ao carregar JSZip (offline?)'); return; }
    const list = visibleFailures();
    if (!list.length) { alert('Nada para exportar.'); return; }
    const zip = new JSZip();
    // CSV/JSON no root
    const csvHeader = ['route','viewport','scrollWidth','offenders','screenshotEmbedded','sourceFile','firstOffenderTag','firstOffenderText'];
    const csvLines = [csvHeader.join(',')];
    for (const f of list) {
      const first = (f.offenders || [])[0] || {};
      csvLines.push([f.route, f.innerWidth ?? '', f.scrollWidth ?? '', (f.offenders||[]).length,
        f.screenshot ? 'yes' : 'no', f.sourceFile || '', first.tag || '', first.text || ''].map(csvEscape).join(','));
    }
    zip.file('mobile-scan-filtered.csv', '\ufeff' + csvLines.join('\n'));
    zip.file('mobile-scan-filtered.json', JSON.stringify({
      generatedAt: new Date().toISOString(), total: list.length,
      failures: list.map(f => ({ route: f.route, viewport: f.innerWidth, scrollWidth: f.scrollWidth,
        offenders: f.offenders, sourceFile: f.sourceFile,
        screenshotFile: f.screenshot ? ('routes/' + slugify(f.route) + '/' + (f.innerWidth||0) + 'px/screenshot.png') : null })),
    }, null, 2));
    // Estrutura de pastas: routes/<route>/<viewport>/{screenshot.png, offenders.json}
    for (const f of list) {
      const dir = 'routes/' + slugify(f.route) + '/' + (f.innerWidth || 0) + 'px';
      zip.file(dir + '/offenders.json', JSON.stringify({
        route: f.route, viewport: f.innerWidth, scrollWidth: f.scrollWidth,
        offenders: f.offenders ?? [], sourceFile: f.sourceFile,
      }, null, 2));
      if (f.screenshot) {
        try { zip.file(dir + '/screenshot.png', dataUrlToUint8(f.screenshot)); }
        catch (e) { console.warn('screenshot decode failed for', f.route, e); }
      }
    }
    zip.file('README.txt', [
      'Relatório de varredura mobile — NerTracker',
      'Gerado em: ' + new Date().toISOString(),
      'Total de falhas: ' + list.length,
      '',
      'Estrutura:',
      '  mobile-scan-filtered.csv   — resumo tabular',
      '  mobile-scan-filtered.json  — dados completos + caminho da screenshot',
      '  routes/<rota>/<viewport>/screenshot.png',
      '  routes/<rota>/<viewport>/offenders.json',
    ].join('\n'));
    const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = 'mobile-scan-filtered.zip'; a.click();
    URL.revokeObjectURL(url);
  }

  (function initIndex(){
    const table = document.getElementById('index');
    if (!table) return;
    const tbody = table.querySelector('tbody');
    const rows = Array.from(tbody.querySelectorAll('tr'));
    const q = document.getElementById('q');
    const vp = document.getElementById('vp');
    const count = document.getElementById('count');
    const viewports = Array.from(new Set(rows.map(r => r.dataset.viewport))).filter(v => v && v !== '0').sort((a,b)=>+a-+b);
    for (const v of viewports) {
      const o = document.createElement('option'); o.value = v; o.textContent = v + 'px'; vp.appendChild(o);
    }
    function applyFilter() {
      const term = (q.value||'').toLowerCase();
      const vv = vp.value;
      let visible = 0;
      for (const r of rows) {
        const match = (!term || r.dataset.route.toLowerCase().includes(term)) && (!vv || r.dataset.viewport === vv);
        r.classList.toggle('hidden', !match);
        if (match) visible++;
      }
      count.textContent = visible + ' de ' + rows.length + ' rotas';
    }
    q.addEventListener('input', applyFilter);
    vp.addEventListener('change', applyFilter);
    applyFilter();
    const ths = table.querySelectorAll('th[data-key]');
    ths.forEach(th => th.addEventListener('click', () => {
      const key = th.dataset.key;
      const next = th.dataset.sort === 'asc' ? 'desc' : 'asc';
      ths.forEach(t => t.removeAttribute('data-sort'));
      th.dataset.sort = next;
      const dir = next === 'asc' ? 1 : -1;
      const sorted = rows.slice().sort((a,b) => {
        const av = a.dataset[key] ?? '';
        const bv = b.dataset[key] ?? '';
        const an = parseFloat(av), bn = parseFloat(bv);
        if (!isNaN(an) && !isNaN(bn)) return (an-bn)*dir;
        return String(av).localeCompare(String(bv))*dir;
      });
      sorted.forEach(r => tbody.appendChild(r));
    }));
  })();
</script>
</body>
</html>`;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
