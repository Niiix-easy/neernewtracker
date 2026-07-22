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

function renderIndexHtml(
  diffs: DiffFile[],
  outDir: string,
  runId: string | undefined,
  summary: ReturnType<typeof buildRunSummary>,
  comparison: unknown | null,
): string {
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
      const reasonLink = (reason: string) =>
        `<a class="reason-link" href="diff-details.html?combo=${encodeURIComponent(d.slug)}&reason=${encodeURIComponent(reason)}">${esc(reason)}</a>`;
      const divReasons = d.divergent.map((r) => reasonLink(r.reason)).join(", ") || "—";
      const tolReasons = d.tolerated.map((r) => reasonLink(r.reason)).join(", ") || "—";
      const search = `${d.slug} ${d.comparisonMode} ${allReasons}`.toLowerCase();
      const detailsHref = `diff-details.html?combo=${encodeURIComponent(d.slug)}`;
      const firstReason = (d.divergent[0]?.reason || d.tolerated[0]?.reason || "").toLowerCase();
      return `<tr class="row status-${statusClass}"
        data-slug="${esc(d.slug)}"
        data-status="${statusClass}"
        data-search="${esc(search)}"
        data-first-reason="${esc(firstReason)}"
        data-divergent="${d.divergent.length}"
        data-tolerated="${d.tolerated.length}">
        <td><strong><a href="${esc(detailsHref)}">${esc(d.slug)}</a></strong><br><small>${esc(d.generatedAt)}</small></td>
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

  const summaryJson = JSON.stringify(summary).replace(/</g, "\\u003c");
  const comparisonJson = JSON.stringify(comparison).replace(/</g, "\\u003c");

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
  .toolbar button{padding:6px 10px;border:1px solid #ccc;border-radius:6px;background:#fff;cursor:pointer;font-size:13px;}
  .toolbar button:hover{background:#f2f2f2;}
  .toolbar button[aria-busy=true]{opacity:.6;cursor:progress;}
  .toolbar .count{color:#555;font-size:12px;margin-left:auto;}
  th.sortable{cursor:pointer;user-select:none;}
  th.sortable:hover{background:#f2f2f2;}
  th.sortable::after{content:' ⇅';color:#aaa;font-size:11px;}
  th.sortable[aria-sort=ascending]::after{content:' ▲';color:#111;}
  th.sortable[aria-sort=descending]::after{content:' ▼';color:#111;}
  .zip-overlay{position:fixed;inset:0;background:rgba(20,20,25,.55);display:none;align-items:center;justify-content:center;z-index:9999;}
  .zip-overlay.show{display:flex;}
  .zip-dialog{background:#fff;border-radius:10px;padding:20px 24px;min-width:340px;max-width:480px;box-shadow:0 12px 40px rgba(0,0,0,.25);}
  .zip-dialog h3{margin:0 0 6px;font-size:16px;}
  .zip-dialog p{margin:4px 0;color:#444;font-size:13px;}
  .zip-progress-bar{height:8px;background:#eee;border-radius:4px;overflow:hidden;margin:12px 0 6px;}
  .zip-progress-fill{height:100%;background:#2f6feb;transition:width .2s ease;width:0%;}
  .zip-steps{margin:8px 0 0;padding:0;list-style:none;font-size:12px;color:#555;max-height:120px;overflow:auto;}
  .zip-steps li{padding:2px 0;} .zip-steps li.done::before{content:'✓ ';color:#2ba24c;} .zip-steps li.active::before{content:'▸ ';color:#2f6feb;}
  table{border-collapse:collapse;width:100%;margin-top:8px;font-size:13px;}
  th,td{border:1px solid #ddd;padding:6px 8px;text-align:left;vertical-align:top;}
  th{background:#f6f8fa;} tr.status-out{background:#fff1f0;} tr.status-within{background:#fffbe6;}
  .badge{padding:2px 6px;border-radius:4px;font-size:12px;}
  code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;}
  .lbl{font-weight:600;font-size:11px;} .fail-lbl{color:#a10000;} .warn-lbl{color:#996500;}
  tr.hidden{display:none;} mark{background:#ffec99;padding:0 2px;border-radius:2px;}
  .flash{position:fixed;bottom:16px;right:16px;background:#111;color:#fff;padding:8px 14px;border-radius:6px;opacity:0;transition:opacity .2s;pointer-events:none;}
  .flash.show{opacity:.95;}
  #comparison-panel{margin:16px 0;padding:12px;border:1px solid #ddd;border-radius:6px;background:#fafbfc;display:none;}
  #comparison-panel.show{display:block;}
  #comparison-panel h2{margin:0 0 8px;font-size:16px;}
  #comparison-panel details{margin:6px 0;}
  .cat{font-weight:600;} .cat-new{color:#a10000;} .cat-res{color:#046c1a;} .cat-still{color:#996500;}
  .reason-link{color:inherit;text-decoration:underline dotted;}
  #pagination{display:flex;gap:8px;align-items:center;margin:8px 0;font-size:13px;color:#555;}
  #pagination button{padding:4px 10px;border:1px solid #ccc;border-radius:6px;background:#fff;cursor:pointer;}
  #pagination button:disabled{opacity:.4;cursor:not-allowed;}
  #pagination select{padding:4px 6px;border:1px solid #ccc;border-radius:6px;}
  #empty-state,#empty-cmp{display:none;margin:16px 0;padding:20px;border:1px dashed #bbb;border-radius:8px;background:#fafafa;color:#444;text-align:center;}
  #empty-state.show,#empty-cmp.show{display:block;}
  #empty-state h3,#empty-cmp h3{margin:0 0 6px;font-size:15px;color:#222;}
  #empty-state ul,#empty-cmp ul{display:inline-block;text-align:left;margin:8px auto 0;color:#555;}
  #chart-body svg{max-width:100%;height:auto;display:block;}
  .chart-actions{display:inline-flex;gap:6px;margin-left:8px;}
  .chart-actions button{padding:3px 8px;font-size:12px;border:1px solid #ccc;border-radius:4px;background:#fff;cursor:pointer;}
  .sr-only{position:absolute!important;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0;}
  :focus-visible{outline:2px solid #0366d6;outline-offset:2px;}
</style></head><body>
  <h1>${title}</h1>
  <p class="totals">
    <span class="ok">OK: ${ok}</span>
    <span class="warn">Tolerada: ${tolerated}</span>
    <span class="fail">Fora da tolerância: ${failed}</span>
    <span>Total: ${total}</span>
  </p>

  <nav class="toolbar" role="search" aria-label="Filtros e exportações">
    <input id="q" type="search" placeholder="Buscar por combo, modo ou motivo…" aria-label="Buscar por combo, modo ou motivo" accesskey="/">
    <label><input type="checkbox" id="show-out" checked aria-describedby="toolbar-hint"> Fora da tolerância</label>
    <label><input type="checkbox" id="show-within" checked> Toleradas (dentro)</label>
    <label><input type="checkbox" id="show-ok" checked> OK (sem divergência)</label>
    <button id="clear" type="button" aria-label="Limpar busca e filtros">Limpar</button>
    <button id="export-csv" type="button" aria-label="Exportar apenas as linhas visíveis da página atual em CSV" title="Exportar CSV da página visível">⬇︎ CSV (página)</button>
    <button id="export-csv-all" type="button" aria-label="Exportar TODOS os combos filtrados em CSV (ignorando paginação, mantendo busca, toggles e ordenação)" title="Exportar CSV de todos os combos filtrados">⬇︎ CSV (todos filtrados)</button>
    <button id="export-json-combos" type="button" aria-label="Exportar TODOS os combos filtrados em JSON (busca, toggles, ordenação, links e checksums)" title="Exportar JSON de todos os combos filtrados">⬇︎ JSON (combos)</button>
    <button id="export-cmp-csv" type="button" aria-label="Exportar comparação filtrada em CSV" title="Exportar comparação filtrada em CSV">⬇︎ CSV (comparação)</button>
    <button id="export-cmp-json" type="button" aria-label="Exportar comparação filtrada em JSON" title="Exportar comparação filtrada em JSON">⬇︎ JSON (comparação)</button>
    <button id="export-zip" type="button" aria-label="Baixar ZIP com todos os artefatos do filtro atual" title="Baixar ZIP: JSON+CSV filtrados e gráfico SVG/PNG">🗜 ZIP (tudo)</button>
    <button id="share" type="button" aria-label="Copiar URL com o estado atual (busca, filtros e página)" title="Copiar URL com o estado atual">🔗 Copiar link</button>
    <button id="share-qr" type="button" aria-label="Gerar QR code do link atual para compartilhar em dispositivos móveis" title="QR code do link atual">📱 QR</button>
    <button id="help-how" type="button" aria-label="Como funciona: schema do JSON e layout do CSV exportado" aria-haspopup="dialog" title="Como funciona (schema JSON, colunas CSV)">❓ Como funciona</button>
    <button id="toggle-cmp" type="button" aria-expanded="false" aria-controls="comparison-panel chart-panel" title="Alternar painel de comparação entre runs">↔︎ Comparação</button>
    <span class="count" id="count" role="status" aria-live="polite"></span>
    <span id="toolbar-hint" class="sr-only">Use Tab para navegar, barra (/) para focar na busca, Esc para limpar, O/I/K para alternar Fora/Toleradas/OK, S para focar cabeçalho de ordenação, H para abrir Como funciona.</span>
  </nav>

  <div id="load-errors" role="alert" style="display:none;margin:12px 0;padding:10px 12px;border:1px solid #f5c6cb;background:#fff5f5;color:#721c24;border-radius:6px;font-size:13px;"></div>

  <section id="chart-panel" aria-live="polite" style="margin:12px 0;padding:12px;border:1px solid #e0e0e0;border-radius:6px;background:#fff;display:none;">
    <h2 style="margin:0 0 8px;font-size:15px;">Distribuição de motivos (comparação)
      <span class="chart-actions">
        <button id="export-chart-svg" type="button" aria-label="Exportar gráfico como SVG" title="Exportar gráfico como SVG">SVG</button>
        <button id="export-chart-png" type="button" aria-label="Exportar gráfico como PNG" title="Exportar gráfico como PNG">PNG</button>
      </span>
    </h2>
    <div id="chart-body" style="display:flex;flex-direction:column;gap:6px;font-size:12px;"></div>
    <p id="chart-hint" style="margin:8px 0 0;color:#666;font-size:11px;">Sincronizado com os toggles Fora / Toleradas.</p>
  </section>

  <section id="comparison-panel" aria-live="polite">
    <h2>Comparação entre runs</h2>
    <div id="empty-cmp" role="status" aria-live="polite">
      <h3>Nenhuma divergência encontrada com os filtros atuais</h3>
      <p>Ajuste a busca ou os toggles <em>Fora / Toleradas / OK</em> para ampliar o escopo.</p>
      <ul>
        <li>Limpe a busca (botão <strong>Limpar</strong> ou tecla <kbd>Esc</kbd>).</li>
        <li>Habilite todos os toggles para ver newlyDivergent, resolved, stillDivergent e toleranceShift.</li>
        <li>Gere um novo <code>run-diff-comparison.json</code> com <code>bun scripts/compare-runs.ts</code>.</li>
      </ul>
    </div>
    <div id="comparison-body"></div>
  </section>

  <nav id="pagination" role="navigation" aria-label="Paginação de combos">
    <button id="pg-first" type="button" aria-label="Primeira página" title="Primeira página">«</button>
    <button id="pg-prev" type="button" aria-label="Página anterior" title="Anterior">‹</button>
    <span id="pg-info" role="status" aria-live="polite">página 1 / 1</span>
    <button id="pg-next" type="button" aria-label="Próxima página" title="Próxima">›</button>
    <button id="pg-last" type="button" aria-label="Última página" title="Última">»</button>
    <label>por página
      <select id="pg-size" aria-label="Combos por página">
        <option>25</option><option selected>50</option><option>100</option><option>250</option><option value="0">todas</option>
      </select>
    </label>
  </nav>

  <table id="grid" aria-label="Combos com resultado do diff cross-format">
    <caption class="sr-only">Lista de combos com status, motivos divergentes, checksums e links para artefatos.</caption>
    <thead><tr>
      <th scope="col" id="th-combo" class="sortable" tabindex="0" role="columnheader" aria-sort="none" title="Ordenar por combo">Combo / Gerado em</th>
      <th scope="col" id="th-status" class="sortable" tabindex="0" role="columnheader" aria-sort="none" title="Ordenar por status">Status</th>
      <th scope="col">Modo</th>
      <th scope="col" id="th-reasons" class="sortable" tabindex="0" role="columnheader" aria-sort="none" title="Ordenar pelo primeiro motivo">Motivos</th>
      <th scope="col">Diff HTML</th><th scope="col">Checksums</th><th scope="col">Artefatos</th>
    </tr></thead>
    <tbody>${rows || `<tr><td colspan="7"><em>nenhum reason-diff-*.json encontrado</em></td></tr>`}</tbody>
  </table>

  <div id="empty-state" role="status" aria-live="polite">
    <h3>Nenhum combo visível com os filtros atuais</h3>
    <p>Todas as ${diffs.length} linhas foram filtradas. Tente:</p>
    <ul>
      <li>Apagar a busca (botão <strong>Limpar</strong>).</li>
      <li>Marcar novamente os toggles <em>Fora / Toleradas / OK</em>.</li>
      <li>Compartilhar o link atual e revisar em outro contexto: <button id="empty-share" type="button">🔗 copiar link</button>.</li>
    </ul>
  </div>

  <div id="flash" class="flash" role="status"></div>
  <div id="a11y-live" class="sr-only" aria-live="polite" aria-atomic="true"></div>

  <div id="zip-overlay" class="zip-overlay" role="alertdialog" aria-modal="true" aria-labelledby="zip-title" aria-describedby="zip-desc" aria-hidden="true">
    <div class="zip-dialog">
      <h3 id="zip-title">Montando ZIP…</h3>
      <p id="zip-desc">Empacotando artefatos do filtro atual (JSON, CSVs, gráfico). Isso leva alguns segundos — não feche a página.</p>
      <div class="zip-progress-bar" role="progressbar" aria-labelledby="zip-title" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" id="zip-bar-wrap"><div class="zip-progress-fill" id="zip-bar"></div></div>
      <p id="zip-status" role="status" aria-live="polite">Iniciando…</p>
      <ol id="zip-steps" class="zip-steps" aria-label="Etapas do empacotamento"></ol>
    </div>
  </div>

  <div id="qr-overlay" class="zip-overlay" role="dialog" aria-modal="true" aria-labelledby="qr-title" aria-hidden="true">
    <div class="zip-dialog" style="text-align:center;">
      <h3 id="qr-title" style="margin:0 0 8px;">QR code do link atual</h3>
      <p style="margin:0 0 8px;font-size:12px;color:#555;">Aponte a câmera do dispositivo móvel para abrir esta visualização.</p>
      <img id="qr-img" alt="QR code do link atual" width="240" height="240" style="display:block;margin:0 auto;background:#fff;border:1px solid #e0e0e0;border-radius:6px;">
      <p id="qr-url" style="word-break:break-all;font-size:11px;color:#444;margin:8px 0;"></p>
      <div style="display:flex;gap:8px;justify-content:center;">
        <button id="qr-copy" type="button">Copiar link</button>
        <button id="qr-close" type="button" aria-label="Fechar QR code">Fechar</button>
      </div>
    </div>
  </div>

  <div id="export-overlay" class="zip-overlay" role="alertdialog" aria-modal="true" aria-labelledby="export-title" aria-describedby="export-desc" aria-hidden="true">
    <div class="zip-dialog">
      <h3 id="export-title">Gerando exportação…</h3>
      <p id="export-desc">Preparando as linhas do filtro atual. Não feche a página.</p>
      <div class="zip-progress-bar" role="progressbar" aria-labelledby="export-title" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" id="export-bar-wrap"><div class="zip-progress-fill" id="export-bar"></div></div>
      <p id="export-status" role="status" aria-live="polite">Iniciando…</p>
      <p id="export-meta" style="margin:2px 0 0;color:#666;font-size:11px;" aria-hidden="true">0% • decorrido 0s</p>
      <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:12px;">
        <button id="export-cancel" type="button" aria-label="Cancelar exportação em andamento">Cancelar</button>
      </div>
    </div>
  </div>

  <div id="help-overlay" class="zip-overlay" role="dialog" aria-modal="true" aria-labelledby="help-title" aria-hidden="true">
    <div class="zip-dialog" style="max-width:640px;text-align:left;">
      <h3 id="help-title" style="margin:0 0 8px;">Como funciona — schema JSON &amp; layout CSV</h3>
      <p style="margin:0 0 8px;font-size:12px;color:#555;">Todas as exportações respeitam a busca, os toggles (Fora/Toleradas/OK) e a ordenação atual. O JSON preserva o estado da UI em <code>state</code> para replay.</p>
      <h4 style="margin:10px 0 4px;font-size:13px;">JSON — <code>run-diff-filtered-combos/1</code></h4>
      <pre style="margin:0;padding:8px;background:#f6f8fa;border-radius:6px;font-size:11px;overflow:auto;max-height:180px;">{
  "schema": "run-diff-filtered-combos/1",
  "generatedAt": "ISO-8601",
  "runId": "string|null",
  "state": {
    "search": "string",
    "toggles": { "outOfTolerance": bool, "within": bool, "ok": bool },
    "sort": { "key": "combo|status|reasons", "dir": "asc|desc" } | null,
    "pageSize": number
  },
  "totals": { "filtered", "totalCombos", "outOfTolerance", "withinTolerance", "ok" },
  "combos": [ { "slug", "status", "comparisonMode", "toleranceConfig",
                "counts", "divergentReasons", "toleratedReasons",
                "links": {pdf,csv,json,diffHtml,checksums},
                "checksums": {pdf,csv,json:{md5,sha256}} } ]
}</pre>
      <h4 style="margin:10px 0 4px;font-size:13px;">CSV — colunas (nessa ordem)</h4>
      <p style="margin:0 0 4px;font-size:12px;"><strong>CSV (todos filtrados)</strong> — <code>cross-format-diff-todos-filtrados.csv</code>:</p>
      <pre style="margin:0;padding:8px;background:#f6f8fa;border-radius:6px;font-size:11px;overflow:auto;">slug, status, divergent_count, tolerated_count, comparisonMode, defaultTolerance,
divergent_reasons, tolerated_reasons,
pdf_md5, csv_md5, json_md5, pdf_sha256, csv_sha256, json_sha256,
link_diff_html, link_checksums, link_pdf, link_csv, link_json</pre>
      <p style="margin:8px 0 4px;font-size:12px;"><strong>CSV motivos</strong> — <code>diff-motivos-*.csv</code>:</p>
      <pre style="margin:0;padding:8px;background:#f6f8fa;border-radius:6px;font-size:11px;overflow:auto;">combo, reason, category, sort, pdf, csv, json, deltaPdf, deltaCsv, toleranceApplied,
pdf_md5, csv_md5, json_md5, pdf_sha256, csv_sha256, json_sha256,
link_pdf, link_csv, link_json, link_diff_html, link_diff_json, link_checksums</pre>
      <p style="margin:8px 0 0;font-size:11px;color:#555;">Ordenação em <code>divergent_reasons</code> / <code>tolerated_reasons</code>: separador <code>|</code>. Células iniciadas por <code>= + - @ tab</code> recebem prefixo <code>'</code> para evitar CSV injection.</p>
      <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:12px;">
        <button id="help-close" type="button" aria-label="Fechar Como funciona">Fechar</button>
      </div>
    </div>
  </div>



<script id="run-summary" type="application/json">${summaryJson}</script>
<script id="run-comparison" type="application/json">${comparisonJson}</script>
<script>
(function(){
  const q = document.getElementById('q');
  const cbOut = document.getElementById('show-out');
  const cbWithin = document.getElementById('show-within');
  const cbOk = document.getElementById('show-ok');
  const clearBtn = document.getElementById('clear');
  const exportBtn = document.getElementById('export-csv');
  const exportCmpBtn = document.getElementById('export-cmp-json');
  const exportCmpCsvBtn = document.getElementById('export-cmp-csv');
  const exportChartSvgBtn = document.getElementById('export-chart-svg');
  const exportChartPngBtn = document.getElementById('export-chart-png');
  const exportZipBtn = document.getElementById('export-zip');
  const shareBtn = document.getElementById('share');
  const shareQrBtn = document.getElementById('share-qr');
  const qrOverlay = document.getElementById('qr-overlay');
  const qrImg = document.getElementById('qr-img');
  const qrUrlEl = document.getElementById('qr-url');
  const qrCopyBtn = document.getElementById('qr-copy');
  const qrCloseBtn = document.getElementById('qr-close');
  const cmpBtn = document.getElementById('toggle-cmp');
  const cmpPanel = document.getElementById('comparison-panel');
  const cmpBody = document.getElementById('comparison-body');
  const emptyCmp = document.getElementById('empty-cmp');
  const chartPanel = document.getElementById('chart-panel');
  const chartBody = document.getElementById('chart-body');
  const countEl = document.getElementById('count');
  const flashEl = document.getElementById('flash');
  const errBox = document.getElementById('load-errors');
  const emptyState = document.getElementById('empty-state');
  const emptyShareBtn = document.getElementById('empty-share');
  const pgFirst = document.getElementById('pg-first');
  const pgPrev = document.getElementById('pg-prev');
  const pgNext = document.getElementById('pg-next');
  const pgLast = document.getElementById('pg-last');
  const pgInfo = document.getElementById('pg-info');
  const pgSize = document.getElementById('pg-size');
  const rows = Array.from(document.querySelectorAll('tr.row'));
  let currentPage = 1;
  function pageSize(){ const v = parseInt(pgSize.value,10); return isNaN(v)?50:v; }

  function safeParse(id){
    const el = document.getElementById(id);
    if (!el) return { data:null, error:'bloco '+id+' ausente no HTML.' };
    const raw = (el.textContent || '').trim();
    if (!raw || raw === 'null') return { data:null, error:null };
    try { return { data: JSON.parse(raw), error:null }; }
    catch(e){ return { data:null, error:'JSON inválido em '+id+': '+(e && e.message || e) }; }
  }
  function validateSummary(s){
    if (!s) return 'run-diff-summary.json ausente (execute bun scripts/aggregate-diff-index.ts).';
    if (typeof s !== 'object') return 'run-diff-summary.json não é um objeto.';
    if (s.schema && String(s.schema).indexOf('run-diff-summary/') !== 0) return 'Schema desconhecido: '+s.schema;
    if (!Array.isArray(s.combos)) return 'Campo "combos" ausente ou não é array em run-diff-summary.json.';
    if (!s.totals || typeof s.totals !== 'object') return 'Campo "totals" ausente em run-diff-summary.json.';
    return null;
  }
  function validateComparison(c){
    if (!c) return null;
    if (typeof c !== 'object') return 'run-diff-comparison.json não é um objeto.';
    if (!Array.isArray(c.combos)) return 'Campo "combos" ausente ou não é array em run-diff-comparison.json.';
    if (!c.totals || typeof c.totals !== 'object') return 'Campo "totals" ausente em run-diff-comparison.json.';
    return null;
  }
  const sumRes = safeParse('run-summary');
  const cmpRes = safeParse('run-comparison');
  const summary = sumRes.data;
  const comparison = cmpRes.data;
  const errs = [sumRes.error, cmpRes.error, validateSummary(summary), validateComparison(comparison)].filter(Boolean);
  if (errs.length){
    errBox.style.display='block';
    errBox.innerHTML = '<strong>Aviso:</strong> alguns dados de diagnóstico não estão disponíveis:<ul style="margin:6px 0 0 18px;">' +
      errs.map(e=>'<li>'+String(e).replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]))+'</li>').join('') +
      '</ul><small>Gere/regenere com <code>bun scripts/aggregate-diff-index.ts --dir &lt;run&gt;</code> e <code>bun scripts/compare-runs.ts</code>.</small>';
  }

  function flash(msg){ flashEl.textContent = msg; flashEl.classList.add('show'); setTimeout(()=>flashEl.classList.remove('show'), 1600); }
  const liveEl = document.getElementById('a11y-live');
  function announce(msg){ if (!liveEl) return; liveEl.textContent = ''; setTimeout(()=>{ liveEl.textContent = msg; }, 30); }
  function escapeReg(s){ return s.replace(/[.*+?^\${}()|[\\]\\\\]/g,'\\\\$&'); }
  function debounce(fn, ms){ let t; return function(){ const a=arguments, ctx=this; clearTimeout(t); t=setTimeout(()=>fn.apply(ctx,a), ms); }; }

  function highlight(row, term){
    row.querySelectorAll('mark').forEach(m => { const t=document.createTextNode(m.textContent||''); m.replaceWith(t); });
    if (!term) return;
    const re = new RegExp(escapeReg(term), 'ig');
    const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT, null);
    const nodes = []; let n; while ((n = walker.nextNode())) nodes.push(n);
    for (const node of nodes){
      const text = node.nodeValue || '';
      if (!re.test(text)) { re.lastIndex = 0; continue; }
      re.lastIndex = 0;
      const frag = document.createDocumentFragment();
      let last = 0, m;
      while ((m = re.exec(text))){
        if (m.index > last) frag.appendChild(document.createTextNode(text.slice(last, m.index)));
        const mk = document.createElement('mark'); mk.textContent = m[0]; frag.appendChild(mk);
        last = m.index + m[0].length;
        if (m[0].length === 0) re.lastIndex++;
      }
      if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
      node.parentNode && node.parentNode.replaceChild(frag, node);
    }
  }

  const thCombo = document.getElementById('th-combo');
  const thStatus = document.getElementById('th-status');
  const thReasons = document.getElementById('th-reasons');
  const sortableThs = { combo: thCombo, status: thStatus, reason: thReasons };
  const tbody = document.querySelector('#grid tbody');
  const originalOrder = rows.slice();
  let sortState = { key: '', dir: '' }; // key: combo|status|reason|''; dir: asc|desc

  function currentState(){
    return { term:(q.value||'').trim(), out:cbOut.checked, within:cbWithin.checked, ok:cbOk.checked, cmp:cmpPanel.classList.contains('show') };
  }
  function serializeState(s){
    const url = new URL(window.location.href);
    if (s.term) url.searchParams.set('q', s.term); else url.searchParams.delete('q');
    url.searchParams.set('s', [s.out?'o':'', s.within?'w':'', s.ok?'k':''].filter(Boolean).join(''));
    if (s.cmp) url.searchParams.set('cmp','1'); else url.searchParams.delete('cmp');
    if (currentPage > 1) url.searchParams.set('p', String(currentPage)); else url.searchParams.delete('p');
    if (sortState.key && sortState.dir) url.searchParams.set('sort', sortState.key + ':' + sortState.dir);
    else url.searchParams.delete('sort');
    return url;
  }

  function applySort(){
    // Update aria-sort visual state
    for (const [k, el] of Object.entries(sortableThs)){
      if (!el) continue;
      el.setAttribute('aria-sort', (sortState.key===k) ? (sortState.dir==='desc'?'descending':'ascending') : 'none');
    }
    let ordered = originalOrder.slice();
    if (sortState.key){
      const attr = sortState.key === 'reason' ? 'firstReason' : sortState.key === 'status' ? 'status' : 'slug';
      const mult = sortState.dir === 'desc' ? -1 : 1;
      ordered.sort((a,b) => {
        const av = (a.dataset[attr] || '').toString();
        const bv = (b.dataset[attr] || '').toString();
        return av.localeCompare(bv, 'pt-BR', { numeric:true, sensitivity:'base' }) * mult;
      });
    }
    if (tbody){
      const frag = document.createDocumentFragment();
      for (const r of ordered) frag.appendChild(r);
      tbody.appendChild(frag);
    }
    // Keep the rows array in the same visible order used by pagination
    rows.length = 0; for (const r of ordered) rows.push(r);
  }

  function toggleSort(key){
    if (sortState.key !== key) sortState = { key, dir: 'asc' };
    else if (sortState.dir === 'asc') sortState.dir = 'desc';
    else sortState = { key: '', dir: '' };
    currentPage = 1;
    applySort();
    apply();
    const msg = sortState.key ? ('Ordenado por ' + key + ' (' + sortState.dir + ')') : 'Ordenação removida';
    flash(msg); announce(msg);
  }
  for (const [k, el] of Object.entries(sortableThs)){
    if (!el) continue;
    el.addEventListener('click', () => toggleSort(k));
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' '){ e.preventDefault(); toggleSort(k); } });
  }

  function apply(){
    const st = currentState();
    const term = st.term.toLowerCase();
    const allow = { out:st.out, within:st.within, ok:st.ok };
    const visibleRows = [];
    for (const row of rows){
      const s = row.dataset.status, search = row.dataset.search || '';
      const show = (!term || search.includes(term)) && allow[s];
      if (show) visibleRows.push(row); else highlight(row, '');
    }
    // Pagination
    const size = pageSize();
    const totalPages = size === 0 ? 1 : Math.max(1, Math.ceil(visibleRows.length / size));
    if (currentPage > totalPages) currentPage = totalPages;
    const start = size === 0 ? 0 : (currentPage - 1) * size;
    const end = size === 0 ? visibleRows.length : Math.min(visibleRows.length, start + size);
    for (const row of rows){ row.classList.add('hidden'); highlight(row, ''); }
    for (let i = start; i < end; i++){ const r = visibleRows[i]; r.classList.remove('hidden'); highlight(r, term); }
    pgInfo.textContent = 'página ' + currentPage + ' / ' + totalPages + ' · ' + visibleRows.length + ' após filtros';
    pgFirst.disabled = pgPrev.disabled = currentPage <= 1;
    pgNext.disabled = pgLast.disabled = currentPage >= totalPages;
    countEl.textContent = visibleRows.length + ' / ' + rows.length + ' visíveis';
    emptyState.classList.toggle('show', visibleRows.length === 0 && rows.length > 0);
    history.replaceState(null, '', serializeState(st));
    if (cmpPanel.classList.contains('show')){ renderComparison(); renderChart(); }
  }
  const applyDebounced = debounce(apply, 150);

  (function restore(){
    const url = new URL(window.location.href);
    const term = url.searchParams.get('q'); if (term) q.value = term;
    const s = url.searchParams.get('s');
    if (s !== null){ cbOut.checked = s.includes('o'); cbWithin.checked = s.includes('w'); cbOk.checked = s.includes('k'); }
    if (url.searchParams.get('cmp') === '1'){
      cmpPanel.classList.add('show'); chartPanel.style.display='block';
      if (cmpBtn) cmpBtn.setAttribute('aria-expanded','true');
    }
    const p = parseInt(url.searchParams.get('p')||'', 10);
    if (!isNaN(p) && p > 0) currentPage = p;
    const sortParam = url.searchParams.get('sort') || '';
    const m = /^(combo|status|reason):(asc|desc)$/.exec(sortParam);
    if (m){ sortState = { key: m[1], dir: m[2] }; applySort(); }
  })();

  // Atalhos: "/" foca busca; Esc limpa busca ou fecha QR; O/I/K alternam Fora/Toleradas/OK; S foca 1º cabeçalho de ordenação.
  document.addEventListener('keydown', (e) => {
    const t = e.target;
    const isEditable = t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
    if (e.key === '/' && !isEditable){ e.preventDefault(); q.focus(); q.select(); return; }
    if (e.key === 'Escape'){
      if (qrOverlay && qrOverlay.classList.contains('show')){ closeQr(); return; }
      if (t === q && q.value){ q.value=''; currentPage=1; apply(); return; }
    }
    if (isEditable || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === 'o'){ e.preventDefault(); cbOut.checked = !cbOut.checked; currentPage=1; apply(); const m='Fora da tolerância: ' + (cbOut.checked?'ativado':'desativado'); flash(m); announce(m); }
    else if (k === 'i'){ e.preventDefault(); cbWithin.checked = !cbWithin.checked; currentPage=1; apply(); const m='Toleradas (dentro): ' + (cbWithin.checked?'ativado':'desativado'); flash(m); announce(m); }
    else if (k === 'k'){ e.preventDefault(); cbOk.checked = !cbOk.checked; currentPage=1; apply(); const m='OK: ' + (cbOk.checked?'ativado':'desativado'); flash(m); announce(m); }
    else if (k === 's'){
      const firstTh = document.querySelector('th.sortable');
      if (firstTh){ e.preventDefault(); firstTh.focus(); flash('Foco em cabeçalho de ordenação'); }
    }
  });

  // QR code overlay ---------------------------------------------------
  function openQr(){
    if (!qrOverlay) return;
    const url = serializeState(currentState()).toString();
    const src = 'https://api.qrserver.com/v1/create-qr-code/?size=240x240&margin=8&data=' + encodeURIComponent(url);
    if (qrImg) qrImg.setAttribute('src', src);
    if (qrUrlEl) qrUrlEl.textContent = url;
    qrOverlay.classList.add('show'); qrOverlay.setAttribute('aria-hidden','false');
    if (qrCloseBtn) qrCloseBtn.focus();
  }
  function closeQr(){
    if (!qrOverlay) return;
    qrOverlay.classList.remove('show'); qrOverlay.setAttribute('aria-hidden','true');
    if (shareQrBtn) shareQrBtn.focus();
  }
  if (shareQrBtn) shareQrBtn.addEventListener('click', openQr);
  if (qrCloseBtn) qrCloseBtn.addEventListener('click', closeQr);
  if (qrOverlay) qrOverlay.addEventListener('click', (e) => { if (e.target === qrOverlay) closeQr(); });
  if (qrCopyBtn) qrCopyBtn.addEventListener('click', async () => {
    const url = qrUrlEl ? qrUrlEl.textContent : location.href;
    try { await navigator.clipboard.writeText(url); flash('Link copiado'); }
    catch { window.prompt('Copie o link:', url); }
  });


  q.addEventListener('input', () => { currentPage = 1; applyDebounced(); });
  [cbOut, cbWithin, cbOk].forEach(cb => cb.addEventListener('change', () => {
    currentPage = 1; apply();
    const labels = { 'show-out':'Fora da tolerância', 'show-within':'Toleradas (dentro)', 'show-ok':'OK' };
    announce((labels[cb.id]||cb.id) + ': ' + (cb.checked?'ativado':'desativado'));
  }));
  pgFirst.addEventListener('click', () => { currentPage = 1; apply(); announce('Primeira página. ' + pgInfo.textContent); });
  pgPrev.addEventListener('click', () => { currentPage = Math.max(1, currentPage - 1); apply(); announce('Página anterior. ' + pgInfo.textContent); });
  pgNext.addEventListener('click', () => { currentPage = currentPage + 1; apply(); announce('Próxima página. ' + pgInfo.textContent); });
  pgLast.addEventListener('click', () => { currentPage = 1e9; apply(); announce('Última página. ' + pgInfo.textContent); });
  pgSize.addEventListener('change', () => { currentPage = 1; apply(); announce('Itens por página alterado. ' + pgInfo.textContent); });
  clearBtn.addEventListener('click', () => {
    q.value=''; cbOut.checked=true; cbWithin.checked=true; cbOk.checked=true; currentPage=1; apply(); flash('Filtros limpos');
  });
  if (emptyShareBtn){
    emptyShareBtn.addEventListener('click', async () => {
      const url = serializeState(currentState()).toString();
      try { await navigator.clipboard.writeText(url); flash('Link copiado'); }
      catch { window.prompt('Copie o link:', url); }
    });
  }

  function csvCell(v){ const s=v==null?'':String(v); return '"' + s.replace(/"/g,'""').replace(/\\r?\\n/g,' ') + '"'; }
  function checksumStr(cs, kind, algo){ return (cs && cs[kind] && cs[kind][algo]) || ''; }
  function downloadBlob(name, mime, content){
    const blob = new Blob([content], { type: mime });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(()=>URL.revokeObjectURL(a.href), 2000);
  }

  exportBtn.addEventListener('click', () => {
    if (!summary){ flash('Sem summary para exportar'); return; }
    const headers = ['slug','status','divergent_count','tolerated_count','comparisonMode','defaultTolerance',
      'divergent_reasons','tolerated_reasons',
      'pdf_md5','csv_md5','json_md5','pdf_sha256','csv_sha256','json_sha256',
      'link_diff_html','link_checksums','link_pdf','link_csv','link_json'];
    const lines = [headers.map(csvCell).join(',')];
    const byslug = new Map((summary.combos||[]).map(c => [c.slug, c]));
    // Iterate DOM rows so ordering (sort) and filter (busca/toggles) are respected.
    for (const r of rows){
      if (r.classList.contains('hidden')) continue;
      const c = byslug.get(r.dataset.slug); if (!c) continue;
      const cs = c.checksums || {}, links = c.links || {};
      lines.push([
        c.slug, c.status, c.counts.divergent, c.counts.tolerated,
        c.comparisonMode, c.toleranceConfig && c.toleranceConfig.defaultTolerance,
        c.divergentReasons.map(r=>r.reason).join('|'),
        c.toleratedReasons.map(r=>r.reason).join('|'),
        checksumStr(cs,'pdf','md5'), checksumStr(cs,'csv','md5'), checksumStr(cs,'json','md5'),
        checksumStr(cs,'pdf','sha256'), checksumStr(cs,'csv','sha256'), checksumStr(cs,'json','sha256'),
        links.diffHtml||'', links.checksums||'', links.pdf||'', links.csv||'', links.json||'',
      ].map(csvCell).join(','));
    }
    downloadBlob('cross-format-diff-filtered.csv', 'text/csv;charset=utf-8', lines.join('\\n') + '\\n');
    const m = 'CSV exportado (' + (lines.length - 1) + ' combo(s) visíveis nesta página)';
    flash(m); announce(m);
  });

  // Retorna combos filtrados por busca+toggles, na ordem atual da tabela (sort aplicado),
  // ignorando paginação. Usa dataset das linhas para respeitar exatamente o mesmo estado.
  function filteredComboObjects(){
    if (!summary) return [];
    const st = currentState();
    const term = st.term.toLowerCase();
    const allow = { out:st.out, within:st.within, ok:st.ok };
    const byslug = new Map((summary.combos||[]).map(c => [c.slug, c]));
    const out = [];
    for (const r of rows){
      const s = r.dataset.status, search = r.dataset.search || '';
      if (!allow[s]) continue;
      if (term && !search.includes(term)) continue;
      const c = byslug.get(r.dataset.slug); if (c) out.push(c);
    }
    return out;
  }

  // Progress overlay: mostrado durante exportações grandes (CSV/JSON),
  // com barra determinística baseada em itens processados. Cede o event loop
  // a cada chunk para não travar a UI e anuncia progresso ao leitor de tela.
  const exportOverlay = document.getElementById('export-overlay');
  const exportBar = document.getElementById('export-bar');
  const exportBarWrap = document.getElementById('export-bar-wrap');
  const exportStatus = document.getElementById('export-status');
  const exportTitle = document.getElementById('export-title');
  const exportDesc = document.getElementById('export-desc');
  const exportMeta = document.getElementById('export-meta');
  const exportCancelBtn = document.getElementById('export-cancel');
  const CANCELLED = Symbol('cancelled');
  let exportToken = { cancelled: false, startedAt: 0 };
  function openExportOverlay(title, desc){
    if (!exportOverlay) return;
    exportToken = { cancelled: false, startedAt: Date.now() };
    if (exportTitle) exportTitle.textContent = title;
    if (exportDesc) exportDesc.textContent = desc;
    if (exportBar) exportBar.style.width = '0%';
    if (exportBarWrap) exportBarWrap.setAttribute('aria-valuenow','0');
    if (exportStatus) exportStatus.textContent = 'Iniciando…';
    if (exportMeta) exportMeta.textContent = '0% • decorrido 0s';
    if (exportCancelBtn) { exportCancelBtn.disabled = false; exportCancelBtn.textContent = 'Cancelar'; }
    exportOverlay.classList.add('show'); exportOverlay.setAttribute('aria-hidden','false');
  }
  function fmtSecs(ms){ const s = Math.max(0, Math.round(ms/1000)); return s + 's'; }
  function updateExportProgress(done, total, label){
    const pct = total > 0 ? Math.min(100, Math.round(done * 100 / total)) : 100;
    if (exportBar) exportBar.style.width = pct + '%';
    if (exportBarWrap) exportBarWrap.setAttribute('aria-valuenow', String(pct));
    if (exportStatus) exportStatus.textContent = label || (done + ' / ' + total + ' (' + pct + '%)');
    if (exportMeta){
      const elapsed = Date.now() - (exportToken.startedAt || Date.now());
      let etaTxt = '';
      if (done > 0 && done < total){
        const eta = elapsed * (total - done) / done;
        etaTxt = ' • ETA ' + fmtSecs(eta);
      }
      exportMeta.textContent = pct + '% • decorrido ' + fmtSecs(elapsed) + etaTxt;
    }
  }
  function closeExportOverlay(){
    if (!exportOverlay) return;
    exportOverlay.classList.remove('show'); exportOverlay.setAttribute('aria-hidden','true');
  }
  if (exportCancelBtn) exportCancelBtn.addEventListener('click', () => {
    exportToken.cancelled = true;
    exportCancelBtn.disabled = true;
    exportCancelBtn.textContent = 'Cancelando…';
    if (exportStatus) exportStatus.textContent = 'Cancelando…';
    announce('Exportação cancelada pelo usuário');
  });
  function yieldToUI(){ return new Promise(function(r){ setTimeout(r, 0); }); }
  async function processInChunks(items, chunkSize, onItem, onProgress){
    const total = items.length;
    for (let i = 0; i < total; i += chunkSize){
      if (exportToken.cancelled) throw CANCELLED;
      const end = Math.min(total, i + chunkSize);
      for (let j = i; j < end; j++) onItem(items[j], j);
      onProgress(end, total);
      if (end < total) await yieldToUI();
    }
  }

  const exportCsvAllBtn = document.getElementById('export-csv-all');
  if (exportCsvAllBtn) exportCsvAllBtn.addEventListener('click', async () => {
    if (!summary){ flash('Sem summary para exportar'); return; }
    const items = filteredComboObjects();
    const headers = ['slug','status','divergent_count','tolerated_count','comparisonMode','defaultTolerance',
      'divergent_reasons','tolerated_reasons',
      'pdf_md5','csv_md5','json_md5','pdf_sha256','csv_sha256','json_sha256',
      'link_diff_html','link_checksums','link_pdf','link_csv','link_json'];
    const lines = [headers.map(csvCell).join(',')];
    openExportOverlay('Gerando CSV (todos filtrados)…', 'Serializando ' + items.length + ' combo(s) do filtro atual.');
    announce('Gerando CSV com ' + items.length + ' combos');
    exportCsvAllBtn.setAttribute('aria-busy','true'); exportCsvAllBtn.disabled = true;
    try {
      await processInChunks(items, 500, (c) => {
        const cs = c.checksums || {}, links = c.links || {};
        lines.push([
          c.slug, c.status, c.counts.divergent, c.counts.tolerated,
          c.comparisonMode, c.toleranceConfig && c.toleranceConfig.defaultTolerance,
          (c.divergentReasons||[]).map(r=>r.reason).join('|'),
          (c.toleratedReasons||[]).map(r=>r.reason).join('|'),
          checksumStr(cs,'pdf','md5'), checksumStr(cs,'csv','md5'), checksumStr(cs,'json','md5'),
          checksumStr(cs,'pdf','sha256'), checksumStr(cs,'csv','sha256'), checksumStr(cs,'json','sha256'),
          links.diffHtml||'', links.checksums||'', links.pdf||'', links.csv||'', links.json||'',
        ].map(csvCell).join(','));
      }, (done, total) => updateExportProgress(done, total, 'Serializando ' + done + '/' + total + ' combos'));
      updateExportProgress(items.length, items.length, 'Empacotando arquivo…');
      await yieldToUI();
      downloadBlob('cross-format-diff-todos-filtrados.csv', 'text/csv;charset=utf-8', lines.join('\\n') + '\\n');
      const m = 'CSV exportado com todos os itens filtrados (' + items.length + ' combo(s))';
      flash(m); announce(m);
    } catch (e) {
      if (e === CANCELLED){ const m = 'Exportação CSV cancelada'; flash(m); announce(m); }
      else throw e;
    } finally {
      closeExportOverlay();
      exportCsvAllBtn.removeAttribute('aria-busy'); exportCsvAllBtn.disabled = false;
    }
  });

  const exportJsonCombosBtn = document.getElementById('export-json-combos');
  if (exportJsonCombosBtn) exportJsonCombosBtn.addEventListener('click', async () => {
    if (!summary){ flash('Sem summary para exportar'); return; }
    const items = filteredComboObjects();
    const st = currentState();
    openExportOverlay('Gerando JSON (combos filtrados)…', 'Serializando ' + items.length + ' combo(s) do filtro atual.');
    announce('Gerando JSON com ' + items.length + ' combos');
    exportJsonCombosBtn.setAttribute('aria-busy','true'); exportJsonCombosBtn.disabled = true;
    try {
      const combosOut = new Array(items.length);
      await processInChunks(items, 500, (c, i) => {
        combosOut[i] = {
          slug: c.slug, status: c.status, comparisonMode: c.comparisonMode,
          toleranceConfig: c.toleranceConfig, counts: c.counts,
          divergentReasons: c.divergentReasons, toleratedReasons: c.toleratedReasons,
          links: c.links || {}, checksums: c.checksums || {},
        };
      }, (done, total) => updateExportProgress(done, total, 'Serializando ' + done + '/' + total + ' combos'));
      updateExportProgress(items.length, items.length, 'Serializando JSON final…');
      await yieldToUI();
      const payload = {
        schema: 'run-diff-filtered-combos/1',
        generatedAt: new Date().toISOString(),
        runId: (summary && summary.runId) || null,
        state: {
          search: st.term,
          toggles: { outOfTolerance: st.out, within: st.within, ok: st.ok },
          sort: sortState.key ? { key: sortState.key, dir: sortState.dir } : null,
          pageSize: pageSize(),
        },
        totals: {
          filtered: items.length,
          totalCombos: rows.length,
          outOfTolerance: items.filter(c => c.status === 'out_of_tolerance').length,
          withinTolerance: items.filter(c => c.status === 'within_tolerance').length,
          ok: items.filter(c => c.status === 'ok').length,
        },
        combos: combosOut,
      };
      downloadBlob('cross-format-diff-todos-filtrados.json', 'application/json;charset=utf-8', JSON.stringify(payload, null, 2));
      const m = 'JSON exportado com todos os itens filtrados (' + items.length + ' combo(s))';
      flash(m); announce(m);
    } catch (e) {
      if (e === CANCELLED){ const m = 'Exportação JSON cancelada'; flash(m); announce(m); }
      else throw e;
    } finally {
      closeExportOverlay();
      exportJsonCombosBtn.removeAttribute('aria-busy'); exportJsonCombosBtn.disabled = false;
    }
  });

  // "Como funciona" modal — foco preso no diálogo, retorno ao elemento anterior
  // ao fechar e fechamento com Esc/clique fora.
  const helpOverlay = document.getElementById('help-overlay');
  const helpBtn = document.getElementById('help-how');
  const helpCloseBtn = document.getElementById('help-close');
  let helpPrevFocus = null;
  function helpFocusables(){
    if (!helpOverlay) return [];
    return Array.from(helpOverlay.querySelectorAll(
      'a[href],button:not([disabled]),textarea:not([disabled]),input:not([disabled]),select:not([disabled]),[tabindex]:not([tabindex="-1"])'
    ));
  }
  function openHelp(){
    if (!helpOverlay) return;
    helpPrevFocus = document.activeElement;
    helpOverlay.classList.add('show'); helpOverlay.setAttribute('aria-hidden','false');
    const f = helpFocusables();
    (f[0] || helpCloseBtn || helpOverlay).focus();
    announce('Documentação aberta: schema JSON e layout CSV');
  }
  function closeHelp(){
    if (!helpOverlay) return;
    helpOverlay.classList.remove('show'); helpOverlay.setAttribute('aria-hidden','true');
    const back = (helpPrevFocus && document.contains(helpPrevFocus)) ? helpPrevFocus : helpBtn;
    helpPrevFocus = null;
    if (back && typeof back.focus === 'function') back.focus();
  }
  if (helpBtn) helpBtn.addEventListener('click', openHelp);
  if (helpCloseBtn) helpCloseBtn.addEventListener('click', closeHelp);
  if (helpOverlay) helpOverlay.addEventListener('click', (e) => { if (e.target === helpOverlay) closeHelp(); });
  if (helpOverlay) helpOverlay.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab') return;
    const f = helpFocusables();
    if (!f.length){ e.preventDefault(); return; }
    const first = f[0], last = f[f.length-1];
    const active = document.activeElement;
    if (e.shiftKey && (active === first || !helpOverlay.contains(active))){ e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && (active === last || !helpOverlay.contains(active))){ e.preventDefault(); first.focus(); }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && helpOverlay && helpOverlay.classList.contains('show')){ e.preventDefault(); closeHelp(); return; }
    const target = e.target;
    const inField = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT');
    if (!inField && (e.key === 'h' || e.key === 'H') && !e.ctrlKey && !e.metaKey && !e.altKey){
      e.preventDefault(); openHelp();
    }
  });






  // Fora → newlyDivergent + stillDivergent · Dentro → toleranceShift · OK → resolved
  function filterComparisonCombos(){
    if (!comparison || !Array.isArray(comparison.combos)) return [];
    const st = currentState();
    const term = st.term.toLowerCase();
    return comparison.combos.map(c => {
      const nd = st.out    ? (c.newlyDivergent || []) : [];
      const rs = st.ok     ? (c.resolved       || []) : [];
      const sd = st.out    ? (c.stillDivergent || []) : [];
      const ts = st.within ? (c.toleranceShift || []) : [];
      const matchTerm = (r) => !term || (c.slug + ' ' + r.reason).toLowerCase().includes(term);
      return {
        slug: c.slug,
        baselineStatus: c.baselineStatus,
        candidateStatus: c.candidateStatus,
        newlyDivergent: nd.filter(matchTerm),
        resolved:       rs.filter(matchTerm),
        stillDivergent: sd.filter(matchTerm),
        toleranceShift: ts.filter(matchTerm),
      };
    }).filter(c => c.newlyDivergent.length || c.resolved.length || c.stillDivergent.length || c.toleranceShift.length);
  }

  let cmpCache = { key:'', html:'' };
  function stateKey(){ const s=currentState(); return [s.term,s.out?1:0,s.within?1:0,s.ok?1:0].join('|'); }

  function renderComparison(){
    if (!comparison){
      emptyCmp.classList.remove('show');
      cmpBody.innerHTML = '<em>Nenhum run-diff-comparison.json embutido. Gere com <code>bun scripts/compare-runs.ts --baseline &lt;A&gt; --candidate &lt;B&gt; --out &lt;esta-pasta&gt;</code> e reagregue o index.</em>';
      return;
    }
    const key = stateKey();
    if (cmpCache.key === key){
      cmpBody.innerHTML = cmpCache.html;
      emptyCmp.classList.toggle('show', cmpCache.empty);
      return;
    }
    const t = comparison.totals || {};
    const filtered = filterComparisonCombos();
    const parts = ['<p><strong>Baseline:</strong> <code>' + (comparison.baseline && comparison.baseline.runId || '—') + '</code> · ' +
      '<strong>Candidate:</strong> <code>' + (comparison.candidate && comparison.candidate.runId || '—') + '</code></p>',
      '<p><span class="badge fail">' + (t.newlyDivergentReasons||0) + ' novos</span> ' +
      '<span class="badge ok">' + (t.resolvedReasons||0) + ' resolvidos</span> ' +
      '<span class="badge warn">' + (t.toleranceShiftReasons||0) + ' shifts</span> · ' +
      (t.pairedCombos||0) + ' combos pareados · <small>' + filtered.length + ' visíveis com filtros atuais</small></p>'];
    const linkReason = (slug, reason) => 'diff-details.html?combo=' + encodeURIComponent(slug) + '&reason=' + encodeURIComponent(reason);
    // Paginação simples (primeiros 100 combos + link "carregar mais")
    const CHUNK = 100;
    const chunkedFiltered = filtered.slice(0, CHUNK);
    for (const c of chunkedFiltered){
      const REASON_LIMIT = 50;
      const list = (arr, cls, label) => {
        if (!arr.length) return '';
        const limited = arr.slice(0, REASON_LIMIT);
        const more = arr.length > REASON_LIMIT ? ' <small>(+'+(arr.length-REASON_LIMIT)+' ocultos, use busca)</small>' : '';
        return '<div><span class="cat ' + cls + '">' + label + ':</span> ' +
          limited.map(x => '<a href="' + linkReason(c.slug, x.reason) + '">' + x.reason + '</a>').join(', ') + more + '</div>';
      };
      parts.push('<details><summary><strong>' + c.slug + '</strong> — ' +
        c.baselineStatus + ' → ' + c.candidateStatus + '</summary>' +
        list(c.newlyDivergent, 'cat-new', '🔴 newlyDivergent') +
        list(c.resolved, 'cat-res', '🟢 resolved') +
        list(c.stillDivergent, 'cat-still', '🟡 stillDivergent') +
        list(c.toleranceShift, 'cat-still', '🔁 toleranceShift') +
        '</details>');
    }
    if (filtered.length > CHUNK){
      parts.push('<p><em>Exibindo primeiros '+CHUNK+' de '+filtered.length+' combos — refine a busca para reduzir.</em></p>');
    }
    const empty = filtered.length === 0;
    cmpCache = { key, html: parts.join(''), empty };
    cmpBody.innerHTML = empty ? '' : cmpCache.html;
    emptyCmp.classList.toggle('show', empty);
  }

  let chartTotals = { newlyDivergent:0, resolved:0, stillDivergent:0, toleranceShift:0 };
  function renderChart(){
    if (!comparison){ chartBody.innerHTML='<em>Sem run-diff-comparison.json.</em>'; return; }
    const st = currentState();
    const filtered = filterComparisonCombos();
    const totals = { newlyDivergent:0, resolved:0, stillDivergent:0, toleranceShift:0 };
    for (const c of filtered){
      totals.newlyDivergent += c.newlyDivergent.length;
      totals.resolved       += c.resolved.length;
      totals.stillDivergent += c.stillDivergent.length;
      totals.toleranceShift += c.toleranceShift.length;
    }
    chartTotals = totals;
    const bars = [
      { label:'newlyDivergent', emoji:'🔴', n:totals.newlyDivergent, color:'#d73a49', hidden:!st.out },
      { label:'stillDivergent', emoji:'🟡', n:totals.stillDivergent, color:'#f0a020', hidden:!st.out },
      { label:'toleranceShift', emoji:'🔁', n:totals.toleranceShift, color:'#996500', hidden:!st.within },
      { label:'resolved',       emoji:'🟢', n:totals.resolved,       color:'#22863a', hidden:!st.ok },
    ];
    const max = Math.max(1, ...bars.map(b=>b.n));
    // SVG (exportável). Largura fluida via viewBox.
    const W = 560, rowH = 28, padL = 190, padR = 44, top = 12;
    const H = top + bars.length * rowH + 6;
    const barW = W - padL - padR;
    const svgParts = ['<svg id="chart-svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 '+W+' '+H+'" width="100%" height="'+H+'" role="img" aria-label="Distribuição de motivos">',
      '<rect width="'+W+'" height="'+H+'" fill="#ffffff"/>'];
    bars.forEach((b,i) => {
      const y = top + i * rowH;
      const w = Math.round((b.n/max) * barW);
      const op = b.hidden ? 0.35 : 1;
      const label = b.emoji + ' ' + b.label + (b.hidden ? ' (filtrado)' : '');
      svgParts.push('<text x="10" y="'+(y+15)+'" font-family="system-ui,sans-serif" font-size="12" fill="#111" opacity="'+op+'">'+label+'</text>');
      svgParts.push('<rect x="'+padL+'" y="'+(y+4)+'" width="'+barW+'" height="14" fill="#f0f0f0" rx="3"/>');
      svgParts.push('<rect x="'+padL+'" y="'+(y+4)+'" width="'+w+'" height="14" fill="'+b.color+'" opacity="'+op+'" rx="3"/>');
      svgParts.push('<text x="'+(W-padR+6)+'" y="'+(y+15)+'" font-family="system-ui,sans-serif" font-size="12" font-weight="600" fill="#111" opacity="'+op+'">'+b.n+'</text>');
    });
    svgParts.push('</svg>');
    const totalReasons = bars.reduce((n,b)=>n+b.n,0);
    if (totalReasons === 0){
      chartBody.innerHTML = svgParts.join('') + '<p style="margin:8px 0 0;color:#666;">Sem motivos para os filtros atuais — habilite mais toggles ou limpe a busca.</p>';
    } else {
      chartBody.innerHTML = svgParts.join('');
    }
  }

  function serializeSvg(){
    const svg = document.getElementById('chart-svg');
    if (!svg) return null;
    const clone = svg.cloneNode(true);
    if (!clone.getAttribute('xmlns')) clone.setAttribute('xmlns','http://www.w3.org/2000/svg');
    return new XMLSerializer().serializeToString(clone);
  }
  if (exportChartSvgBtn){
    exportChartSvgBtn.addEventListener('click', () => {
      const src = serializeSvg();
      if (!src){ flash('Abra a comparação primeiro'); return; }
      downloadBlob('cross-format-diff-chart.svg', 'image/svg+xml;charset=utf-8', src);
      flash('SVG exportado');
    });
  }
  if (exportChartPngBtn){
    exportChartPngBtn.addEventListener('click', async () => {
      const src = serializeSvg();
      if (!src){ flash('Abra a comparação primeiro'); return; }
      const svgEl = document.getElementById('chart-svg');
      const vb = (svgEl.getAttribute('viewBox')||'0 0 560 200').split(' ').map(Number);
      const scale = 2;
      const w = Math.round((vb[2]||560) * scale), h = Math.round((vb[3]||200) * scale);
      const url = URL.createObjectURL(new Blob([src], { type:'image/svg+xml;charset=utf-8' }));
      try {
        const img = new Image();
        await new Promise((res, rej) => { img.onload=res; img.onerror=()=>rej(new Error('img')); img.src=url; });
        const cnv = document.createElement('canvas'); cnv.width=w; cnv.height=h;
        const ctx = cnv.getContext('2d'); ctx.fillStyle='#fff'; ctx.fillRect(0,0,w,h); ctx.drawImage(img,0,0,w,h);
        cnv.toBlob(b => {
          if (!b){ flash('Falha ao gerar PNG'); return; }
          const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download='cross-format-diff-chart.png';
          document.body.appendChild(a); a.click(); a.remove();
          setTimeout(()=>URL.revokeObjectURL(a.href), 2000);
          flash('PNG exportado');
        }, 'image/png');
      } catch { flash('Falha ao renderizar PNG'); }
      finally { URL.revokeObjectURL(url); }
    });
  }

  exportCmpBtn.addEventListener('click', () => {
    if (!comparison){ flash('Sem run-diff-comparison.json'); return; }
    const st = currentState();
    const filtered = filterComparisonCombos();
    const payload = {
      schema: 'run-diff-comparison-filtered/v1',
      exportedAt: new Date().toISOString(),
      filterState: st,
      baseline: comparison.baseline || null,
      candidate: comparison.candidate || null,
      totals: {
        combosVisible: filtered.length,
        newlyDivergentReasons: filtered.reduce((n,c)=>n+c.newlyDivergent.length,0),
        resolvedReasons:       filtered.reduce((n,c)=>n+c.resolved.length,0),
        stillDivergentReasons: filtered.reduce((n,c)=>n+c.stillDivergent.length,0),
        toleranceShiftReasons: filtered.reduce((n,c)=>n+c.toleranceShift.length,0),
      },
      combos: filtered,
    };
    downloadBlob('run-diff-comparison-filtered.json', 'application/json;charset=utf-8', JSON.stringify(payload, null, 2));
    flash('Comparação exportada (' + filtered.length + ' combo(s))');
  });

  exportCmpCsvBtn.addEventListener('click', () => {
    if (!comparison){ flash('Sem run-diff-comparison.json'); return; }
    const filtered = filterComparisonCombos();
    const csRef = new Map();
    for (const c of (summary && summary.combos || [])) csRef.set(c.slug, c);
    const headers = ['combo','baselineStatus','candidateStatus','category','reason',
      'pdf_md5','csv_md5','json_md5','pdf_sha256','csv_sha256','json_sha256',
      'link_pdf','link_csv','link_json','link_diff_html','link_diff_details'];
    const linesOut = [headers.map(csvCell).join(',')];
    let totalRows = 0;
    for (const c of filtered){
      const ref = csRef.get(c.slug) || {};
      const cs = ref.checksums || {}, links = ref.links || {};
      const push = (cat, arr) => {
        for (const r of arr){
          totalRows++;
          linesOut.push([
            c.slug, c.baselineStatus, c.candidateStatus, cat, r.reason,
            checksumStr(cs,'pdf','md5'), checksumStr(cs,'csv','md5'), checksumStr(cs,'json','md5'),
            checksumStr(cs,'pdf','sha256'), checksumStr(cs,'csv','sha256'), checksumStr(cs,'json','sha256'),
            links.pdf||'', links.csv||'', links.json||'', links.diffHtml||'',
            'diff-details.html?combo=' + encodeURIComponent(c.slug) + '&reason=' + encodeURIComponent(r.reason),
          ].map(csvCell).join(','));
        }
      };
      push('newlyDivergent', c.newlyDivergent);
      push('resolved',       c.resolved);
      push('stillDivergent', c.stillDivergent);
      push('toleranceShift', c.toleranceShift);
    }
    downloadBlob('run-diff-comparison-filtered.csv', 'text/csv;charset=utf-8', linesOut.join('\\n') + '\\n');
    flash('CSV de comparação exportado (' + totalRows + ' linha(s))');
  });

  shareBtn.addEventListener('click', async () => {
    const url = serializeState(currentState()).toString();
    try { await navigator.clipboard.writeText(url); flash('Link copiado'); }
    catch { window.prompt('Copie o link:', url); }
  });

  cmpBtn.addEventListener('click', () => {
    const show = !cmpPanel.classList.contains('show');
    cmpPanel.classList.toggle('show', show);
    chartPanel.style.display = show ? 'block' : 'none';
    cmpBtn.setAttribute('aria-expanded', String(show));
    if (show){ renderComparison(); renderChart(); }
    history.replaceState(null, '', serializeState(currentState()));
  });

  // -------- ZIP export (STORE, sem compressão — minimal, sem deps) --------
  const CRC_TABLE = (function(){ const t = new Uint32Array(256);
    for (let n=0;n<256;n++){ let c=n; for (let k=0;k<8;k++) c = (c&1)?(0xedb88320 ^ (c>>>1)):(c>>>1); t[n]=c>>>0; } return t; })();
  function crc32(bytes){ let c = 0xffffffff;
    for (let i=0;i<bytes.length;i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c>>>8);
    return (c ^ 0xffffffff) >>> 0; }
  function u16(n){ return new Uint8Array([n & 0xff, (n>>>8)&0xff]); }
  function u32(n){ return new Uint8Array([n&0xff,(n>>>8)&0xff,(n>>>16)&0xff,(n>>>24)&0xff]); }
  function concat(chunks){ let len=0; for (const c of chunks) len+=c.length;
    const out=new Uint8Array(len); let off=0; for (const c of chunks){ out.set(c,off); off+=c.length; } return out; }
  function buildZip(files){
    // files: [{ name, bytes: Uint8Array }]
    const enc = new TextEncoder();
    const localParts=[], centralParts=[]; let offset=0;
    for (const f of files){
      const nameBytes = enc.encode(f.name);
      const crc = crc32(f.bytes), sz = f.bytes.length;
      const local = concat([u32(0x04034b50), u16(20), u16(0), u16(0), u16(0), u16(0),
        u32(crc), u32(sz), u32(sz), u16(nameBytes.length), u16(0), nameBytes, f.bytes]);
      localParts.push(local);
      const central = concat([u32(0x02014b50), u16(20), u16(20), u16(0), u16(0), u16(0), u16(0),
        u32(crc), u32(sz), u32(sz), u16(nameBytes.length), u16(0), u16(0), u16(0), u16(0),
        u32(0), u32(offset), nameBytes]);
      centralParts.push(central);
      offset += local.length;
    }
    const central = concat(centralParts);
    const eocd = concat([u32(0x06054b50), u16(0), u16(0), u16(files.length), u16(files.length),
      u32(central.length), u32(offset), u16(0)]);
    return concat([concat(localParts), central, eocd]);
  }
  async function svgToPngBytes(svgText, viewBox){
    const scale = 2;
    const w = Math.round((viewBox[2]||560) * scale), h = Math.round((viewBox[3]||200) * scale);
    const url = URL.createObjectURL(new Blob([svgText], { type:'image/svg+xml;charset=utf-8' }));
    try {
      const img = new Image();
      await new Promise((res, rej) => { img.onload=res; img.onerror=()=>rej(new Error('img')); img.src=url; });
      const cnv = document.createElement('canvas'); cnv.width=w; cnv.height=h;
      const ctx = cnv.getContext('2d'); ctx.fillStyle='#fff'; ctx.fillRect(0,0,w,h); ctx.drawImage(img,0,0,w,h);
      const blob = await new Promise((res)=>cnv.toBlob(res,'image/png'));
      if (!blob) throw new Error('png');
      return new Uint8Array(await blob.arrayBuffer());
    } finally { URL.revokeObjectURL(url); }
  }
  // -------- ZIP progress overlay --------
  const zipOverlay = document.getElementById('zip-overlay');
  const zipStatus = document.getElementById('zip-status');
  const zipBar = document.getElementById('zip-bar');
  const zipBarWrap = document.getElementById('zip-bar-wrap');
  const zipStepsEl = document.getElementById('zip-steps');
  let lastFocusedBeforeZip = null;
  const zipSteps = [
    { id:'manifest', label:'Coletando manifesto e estado dos filtros' },
    { id:'cmp-json', label:'Serializando comparação filtrada (JSON)' },
    { id:'cmp-csv',  label:'Gerando CSV combos × motivos' },
    { id:'grid-csv', label:'Gerando CSV do grid visível' },
    { id:'chart',    label:'Renderizando gráfico (SVG + PNG)' },
    { id:'pack',     label:'Empacotando arquivos no ZIP' },
  ];
  function zipRenderSteps(){
    if (!zipStepsEl) return;
    zipStepsEl.innerHTML = zipSteps.map(s => '<li data-step="'+s.id+'">'+s.label+'</li>').join('');
  }
  function zipShow(){
    if (!zipOverlay) return;
    lastFocusedBeforeZip = document.activeElement;
    zipRenderSteps();
    zipOverlay.classList.add('show'); zipOverlay.setAttribute('aria-hidden','false');
    zipBar.style.width='0%'; zipBarWrap.setAttribute('aria-valuenow','0');
    zipStatus.textContent = 'Iniciando…';
  }
  function zipHide(){
    if (!zipOverlay) return;
    zipOverlay.classList.remove('show'); zipOverlay.setAttribute('aria-hidden','true');
    try { lastFocusedBeforeZip && lastFocusedBeforeZip.focus && lastFocusedBeforeZip.focus(); } catch {}
  }
  function zipStep(id, msg){
    const idx = zipSteps.findIndex(s => s.id === id);
    if (idx < 0) return;
    for (let i=0;i<zipSteps.length;i++){
      const li = zipStepsEl && zipStepsEl.querySelector('li[data-step="'+zipSteps[i].id+'"]');
      if (!li) continue;
      li.classList.remove('active','done');
      if (i < idx) li.classList.add('done');
      else if (i === idx) li.classList.add('active');
    }
    const pct = Math.round(((idx) / zipSteps.length) * 100);
    zipBar.style.width = pct + '%'; zipBarWrap.setAttribute('aria-valuenow', String(pct));
    zipStatus.textContent = msg || zipSteps[idx].label + '…';
  }
  function zipDone(msg){
    for (const s of zipSteps){
      const li = zipStepsEl && zipStepsEl.querySelector('li[data-step="'+s.id+'"]');
      if (li){ li.classList.remove('active'); li.classList.add('done'); }
    }
    zipBar.style.width='100%'; zipBarWrap.setAttribute('aria-valuenow','100');
    zipStatus.textContent = msg || 'Concluído.';
  }

  if (exportZipBtn){
    exportZipBtn.addEventListener('click', async () => {
      exportZipBtn.disabled = true; exportZipBtn.setAttribute('aria-busy','true');
      zipShow();
      // Yield para o browser pintar o overlay antes de trabalhar
      await new Promise(r => setTimeout(r, 30));
      try {
        const enc = new TextEncoder();
        const st = currentState();
        const files = [];
        zipStep('manifest');
        files.push({ name:'manifest.json', bytes: enc.encode(JSON.stringify({
          schema:'diff-zip/v1', exportedAt: new Date().toISOString(),
          filterState: st, sortState, currentPage, pageSize: pageSize(),
          shareUrl: serializeState(st).toString(),
        }, null, 2)) });
        await new Promise(r => setTimeout(r, 0));
        if (comparison){
          zipStep('cmp-json');
          const filtered = filterComparisonCombos();
          files.push({ name:'run-diff-comparison-filtered.json', bytes: enc.encode(JSON.stringify({
            schema:'run-diff-comparison-filtered/v1', exportedAt: new Date().toISOString(),
            filterState: st, baseline: comparison.baseline||null, candidate: comparison.candidate||null,
            combos: filtered,
          }, null, 2)) });
          await new Promise(r => setTimeout(r, 0));
          zipStep('cmp-csv');
          const csRef = new Map();
          for (const c of (summary && summary.combos || [])) csRef.set(c.slug, c);
          const headers = ['combo','baselineStatus','candidateStatus','category','reason',
            'pdf_md5','csv_md5','json_md5','pdf_sha256','csv_sha256','json_sha256',
            'link_pdf','link_csv','link_json','link_diff_html','link_diff_details'];
          const lines = [headers.map(csvCell).join(',')];
          for (const c of filtered){
            const ref = csRef.get(c.slug) || {}; const cs = ref.checksums || {}, links = ref.links || {};
            const push = (cat, arr) => { for (const r of arr){
              lines.push([c.slug, c.baselineStatus, c.candidateStatus, cat, r.reason,
                checksumStr(cs,'pdf','md5'), checksumStr(cs,'csv','md5'), checksumStr(cs,'json','md5'),
                checksumStr(cs,'pdf','sha256'), checksumStr(cs,'csv','sha256'), checksumStr(cs,'json','sha256'),
                links.pdf||'', links.csv||'', links.json||'', links.diffHtml||'',
                'diff-details.html?combo='+encodeURIComponent(c.slug)+'&reason='+encodeURIComponent(r.reason),
              ].map(csvCell).join(','));
            } };
            push('newlyDivergent', c.newlyDivergent); push('resolved', c.resolved);
            push('stillDivergent', c.stillDivergent); push('toleranceShift', c.toleranceShift);
          }
          files.push({ name:'run-diff-comparison-filtered.csv', bytes: enc.encode(lines.join('\\n')+'\\n') });
          await new Promise(r => setTimeout(r, 0));
        }
        if (summary){
          zipStep('grid-csv');
          const visibleSlugs = new Set(rows.filter(r => !r.classList.contains('hidden')).map(r => r.dataset.slug));
          const headers = ['slug','status','divergent_count','tolerated_count','comparisonMode','defaultTolerance',
            'divergent_reasons','tolerated_reasons',
            'pdf_md5','csv_md5','json_md5','pdf_sha256','csv_sha256','json_sha256',
            'link_diff_html','link_checksums','link_pdf','link_csv','link_json'];
          const lines = [headers.map(csvCell).join(',')];
          for (const c of (summary.combos||[])){
            if (!visibleSlugs.has(c.slug)) continue;
            const cs = c.checksums || {}, links = c.links || {};
            lines.push([c.slug, c.status, c.counts.divergent, c.counts.tolerated,
              c.comparisonMode, c.toleranceConfig && c.toleranceConfig.defaultTolerance,
              c.divergentReasons.map(r=>r.reason).join('|'),
              c.toleratedReasons.map(r=>r.reason).join('|'),
              checksumStr(cs,'pdf','md5'), checksumStr(cs,'csv','md5'), checksumStr(cs,'json','md5'),
              checksumStr(cs,'pdf','sha256'), checksumStr(cs,'csv','sha256'), checksumStr(cs,'json','sha256'),
              links.diffHtml||'', links.checksums||'', links.pdf||'', links.csv||'', links.json||'',
            ].map(csvCell).join(','));
          }
          files.push({ name:'cross-format-diff-filtered.csv', bytes: enc.encode(lines.join('\\n')+'\\n') });
          await new Promise(r => setTimeout(r, 0));
        }
        zipStep('chart');
        if (!cmpPanel.classList.contains('show')){ renderChart(); }
        const svgSrc = serializeSvg();
        if (svgSrc){
          files.push({ name:'chart.svg', bytes: enc.encode(svgSrc) });
          try {
            const svgEl = document.getElementById('chart-svg');
            const vb = (svgEl.getAttribute('viewBox')||'0 0 560 200').split(' ').map(Number);
            const png = await svgToPngBytes(svgSrc, vb);
            files.push({ name:'chart.png', bytes: png });
          } catch { /* PNG opcional */ }
        }
        await new Promise(r => setTimeout(r, 0));
        zipStep('pack', 'Empacotando ' + files.length + ' arquivos…');
        const zip = buildZip(files);
        const blob = new Blob([zip], { type:'application/zip' });
        const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
        a.download = 'cross-format-diff-bundle.zip';
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(()=>URL.revokeObjectURL(a.href), 2000);
        zipDone('ZIP pronto (' + files.length + ' arquivos, ' + Math.round(zip.length/1024) + ' KB).');
        flash('ZIP exportado (' + files.length + ' arquivos)');
        setTimeout(zipHide, 700);
      } catch (e){
        zipStatus.textContent = 'Falha ao gerar ZIP: ' + (e && e.message || e);
        flash('Falha ao gerar ZIP');
        console.error(e);
        setTimeout(zipHide, 1800);
      } finally {
        exportZipBtn.disabled = false; exportZipBtn.removeAttribute('aria-busy');
      }
    });
  }

  apply();
})();
</script>
</body></html>`;
}

