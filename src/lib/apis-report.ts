/**
 * Gera relatório PDF de uptime e latência por provedor, incluindo
 * resumo de mudanças de status e anomalias, a partir do histórico
 * local persistido em `api-status-history`.
 */
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import { getHistory, avgLatency, type Sample } from "@/lib/api-status-history";
import { groupIncidents } from "@/lib/incident-grouping";

export type ReportInput = {
  integrations: { key: string; name: string; category: string }[];
  periodMs: number;
  periodLabel: string;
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

export function generateUptimeReport(input: ReportInput): Blob {
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  const now = new Date();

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

  const rows = input.integrations.map((it) => {
    const samples = getHistory(it.key, input.periodMs);
    const avg = avgLatency(samples, samples.length) ?? 0;
    const changes = countStatusChanges(samples);
    const anomalies = detectAnomalies(samples);
    const incidents = groupIncidents(it.key, it.name, samples).length;
    return [
      it.name,
      it.category,
      `${uptimePct(samples).toFixed(2)}%`,
      String(samples.length),
      `${avg} ms`,
      String(changes),
      String(anomalies),
      String(incidents),
    ];
  });

  autoTable(doc, {
    startY: 90,
    head: [[
      "Provedor", "Categoria", "Uptime", "Amostras",
      "Latência média", "Mudanças de status", "Anomalias (>μ+2σ)", "Incidentes",
    ]],
    body: rows,
    styles: { fontSize: 9 },
    headStyles: { fillColor: [30, 41, 59] },
    theme: "grid",
  });

  // Detalhamento de incidentes por integração.
  let y = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 200;
  y += 30;
  doc.setFontSize(13);
  doc.text("Incidentes detalhados", 40, y);
  y += 10;

  for (const it of input.integrations) {
    const samples = getHistory(it.key, input.periodMs);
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

  return doc.output("blob");
}

export function downloadReport(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
