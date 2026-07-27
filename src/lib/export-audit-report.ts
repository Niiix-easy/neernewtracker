/**
 * Relatório de auditoria do export (HTML/PDF).
 *
 * Reúne, para uma mesma correlação exibida no painel:
 * - a entrada de auditoria local (status, tentativas, duração, bytes, SHA-256);
 * - a linha do tempo do export;
 * - os registros por job_id gravados no backend (modo detalhado), quando houver.
 *
 * Não envia e-mail nem depende de rede para o formato HTML — o PDF é gerado
 * no próprio navegador com jsPDF.
 */
import {
  listBgCsvExportAudit, formatBytes, formatDuration,
  BG_CSV_TIMELINE_LABELS,
  type BgCsvAuditEntry, type BgCsvTimelineEvent,
} from "@/lib/background-export";

export type ExportAuditJobRecord = {
  job_id: string;
  job_status: string;
  attempts: number | null;
  error_message: string | null;
  job_started_at: string | null;
  job_finished_at: string | null;
  created_at?: string | null;
};

export type ExportAuditReportInput = {
  correlationId: string;
  entries: BgCsvAuditEntry[];
  timeline: BgCsvTimelineEvent[];
  jobRecords: ExportAuditJobRecord[];
  generatedAt?: number;
  /** Filtros usados no export (exibidos na aba de resumo). */
  filters?: Record<string, unknown>;
  /** Quando definido (1-based), o relatório cobre apenas essa tentativa. */
  attemptIndex?: number;
};

const STATUS_LABEL: Record<string, string> = {
  success: "Concluído",
  error: "Falha",
  canceled: "Cancelado",
};

/** Seleciona as entradas de auditoria local pertencentes à mesma correlação (inclui reexecuções `~r`). */
export function selectAuditEntries(correlationId: string, all = listBgCsvExportAudit()): BgCsvAuditEntry[] {
  const base = correlationId.split("~")[0];
  return all
    .filter((e) => e.correlationId === correlationId || e.correlationId.split("~")[0] === base)
    .sort((a, b) => a.at - b.at);
}

/**
 * Restringe o relatório a uma tentativa específica (1-based) da mesma correlação.
 * A linha do tempo passa a ser a registrada naquela tentativa, quando existir.
 */
export function selectAttempt(input: ExportAuditReportInput, attemptIndex: number): ExportAuditReportInput {
  const entry = input.entries[attemptIndex - 1];
  if (!entry) throw new Error(`Tentativa ${attemptIndex} não encontrada para ${input.correlationId}`);
  const isLast = attemptIndex === input.entries.length;
  const timeline: BgCsvTimelineEvent[] = entry.timeline?.length
    ? entry.timeline.map((t) => ({
        at: t.at, kind: t.kind, label: BG_CSV_TIMELINE_LABELS[t.kind] ?? t.kind, detail: t.detail,
      }))
    : isLast ? input.timeline : [];
  return { ...input, entries: [entry], timeline, attemptIndex };
}