function renderDiffDetailsHtml(summary: ReturnType<typeof buildRunSummary>, runId?: string): string {
  const title = runId ? `Diff details — run ${esc(runId)}` : `Diff details`;
  const summaryJson = JSON.stringify(summary).replace(/</g, "\\u003c");
  return `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8">
<title>${title}</title>
<style>
  body{font:14px/1.4 system-ui,-apple-system,Segoe UI,sans-serif;margin:24px;color:#111;max-width:1100px;}
  h1{margin:0 0 8px;font-size:20px;} h2{margin:20px 0 8px;font-size:16px;}
  .bar{display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin:12px 0;}
  select,button{padding:6px 10px;border:1px solid #ccc;border-radius:6px;background:#fff;font-size:13px;}
  button{cursor:pointer;} button:hover{background:#f2f2f2;}
  .kv{display:grid;grid-template-columns:180px 1fr;gap:4px 12px;font-size:13px;}
  .kv dt{color:#555;} .kv dd{margin:0;}
  code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;}
  table{border-collapse:collapse;width:100%;margin-top:8px;font-size:13px;}
  th,td{border:1px solid #ddd;padding:6px 8px;text-align:left;} th{background:#f6f8fa;}
  th.sortable{cursor:pointer;user-select:none;}
  th.sortable:hover{background:#eef1f5;}
  th.sortable::after{content:' ⇅';color:#aaa;font-size:11px;}
  th.sortable[aria-sort=ascending]::after{content:' ▲';color:#111;}
  th.sortable[aria-sort=descending]::after{content:' ▼';color:#111;}
  .badge{padding:2px 6px;border-radius:4px;font-size:12px;}
  .ok{background:#e6ffed;color:#046c1a;} .warn{background:#fff8e1;color:#996500;} .fail{background:#ffe6e6;color:#a10000;}
  .empty{color:#666;font-style:italic;padding:12px;border:1px dashed #ccc;border-radius:6px;}
  a.back{color:#0366d6;text-decoration:none;} a.back:hover{text-decoration:underline;}
  .sr-only{position:absolute!important;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0;}
  :focus-visible{outline:2px solid #0366d6;outline-offset:2px;}
</style></head><body>
  <p><a class="back" href="index.html" accesskey="i">← voltar ao index</a></p>
  <h1>${title}</h1>
  <nav class="bar" aria-label="Seleção e exportação">
    <label>Combo: <select id="combo" aria-label="Selecionar combo"></select></label>
    <label>Motivo: <select id="reason" aria-label="Filtrar por motivo"></select></label>
    <button id="export-csv" type="button" aria-label="Exportar apenas a divergência do combo e motivo selecionados como CSV" title="Exportar apenas a divergência do combo/motivo selecionados">⬇︎ Exportar CSV</button>
    <button id="export-csv-reasons" type="button" aria-label="Exportar motivos do combo selecionado em CSV respeitando ordenação e busca atuais, incluindo links dos artefatos" title="Exportar motivos (ordenação + busca atuais) em CSV com links dos artefatos">⬇︎ CSV motivos (ordenados)</button>
    <button id="share" type="button" aria-label="Copiar URL da visualização atual">🔗 Copiar link</button>
    <button id="help-how" type="button" aria-label="Como funciona: schema JSON e layout CSV de motivos" aria-haspopup="dialog" title="Como funciona (colunas CSV de motivos)">❓ Como funciona</button>
  </nav>
  <div id="err" role="alert" style="display:none;margin:8px 0;padding:10px 12px;border:1px solid #f5c6cb;background:#fff5f5;color:#721c24;border-radius:6px;font-size:13px;"></div>
  <div id="a11y-live" class="sr-only" aria-live="polite" aria-atomic="true"></div>
  <div id="export-overlay" role="alertdialog" aria-modal="true" aria-hidden="true" aria-labelledby="export-title" style="position:fixed;inset:0;background:rgba(20,20,25,.55);display:none;align-items:center;justify-content:center;z-index:9999;">
    <div style="background:#fff;border-radius:10px;padding:20px 24px;min-width:340px;max-width:480px;box-shadow:0 12px 40px rgba(0,0,0,.25);">
      <h3 id="export-title" style="margin:0 0 6px;font-size:16px;">Gerando CSV de motivos…</h3>
      <p id="export-desc" style="margin:4px 0;color:#444;font-size:13px;">Preparando linhas do filtro atual. Não feche a página.</p>
      <div id="export-bar-wrap" role="progressbar" aria-labelledby="export-title" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" style="height:8px;background:#eee;border-radius:4px;overflow:hidden;margin:12px 0 6px;"><div id="export-bar" style="height:100%;background:#2f6feb;width:0%;transition:width .2s ease;"></div></div>
      <p id="export-status" role="status" aria-live="polite" style="margin:4px 0;color:#444;font-size:13px;">Iniciando…</p>
    </div>
  </div>
  <div id="help-overlay" role="dialog" aria-modal="true" aria-hidden="true" aria-labelledby="help-title" style="position:fixed;inset:0;background:rgba(20,20,25,.55);display:none;align-items:center;justify-content:center;z-index:9999;">
    <div style="background:#fff;border-radius:10px;padding:20px 24px;min-width:340px;max-width:640px;text-align:left;box-shadow:0 12px 40px rgba(0,0,0,.25);">
      <h3 id="help-title" style="margin:0 0 8px;">Como funciona — CSV de motivos</h3>
      <p style="margin:0 0 8px;font-size:12px;color:#555;">O botão <em>CSV motivos (ordenados)</em> exporta os motivos do combo selecionado respeitando o filtro por motivo e a ordenação atual do cabeçalho (<code>rsort</code> na URL). Inclui contagens PDF/CSV/JSON, deltas, tolerância aplicada, checksums e links.</p>
      <h4 style="margin:10px 0 4px;font-size:13px;">Colunas (nessa ordem)</h4>
      <pre style="margin:0;padding:8px;background:#f6f8fa;border-radius:6px;font-size:11px;overflow:auto;">combo, reason, category, sort, pdf, csv, json, deltaPdf, deltaCsv, toleranceApplied,
pdf_md5, csv_md5, json_md5, pdf_sha256, csv_sha256, json_sha256,
link_pdf, link_csv, link_json, link_diff_html, link_diff_json, link_checksums</pre>
      <p style="margin:8px 0 0;font-size:11px;color:#555;"><code>sort</code> vale <code>asc</code>, <code>desc</code> ou <code>none</code>. Células iniciadas por <code>= + - @ tab</code> recebem prefixo <code>'</code> para evitar CSV injection.</p>
      <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:12px;">
        <button id="help-close" type="button" aria-label="Fechar Como funciona">Fechar</button>
      </div>
    </div>
  </div>
  <div id="body"></div>
<script id="run-summary" type="application/json">${summaryJson}</script>
<script>
(function(){
  const errBox = document.getElementById('err');
  let summary = null;
  try { summary = JSON.parse(document.getElementById('run-summary').textContent || 'null'); }
  catch(e){ errBox.style.display='block'; errBox.textContent = 'run-diff-summary.json inválido: ' + (e && e.message || e); }
  if (summary && (!Array.isArray(summary.combos) || !summary.totals)){
    errBox.style.display='block';
    errBox.textContent = 'run-diff-summary.json com formato inesperado (campos "combos"/"totals" ausentes).';
    summary = null;
  }
  const combos = (summary && summary.combos) || [];
  const comboSel = document.getElementById('combo');
  const reasonSel = document.getElementById('reason');
  const body = document.getElementById('body');
  const shareBtn = document.getElementById('share');
  const exportBtn = document.getElementById('export-csv');
  const params = new URLSearchParams(location.search);
  let reasonSort = (params.get('rsort') === 'asc' || params.get('rsort') === 'desc') ? params.get('rsort') : '';

  function esc(v){ return String(v==null?'':v).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c])); }

  function fillCombos(){
    comboSel.innerHTML = '<option value="">— escolher —</option>' +
      combos.map(c => '<option value="' + esc(c.slug) + '">' + esc(c.slug) + ' (' + c.status + ')</option>').join('');
  }
  function fillReasons(combo){
    const all = [...(combo?.divergentReasons||[]).map(r=>({...r,cat:'divergent'})),
                 ...(combo?.toleratedReasons||[]).map(r=>({...r,cat:'tolerated'}))];
    reasonSel.innerHTML = '<option value="">(todos)</option>' +
      all.map(r => '<option value="' + esc(r.reason) + '">' + esc(r.reason) + ' — ' + r.cat + '</option>').join('');
  }
  function renderReasonRow(r, cat){
    return '<tr><td>' + esc(r.reason) + '</td>' +
      '<td><span class="badge ' + (cat==='divergent'?'fail':'warn') + '">' + cat + '</span></td>' +
      '<td>' + r.pdf + '</td><td>' + r.csv + '</td><td>' + r.json + '</td>' +
      '<td>Δpdf=' + r.deltaPdf + ' · Δcsv=' + r.deltaCsv + '</td>' +
      '<td>tol=' + r.toleranceApplied + '</td></tr>';
  }
  function render(){
    const slug = comboSel.value;
    const combo = combos.find(c => c.slug === slug);
    if (!combo){ body.innerHTML = '<div class="empty">Selecione um combo acima.</div>'; return; }
    const reasonName = reasonSel.value;
    const cs = combo.checksums || {};
    const links = combo.links || {};
    let filtered = [...(combo.divergentReasons||[]).map(r=>({...r,cat:'divergent'})),
                    ...(combo.toleratedReasons||[]).map(r=>({...r,cat:'tolerated'}))];
    if (reasonName) filtered = filtered.filter(r => r.reason === reasonName);
    if (reasonSort === 'asc') filtered.sort((a,b) => a.reason.localeCompare(b.reason,'pt-BR',{numeric:true,sensitivity:'base'}));
    else if (reasonSort === 'desc') filtered.sort((a,b) => b.reason.localeCompare(a.reason,'pt-BR',{numeric:true,sensitivity:'base'}));
    const sortAttr = reasonSort==='asc' ? 'ascending' : reasonSort==='desc' ? 'descending' : 'none';
    const reasonsSection = filtered.length
      ? '<table aria-label="Motivos divergentes"><caption class="sr-only">Motivos com contagens PDF/CSV/JSON, deltas e tolerância aplicada. Clique no cabeçalho Motivo para ordenar.</caption><thead><tr><th scope="col" id="th-reason" class="sortable" tabindex="0" aria-sort="' + sortAttr + '" role="columnheader" title="Ordenar por motivo">Motivo</th><th scope="col">Categoria</th><th scope="col">PDF</th><th scope="col">CSV</th><th scope="col">JSON</th><th scope="col">Δ</th><th scope="col">Tolerância</th></tr></thead><tbody>' +
          filtered.map(r => renderReasonRow(r, r.cat)).join('') + '</tbody></table>'
      : '<div class="empty">Nenhuma divergência para este filtro.</div>';
    const checksumRow = (kind) => {
      const c = cs[kind] || {}; const link = links[kind];
      return '<tr><td><strong>' + kind.toUpperCase() + '</strong></td>' +
        '<td><code>' + esc(c.md5 || '—') + '</code></td>' +
        '<td><code>' + esc(c.sha256 || '—') + '</code></td>' +
        '<td>' + (link ? '<a href="' + esc(link) + '">baixar</a>' : '—') + '</td></tr>';
    };
    body.innerHTML =
      '<h2>Combo <code>' + esc(combo.slug) + '</code> — <span class="badge ' +
        (combo.status==='out_of_tolerance'?'fail':combo.status==='within_tolerance'?'warn':'ok') + '">' + combo.status + '</span></h2>' +
      '<dl class="kv">' +
        '<dt>Modo</dt><dd><code>' + esc(combo.comparisonMode) + '</code></dd>' +
        '<dt>Tolerância padrão</dt><dd>' + esc(combo.toleranceConfig?.defaultTolerance) + '</dd>' +
        '<dt>Divergentes / Toleradas</dt><dd>' + combo.counts.divergent + ' / ' + combo.counts.tolerated + '</dd>' +
        '<dt>Snapshot de filtros</dt><dd><pre style="margin:0;white-space:pre-wrap;">' + esc(JSON.stringify(combo.filtersSnapshot||{}, null, 2)) + '</pre></dd>' +
      '</dl>' +
      '<h2>Checksums e artefatos</h2>' +
      '<table aria-label="Checksums e artefatos por formato"><thead><tr><th scope="col">Formato</th><th scope="col">MD5</th><th scope="col">SHA-256</th><th scope="col">Artefato</th></tr></thead><tbody>' +
        checksumRow('pdf') + checksumRow('csv') + checksumRow('json') +
      '</tbody></table>' +
      '<p style="margin-top:10px;">' +
        (links.diffHtml ? '<a href="' + esc(links.diffHtml) + '">Diff HTML completo</a> · ' : '') +
        (links.checksums ? '<a href="' + esc(links.checksums) + '">Checksums (arquivo)</a> · ' : '') +
        (links.diffJson ? '<a href="' + esc(links.diffJson) + '">reason-diff JSON</a>' : '') +
      '</p>' +
      '<h2>Divergências</h2>' + reasonsSection;
    const url = new URL(location.href);
    url.searchParams.set('combo', slug);
    if (reasonName) url.searchParams.set('reason', reasonName); else url.searchParams.delete('reason');
    if (reasonSort) url.searchParams.set('rsort', reasonSort); else url.searchParams.delete('rsort');
    history.replaceState(null, '', url);
    // Wire the sortable Motivo header (rendered fresh each render())
    const th = document.getElementById('th-reason');
    const liveEl = document.getElementById('a11y-live');
    const announce = (msg) => { if (!liveEl) return; liveEl.textContent=''; setTimeout(()=>{ liveEl.textContent = msg; }, 30); };
    if (th){
      const cycle = () => {
        reasonSort = reasonSort === '' ? 'asc' : reasonSort === 'asc' ? 'desc' : '';
        render();
        announce(reasonSort ? ('Motivos ordenados ' + (reasonSort==='asc'?'crescente':'decrescente')) : 'Ordenação de motivos removida');
      };
      th.addEventListener('click', cycle);
      th.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' '){ e.preventDefault(); cycle(); } });
    }
  }

  fillCombos();
  const initialCombo = params.get('combo');
  if (initialCombo && combos.some(c => c.slug === initialCombo)){
    comboSel.value = initialCombo;
    fillReasons(combos.find(c => c.slug === initialCombo));
    const initialReason = params.get('reason');
    if (initialReason) reasonSel.value = initialReason;
  }
  comboSel.addEventListener('change', () => {
    fillReasons(combos.find(c => c.slug === comboSel.value));
    reasonSel.value = ''; render();
  });
  reasonSel.addEventListener('change', render);
  shareBtn.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(location.href); shareBtn.textContent='✓ Copiado'; setTimeout(()=>shareBtn.textContent='🔗 Copiar link',1500); }
    catch { window.prompt('Copie o link:', location.href); }
  });
  function csvCell(v){ const s=v==null?'':String(v); return '"' + s.replace(/"/g,'""').replace(/\\r?\\n/g,' ') + '"'; }
  exportBtn.addEventListener('click', () => {
    const slug = comboSel.value;
    const combo = combos.find(c => c.slug === slug);
    if (!combo){ alert('Selecione um combo antes de exportar.'); return; }
    const reasonName = reasonSel.value;
    const all = [
      ...(combo.divergentReasons||[]).map(r=>({...r,cat:'divergent'})),
      ...(combo.toleratedReasons||[]).map(r=>({...r,cat:'tolerated'})),
    ];
    const rows = reasonName ? all.filter(r => r.reason === reasonName) : all;
    if (!rows.length){ alert('Nada para exportar neste filtro.'); return; }
    const cs = combo.checksums || {}, links = combo.links || {};
    const headers = ['combo','reason','category','pdf','csv','json','deltaPdf','deltaCsv','toleranceApplied',
      'pdf_md5','csv_md5','json_md5','pdf_sha256','csv_sha256','json_sha256',
      'link_pdf','link_csv','link_json','link_diff_html','link_diff_json','link_checksums'];
    const lines = [headers.map(csvCell).join(',')];
    const cksum = (k,a) => (cs[k] && cs[k][a]) || '';
    for (const r of rows){
      lines.push([
        combo.slug, r.reason, r.cat, r.pdf, r.csv, r.json, r.deltaPdf, r.deltaCsv, r.toleranceApplied,
        cksum('pdf','md5'), cksum('csv','md5'), cksum('json','md5'),
        cksum('pdf','sha256'), cksum('csv','sha256'), cksum('json','sha256'),
        links.pdf||'', links.csv||'', links.json||'', links.diffHtml||'', links.diffJson||'', links.checksums||'',
      ].map(csvCell).join(','));
    }
    const safe = (s) => String(s).replace(/[^a-zA-Z0-9._-]+/g,'_').slice(0,80);
    const name = 'diff-detail-' + safe(combo.slug) + (reasonName ? '-' + safe(reasonName) : '-all') + '.csv';
    const blob = new Blob([lines.join('\\n') + '\\n'], { type:'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(()=>URL.revokeObjectURL(a.href), 2000);
  });

  // Overlay de progresso + Como funciona (diff-details)
  const _expOverlay = document.getElementById('export-overlay');
  const _expBar = document.getElementById('export-bar');
  const _expBarWrap = document.getElementById('export-bar-wrap');
  const _expStatus = document.getElementById('export-status');
  const _expTitle = document.getElementById('export-title');
  const _expDesc = document.getElementById('export-desc');
  const _liveEl2 = document.getElementById('a11y-live');
  const announce2 = (m) => { if (!_liveEl2) return; _liveEl2.textContent=''; setTimeout(()=>{ _liveEl2.textContent = m; }, 30); };
  function openExp(t, d){ if (!_expOverlay) return;
    if (_expTitle) _expTitle.textContent = t;
    if (_expDesc) _expDesc.textContent = d;
    if (_expBar) _expBar.style.width='0%';
    if (_expBarWrap) _expBarWrap.setAttribute('aria-valuenow','0');
    if (_expStatus) _expStatus.textContent='Iniciando…';
    _expOverlay.style.display='flex'; _expOverlay.setAttribute('aria-hidden','false');
  }
  function progExp(done, total){
    const pct = total>0 ? Math.min(100, Math.round(done*100/total)) : 100;
    if (_expBar) _expBar.style.width = pct+'%';
    if (_expBarWrap) _expBarWrap.setAttribute('aria-valuenow', String(pct));
    if (_expStatus) _expStatus.textContent = done+' / '+total+' ('+pct+'%)';
  }
  function closeExp(){ if (!_expOverlay) return; _expOverlay.style.display='none'; _expOverlay.setAttribute('aria-hidden','true'); }

  const exportReasonsBtn = document.getElementById('export-csv-reasons');
  if (exportReasonsBtn) exportReasonsBtn.addEventListener('click', async () => {
    const slug = comboSel.value;
    const combo = combos.find(c => c.slug === slug);
    if (!combo){ alert('Selecione um combo antes de exportar.'); return; }
    const reasonName = reasonSel.value;
    let items = [
      ...(combo.divergentReasons||[]).map(r=>({...r,cat:'divergent'})),
      ...(combo.toleratedReasons||[]).map(r=>({...r,cat:'tolerated'})),
    ];
    if (reasonName) items = items.filter(r => r.reason === reasonName);
    if (reasonSort === 'asc') items.sort((a,b) => a.reason.localeCompare(b.reason,'pt-BR',{numeric:true,sensitivity:'base'}));
    else if (reasonSort === 'desc') items.sort((a,b) => b.reason.localeCompare(a.reason,'pt-BR',{numeric:true,sensitivity:'base'}));
    if (!items.length){ alert('Nada para exportar neste filtro.'); return; }
    const cs = combo.checksums || {}, links = combo.links || {};
    const cksum = (k,a) => (cs[k] && cs[k][a]) || '';
    const headers = ['combo','reason','category','sort','pdf','csv','json','deltaPdf','deltaCsv','toleranceApplied',
      'pdf_md5','csv_md5','json_md5','pdf_sha256','csv_sha256','json_sha256',
      'link_pdf','link_csv','link_json','link_diff_html','link_diff_json','link_checksums'];
    const lines = [headers.map(csvCell).join(',')];
    openExp('Gerando CSV de motivos…', 'Serializando ' + items.length + ' motivo(s) do combo ' + combo.slug + '.');
    announce2('Gerando CSV de motivos: ' + items.length + ' linha(s)');
    exportReasonsBtn.setAttribute('aria-busy','true'); exportReasonsBtn.disabled = true;
    try {
      const chunk = 500;
      for (let i=0;i<items.length;i+=chunk){
        const end = Math.min(items.length, i+chunk);
        for (let j=i;j<end;j++){
          const r = items[j];
          lines.push([
            combo.slug, r.reason, r.cat, reasonSort || 'none',
            r.pdf, r.csv, r.json, r.deltaPdf, r.deltaCsv, r.toleranceApplied,
            cksum('pdf','md5'), cksum('csv','md5'), cksum('json','md5'),
            cksum('pdf','sha256'), cksum('csv','sha256'), cksum('json','sha256'),
            links.pdf||'', links.csv||'', links.json||'', links.diffHtml||'', links.diffJson||'', links.checksums||'',
          ].map(csvCell).join(','));
        }
        progExp(end, items.length);
        if (end < items.length) await new Promise(r => setTimeout(r, 0));
      }
      const safe = (s) => String(s).replace(/[^a-zA-Z0-9._-]+/g,'_').slice(0,80);
      const name = 'diff-motivos-' + safe(combo.slug) + (reasonName ? '-' + safe(reasonName) : '-todos') + (reasonSort?('-'+reasonSort):'') + '.csv';
      const blob = new Blob([lines.join('\\n') + '\\n'], { type:'text/csv;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(()=>URL.revokeObjectURL(a.href), 2000);
      announce2('CSV de motivos exportado (' + items.length + ' linha(s))');
    } finally {
      closeExp();
      exportReasonsBtn.removeAttribute('aria-busy'); exportReasonsBtn.disabled = false;
    }
  });

  // Modal "Como funciona" — foco preso, retorno ao elemento anterior, Esc.
  const helpOverlay = document.getElementById('help-overlay');
  const helpBtn = document.getElementById('help-how');
  const helpCloseBtn = document.getElementById('help-close');
  let helpPrevFocus = null;
  function helpFocusables(){
    if (!helpOverlay) return [];
    return Array.from(helpOverlay.querySelectorAll(
      'a[href],button:not([disabled]),textarea:not([disabled]),input:not([disabled]),select:not([disabled]),[tabindex]:not([tabindex="-1"])'
    ));
  }
  function openHelp(){ if (!helpOverlay) return;
    helpPrevFocus = document.activeElement;
    helpOverlay.style.display='flex'; helpOverlay.setAttribute('aria-hidden','false');
    const f = helpFocusables();
    (f[0] || helpCloseBtn || helpOverlay).focus();
    announce2('Documentação aberta: colunas do CSV de motivos');
  }
  function closeHelp(){ if (!helpOverlay) return;
    helpOverlay.style.display='none'; helpOverlay.setAttribute('aria-hidden','true');
    const back = (helpPrevFocus && document.contains(helpPrevFocus)) ? helpPrevFocus : helpBtn;
    helpPrevFocus = null;
    if (back && typeof back.focus === 'function') back.focus();
  }
  if (helpBtn) helpBtn.addEventListener('click', openHelp);
  if (helpCloseBtn) helpCloseBtn.addEventListener('click', closeHelp);
  if (helpOverlay) helpOverlay.addEventListener('click', (e) => { if (e.target === helpOverlay) closeHelp(); });
  if (helpOverlay) helpOverlay.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab') return;
    const f = helpFocusables();
    if (!f.length){ e.preventDefault(); return; }
    const first = f[0], last = f[f.length-1];
    const active = document.activeElement;
    if (e.shiftKey && (active === first || !helpOverlay.contains(active))){ e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && (active === last || !helpOverlay.contains(active))){ e.preventDefault(); first.focus(); }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && helpOverlay && helpOverlay.style.display === 'flex'){ e.preventDefault(); closeHelp(); return; }
    const t = e.target;
    const inField = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT');
    if (!inField && (e.key === 'h' || e.key === 'H') && !e.ctrlKey && !e.metaKey && !e.altKey){
      e.preventDefault(); openHelp();
    }
  });

  render();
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
  const detailsPath = join(args.out, "diff-details.html");
  const resumoPath = join(args.out, "resumo.md");
  const runSummaryPath = join(args.out, "run-diff-summary.json");
  const summary = buildRunSummary(diffs, args.out, args.runId);

  // Se já existir um run-diff-comparison.json na pasta de saída (gerado
  // por scripts/compare-runs.ts), embute no index para o toggle usar.
  let comparison: unknown | null = null;
  try {
    comparison = JSON.parse(await readFile(join(args.out, "run-diff-comparison.json"), "utf8"));
  } catch {
    comparison = null;
  }

  await writeFile(indexPath, renderIndexHtml(diffs, args.out, args.runId, summary, comparison));
  await writeFile(detailsPath, renderDiffDetailsHtml(summary, args.runId));
  await writeFile(resumoPath, renderResumoMd(diffs, args.out, args.runId));
  await writeFile(runSummaryPath, JSON.stringify(summary, null, 2));

  const failed = summary.totals.outOfTolerance;
  console.log(
    `Encontrados ${diffs.length} diffs (${failed} fora da tolerância, ${summary.totals.withinTolerance} toleradas).`,
  );
  console.log(`  ${indexPath}`);
  console.log(`  ${detailsPath}`);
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
