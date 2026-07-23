/**
 * Gera SVGs simples de "timeline" e "heatmap" escopados a duas execuções
 * (cmpA/cmpB) selecionadas no CompareView. As exportações usam nomes de
 * arquivo consistentes: método/rota + viewportA/viewportB + statusA/statusB
 * + timestamps das duas execuções.
 */
export type CompareChartInput = {
  method: string;
  path: string;
  a: { ranAt: number; viewport: string; status: number; durationMs: number; ok: boolean; timedOut?: boolean };
  b: { ranAt: number; viewport: string; status: number; durationMs: number; ok: boolean; timedOut?: boolean };
};

function esc(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);
}

/**
 * Timeline: 2 pontos (B → A) mostrando latência (ms). Cor por estado (ok/timeout/error).
 */
export function renderCompareTimelineSvg(input: CompareChartInput): string {
  const w = 480, h = 180, padL = 48, padR = 12, padT = 20, padB = 32;
  const maxLat = Math.max(1, input.a.durationMs, input.b.durationMs) * 1.1;
  const y = (v: number) => padT + (h - padT - padB) * (1 - v / maxLat);
  const xB = padL + 20, xA = w - padR - 20;
  const color = (p: CompareChartInput["a"]) => (p.timedOut ? "#f97316" : p.ok ? "#059669" : "#dc2626");

  const parts: string[] = [];
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" font-family="ui-sans-serif, system-ui" font-size="10">`);
  parts.push(`<rect width="${w}" height="${h}" fill="#ffffff"/>`);
  parts.push(`<text x="${w / 2}" y="14" text-anchor="middle" font-weight="600">${esc(input.method)} ${esc(input.path)} — Timeline</text>`);
  // eixos
  parts.push(`<line x1="${padL}" y1="${padT}" x2="${padL}" y2="${h - padB}" stroke="#94a3b8"/>`);
  parts.push(`<line x1="${padL}" y1="${h - padB}" x2="${w - padR}" y2="${h - padB}" stroke="#94a3b8"/>`);
  parts.push(`<text x="4" y="${padT + 4}" fill="#475569">${Math.round(maxLat)}ms</text>`);
  parts.push(`<text x="4" y="${h - padB}" fill="#475569">0ms</text>`);
  // conector
  parts.push(`<line x1="${xB}" y1="${y(input.b.durationMs)}" x2="${xA}" y2="${y(input.a.durationMs)}" stroke="#64748b" stroke-dasharray="4 3"/>`);
  // pontos
  parts.push(`<circle cx="${xB}" cy="${y(input.b.durationMs)}" r="6" fill="${color(input.b)}"/>`);
  parts.push(`<circle cx="${xA}" cy="${y(input.a.durationMs)}" r="6" fill="${color(input.a)}"/>`);
  // labels
  parts.push(`<text x="${xB}" y="${h - padB + 14}" text-anchor="middle" fill="#334155">B: ${esc(input.b.viewport)} · ${input.b.status}</text>`);
  parts.push(`<text x="${xB}" y="${h - padB + 26}" text-anchor="middle" fill="#64748b">${input.b.durationMs}ms</text>`);
  parts.push(`<text x="${xA}" y="${h - padB + 14}" text-anchor="middle" fill="#334155">A: ${esc(input.a.viewport)} · ${input.a.status}</text>`);
  parts.push(`<text x="${xA}" y="${h - padB + 26}" text-anchor="middle" fill="#64748b">${input.a.durationMs}ms</text>`);
  parts.push(`</svg>`);
  return parts.join("");
}

/**
 * Heatmap: 2 células (B, A) coloridas por severidade (ok=verde, timeout=laranja,
 * error=vermelho), rotuladas com o status HTTP. Mantém o mesmo idioma visual
 * do heatmap principal.
 */
export function renderCompareHeatmapSvg(input: CompareChartInput): string {
  const w = 320, h = 140;
  const cellW = 120, cellH = 60, gap = 20, offX = (w - (cellW * 2 + gap)) / 2, offY = 44;
  const cellColor = (p: CompareChartInput["a"]) => (p.timedOut ? "#fb923c" : p.ok ? "#10b981" : "#ef4444");

  const parts: string[] = [];
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" font-family="ui-sans-serif, system-ui" font-size="11">`);
  parts.push(`<rect width="${w}" height="${h}" fill="#ffffff"/>`);
  parts.push(`<text x="${w / 2}" y="18" text-anchor="middle" font-weight="600">${esc(input.method)} ${esc(input.path)} — Heatmap</text>`);
  parts.push(`<text x="${offX + cellW / 2}" y="38" text-anchor="middle" fill="#475569">B · ${esc(input.b.viewport)}</text>`);
  parts.push(`<text x="${offX + cellW + gap + cellW / 2}" y="38" text-anchor="middle" fill="#475569">A · ${esc(input.a.viewport)}</text>`);
  parts.push(`<rect x="${offX}" y="${offY}" width="${cellW}" height="${cellH}" fill="${cellColor(input.b)}" rx="4"/>`);
  parts.push(`<rect x="${offX + cellW + gap}" y="${offY}" width="${cellW}" height="${cellH}" fill="${cellColor(input.a)}" rx="4"/>`);
  parts.push(`<text x="${offX + cellW / 2}" y="${offY + cellH / 2 + 4}" text-anchor="middle" fill="#ffffff" font-weight="700">${input.b.status}</text>`);
  parts.push(`<text x="${offX + cellW + gap + cellW / 2}" y="${offY + cellH / 2 + 4}" text-anchor="middle" fill="#ffffff" font-weight="700">${input.a.status}</text>`);
  parts.push(`</svg>`);
  return parts.join("");
}

/**
 * Nome de arquivo consistente com a seleção cmpA/cmpB.
 *   compare_<method>_<path>_<chart>_vp-<vpA>-vs-<vpB>_st-<stA>-<stB>_ts-<tsA>-<tsB>.<ext>
 */
export function compareChartFilename(
  input: CompareChartInput,
  chart: "timeline" | "heatmap",
  ext: "png" | "svg",
): string {
  const safe = `${input.method}_${input.path}`.replace(/[^a-z0-9]+/gi, "_").replace(/^_+|_+$/g, "");
  return [
    "compare",
    safe,
    chart,
    `vp-${input.a.viewport}-vs-${input.b.viewport}`,
    `st-${input.a.status}-${input.b.status}`,
    `ts-${input.a.ranAt}-${input.b.ranAt}`,
  ].join("_") + `.${ext}`;
}
