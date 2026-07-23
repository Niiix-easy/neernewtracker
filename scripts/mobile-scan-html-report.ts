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
  const rows = data.failures
    .map((f) => {
      const off = (f.offenders ?? [])
        .map(
          (o) =>
            `<li><code>${esc(o.tag)}</code> — ${esc(o.text || "(sem texto)")} <span class="muted">[${o.rect.x},${o.rect.y} · ${o.rect.w}×${o.rect.h}]</span></li>`,
        )
        .join("");
      const img = f.screenshot
        ? `<img loading="lazy" src="${f.screenshot}" alt="Screenshot ${esc(f.route)}" />`
        : `<div class="muted">sem screenshot</div>`;
      return `
        <section class="card">
          <header>
            <h2>${esc(f.route)}</h2>
            <div class="meta">viewport ${f.innerWidth ?? "?"}px · scrollWidth ${f.scrollWidth ?? "?"}px · ${f.offenders?.length ?? 0} offenders</div>
          </header>
          <div class="grid">
            <div class="shot">${img}</div>
            <div class="details">
              <h3>Elementos que estouram</h3>
              <ul>${off || "<li class='muted'>—</li>"}</ul>
              <p class="muted">origem: ${esc(f.sourceFile)}</p>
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
  .card { background: #1e293b; border: 1px solid #334155; border-radius: 8px; padding: 16px; margin-bottom: 16px; }
  .card header { border-bottom: 1px solid #334155; padding-bottom: 8px; margin-bottom: 12px; }
  .card h2 { margin: 0; font-size: 16px; font-family: monospace; color: #f87171; }
  .meta { font-size: 12px; color: #94a3b8; margin-top: 4px; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
  @media (max-width: 900px) { .grid { grid-template-columns: 1fr; } }
  .shot img { width: 100%; max-width: 375px; border: 1px solid #334155; border-radius: 4px; }
  .details ul { padding-left: 20px; font-family: monospace; font-size: 12px; }
  .muted { color: #64748b; font-size: 12px; }
  .actions { margin: 16px 0; }
  button { background: #3b82f6; color: white; border: 0; padding: 8px 14px; border-radius: 6px; cursor: pointer; font: inherit; }
  button:hover { background: #2563eb; }
  code { background: rgba(148,163,184,0.15); padding: 1px 4px; border-radius: 3px; }
</style>
</head>
<body>
  <h1>Varredura mobile — ${data.totalFailures} rota(s) com problema</h1>
  <div class="summary">
    <div>Gerado em <strong>${esc(data.generatedAt)}</strong></div>
    <div class="muted">Cada card mostra a rota, o screenshot capturado no viewport 375×812 e os elementos interativos que ultrapassam a largura visível.</div>
  </div>
  <div class="actions">
    <button onclick="downloadSelf()">Baixar este relatório (HTML)</button>
    <button onclick="downloadJson()">Baixar JSON</button>
  </div>
  ${data.totalFailures === 0 ? '<p class="muted">Nenhuma falha detectada 🎉</p>' : rows}
<script id="report-json" type="application/json">${esc(JSON.stringify(data))}</script>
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
</script>
</body>
</html>`;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
