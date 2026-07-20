/**
 * Gera relatório PDF de uptime e latência por provedor.
 *
 * Recursos:
 *  - Resumo agregado por provedor (uptime, média, p95, incidentes).
 *  - Detalhamento de incidentes.
 *  - Filtros por provedor e por tipo de evento (error/denied/timeout).
 *  - Rodapé em todas as páginas com intervalo de datas e timestamp
 *    de geração.
 */
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import {
  getHistory, avgLatency, classifyEvent,
  type Sample, type EventKind,
} from "@/lib/api-status-history";
import { groupIncidents } from "@/lib/incident-grouping";

export type ReportInput = {
  integrations: { key: string; name: string; category: string }[];
  periodMs: number;
  periodLabel: string;
  /** Filtra provedores (por key). Vazio/undefined = todos. */
  providerFilter?: string[];
  /** Filtra tipos de evento a considerar (down/degraded). Vazio = todos. */
  eventTypeFilter?: EventKind[];
};

function uptimePct(samples: Sample[]): number {
  const measured = samples.filter((s) => s.status !== "checking");
  if (!measured.length) return 0;
  const up = measured.filter((s) => s.status === "ok").length;
  return Math.round((up / measured.length) * 10000) / 100;
}

function countStatusChanges(samples: Sample[]): number {
  let n = 0;
  for (let i = 1; i < samples.length; i++) {
    if (samples[i].status !== samples[i - 1].status) n++;
  }
  return n;
}

function detectAnomalies(samples: Sample[]): number {
  const lat = samples.map((s) => s.latencyMs).filter((x): x is number => typeof x === "number");
  if (lat.length < 5) return 0;
  const mean = lat.reduce((a, b) => a + b, 0) / lat.length;
  const std = Math.sqrt(lat.reduce((a, b) => a + (b - mean) ** 2, 0) / lat.length);
  const threshold = mean + 2 * std;
  return lat.filter((x) => x > threshold).length;
}

export function percentile(values: number[], p: number): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return Math.round(sorted[Math.max(0, idx)]);
}

function filterByEvent(samples: Sample[], allow: EventKind[] | undefined): Sample[] {
  if (!allow || !allow.length) return samples;
  return samples.filter((s) => {
    if (s.status === "ok" || s.status === "checking") return true;
    return allow.includes(classifyEvent(s));
  });
}

function drawFooter(doc: jsPDF, opts: {
  periodLabel: string;
  rangeStart: Date;
  rangeEnd: Date;
  generatedAt: Date;
  providerFilter?: string[];
  eventTypeFilter?: EventKind[];
}) {
  const pageCount = doc.getNumberOfPages();
  const w = doc.internal.pageSize.getWidth();
  const h = doc.internal.pageSize.getHeight();
  const providers = opts.providerFilter?.length ? opts.providerFilter.join(", ") : "todos";
  const events = opts.eventTypeFilter?.length ? opts.eventTypeFilter.join(", ") : "todos";
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setFontSize(8);
    doc.setTextColor(120);
    const line1 = `Intervalo: ${opts.rangeStart.toLocaleString("pt-BR")} → ${opts.rangeEnd.toLocaleString("pt-BR")} (${opts.periodLabel})`;
    const line2 = `Gerado em ${opts.generatedAt.toLocaleString("pt-BR")}  ·  Provedores: ${providers}  ·  Eventos: ${events}`;
    const line3 = `Página ${i} de ${pageCount}`;
    doc.text(line1, 40, h - 32);
    doc.text(line2, 40, h - 20);
    doc.text(line3, w - 40, h - 20, { align: "right" });
    doc.setTextColor(0);
  }
}