function esc(v: unknown): string {
  return String(v ?? "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function ts(at: number | string | null | undefined): string {
  if (at == null || at === "") return "—";
  const d = typeof at === "number" ? new Date(at) : new Date(at);
  if (Number.isNaN(d.getTime())) return String(at);
  return d.toLocaleString("pt-BR", { hour12: false });
}

/** Linhas resumidas de cada tentativa/execução, usadas no HTML e no PDF. */
export function buildAuditSummaryRows(input: ExportAuditReportInput): string[][] {
  return input.entries.map((e) => [
    ts(e.at),
    e.correlationId,
    (e.formato ?? "csv").toUpperCase(),
    STATUS_LABEL[e.status] ?? e.status,
    String(e.attempts ?? 0),
    e.durationMs != null ? formatDuration(e.durationMs) : "—",
    e.bytes != null ? formatBytes(e.bytes) : "—",
    e.sha256 ?? "—",
    e.verificacao ?? "—",
    e.rootCause ?? e.error ?? "—",
  ]);
}

export const AUDIT_SUMMARY_HEADERS = [
  "Quando", "Correlação", "Formato", "Status", "Tentativas",
  "Duração", "Tamanho", "SHA-256", "Verificação", "Erro / causa raiz",
];

export const AUDIT_JOB_HEADERS = ["job_id", "Status", "Tentativas", "Início", "Fim", "Erro"];

export function buildJobRows(input: ExportAuditReportInput, jobId?: string | null): string[][] {
  return input.jobRecords
    .filter((r) => !jobId || r.job_id === jobId)
    .map((r) => [
      r.job_id,
      r.job_status,
      String(r.attempts ?? 0),
      ts(r.job_started_at),
      ts(r.job_finished_at),
      r.error_message ?? "—",
    ]);
}


export const AUDIT_TIMELINE_HEADERS = ["Quando", "Etapa", "Detalhe"];

export function buildTimelineRows(input: ExportAuditReportInput): string[][] {
  return input.timeline.map((ev) => [
    ts(ev.at),
    BG_CSV_TIMELINE_LABELS[ev.kind] ?? ev.kind,
    ev.detail ?? "—",
  ]);
}

/* ---------- Aba de resumo (campos principais do export) ---------- */

export const AUDIT_OVERVIEW_HEADERS = ["Campo", "Valor"];

/** Campos principais do export exibidos antes da seção detalhada. */
export function buildOverviewRows(input: ExportAuditReportInput): string[][] {
  const entries = input.entries;
  const last = entries[entries.length - 1];
  const success = [...entries].reverse().find((e) => e.status === "success");
  const ref = success ?? last;
  const totalMs = entries.reduce((acc, e) => acc + (e.durationMs ?? 0), 0);
  const filters = input.filters ?? (ref
    ? {
        periodo_id: ref.periodoId,
        status_selecionados: ref.statusFiltro,
        escopo: ref.escopo,
        jobs: ref.jobs,
        inclui_job_ids: ref.incluiJobIds,
      }
    : {});
  const filtersText = Object.entries(filters)
    .map(([k, v]) => `${k}=${typeof v === "object" && v !== null ? JSON.stringify(v) : String(v)}`)
    .join("; ") || "—";

  return [
    ["Correlação", input.correlationId],
    ["Tentativa", input.attemptIndex ? `#${input.attemptIndex}` : `todas (${entries.length})`],
    ["Formato", (ref?.formato ?? "csv").toUpperCase()],
    ["Arquivo", ref?.filename ?? "—"],
    ["Status final", ref ? (STATUS_LABEL[ref.status] ?? ref.status) : "—"],
    ["Filtros usados", filtersText],
    ["Duração total", totalMs > 0 ? formatDuration(totalMs) : "—"],
    ["Tamanho", ref?.bytes != null ? formatBytes(ref.bytes) : "—"],
    ["SHA-256", ref?.sha256 ?? "—"],
    ["Verificação SHA-256", ref?.verificacao ?? "—"],
    ["Registros por job_id", String(input.jobRecords.length)],
    ["Eventos na linha do tempo", String(input.timeline.length)],
  ];
}

function table(headers: string[], rows: string[][], empty: string): string {

  if (rows.length === 0) return `<p class="empty">${esc(empty)}</p>`;
  return `<table><thead><tr>${headers.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${rows
    .map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`)
    .join("")}</tbody></table>`;
}

/** Seções disponíveis no relatório HTML (usadas pelos filtros da prévia). */
export type AuditReportSection = "resumo" | "execucoes" | "timeline" | "job_ids";
export const AUDIT_REPORT_SECTIONS: AuditReportSection[] = ["resumo", "execucoes", "timeline", "job_ids"];

export type AuditReportViewOptions = {
  /** Seções exibidas. Padrão: todas. */
  sections?: AuditReportSection[];
  /** Quando definido, mostra apenas esse job_id na seção de jobs. */
  jobId?: string | null;
  /** Renderiza as seções em blocos colapsáveis (<details>). */
  collapsible?: boolean;
  /** Seções que iniciam abertas quando `collapsible`. Padrão: todas visíveis. */
  openSections?: AuditReportSection[];
};

const SECTION_TITLES: Record<AuditReportSection, string> = {
  resumo: "Resumo do export",
  execucoes: "Execuções",
  timeline: "Linha do tempo",
  job_ids: "Status por job_id",
};

/** Gera o relatório completo em HTML autocontido (sem recursos externos). */
export function buildExportAuditReportHtml(
  input: ExportAuditReportInput,
  view: AuditReportViewOptions = {},
): string {
  const generatedAt = input.generatedAt ?? Date.now();
  const last = input.entries[input.entries.length - 1];
  const ok = input.entries.filter((e) => e.status === "success").length;
  const fail = input.entries.filter((e) => e.status === "error").length;
  const cancel = input.entries.filter((e) => e.status === "canceled").length;

  const sections = view.sections?.length ? view.sections : AUDIT_REPORT_SECTIONS;
  const open = view.openSections ?? sections;
  const body: Record<AuditReportSection, string> = {
    resumo: table(AUDIT_OVERVIEW_HEADERS, buildOverviewRows(input), "Sem dados de resumo."),
    execucoes: table(AUDIT_SUMMARY_HEADERS, buildAuditSummaryRows(input), "Nenhuma execução registrada para esta correlação."),
    timeline: table(AUDIT_TIMELINE_HEADERS, buildTimelineRows(input), "Sem eventos de linha do tempo."),
    job_ids: table(
      AUDIT_JOB_HEADERS,
      buildJobRows(input, view.jobId),
      view.jobId
        ? `Sem registros para o job_id ${view.jobId}.`
        : "Sem registros por job_id (modo detalhado desligado ou sem dados).",
    ),
  };

  const renderSection = (s: AuditReportSection) => {
    const title = SECTION_TITLES[s] + (s === "job_ids" && view.jobId ? ` · ${view.jobId}` : "");
    if (!view.collapsible) return `<h2>${esc(title)}</h2>\n  ${body[s]}`;
    return `<details${open.includes(s) ? " open" : ""}><summary>${esc(title)}</summary>${body[s]}</details>`;
  };

  return `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Auditoria do export · ${esc(input.correlationId)}</title>
<style>
  :root { color-scheme: light; }
  body { font-family: ui-sans-serif, system-ui, Arial, sans-serif; margin: 24px; color: #111827; }
  h1 { font-size: 20px; margin: 0 0 4px; }
  h2 { font-size: 14px; margin: 24px 0 8px; text-transform: uppercase; letter-spacing: .06em; color: #374151; }
  details { border: 1px solid #e5e7eb; border-radius: 8px; padding: 8px 12px; margin: 12px 0; }
  summary { cursor: pointer; font-size: 13px; font-weight: 600; text-transform: uppercase; letter-spacing: .05em; color: #374151; }
  details > table, details > .empty { margin-top: 10px; }
  .sub { color: #6b7280; font-size: 12px; margin: 0 0 16px; }
  .cards { display: flex; flex-wrap: wrap; gap: 8px; }
  .card { border: 1px solid #e5e7eb; border-radius: 8px; padding: 8px 12px; min-width: 120px; }
  .card b { display: block; font-size: 18px; }
  .card span { font-size: 11px; color: #6b7280; }
  table { border-collapse: collapse; width: 100%; font-size: 11px; }
  th, td { border: 1px solid #e5e7eb; padding: 4px 6px; text-align: left; vertical-align: top; word-break: break-word; }
  th { background: #f9fafb; }
  .empty { font-size: 12px; color: #6b7280; }
  code { font-family: ui-monospace, Menlo, monospace; }
  @media print { body { margin: 12mm; } details { break-inside: avoid; } }
</style></head>
<body>
  <h1>Auditoria do export</h1>
  <p class="sub">Correlação <code>${esc(input.correlationId)}</code>${
    input.attemptIndex ? ` · tentativa #${input.attemptIndex}` : ""
  } · gerado em ${esc(ts(generatedAt))}</p>
  <div class="cards">
    <div class="card"><b>${input.entries.length}</b><span>execuções</span></div>
    <div class="card"><b>${ok}</b><span>concluídas</span></div>
    <div class="card"><b>${fail}</b><span>falhas</span></div>
    <div class="card"><b>${cancel}</b><span>cancelamentos</span></div>
    <div class="card"><b>${input.jobRecords.length}</b><span>registros por job_id</span></div>
    <div class="card"><b>${esc(last?.sha256 ? last.sha256.slice(0, 12) : "—")}</b><span>SHA-256 (último)</span></div>
  </div>
  ${sections.map(renderSection).join("\n  ")}
</body></html>`;
}

/** Texto pronto para colar em ticket/auditoria com os campos principais do export. */
export function buildOverviewClipboardText(input: ExportAuditReportInput): string {
  const rows = buildOverviewRows(input);
  const header = `Auditoria do export · correlação ${input.correlationId}${
    input.attemptIndex ? ` · tentativa #${input.attemptIndex}` : ""
  }`;
  return [header, ...rows.map(([k, v]) => `${k}: ${v}`)].join("\n");
}



function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function reportFilename(
  correlationId: string,
  ext: "html" | "pdf" | "csv" | "xlsx",
  attemptIndex?: number,
): string {
  const safe = correlationId.replace(/[^a-zA-Z0-9_~-]/g, "-");
  const suffix = attemptIndex ? `-tentativa-${attemptIndex}` : "";
  return `auditoria-export-${safe}${suffix}.${ext}`;
}

/* ---------- Link de download validado (correlação + expiração + uso único) ---------- */

export const REPORT_LINK_DEFAULT_TTL_SECONDS = 300;

export type ReportDownloadLink = {
  token: string;
  correlationId: string;
  attemptIndex?: number;
  issuedAt: number;
  expiresAt: number;
  /** Uso único por padrão; ao consumir, o token é rotacionado. */
  maxUses: number;
  uses: number;
  usedAt?: number;
  rotatedFrom?: string;
};

export class ReportLinkError extends Error {
  constructor(
    message: string,
    readonly reason: "nao_encontrado" | "expirado" | "correlacao_invalida" | "ja_utilizado",
  ) {
    super(message);
    this.name = "ReportLinkError";
  }
}

const reportLinks = new Map<string, ReportDownloadLink>();

/** Emite um link de download com validade configurável, atrelado a uma correlação. */
export function issueReportDownloadLink(
  correlationId: string,
  opts: {
    ttlSeconds?: number;
    attemptIndex?: number;
    now?: number;
    maxUses?: number;
    rotatedFrom?: string;
  } = {},
): ReportDownloadLink {
  const now = opts.now ?? Date.now();
  const ttl = Math.max(1, Math.round(opts.ttlSeconds ?? REPORT_LINK_DEFAULT_TTL_SECONDS));
  const token = `rl_${now.toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  const link: ReportDownloadLink = {
    token, correlationId, attemptIndex: opts.attemptIndex,
    issuedAt: now, expiresAt: now + ttl * 1000,
    maxUses: Math.max(1, opts.maxUses ?? 1), uses: 0, rotatedFrom: opts.rotatedFrom,
  };
  reportLinks.set(token, link);
  return link;
}

/** Valida um link: precisa existir, não ter expirado, não ter sido usado e bater com a correlação. */
export function assertReportDownloadLink(
  token: string,
  correlationId: string,
  now = Date.now(),
): ReportDownloadLink {
  const link = reportLinks.get(token);
  if (!link) throw new ReportLinkError("Link de download inválido ou já revogado.", "nao_encontrado");
  if (now > link.expiresAt) {
    reportLinks.delete(token);
    throw new ReportLinkError("Link de download expirado — gere o relatório novamente.", "expirado");
  }
  if (link.correlationId !== correlationId) {
    throw new ReportLinkError("Link não pertence a esta correlação.", "correlacao_invalida");
  }
  if (link.uses >= link.maxUses) {
    throw new ReportLinkError("Link de uso único já utilizado — renove o link.", "ja_utilizado");
  }
  return link;
}

/**
 * Consome o link (uso único) e devolve o token sucessor rotacionado,
 * mantendo a mesma correlação e a mesma janela de validade.
 */
export function consumeReportDownloadLink(
  token: string,
  correlationId: string,
  opts: { now?: number; ttlSeconds?: number } = {},
): { used: ReportDownloadLink; next: ReportDownloadLink } {
  const now = opts.now ?? Date.now();
  const link = assertReportDownloadLink(token, correlationId, now);
  link.uses += 1;
  link.usedAt = now;
  const ttl = opts.ttlSeconds ?? Math.max(1, Math.round((link.expiresAt - link.issuedAt) / 1000));
  const next = issueReportDownloadLink(correlationId, {
    ttlSeconds: ttl, attemptIndex: link.attemptIndex, now, rotatedFrom: link.token,
  });
  reportLinks.delete(link.token);
  return { used: link, next };
}

export function revokeReportDownloadLink(token: string): void {
  reportLinks.delete(token);
}

/** Remove links expirados da memória (chamado nas emissões da UI). */
export function pruneReportDownloadLinks(now = Date.now()): number {
  let removed = 0;
  for (const [token, link] of reportLinks) {
    if (now > link.expiresAt) { reportLinks.delete(token); removed++; }
  }
  return removed;
}

type DownloadOpts = { link?: ReportDownloadLink | string; now?: number; view?: AuditReportViewOptions };

function guard(input: ExportAuditReportInput, opts?: DownloadOpts): void {
  if (!opts?.link) return;
  const token = typeof opts.link === "string" ? opts.link : opts.link.token;
  assertReportDownloadLink(token, input.correlationId, opts.now);
}

/** Baixa o relatório de auditoria em HTML. */
export function downloadExportAuditReportHtml(input: ExportAuditReportInput, opts?: DownloadOpts): string {
  guard(input, opts);
  const html = buildExportAuditReportHtml(input, opts?.view ?? {});
  triggerDownload(
    new Blob([html], { type: "text/html;charset=utf-8" }),
    reportFilename(input.correlationId, "html", input.attemptIndex),
  );
  return html;
}

/* ---------- Auditoria detalhada em XLSX ---------- */

/** Monta as planilhas da auditoria (uma aba por seção), na mesma correlação. */
export function buildExportAuditSheets(input: ExportAuditReportInput): {
  name: string; headers: string[]; rows: string[][];
}[] {
  return [
    { name: "Resumo", headers: AUDIT_OVERVIEW_HEADERS, rows: buildOverviewRows(input) },
    { name: "Execucoes", headers: AUDIT_SUMMARY_HEADERS, rows: buildAuditSummaryRows(input) },
    { name: "Timeline", headers: AUDIT_TIMELINE_HEADERS, rows: buildTimelineRows(input) },
    { name: "JobIds", headers: AUDIT_JOB_HEADERS, rows: buildJobRows(input) },
  ];
}

/** Baixa a auditoria detalhada em XLSX (timeline, job_id, tentativas, erros e SHA-256). */
export async function downloadExportAuditXlsx(
  input: ExportAuditReportInput,
  opts?: DownloadOpts,
): Promise<Uint8Array> {
  guard(input, opts);
  const XLSX = await import("xlsx");
  const wb = XLSX.utils.book_new();
  for (const sheet of buildExportAuditSheets(input)) {
    const ws = XLSX.utils.aoa_to_sheet([sheet.headers, ...sheet.rows]);
    XLSX.utils.book_append_sheet(wb, ws, sheet.name);
  }
  const bytes = new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer);
  triggerDownload(
    new Blob([bytes], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    }),
    reportFilename(input.correlationId, "xlsx", input.attemptIndex),
  );
  return bytes;
}



/* ---------- Auditoria detalhada em CSV ---------- */

function csvCell(v: string): string {
  return /[",\n;]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/**
 * CSV único com todas as seções da auditoria (resumo, execuções, linha do tempo
 * e status por job_id), identificadas pela coluna `secao`.
 */
export function buildExportAuditCsv(input: ExportAuditReportInput): string {
  const lines: string[] = [];
  const push = (secao: string, headers: string[], rows: string[][]) => {
    lines.push([secao, ...headers].map(csvCell).join(","));
    for (const r of rows) lines.push([secao, ...r].map((c) => csvCell(String(c ?? ""))).join(","));
    lines.push("");
  };
  lines.push(csvCell(`# Auditoria do export · correlação ${input.correlationId}${input.attemptIndex ? ` · tentativa #${input.attemptIndex}` : ""}`));
  lines.push("");
  push("resumo", AUDIT_OVERVIEW_HEADERS, buildOverviewRows(input));
  push("execucoes", AUDIT_SUMMARY_HEADERS, buildAuditSummaryRows(input));
  push("timeline", AUDIT_TIMELINE_HEADERS, buildTimelineRows(input));
  push("job_ids", AUDIT_JOB_HEADERS, buildJobRows(input));
  return lines.join("\n");
}

/** Baixa a auditoria detalhada da correlação em CSV. */
export function downloadExportAuditCsv(input: ExportAuditReportInput, opts?: DownloadOpts): string {
  guard(input, opts);
  const csv = buildExportAuditCsv(input);
  triggerDownload(
    new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" }),
    reportFilename(input.correlationId, "csv", input.attemptIndex),
  );
  return csv;
}


/** Baixa o relatório de auditoria em PDF (jsPDF + autotable). */
export async function downloadExportAuditReportPdf(
  input: ExportAuditReportInput,
  opts?: DownloadOpts,
): Promise<void> {
  guard(input, opts);
  const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([
    import("jspdf"),
    import("jspdf-autotable"),
  ]);
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
  const generatedAt = input.generatedAt ?? Date.now();

  doc.setFontSize(16);
  doc.text("Auditoria do export", 40, 40);
  doc.setFontSize(9);
  doc.text(
    `Correlação: ${input.correlationId}${input.attemptIndex ? ` · tentativa #${input.attemptIndex}` : ""}`,
    40, 58,
  );
  doc.text(`Gerado em: ${ts(generatedAt)}`, 40, 72);


  let y = 92;
  const section = (title: string, headers: string[], rows: string[][], empty: string) => {
    doc.setFontSize(11);
    doc.text(title, 40, y);
    y += 8;
    if (rows.length === 0) {
      doc.setFontSize(9);
      y += 14;
      doc.text(empty, 40, y);
      y += 24;
      return;
    }
    autoTable(doc, {
      head: [headers], body: rows, startY: y + 6, styles: { fontSize: 7, cellPadding: 3, overflow: "linebreak" },
      headStyles: { fillColor: [243, 244, 246], textColor: 20 },
      margin: { left: 40, right: 40 },
    });
    y = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y) + 28;
  };

  section("Resumo do export", AUDIT_OVERVIEW_HEADERS, buildOverviewRows(input), "Sem dados de resumo.");
  section("Execuções", AUDIT_SUMMARY_HEADERS, buildAuditSummaryRows(input), "Nenhuma execução registrada.");
  section("Linha do tempo", AUDIT_TIMELINE_HEADERS, buildTimelineRows(input), "Sem eventos de linha do tempo.");
  section("Status por job_id", AUDIT_JOB_HEADERS, buildJobRows(input), "Sem registros por job_id.");

  doc.save(reportFilename(input.correlationId, "pdf", input.attemptIndex));

}