export function generateUptimeReport(input: ReportInput): Blob {
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  const now = new Date();
  const rangeStart = new Date(Date.now() - input.periodMs);

  const providerSet = new Set(input.providerFilter ?? []);
  const integrations = input.integrations.filter(
    (i) => providerSet.size === 0 || providerSet.has(i.key),
  );

  doc.setFontSize(18);
  doc.text("NerTracker — Relatório de Uptime & Latência", 40, 50);
  doc.setFontSize(10);
  doc.setTextColor(120);
  doc.text(
    `Período: ${input.periodLabel}  ·  Gerado em ${now.toLocaleString("pt-BR")}`,
    40,
    68,
  );
  doc.setTextColor(0);

  // Resumo agregado por provedor (uptime, média, p95, incidentes).
  const summaryRows = integrations.map((it) => {
    const raw = getHistory(it.key, input.periodMs);
    const samples = filterByEvent(raw, input.eventTypeFilter);
    const lat = samples.map((s) => s.latencyMs).filter((x): x is number => typeof x === "number");
    const avg = avgLatency(samples, samples.length) ?? 0;
    const p95 = percentile(lat, 95);
    const incidents = groupIncidents(it.key, it.name, samples).length;
    return [
      it.name,
      it.category,
      `${uptimePct(samples).toFixed(2)}%`,
      String(samples.length),
      `${avg} ms`,
      `${p95} ms`,
      String(incidents),
    ];
  });

  autoTable(doc, {
    startY: 90,
    head: [[
      "Provedor", "Categoria", "Uptime", "Amostras",
      "Latência média", "Latência p95", "Incidentes",
    ]],
    body: summaryRows,
    styles: { fontSize: 9 },
    headStyles: { fillColor: [30, 41, 59] },
    theme: "grid",
  });

  // Detalhes adicionais (mudanças de status + anomalias) na tabela extra.
  const detailRows = integrations.map((it) => {
    const raw = getHistory(it.key, input.periodMs);
    const samples = filterByEvent(raw, input.eventTypeFilter);
    return [
      it.name,
      String(countStatusChanges(samples)),
      String(detectAnomalies(samples)),
    ];
  });
  let y = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 200;
  autoTable(doc, {
    startY: y + 20,
    head: [["Provedor", "Mudanças de status", "Anomalias (>μ+2σ)"]],
    body: detailRows,
    styles: { fontSize: 9 },
    headStyles: { fillColor: [51, 65, 85] },
    theme: "striped",
  });
  y = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 60;

  // Detalhamento de incidentes por integração.
  y += 30;
  doc.setFontSize(13);
  doc.text("Incidentes detalhados", 40, y);
  y += 10;

  for (const it of integrations) {
    const raw = getHistory(it.key, input.periodMs);
    const samples = filterByEvent(raw, input.eventTypeFilter);
    const incidents = groupIncidents(it.key, it.name, samples);
    if (!incidents.length) continue;
    const body = incidents.map((inc) => [
      new Date(inc.startTs).toLocaleString("pt-BR"),
      `${Math.max(1, Math.round((inc.endTs - inc.startTs) / 1000))}s`,
      inc.worst,
      String(inc.count),
    ]);
    autoTable(doc, {
      startY: y + 10,
      head: [[`${it.name} — Início`, "Duração", "Pior status", "Amostras"]],
      body,
      styles: { fontSize: 8 },
      headStyles: { fillColor: [71, 85, 105] },
      theme: "striped",
    });
    y = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 60;
  }

  drawFooter(doc, {
    periodLabel: input.periodLabel,
    rangeStart,
    rangeEnd: now,
    generatedAt: now,
    providerFilter: input.providerFilter,
    eventTypeFilter: input.eventTypeFilter,
  });

  return doc.output("blob");
}

export function downloadReport(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Gera um CSV equivalente ao PDF de uptime, com os mesmos filtros de
 * provedor e tipo de evento. Uma linha por provedor + linhas de incidentes.
 * Escapa fórmulas (CWE-1236) prefixando com aspa simples.
 */
export function generateUptimeCsv(input: ReportInput): Blob {
  const providerSet = new Set(input.providerFilter ?? []);
  const integrations = input.integrations.filter(
    (i) => providerSet.size === 0 || providerSet.has(i.key),
  );
  const esc = (v: string | number): string => {
    let s = String(v);
    if (s.length > 0 && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    if (/[",\n;]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
    return s;
  };
  const now = new Date();
  const rangeStart = new Date(Date.now() - input.periodMs);
  const providers = input.providerFilter?.length ? input.providerFilter.join("|") : "todos";
  const events = input.eventTypeFilter?.length ? input.eventTypeFilter.join("|") : "todos";

  const lines: string[] = [];
  lines.push(
    `# NerTracker — Uptime & Latencia`,
    `# Intervalo,${esc(rangeStart.toISOString())},${esc(now.toISOString())},${esc(input.periodLabel)}`,
    `# Gerado em,${esc(now.toISOString())}`,
    `# Provedores,${esc(providers)}`,
    `# Eventos,${esc(events)}`,
    "",
    "secao,provedor,categoria,uptime_pct,amostras,latencia_media_ms,latencia_p95_ms,incidentes,mudancas_status,anomalias,inicio,duracao_s,pior_status",
  );
  for (const it of integrations) {
    const raw = getHistory(it.key, input.periodMs);
    const samples = filterByEvent(raw, input.eventTypeFilter);
    const lat = samples.map((s) => s.latencyMs).filter((x): x is number => typeof x === "number");
    const avg = avgLatency(samples, samples.length) ?? 0;
    const p95 = percentile(lat, 95);
    const incidents = groupIncidents(it.key, it.name, samples);
    lines.push([
      "resumo", esc(it.name), esc(it.category),
      esc(uptimePct(samples).toFixed(2)), esc(samples.length),
      esc(avg), esc(p95), esc(incidents.length),
      esc(countStatusChanges(samples)), esc(detectAnomalies(samples)),
      "", "", "",
    ].join(","));
    for (const inc of incidents) {
      const dur = Math.max(1, Math.round((inc.endTs - inc.startTs) / 1000));
      lines.push([
        "incidente", esc(it.name), esc(it.category),
        "", "", "", "", "", "", "",
        esc(new Date(inc.startTs).toISOString()), esc(dur), esc(inc.worst),
      ].join(","));
    }
  }
  return new Blob(["\uFEFF" + lines.join("\n") + "\n"], { type: "text/csv;charset=utf-8" });
}
