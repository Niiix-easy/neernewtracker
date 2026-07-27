import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { CalendarClock, X, CheckCircle2, AlertCircle, Loader2, Ban, RefreshCw, RotateCw, Download, Search, Filter, Trash2, ChevronRight, ChevronDown, FileText, Eye, Copy, FileSpreadsheet } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { CsvColumn } from "@/lib/csv";
import {
  scheduleBgExport, listBgJobs, cancelBgJob, removeBgJob, retryBgJob,
  subscribeBgExports, startBgExportRunner, requestNotificationPermission,
  downloadBgJobsHistoryJson, downloadBgJobsHistoryCsv,
  cancelBgJobs, retryBgJobs, pruneBgJobs, redownloadBgJob,
  computeBgJobsStats, downloadBgStatsCsv, retryFailedBgJobs, scopeJobsByPeriod,
  redownloadBgJobsResumable, resumeBgBulkDownload, getBgResumeState, clearBgResumeState,
  subscribeBgJobTerminal, logBgCsvExportAudit, BgCsvExportError, BG_CSV_STAGE_LABELS,
  isBgCsvCanceled, formatBytes, formatDuration, shortHash,
  getBgCsvPartial, clearBgCsvPartial, bgCsvSignature, BG_CSV_TIMELINE_LABELS,
  getBgCsvRetentionDays, setBgCsvRetentionDays, pruneBgCsvExportAudit,
  BG_CSV_RETENTION_DEFAULT_DAYS,
  type BgExportJob, type BgExportStatus, type BgStatsPeriod,
  type BgStatsCsvResult, type BgCsvStage, type BgCsvTimelineEvent,
  type BgCsvVerification, type BgExportFileFormat,
} from "@/lib/background-export";

import { runAuditedExport } from "@/lib/export-audit-client";
import { purgeExportAudit } from "@/lib/export-audit.functions";
import { recordExportJobRecords, listExportJobRecords } from "@/lib/export-job-records.functions";
import {
  selectAuditEntries, selectAttempt, buildExportAuditReportHtml,
  downloadExportAuditReportHtml, downloadExportAuditReportPdf, downloadExportAuditCsv,
  downloadExportAuditXlsx, buildOverviewClipboardText,
  issueReportDownloadLink, revokeReportDownloadLink, pruneReportDownloadLinks,
  consumeReportDownloadLink, AUDIT_REPORT_SECTIONS,
  ReportLinkError, REPORT_LINK_DEFAULT_TTL_SECONDS,
  type ExportAuditJobRecord, type ExportAuditReportInput, type ReportDownloadLink,
  type AuditReportSection,
} from "@/lib/export-audit-report";
import { issueReportLink, consumeReportLink } from "@/lib/report-links.functions";


import { acquireSlot, releaseSlot } from "@/lib/bg-csv-concurrency";
import {
  enqueueBgExport, updateBgQueueEntry, finishBgQueueEntry,
  useBgExportQueue, hasActiveBgExport,
} from "@/lib/bg-export-queue";
import { useOptionalNotifications } from "@/lib/notifications";

/**
 * Hook de teste (apenas em dev/E2E): permite injetar uma falha temporária
 * numa etapa do export para validar o fluxo de retomada. Em produção o valor
 * é sempre indefinido.
 */
function devFailStage(): BgCsvStage | undefined {
  if (!import.meta.env.DEV || typeof window === "undefined") return undefined;
  const v = (window as unknown as { __bgCsvFailStage?: string }).__bgCsvFailStage;
  return v === "resumo" || v === "job_ids" || v === "arquivo" ? v : undefined;
}



function useBgJobs(): BgExportJob[] {
  return useSyncExternalStore(
    (cb) => subscribeBgExports(cb),
    () => listBgJobs(),
    () => [],
  );
}

export function BackgroundExportSchedulerButton<T>({
  filenameBase, format = "csv", columns, getRows, label = "Agendar export",
}: {
  filenameBase: string;
  format?: "csv" | "xlsx";
  columns: CsvColumn<T>[];
  getRows: () => T[];
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const [when, setWhen] = useState(() => {
    const d = new Date(Date.now() + 60_000);
    d.setSeconds(0, 0);
    // datetime-local espera "yyyy-MM-ddTHH:mm" no horário local
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  });

  useEffect(() => { startBgExportRunner(); }, []);

  const schedule = async () => {
    const runAt = new Date(when).getTime();
    if (!Number.isFinite(runAt)) { toast.error("Horário inválido"); return; }
    const perm = await requestNotificationPermission();
    if (perm !== "granted") toast.warning("Sem permissão de notificação — o export rodará mesmo assim.");
    const rows = getRows();
    if (rows.length === 0) { toast.error("Nada a exportar"); return; }
    const filename = `${filenameBase}.${format === "xlsx" ? "xml" : "csv"}`;
    scheduleBgExport({ runAt, filename, format, columns, rows, label: filename });
    toast.success(`Agendado para ${new Date(runAt).toLocaleString("pt-BR")}`);
    setOpen(false);
  };

  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)} data-testid="bg-export-schedule">
        <CalendarClock className="h-4 w-4 mr-2" /> {label}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Agendar exportação</DialogTitle>
            <DialogDescription>
              O arquivo é gerado no horário escolhido. Se a aba estiver fechada quando a hora chegar,
              o job roda automaticamente assim que você reabrir o app.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="bg-when">Executar em</Label>
            <Input id="bg-when" type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} data-testid="bg-export-when" />
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)}>Cancelar</Button>
            <Button onClick={schedule} data-testid="bg-export-confirm">Agendar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

const STATUS_META: Record<BgExportStatus, { icon: React.ComponentType<{ className?: string }>; cls: string; label: string }> = {
  pending:  { icon: CalendarClock, cls: "text-blue-600",    label: "Agendado" },
  running:  { icon: Loader2,       cls: "text-slate-600",   label: "Executando" },
  retrying: { icon: RefreshCw,     cls: "text-amber-600",   label: "Aguardando retry" },
  done:     { icon: CheckCircle2,  cls: "text-emerald-600", label: "Concluído" },
  error:    { icon: AlertCircle,   cls: "text-red-600",     label: "Erro" },
  canceled: { icon: Ban,           cls: "text-amber-600",   label: "Cancelado" },
};

function formatCountdown(ms: number): string {
  if (ms <= 0) return "agora";
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}min`;
  return `${Math.round(m / 60)}h`;
}

function formatEta(ms?: number): string {
  if (!ms || !Number.isFinite(ms) || ms < 0) return "—";
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rs = s % 60;
  return `${m}min ${rs}s`;
}

const STATUS_OPTIONS: Array<{ value: BgExportStatus | "all"; label: string }> = [
  { value: "all", label: "Todos" },
  { value: "pending", label: "Agendado" },
  { value: "running", label: "Executando" },
  { value: "retrying", label: "Aguardando retry" },
  { value: "done", label: "Concluído" },
  { value: "error", label: "Erro" },
  { value: "canceled", label: "Cancelado" },
];

const PHASE_STAGES = [
  { key: "preparing", label: "Buscar dados" },
  { key: "streaming", label: "Gerar arquivo" },
  { key: "packaging", label: "Upload" },
] as const;

function stageIndex(phase?: string): number {
  if (phase === "done") return 3;
  if (phase === "packaging") return 2;
  if (phase === "streaming") return 1;
  return 0;
}

export function BackgroundExportsPanel({ csvChunkDelayMs = 0 }: { csvChunkDelayMs?: number } = {}) {
  const jobs = useBgJobs();
  useEffect(() => { startBgExportRunner(); }, []);
  const [q, setQ] = useState("");
  const [statusFilter, setStatusFilter] = useState<BgExportStatus | "all">("all");
  const [errorFilter, setErrorFilter] = useState<string>("all");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [cleanupOpen, setCleanupOpen] = useState(false);
  const [cleanupDays, setCleanupDays] = useState(7);
  const [cleanupStatuses, setCleanupStatuses] = useState<Record<BgExportStatus, boolean>>({
    pending: false, running: false, retrying: false, done: true, error: true, canceled: true,
  });
  const panelRef = useRef<HTMLDivElement>(null);
  const [confirmAction, setConfirmAction] = useState<null | { kind: "cancel" | "retry" | "retry-failed" | "redownload"; ids: string[] }>(null);
  const lockRef = useRef<{ kind: string; until: number } | null>(null);
  const [statsPeriod, setStatsPeriod] = useState<BgStatsPeriod>("7d");
  const [resume, setResume] = useState(() => (typeof window === "undefined" ? null : getBgResumeState()));

  // Notificações persistentes em transições terminais.
  useEffect(() => {
    const openJob = (id: string) => {
      setSelectedId(id);
      requestAnimationFrame(() => {
        panelRef.current?.querySelector(`[data-testid="bg-export-${id}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" });
      });
    };
    const unsub = subscribeBgJobTerminal((ev) => {
      const j = ev.job;
      const title = ev.kind === "done" ? "Exportação concluída" : ev.kind === "error" ? "Falha na exportação" : "Exportação cancelada";
      const desc = `${j.label ?? j.filename}${j.errorKind ? ` · ${j.errorKind}` : ""}`;
      const fn = ev.kind === "done" ? toast.success : ev.kind === "error" ? toast.error : toast.info;
      fn(title, {
        description: desc,
        duration: Infinity,
        action: { label: "Abrir", onClick: () => openJob(j.id) },
        id: `bg-terminal-${j.id}`,
      });
    });
    return () => unsub();
  }, []);

  const errorKinds = useMemo(() => {
    const set = new Set<string>();
    for (const j of jobs) if (j.errorKind) set.add(j.errorKind);
    return Array.from(set);
  }, [jobs]);

  const filtered = useMemo(() => {
    const term = q.trim().toLowerCase();
    const fromTs = dateFrom ? new Date(dateFrom + "T00:00:00").getTime() : -Infinity;
    const toTs = dateTo ? new Date(dateTo + "T23:59:59.999").getTime() : Infinity;
    return jobs.filter((j) => {
      if (statusFilter !== "all" && j.status !== statusFilter) return false;
      if (errorFilter !== "all" && j.errorKind !== errorFilter) return false;
      if (j.createdAt < fromTs || j.createdAt > toTs) return false;
      if (term) {
        const hay = `${j.filename} ${j.label ?? ""} ${j.error ?? ""} ${j.errorKind ?? ""} ${j.id}`.toLowerCase();
        if (!hay.includes(term)) return false;
      }
      return true;
    });
  }, [jobs, q, statusFilter, errorFilter, dateFrom, dateTo]);

  const selected = useMemo(() => jobs.find((j) => j.id === selectedId) ?? null, [jobs, selectedId]);
  const resetFilters = () => { setQ(""); setStatusFilter("all"); setErrorFilter("all"); setDateFrom(""); setDateTo(""); };

  /** Aplica filtros do painel a partir de um clique numa estatística do resumo. */
  const applyStatFilter = (status: BgExportStatus | "all", period: BgStatsPeriod) => {
    setStatusFilter(status);
    setErrorFilter("all");
    setQ("");
    if (period === "all") { setDateFrom(""); setDateTo(""); }
    else {
      const days = period === "1d" ? 1 : period === "7d" ? 7 : 30;
      const from = new Date(Date.now() - (days - 1) * 86_400_000);
      setDateFrom(from.toISOString().slice(0, 10));
      setDateTo(new Date().toISOString().slice(0, 10));
    }
    setSelectedId(null);
    toast.info(`Filtro aplicado: ${status === "all" ? "todos" : STATUS_META[status].label} · ${period === "all" ? "todo período" : period}`);
  };

  const bulkIds = (kind: "cancel" | "retry" | "retry-failed" | "redownload"): string[] => {
    if (kind === "cancel") return filtered.filter((j) => j.status === "pending" || j.status === "retrying" || j.status === "running").map((j) => j.id);
    if (kind === "retry") return filtered.filter((j) => j.status === "error" || j.status === "canceled").map((j) => j.id);
    if (kind === "retry-failed") return filtered.filter((j) => j.status === "error").map((j) => j.id);
    return filtered.filter((j) => j.status === "done").map((j) => j.id);
  };

  const requestBulk = (kind: "cancel" | "retry" | "retry-failed" | "redownload") => {
    const now = Date.now();
    if (lockRef.current && lockRef.current.kind === kind && lockRef.current.until > now) {
      toast.warning(`Aguarde ${Math.ceil((lockRef.current.until - now) / 1000)}s antes de repetir esta ação`);
      return;
    }
    const ids = bulkIds(kind);
    if (ids.length === 0) { toast.info("Nenhum job elegível na lista atual"); return; }
    setConfirmAction({ kind, ids });
  };
  const runBulk = async () => {
    if (!confirmAction) return;
    const { kind, ids } = confirmAction;
    lockRef.current = { kind, until: Date.now() + 5000 };
    setConfirmAction(null);
    if (kind === "cancel") { const n = cancelBgJobs(ids); toast.success(`${n} job(s) cancelado(s)`); }
    else if (kind === "retry") { const n = retryBgJobs(ids); toast.success(`${n} job(s) reenfileirado(s)`); }
    else if (kind === "retry-failed") { const n = retryFailedBgJobs(ids); toast.success(`${n} job(s) falhado(s) reexecutado(s)`); }
    else {
      toast.info(`Baixando ${ids.length} arquivo(s)…`);
      const res = await redownloadBgJobsResumable(ids);
      setResume(getBgResumeState());
      if (res.failed.length > 0) toast.error(`${res.ok}/${res.total} baixados — ${res.failed.length} pendente(s). Use "Retomar download".`);
      else toast.success(`${res.ok} arquivo(s) baixado(s)`);
    }
  };

  const doResume = async () => {
    const res = await resumeBgBulkDownload();
    setResume(getBgResumeState());
    if (!res) { toast.info("Nada a retomar"); return; }
    if (res.failed.length > 0) toast.error(`Retomada parcial: ${res.ok} baixado(s), ${res.failed.length} restante(s)`);
    else toast.success(`Download retomado e concluído (${res.ok} arquivo(s))`);
  };

  const doCleanup = () => {
    const statuses = (Object.keys(cleanupStatuses) as BgExportStatus[]).filter((s) => cleanupStatuses[s]);
    if (statuses.length === 0) { toast.error("Selecione ao menos um status"); return; }
    const removed = pruneBgJobs({ olderThanDays: cleanupDays, statuses });
    toast.success(`${removed} job(s) removido(s)`);
    setCleanupOpen(false);
  };

  if (jobs.length === 0) return null;
  const now = Date.now();
  return (
    <div ref={panelRef} className="rounded-md border p-2 text-xs space-y-2" data-testid="bg-exports-panel" aria-live="polite">
      <div className="flex flex-wrap items-center gap-2">
        <div className="font-medium text-muted-foreground flex-1">
          Exportações agendadas
          <span className="ml-1 text-[10px] text-muted-foreground" data-testid="bg-exports-count">
            ({filtered.length}/{jobs.length})
          </span>
        </div>
        <Button variant="ghost" size="sm" className="h-6 text-xs" onClick={() => requestBulk("redownload")} data-testid="bg-exports-bulk-redownload">
          <Download className="h-3 w-3 mr-1" /> Baixar filtrados
        </Button>
        <Button variant="ghost" size="sm" className="h-6 text-xs" onClick={() => requestBulk("retry")} data-testid="bg-exports-bulk-retry">
          <RotateCw className="h-3 w-3 mr-1" /> Reexecutar filtrados
        </Button>
        <Button variant="ghost" size="sm" className="h-6 text-xs" onClick={() => requestBulk("retry-failed")} data-testid="bg-exports-bulk-retry-failed">
          <AlertCircle className="h-3 w-3 mr-1" /> Reexecutar falhados
        </Button>
        <Button variant="ghost" size="sm" className="h-6 text-xs" onClick={() => requestBulk("cancel")} data-testid="bg-exports-bulk-cancel">
          <Ban className="h-3 w-3 mr-1" /> Cancelar filtrados
        </Button>
        <Button variant="ghost" size="sm" className="h-6 text-xs" onClick={() => setCleanupOpen(true)} data-testid="bg-exports-cleanup">
          <Trash2 className="h-3 w-3 mr-1" /> Limpar histórico
        </Button>
        <Button
          variant="ghost" size="sm" className="h-6 text-xs"
          onClick={() => { downloadBgJobsHistoryCsv(); toast.success("Histórico CSV baixado"); }}
          data-testid="bg-exports-history-csv"
        >
          <Download className="h-3 w-3 mr-1" /> CSV histórico
        </Button>
        <Button
          variant="ghost" size="sm" className="h-6 text-xs"
          onClick={() => { downloadBgJobsHistoryJson(); toast.success("Histórico JSON baixado"); }}
          data-testid="bg-exports-history-json"
        >
          <Download className="h-3 w-3 mr-1" /> JSON histórico
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-2 border-t pt-2" data-testid="bg-exports-filters">
        <div className="relative flex items-center">
          <Search className="h-3 w-3 absolute left-2 text-muted-foreground pointer-events-none" />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Buscar por nome, erro ou id…"
            className="h-7 pl-6 pr-2 text-xs w-56"
            data-testid="bg-exports-search"
            aria-label="Buscar jobs de exportação"
          />
        </div>
        <label className="inline-flex items-center gap-1 text-muted-foreground">
          <Filter className="h-3 w-3" />
          <select
            className="h-7 text-xs border rounded px-1 bg-background"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as BgExportStatus | "all")}
            data-testid="bg-exports-filter-status"
            aria-label="Filtrar por status"
          >
            {STATUS_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </select>
        </label>
        <select
          className="h-7 text-xs border rounded px-1 bg-background"
          value={errorFilter}
          onChange={(e) => setErrorFilter(e.target.value)}
          data-testid="bg-exports-filter-error"
          aria-label="Filtrar por tipo de erro"
        >
          <option value="all">Todos os erros</option>
          {errorKinds.map((k) => <option key={k} value={k}>{k}</option>)}
        </select>
        <Input
          type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)}
          className="h-7 text-xs w-36" data-testid="bg-exports-filter-from" aria-label="Data inicial"
        />
        <Input
          type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)}
          className="h-7 text-xs w-36" data-testid="bg-exports-filter-to" aria-label="Data final"
        />
        <Button
          variant="ghost" size="sm" className="h-7 text-xs"
          onClick={resetFilters} data-testid="bg-exports-filters-reset"
        >
          Limpar
        </Button>
      </div>

      {resume && resume.ids.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded border border-amber-500/40 bg-amber-500/10 p-2" data-testid="bg-exports-resume-banner">
          <AlertCircle className="h-3.5 w-3.5 text-amber-600" />
          <span className="flex-1">
            Download em lote incompleto: {resume.total - resume.ids.length}/{resume.total} concluído(s).
            Restam {resume.ids.length} arquivo(s).
          </span>
          <Button size="sm" variant="outline" className="h-6 text-xs" onClick={doResume} data-testid="bg-exports-resume">
            <Download className="h-3 w-3 mr-1" /> Retomar download
          </Button>
          <Button size="sm" variant="ghost" className="h-6 text-xs" onClick={() => { clearBgResumeState(); setResume(null); }} data-testid="bg-exports-resume-discard">
            Descartar
          </Button>
        </div>
      )}

      <BgExportsStats
        csvChunkDelayMs={csvChunkDelayMs}
        jobs={jobs}
        filteredJobs={filtered}
        statusFilter={statusFilter}

        scopeLabel={[
          q.trim() ? `busca="${q.trim()}"` : null,
          statusFilter !== "all" ? `status=${statusFilter}` : null,
          errorFilter !== "all" ? `erro=${errorFilter}` : null,
          dateFrom ? `de=${dateFrom}` : null,
          dateTo ? `ate=${dateTo}` : null,
        ].filter(Boolean).join("; ") || "sem filtros (todos os jobs)"}
        period={statsPeriod}
        onPeriodChange={setStatsPeriod}
        onApplyFilter={applyStatFilter}
      />


      {filtered.length === 0 ? (
        <div className="text-muted-foreground italic py-1">Nenhum job corresponde aos filtros.</div>
      ) : filtered.map((j) => {
        const meta = STATUS_META[j.status];
        const Icon = meta.icon;
        const attempts = j.attempts ?? 0;
        const maxAttempts = j.maxAttempts ?? 5;
        const total = j.total ?? j.rows.length;
        const processed = j.processed ?? 0;
        const pct = total > 0 ? Math.min(100, Math.round((processed / total) * 100)) : 0;
        const showProgress = j.status === "running" && total > 0;
        const cancellable = j.status === "pending" || j.status === "retrying" || j.status === "running";
        const retriable = j.status === "error" || j.status === "canceled";
        const isSelected = selectedId === j.id;
        return (
          <div
            key={j.id}
            className={`space-y-0.5 rounded ${isSelected ? "bg-muted/60 ring-1 ring-primary/40" : ""}`}
            data-testid={`bg-export-${j.id}`} data-status={j.status}
          >
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                className="p-0.5 text-muted-foreground hover:text-foreground"
                onClick={() => setSelectedId(isSelected ? null : j.id)}
                aria-expanded={isSelected}
                aria-label={isSelected ? "Ocultar detalhes" : "Mostrar detalhes"}
                data-testid={`bg-export-toggle-${j.id}`}
              >
                {isSelected ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
              </button>
              <Icon className={`h-3.5 w-3.5 ${meta.cls} ${j.status === "running" ? "animate-spin" : ""}`} />
              <span className={`w-24 shrink-0 ${meta.cls}`}>{meta.label}</span>
              <button
                type="button"
                className="flex-1 min-w-[8rem] truncate text-left hover:underline"
                onClick={() => setSelectedId(isSelected ? null : j.id)}
              >
                {j.filename}
              </button>
              <span className="text-muted-foreground">
                {j.status === "retrying" && j.nextRetryAt
                  ? `retry em ${formatCountdown(j.nextRetryAt - now)}`
                  : new Date(j.runAt).toLocaleString("pt-BR")}
              </span>
              {attempts > 0 && (
                <span className="text-muted-foreground" title={j.errorKind ?? ""}>
                  tent. {attempts}/{maxAttempts}{j.errorKind ? ` · ${j.errorKind}` : ""}
                </span>
              )}
              {retriable && (
                <Button
                  variant="ghost" size="sm" className="h-6 text-xs"
                  onClick={() => { retryBgJob(j.id); toast.success("Reexecutando com os mesmos filtros"); }}
                  aria-label="Reexecutar exportação com os mesmos filtros"
                  data-testid={`bg-export-retry-${j.id}`}
                >
                  <RotateCw className="h-3.5 w-3.5 mr-1" /> Reexecutar
                </Button>
              )}
              {cancellable ? (
                <Button
                  variant="ghost" size="sm" className="h-6 text-xs"
                  onClick={() => {
                    const ok = cancelBgJob(j.id);
                    if (ok) toast.info(j.status === "running" ? "Exportação cancelada" : "Job cancelado");
                  }}
                  aria-label="Cancelar exportação em andamento"
                  data-testid={`bg-export-cancel-${j.id}`}
                >
                  <Ban className="h-3.5 w-3.5 mr-1" /> Cancelar
                </Button>
              ) : (
                <Button
                  variant="ghost" size="icon"
                  onClick={() => removeBgJob(j.id)}
                  aria-label="Remover"
                  data-testid={`bg-export-remove-${j.id}`}
                >
                  <X className="h-3.5 w-3.5" />
                </Button>
              )}
            </div>
            {showProgress && (
              <div className="space-y-1 pl-6" data-testid={`bg-export-progress-${j.id}`}>
                <div className="flex items-center gap-2">
                  <div
                    className="h-1.5 flex-1 rounded bg-muted overflow-hidden"
                    role="progressbar"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={pct}
                    aria-label={`Progresso ${pct}%`}
                  >
                    <div className="h-full bg-emerald-500 transition-all" style={{ width: `${pct}%` }} />
                  </div>
                  <span className="text-[10px] text-muted-foreground tabular-nums w-24 text-right">
                    {pct}% · ETA {formatEta(j.etaMs)}
                  </span>
                </div>
                <div className="flex items-center gap-1" aria-label="Etapas do job" data-testid={`bg-export-stages-${j.id}`}>
                  {PHASE_STAGES.map((s, i) => {
                    const idx = stageIndex(j.phase);
                    const state = i < idx ? "done" : i === idx ? "active" : "pending";
                    const cls = state === "done" ? "bg-emerald-500 text-white" : state === "active" ? "bg-blue-500 text-white animate-pulse" : "bg-muted text-muted-foreground";
                    return (
                      <span key={s.key} className={`text-[10px] px-1.5 py-0.5 rounded ${cls}`} data-stage={s.key} data-state={state}>
                        {i + 1}. {s.label}
                      </span>
                    );
                  })}
                </div>
              </div>
            )}
            {isSelected && (
              <JobDetails job={j} onRedownload={async () => {
                try {
                  const ok = await redownloadBgJob(j.id);
                  if (ok) toast.success("Download refeito");
                  else toast.error("Job não está pronto para download");
                } catch (e) { toast.error((e as Error).message); }
              }} />
            )}
          </div>
        );
      })}

      <Dialog open={cleanupOpen} onOpenChange={setCleanupOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Limpar histórico de exportações</DialogTitle>
            <DialogDescription>
              Remove jobs mais antigos que o intervalo escolhido cujos status estejam selecionados.
              Jobs em execução, agendados ou aguardando retry são preservados.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="cleanup-days">Mais antigos que (dias)</Label>
              <Input
                id="cleanup-days" type="number" min={0} max={365}
                value={cleanupDays}
                onChange={(e) => setCleanupDays(Math.max(0, Number(e.target.value) || 0))}
                data-testid="bg-cleanup-days"
              />
            </div>
            <div>
              <Label>Status a remover</Label>
              <div className="mt-1 grid grid-cols-2 gap-1 text-xs">
                {(Object.keys(cleanupStatuses) as BgExportStatus[]).map((s) => (
                  <label key={s} className="inline-flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={cleanupStatuses[s]}
                      onChange={(e) => setCleanupStatuses((prev) => ({ ...prev, [s]: e.target.checked }))}
                      data-testid={`bg-cleanup-status-${s}`}
                    />
                    {STATUS_META[s].label}
                  </label>
                ))}
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setCleanupOpen(false)}>Cancelar</Button>
            <Button onClick={doCleanup} data-testid="bg-cleanup-confirm">
              <Trash2 className="h-4 w-4 mr-2" /> Remover
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!confirmAction} onOpenChange={(o) => !o && setConfirmAction(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {confirmAction?.kind === "cancel" ? "Cancelar em lote"
                : confirmAction?.kind === "retry" ? "Reexecutar em lote"
                : "Baixar em lote"}
            </DialogTitle>
            <DialogDescription>
              Esta ação afetará {confirmAction?.ids.length ?? 0} job(s) da sua lista filtrada.
              Após confirmar, novas ações do mesmo tipo ficam bloqueadas por 5s para evitar cliques acidentais.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setConfirmAction(null)}>Cancelar</Button>
            <Button onClick={runBulk} data-testid="bg-exports-bulk-confirm">Confirmar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function JobDetails({ job, onRedownload }: { job: BgExportJob; onRedownload: () => void }) {
  const rows = job.total ?? job.rows.length;
  const meta = job.meta;
  return (
    <div className="ml-6 mt-1 space-y-2 rounded border bg-muted/30 p-2" data-testid={`bg-export-details-${job.id}`}>
      <div className="grid grid-cols-2 gap-x-4 gap-y-1">
        <Field label="ID">{job.id}</Field>
        <Field label="Formato">{job.format.toUpperCase()}</Field>
        <Field label="Arquivo">{job.filename}</Field>
        <Field label="Linhas">{rows}</Field>
        <Field label="Criado">{new Date(job.createdAt).toLocaleString("pt-BR")}</Field>
        <Field label="Executa em">{new Date(job.runAt).toLocaleString("pt-BR")}</Field>
        {job.startedAt && <Field label="Iniciado">{new Date(job.startedAt).toLocaleString("pt-BR")}</Field>}
        {job.completedAt && <Field label="Concluído">{new Date(job.completedAt).toLocaleString("pt-BR")}</Field>}
        {meta?.requestId && <Field label="requestId">{meta.requestId}</Field>}
        {meta?.source && <Field label="Origem">{meta.source}</Field>}
      </div>

      {job.status === "done" && (
        <Button size="sm" variant="outline" onClick={onRedownload} data-testid={`bg-export-redownload-${job.id}`}>
          <Download className="h-3.5 w-3.5 mr-1" /> Baixar novamente
        </Button>
      )}

      {meta?.filters !== undefined && (
        <details className="text-[11px]">
          <summary className="cursor-pointer text-muted-foreground">Filtros usados</summary>
          <pre className="mt-1 max-h-40 overflow-auto rounded bg-background p-2 text-[10px]">
            {JSON.stringify(meta.filters, null, 2)}
          </pre>
        </details>
      )}

      {job.error && (
        <details open className="text-[11px]">
          <summary className="cursor-pointer text-red-600">Erro completo{job.errorKind ? ` (${job.errorKind})` : ""}</summary>
          <pre className="mt-1 max-h-40 overflow-auto rounded bg-background p-2 text-[10px] text-red-700">
            {job.error}
          </pre>
        </details>
      )}

      <StageLogs job={job} />

      {job.history && job.history.length > 0 && (
        <details className="text-[11px]">
          <summary className="cursor-pointer text-muted-foreground">Histórico ({job.history.length})</summary>
          <ul className="mt-1 space-y-0.5">
            {job.history.slice().reverse().map((h, i) => (
              <li key={i} className="tabular-nums">
                <span className="text-muted-foreground">{new Date(h.at).toLocaleString("pt-BR")}</span>
                {" · "}<span>{h.status}</span>
                {h.message ? <> — {h.message}</> : null}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="text-[11px]">
      <div className="text-muted-foreground uppercase tracking-wide">{label}</div>
      <div className="font-mono break-all">{children}</div>
    </div>
  );
}

const PHASE_LABELS: Record<string, string> = {
  preparing: "1. Buscar dados",
  streaming: "2. Gerar arquivo",
  packaging: "3. Upload",
  done: "Concluído",
  error: "Erro",
  canceled: "Cancelado",
};

/** Logs por etapa (buscar dados → gerar arquivo → upload) com timestamps. */
function StageLogs({ job }: { job: BgExportJob }) {
  const log = job.stageLog ?? [];
  if (log.length === 0) return null;
  return (
    <details open className="text-[11px]" data-testid={`bg-export-stage-logs-${job.id}`}>
      <summary className="cursor-pointer text-muted-foreground">Logs por etapa ({log.length})</summary>
      <ul className="mt-1 space-y-0.5">
        {log.slice().reverse().map((e, i) => (
          <li
            key={i}
            className={`tabular-nums ${e.level === "error" ? "text-red-600" : ""}`}
            data-phase={e.phase}
            data-level={e.level}
          >
            <span className="text-muted-foreground">{new Date(e.at).toLocaleTimeString("pt-BR")}</span>
            {" · "}
            <span className="font-medium">{PHASE_LABELS[e.phase] ?? e.phase}</span>
            {e.attempt ? <span className="text-muted-foreground"> · tent. {e.attempt}</span> : null}
            {typeof e.processed === "number" ? <span className="text-muted-foreground"> · {e.processed} linhas</span> : null}
            {e.message ? <> — {e.message}</> : null}
          </li>
        ))}
      </ul>
    </details>
  );
}

function BgExportsStats({
  jobs, filteredJobs, scopeLabel, statusFilter, period, onPeriodChange, onApplyFilter, csvChunkDelayMs = 0,
}: {
  /** Atraso artificial entre blocos do streaming (harness de E2E). */
  csvChunkDelayMs?: number;
  jobs: BgExportJob[];
  filteredJobs: BgExportJob[];
  scopeLabel: string;
  statusFilter: BgExportStatus | "all";
  period: BgStatsPeriod;
  onPeriodChange: (p: BgStatsPeriod) => void;
  onApplyFilter: (status: BgExportStatus | "all", period: BgStatsPeriod) => void;
}) {
  const scoped = useMemo(() => scopeJobsByPeriod(jobs, period), [jobs, period]);

  const s = useMemo(() => computeBgJobsStats(scoped), [scoped]);
  const successRate = s.total > 0 ? Math.round((s.done / s.total) * 100) : 0;
  const avgSec = Math.round(s.avgDurationMs / 1000);
  const options: Array<{ v: BgStatsPeriod; label: string }> = [
    { v: "1d", label: "24h" }, { v: "7d", label: "7 dias" }, { v: "30d", label: "30 dias" }, { v: "all", label: "Tudo" },
  ];

  const [includeIds, setIncludeIds] = useState(false);
  const [fileFormat, setFileFormat] = useState<BgExportFileFormat>("csv");
  const [detailedAudit, setDetailedAudit] = useState(false);
  const queue = useBgExportQueue();
  const notifications = useOptionalNotifications();
  const csvAbortRef = useRef<AbortController | null>(null);
  const [csvTimeline, setCsvTimeline] = useState<BgCsvTimelineEvent[]>([]);
  /** Espelho síncrono da linha do tempo para envio ao backend na auditoria. */
  const csvTimelineRef = useRef<BgCsvTimelineEvent[]>([]);
  const [retentionDays, setRetentionDays] = useState(() => getBgCsvRetentionDays());
  const [purging, setPurging] = useState(false);
  const [csvPartial, setCsvPartial] = useState(() => getBgCsvPartial());
  const [csvState, setCsvState] = useState<
    | { kind: "idle" }
    | {
        kind: "running"; phase: string; processed: number; total: number;
        attempt: number; correlationId: string; format: BgExportFileFormat; queued?: boolean;
      }
    | {
        kind: "ready"; filename: string; jobs: number; jobIds: number; bytes: number;
        durationMs: number; correlationId: string; sha256: string; resumed: boolean;
        verification: BgCsvVerification; format: BgExportFileFormat;
      }
    | {
        kind: "error"; stage: string; message: string; rootCause?: string;
        attempts: number; durationMs: number; correlationId: string; resumable: boolean;
        format: BgExportFileFormat;
      }
    | {
        kind: "canceled"; stage: string; attempts: number; durationMs: number;
        correlationId: string; resumable: boolean; format: BgExportFileFormat;
      }
  >({ kind: "idle" });

  const cancelCsvExport = () => {
    csvAbortRef.current?.abort();
    setCsvState((prev) =>
      prev.kind === "running"
        ? { ...prev, phase: "Cancelando exportação…" }
        : prev,
    );
  };

  const currentSignature = bgCsvSignature({
    selectedPeriod: period, selectedStatus: statusFilter, includeJobIds: includeIds, scopeLabel,
    fileFormat,
  });
  const canResumeCsv = Boolean(csvPartial && csvPartial.signature === currentSignature);

  const discardCsvPartial = () => {
    clearBgCsvPartial();
    setCsvPartial(null);
    toast.info("Checkpoint do export descartado");
  };

  /** Geração do relatório de auditoria (HTML/PDF/CSV) da correlação exibida no painel. */
  const [auditReport, setAuditReport] = useState<"html" | "pdf" | "csv" | "xlsx" | "preview" | null>(null);
  const [auditSections, setAuditSections] = useState<AuditReportSection[]>([...AUDIT_REPORT_SECTIONS]);
  const [auditJobId, setAuditJobId] = useState<string>("");
  const [auditBackendToken, setAuditBackendToken] = useState<string | null>(null);
  const [auditInput, setAuditInput] = useState<ExportAuditReportInput | null>(null);
  const [auditAttempt, setAuditAttempt] = useState<number | "all">("all");
  const [auditTtl, setAuditTtl] = useState<number>(REPORT_LINK_DEFAULT_TTL_SECONDS);
  const [auditLink, setAuditLink] = useState<ReportDownloadLink | null>(null);
  const [auditNow, setAuditNow] = useState(Date.now());

  // Relógio do link (mostra o tempo restante e desabilita o download ao expirar).
  useEffect(() => {
    if (!auditInput) return;
    const t = setInterval(() => setAuditNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [auditInput]);

  /** Monta o input do relatório (entradas locais + linha do tempo + registros por job_id). */
  const collectAuditInput = async (): Promise<ExportAuditReportInput | null> => {
    if (csvState.kind === "idle") return null;
    const correlationId = csvState.correlationId;
    let jobRecords: ExportAuditJobRecord[] = [];
    try {
      const res = await listExportJobRecords({
        data: { correlationId: correlationId.split("~")[0], limit: 500 },
      });
      jobRecords = (res?.rows ?? []) as ExportAuditJobRecord[];
    } catch {
      // Sem sessão ou sem modo detalhado: o relatório sai apenas com dados locais.
    }
    return {
      correlationId,
      entries: selectAuditEntries(correlationId),
      timeline: csvTimelineRef.current.length > 0 ? csvTimelineRef.current : csvTimeline,
      jobRecords,
      filters: {
        periodo_id: period,
        status_selecionados: statusFilter,
        escopo: scopeLabel,
        jobs: filteredJobs.length,
        inclui_job_ids: includeIds,
        formato: fileFormat,
        modo_detalhado: detailedAudit,
      },
    };
  };

  /** Input já restrito à tentativa escolhida (quando houver). */
  const scopedAuditInput = useMemo(() => {
    if (!auditInput) return null;
    if (auditAttempt === "all") return auditInput;
    try {
      return selectAttempt(auditInput, auditAttempt);
    } catch {
      return auditInput;
    }
  }, [auditInput, auditAttempt]);

  /** Filtros/colapsos aplicados à prévia (e ao HTML baixado a partir dela). */
  const auditView = useMemo(
    () => ({
      sections: auditSections.length ? auditSections : [...AUDIT_REPORT_SECTIONS],
      jobId: auditJobId || null,
      collapsible: true,
      openSections: auditSections,
    }),
    [auditSections, auditJobId],
  );

  const previewHtml = useMemo(
    () => (scopedAuditInput ? buildExportAuditReportHtml(scopedAuditInput, auditView) : ""),
    [scopedAuditInput, auditView],
  );

  const auditJobIdOptions = useMemo(
    () => Array.from(new Set((auditInput?.jobRecords ?? []).map((r) => r.job_id))),
    [auditInput],
  );

  const toggleAuditSection = (section: AuditReportSection) =>
    setAuditSections((prev) =>
      prev.includes(section) ? prev.filter((s) => s !== section) : [...AUDIT_REPORT_SECTIONS].filter((s) => prev.includes(s) || s === section),
    );

  const copyAuditOverview = async () => {
    if (!scopedAuditInput) return;
    try {
      await navigator.clipboard.writeText(buildOverviewClipboardText(scopedAuditInput));
      toast.success("Resumo do export copiado para a área de transferência");
    } catch {
      toast.error("Não foi possível copiar — copie manualmente pelo relatório.");
    }
  };

  /**
   * Emite o link local e registra o token equivalente no backend (uso único).
   * O backend é a fonte de verdade: o download só ocorre se `consumeReportLink`
   * aceitar o token para aquela correlação.
   */
  const issueAuditLink = (input: ExportAuditReportInput, ttl: number) => {
    pruneReportDownloadLinks();
    const link = issueReportDownloadLink(input.correlationId, {
      ttlSeconds: ttl,
      attemptIndex: input.attemptIndex,
      maxUses: 1,
    });
    setAuditLink(link);
    setAuditNow(Date.now());
    setAuditBackendToken(null);
    void issueReportLink({
      data: {
        correlationId: input.correlationId,
        attemptIndex: input.attemptIndex,
        ttlSeconds: Math.min(3600, Math.max(10, ttl)),
      },
    })
      .then((res) => setAuditBackendToken(res.token))
      .catch(() => setAuditBackendToken(null));
    return link;
  };

  const openAuditPreview = async () => {
    setAuditReport("preview");
    try {
      const input = await collectAuditInput();
      if (!input) return;
      setAuditInput(input);
      setAuditAttempt("all");
      setAuditSections([...AUDIT_REPORT_SECTIONS]);
      setAuditJobId("");
      issueAuditLink(input, auditTtl);
    } catch (err) {
      toast.error(`Falha ao montar a prévia: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setAuditReport(null);
    }
  };

  const closeAuditPreview = () => {
    if (auditLink) revokeReportDownloadLink(auditLink.token);
    setAuditLink(null);
    setAuditBackendToken(null);
    setAuditInput(null);
  };

  const auditLinkRemainingMs = auditLink ? auditLink.expiresAt - auditNow : 0;
  const auditLinkExpired = auditLink != null && auditLinkRemainingMs <= 0;

  /** Valida o token no backend (uso único + correlação) antes de gerar o arquivo. */
  const consumeAuditLinkBackend = async (input: ExportAuditReportInput) => {
    if (!auditBackendToken) return; // sem sessão: mantém apenas a checagem local
    const res = await consumeReportLink({
      data: {
        token: auditBackendToken,
        correlationId: input.correlationId,
        ttlSeconds: Math.min(3600, Math.max(10, auditTtl)),
      },
    });
    if (!res.ok) {
      const motivo = {
        nao_encontrado: "Link inválido ou revogado.",
        expirado: "Link expirado — renove o link.",
        correlacao_invalida: "Link não pertence a esta correlação.",
        ja_utilizado: "Link de uso único já utilizado — renove o link.",
      }[res.reason];
      throw new ReportLinkError(motivo, res.reason);
    }
    setAuditBackendToken(res.next.token);
  };

  const downloadAuditReport = async (kind: "html" | "pdf" | "csv" | "xlsx") => {
    const input = scopedAuditInput;
    if (!input) return;
    const link = auditLink ?? issueAuditLink(input, auditTtl);
    setAuditReport(kind);
    try {
      await consumeAuditLinkBackend(input);
      const opts = { link: link.token, view: auditView };
      if (kind === "html") downloadExportAuditReportHtml(input, opts);
      else if (kind === "csv") downloadExportAuditCsv(input, opts);
      else if (kind === "xlsx") await downloadExportAuditXlsx(input, opts);
      else await downloadExportAuditReportPdf(input, opts);
      // Uso único também no cliente: o token usado é rotacionado.
      try {
        const rotated = consumeReportDownloadLink(link.token, input.correlationId, {
          ttlSeconds: auditTtl,
        });
        setAuditLink(rotated.next);
      } catch {
        /* já consumido/expirado: a UI exigirá renovação */
      }
      toast.success(
        `Relatório ${kind.toUpperCase()} gerado${input.attemptIndex ? ` (tentativa #${input.attemptIndex})` : ""}`,
      );
    } catch (err) {
      if (err instanceof ReportLinkError) {
        toast.error(`Download bloqueado: ${err.message}`);
      } else {
        toast.error(`Falha ao gerar relatório: ${err instanceof Error ? err.message : String(err)}`);
      }
    } finally {
      setAuditReport(null);
    }
  };

  /** Geração direta (sem prévia), mantendo o botão histórico do painel. */
  const generateAuditReport = async (kind: "html" | "pdf" | "csv" | "xlsx") => {
    if (csvState.kind === "idle") return;
    setAuditReport(kind);
    try {
      const input = await collectAuditInput();
      if (!input) return;
      pruneReportDownloadLinks();
      const link = issueReportDownloadLink(input.correlationId, { ttlSeconds: auditTtl, maxUses: 1 });
      const opts = { link: link.token };
      if (kind === "html") downloadExportAuditReportHtml(input, opts);
      else if (kind === "csv") downloadExportAuditCsv(input, opts);
      else if (kind === "xlsx") await downloadExportAuditXlsx(input, opts);
      else await downloadExportAuditReportPdf(input, opts);
      revokeReportDownloadLink(link.token);
      toast.success(`Relatório ${kind.toUpperCase()} de auditoria gerado`);
    } catch (err) {
      toast.error(`Falha ao gerar relatório: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setAuditReport(null);
    }
  };





  const runCsvExport = async (resume = false, rerunOf?: string) => {
    const total = Math.max(filteredJobs.length, 1);
    const controller = new AbortController();
    csvAbortRef.current = controller;
    const startedAt = Date.now();
    const format = fileFormat;
    // Reexecuções reaproveitam o correlation id original (com sufixo de tentativa)
    // para que a auditoria mantenha a mesma trilha do export divergente/falho.
    const baseId = rerunOf ?? `csv_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const correlationId = rerunOf ? `${baseId}~r${Date.now().toString(36).slice(-4)}` : baseId;

    // Concorrência: apenas N exports por aba. Os demais aguardam em fila.
    const queueId = correlationId;
    enqueueBgExport({
      id: queueId, correlationId, format, state: "queued",
      phase: "Aguardando slot", processed: 0, total, queuePosition: 0,
    });
    setCsvState({
      kind: "running", phase: "Aguardando slot de exportação", processed: 0, total,
      attempt: 1, correlationId, format, queued: true,
    });
    const slot = await acquireSlot();
    if (slot.waited) {
      toast.info(`Export enfileirado (posição ${slot.queuePosition}) — iniciando agora`);
    }
    updateBgQueueEntry(queueId, { state: "running", phase: "Iniciando", queuePosition: slot.queuePosition });

    try {
    setCsvTimeline([]);
    csvTimelineRef.current = [];
    setCsvState({
      kind: "running",
      phase: resume ? "Retomando do último chunk" : "Coletando jobs filtrados",
      processed: 0, total, attempt: 1, correlationId, format,
    });
    // Cede um frame para a UI pintar o estado inicial antes da geração.
    await new Promise((r) => setTimeout(r, 30));

    let last: BgStatsCsvResult | null = null;
    let failStage: BgCsvStage | "desconhecida" = "desconhecida";
    let failMessage = "";
    let failRoot = "";
    let canceledStage: BgCsvStage | null = null;

    const auditBase = {
      route: typeof window !== "undefined" ? window.location.pathname : "",
      periodoId: period,
      statusFiltro: statusFilter,
      escopo: scopeLabel,
      incluiJobIds: includeIds,
    };

    const res = await runAuditedExport({
      format,
      scope: "bg-exports-resumo",
      correlationId,
      filters: {
        periodo_id: period,
        status_selecionados: statusFilter,
        escopo: scopeLabel,
        jobs: filteredJobs.length,
        inclui_job_ids: includeIds,
        retomado: resume,
        formato: format,
        reexecucao_de: rerunOf ?? null,
        modo_detalhado: detailedAudit,
      },
      maxAttempts: 3,
      // Linha do tempo detalhada persistida em `export_audit_log.timeline`.
      collectTimeline: () =>
        csvTimelineRef.current.map((e) => ({
          at: e.at, kind: e.kind, detail: e.detail,
          phase: e.phase, processed: e.processed, total: e.total,
        })),
      // Cancelamento do usuário nunca é retentado.
      isRetryable: (e) => !isBgCsvCanceled(e) && !controller.signal.aborted,
      onRetry: ({ attempt, error }) => {
        failMessage = error;
        setCsvState({
          kind: "running",
          phase: `Retentando após falha (${error})`,
          processed: 0,
          total,
          attempt: attempt + 1,
          correlationId,
          format,
        });
      },
      perform: async ({ attempt }) => {
        try {
          last = await downloadBgStatsCsv(filteredJobs, {
            selectedPeriod: period,
            scopeLabel,
            selectedStatus: statusFilter,
            includeJobIds: includeIds,
            fileFormat: format,
            signal: controller.signal,
            chunkDelayMs: csvChunkDelayMs,
            correlationId,
            resume,
            failStage: devFailStage(),
            onEvent: (ev) => {
              csvTimelineRef.current = [...csvTimelineRef.current, ev];
              setCsvTimeline(csvTimelineRef.current);
            },
            onProgress: ({ processed, total: t, phase }) => {
              const label = BG_CSV_STAGE_LABELS[phase] ?? phase;
              updateBgQueueEntry(queueId, { phase: label, processed, total: Math.max(t, 1) });
              setCsvState({
                kind: "running",
                phase: label,
                processed,
                total: Math.max(t, 1),
                attempt,
                correlationId,
                format,
              });
            },
          });
          return { bytes: last.bytes, rowCount: last.jobs };
        } catch (e) {
          if (isBgCsvCanceled(e)) {
            canceledStage = e.stage;
          } else if (e instanceof BgCsvExportError) {
            failStage = e.stage;
            failMessage = e.detail;
            failRoot = e.rootCause;
          } else {
            failMessage = e instanceof Error ? e.message : String(e);
          }
          throw e;
        }
      },
    });

    csvAbortRef.current = null;
    const durationMs = Date.now() - startedAt;
    const done = last as BgStatsCsvResult | null;
    const timelineLog = (evs: BgCsvTimelineEvent[]) =>
      evs.map((e) => ({ at: e.at, kind: e.kind, detail: e.detail }));

    /** Modo detalhado: grava um registro por job_id no backend. */
    const sendJobRecords = async () => {
      if (!detailedAudit || filteredJobs.length === 0) return;
      try {
        await recordExportJobRecords({
          data: {
            correlationId,
            records: filteredJobs.slice(0, 500).map((j) => ({
              jobId: j.id,
              jobStatus: j.status,
              attempts: j.attempts ?? 0,
              errorMessage: j.error ? String(j.error).slice(0, 1000) : null,
              jobStartedAt: j.startedAt ? new Date(j.startedAt).toISOString() : null,
              jobFinishedAt: j.completedAt ? new Date(j.completedAt).toISOString() : null,
            })),
          },
        });
      } catch {
        // trilha detalhada é auxiliar — nunca derruba o export
      }
    };

    const notifyResult = (level: "success" | "warning" | "error", title: string, body: string) => {
      notifications?.notify({ level, title, body });
    };

    if (res.status === "success" && done) {
      setCsvPartial(null);
      logBgCsvExportAudit({
        ...auditBase,
        correlationId,
        jobs: done.jobs,
        jobIds: done.jobIds,
        status: "success",
        attempts: res.attempts,
        filename: done.filename,
        bytes: done.bytes,
        durationMs: done.durationMs,
        sha256: done.sha256,
        resumed: done.resumed,
        timeline: timelineLog(done.timeline),
        verificacao: done.verification.status,
        sha256Baixado: done.verification.actualSha256,
        formato: done.fileFormat,
      });
      void sendJobRecords();
      finishBgQueueEntry(queueId, "done", `${done.filename} · ${formatBytes(done.bytes)}`);
      setCsvState({
        kind: "ready",
        filename: done.filename,
        jobs: done.jobs,
        jobIds: done.jobIds,
        bytes: done.bytes,
        durationMs: done.durationMs,
        correlationId,
        sha256: done.sha256,
        resumed: done.resumed,
        verification: done.verification,
        format: done.fileFormat,
      });
      notifyResult(
        done.verification.status === "mismatch" ? "warning" : "success",
        `Export ${done.fileFormat.toUpperCase()} concluído`,
        `${done.filename} · ${formatBytes(done.bytes)} · sha256 ${shortHash(done.sha256)} · integridade ${done.verification.status} · correlação ${correlationId}`,
      );
      if (done.verification.status === "mismatch") {
        toast.error("Arquivo baixado não confere com o SHA-256 esperado — refaça a exportação.");
      }
      toast.success(
        `Resumo exportado (${done.jobs} job(s)) — ${formatBytes(done.bytes)} em ${formatDuration(done.durationMs)}`,
      );
      return;
    }

    const partial = getBgCsvPartial();
    setCsvPartial(partial);
    const resumable = Boolean(partial && partial.signature === currentSignature);

    if (canceledStage) {
      const stageLabel = BG_CSV_STAGE_LABELS[canceledStage as BgCsvStage];
      logBgCsvExportAudit({
        ...auditBase,
        correlationId,
        jobs: filteredJobs.length,
        jobIds: 0,
        status: "canceled",
        attempts: Math.max(res.attempts, 1),
        durationMs,
        stage: canceledStage,
        error: `Cancelado pelo usuário em ${stageLabel}`,
      });
      void sendJobRecords();
      finishBgQueueEntry(queueId, "canceled", `Cancelado em ${stageLabel}`);
      setCsvState({
        kind: "canceled",
        stage: stageLabel,
        attempts: Math.max(res.attempts, 1),
        durationMs,
        correlationId,
        resumable,
        format,
      });
      notifyResult(
        "warning",
        "Export cancelado",
        `Cancelado em ${stageLabel} · correlação ${correlationId}`,
      );
      toast.info(`Exportação cancelada em ${stageLabel}`);
      return;
    }

    const message =
      res.status === "rate_limited"
        ? "Limite de exportações atingido — aguarde alguns instantes."
        : failMessage || res.error || "Erro desconhecido ao gerar o CSV.";
    const stageLabel =
      failStage !== "desconhecida" ? BG_CSV_STAGE_LABELS[failStage] : "Preparando exportação";
    const attempts = Math.max(res.attempts, 1);
    const rootCause = failRoot && failRoot !== message ? failRoot : undefined;

    logBgCsvExportAudit({
      ...auditBase,
      correlationId,
      jobs: filteredJobs.length,
      jobIds: 0,
      status: "error",
      attempts,
      durationMs,
      stage: failStage === "desconhecida" ? undefined : failStage,
      error: message,
      rootCause,
    });
    void sendJobRecords();
    finishBgQueueEntry(queueId, "error", `${stageLabel}: ${message}`);
    setCsvState({
      kind: "error",
      stage: stageLabel,
      message,
      rootCause,
      attempts,
      durationMs,
      correlationId,
      resumable,
      format,
    });
    notifyResult(
      "error",
      "Falha no export",
      `${stageLabel}: ${message}${rootCause ? ` · causa raiz: ${rootCause}` : ""} · ${attempts} tentativa(s) · correlação ${correlationId}`,
    );
    toast.error(
      `Falha ao exportar resumo (${stageLabel}): ${message}${rootCause ? ` · causa raiz: ${rootCause}` : ""} · ${attempts} tentativa(s)`,
    );
    } finally {
      releaseSlot();
      csvAbortRef.current = null;
    }
  };




  return (
    <div className="rounded border bg-muted/20 p-2 space-y-1" data-testid="bg-exports-stats">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium text-muted-foreground">Resumo</span>
        <div className="flex items-center gap-1" role="tablist" aria-label="Período do resumo">
          {options.map((o) => (
            <button
              key={o.v}
              type="button"
              role="tab"
              aria-selected={period === o.v}
              className={`text-[10px] px-1.5 py-0.5 rounded border ${period === o.v ? "bg-primary text-primary-foreground border-primary" : "bg-background"}`}
              onClick={() => { onPeriodChange(o.v); onApplyFilter("all", o.v); }}
              data-testid={`bg-exports-stats-period-${o.v}`}
            >
              {o.label}
            </button>
          ))}
        </div>
        <label className="flex items-center gap-1 text-[10px] text-muted-foreground ml-auto">
          <input
            type="checkbox"
            checked={includeIds}
            onChange={(e) => setIncludeIds(e.target.checked)}
            data-testid="bg-exports-stats-csv-ids"
          />
          Incluir job_ids
        </label>
        <label className="flex items-center gap-1 text-[10px] text-muted-foreground">
          <input
            type="checkbox"
            checked={detailedAudit}
            onChange={(e) => setDetailedAudit(e.target.checked)}
            data-testid="bg-exports-stats-detailed"
          />
          Modo detalhado (1 registro por job)
        </label>
        <select
          className="h-6 rounded border bg-background px-1 text-[10px]"
          aria-label="Formato do export"
          value={fileFormat}
          onChange={(e) => setFileFormat(e.target.value as BgExportFileFormat)}
          disabled={csvState.kind === "running"}
          data-testid="bg-exports-stats-format"
        >
          <option value="csv">CSV</option>
          <option value="xlsx">XLSX</option>
        </select>
        <Button
          variant="ghost" size="sm" className="h-6 text-xs"
          disabled={csvState.kind === "running" || hasActiveBgExport()}
          onClick={() => { void runCsvExport(false); }}
          data-testid="bg-exports-stats-csv"
        >
          <Download className="h-3 w-3 mr-1" />
          {csvState.kind === "running"
            ? "Exportando…"
            : `Exportar resumo ${fileFormat.toUpperCase()}`}
        </Button>
        {(csvState.kind === "ready" || csvState.kind === "error" || csvState.kind === "canceled") && (
          <Button
            variant="outline" size="sm" className="h-6 text-xs"
            onClick={() => { void runCsvExport(false, csvState.correlationId.split("~")[0]); }}
            data-testid="bg-exports-stats-csv-rerun"
          >
            <RefreshCw className="h-3 w-3 mr-1" /> Reexecutar export
          </Button>
        )}
        {csvState.kind !== "idle" && (
          <>
            <Button
              variant="outline" size="sm" className="h-6 text-xs"
              disabled={auditReport !== null}
              onClick={() => { void openAuditPreview(); }}
              data-testid="bg-exports-audit-report-preview"
            >
              <Eye className="h-3 w-3 mr-1" />
              {auditReport === "preview" ? "Carregando…" : "Prévia do relatório"}
            </Button>
            <Button
              variant="outline" size="sm" className="h-6 text-xs"
              disabled={auditReport !== null}
              onClick={() => { void generateAuditReport("html"); }}
              data-testid="bg-exports-audit-report-html"
            >
              <FileText className="h-3 w-3 mr-1" />
              {auditReport === "html" ? "Gerando…" : "Relatório HTML"}
            </Button>
            <Button
              variant="outline" size="sm" className="h-6 text-xs"
              disabled={auditReport !== null}
              onClick={() => { void generateAuditReport("pdf"); }}
              data-testid="bg-exports-audit-report-pdf"
            >
              <FileText className="h-3 w-3 mr-1" />
              {auditReport === "pdf" ? "Gerando…" : "Relatório PDF"}
            </Button>
            <Button
              variant="outline" size="sm" className="h-6 text-xs"
              disabled={auditReport !== null}
              onClick={() => { void generateAuditReport("csv"); }}
              data-testid="bg-exports-audit-report-csv"
            >
              <Download className="h-3 w-3 mr-1" />
              {auditReport === "csv" ? "Gerando…" : "Auditoria CSV"}
            </Button>
            <Button
              variant="outline" size="sm" className="h-6 text-xs"
              disabled={auditReport !== null}
              onClick={() => { void generateAuditReport("xlsx"); }}
              data-testid="bg-exports-audit-report-xlsx"
            >
              <FileSpreadsheet className="h-3 w-3 mr-1" />
              {auditReport === "xlsx" ? "Gerando…" : "Auditoria XLSX"}
            </Button>
          </>
        )}

        <Dialog
          open={auditInput !== null}
          onOpenChange={(open) => { if (!open) closeAuditPreview(); }}
        >
          <DialogContent className="max-w-4xl" data-testid="bg-exports-audit-preview-dialog">
            <DialogHeader>
              <DialogTitle>Prévia do relatório de auditoria</DialogTitle>
              <DialogDescription>
                Correlação <code>{scopedAuditInput?.correlationId}</code> · resumo, linha do tempo,
                status por job_id e SHA-256 antes do download.
              </DialogDescription>
            </DialogHeader>

            <div className="flex flex-wrap items-end gap-3 text-xs">
              <div className="space-y-1">
                <Label className="text-[10px]" htmlFor="audit-attempt">Tentativa</Label>
                <select
                  id="audit-attempt"
                  className="h-7 rounded border bg-background px-1 text-xs"
                  value={auditAttempt === "all" ? "all" : String(auditAttempt)}
                  onChange={(e) => {
                    const v = e.target.value === "all" ? "all" : Number(e.target.value);
                    setAuditAttempt(v);
                    if (auditInput) issueAuditLink(auditInput, auditTtl);
                  }}
                  data-testid="bg-exports-audit-preview-attempt"
                >
                  <option value="all">Todas ({auditInput?.entries.length ?? 0})</option>
                  {(auditInput?.entries ?? []).map((e, i) => (
                    <option key={`${e.at}-${i}`} value={i + 1}>
                      #{i + 1} · {new Date(e.at).toLocaleString("pt-BR", { hour12: false })} · {e.status}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <Label className="text-[10px]" htmlFor="audit-ttl">Validade do link (s)</Label>
                <Input
                  id="audit-ttl"
                  type="number" min={10} max={3600}
                  className="h-7 w-28 text-xs"
                  value={auditTtl}
                  onChange={(e) => setAuditTtl(Math.max(10, Number(e.target.value) || 10))}
                  data-testid="bg-exports-audit-preview-ttl"
                />
              </div>
              <Button
                variant="ghost" size="sm" className="h-7 text-xs"
                onClick={() => { if (auditInput) issueAuditLink(auditInput, auditTtl); }}
                data-testid="bg-exports-audit-preview-renew"
              >
                <RefreshCw className="h-3 w-3 mr-1" /> Renovar link
              </Button>
              <span
                className={`text-[11px] ${auditLinkExpired ? "text-destructive" : "text-muted-foreground"}`}
                data-testid="bg-exports-audit-preview-link-status"
                role="status"
              >
                {auditLinkExpired
                  ? "Link expirado — renove para baixar"
                  : `Link válido por ${Math.ceil(auditLinkRemainingMs / 1000)}s`}
              </span>
            </div>

            <div className="flex flex-wrap items-end gap-3 rounded border p-2 text-xs">
              <div className="space-y-1">
                <span className="block text-[10px] text-muted-foreground">Seções visíveis</span>
                <div className="flex flex-wrap gap-2">
                  {AUDIT_REPORT_SECTIONS.map((sec) => (
                    <label key={sec} className="flex items-center gap-1 text-[11px]">
                      <input
                        type="checkbox"
                        checked={auditSections.includes(sec)}
                        onChange={() => toggleAuditSection(sec)}
                        data-testid={`bg-exports-audit-preview-section-${sec}`}
                      />
                      {sec === "job_ids" ? "job_id" : sec}
                    </label>
                  ))}
                </div>
              </div>
              <div className="space-y-1">
                <Label className="text-[10px]" htmlFor="audit-jobid">Somente job_id</Label>
                <select
                  id="audit-jobid"
                  className="h-7 max-w-[220px] rounded border bg-background px-1 text-xs"
                  value={auditJobId}
                  onChange={(e) => setAuditJobId(e.target.value)}
                  data-testid="bg-exports-audit-preview-jobid"
                >
                  <option value="">Todos ({auditJobIdOptions.length})</option>
                  {auditJobIdOptions.map((id) => (
                    <option key={id} value={id}>{id}</option>
                  ))}
                </select>
              </div>
              <Button
                variant="ghost" size="sm" className="h-7 text-xs"
                onClick={() => { setAuditSections(["timeline"]); setAuditJobId(""); }}
                data-testid="bg-exports-audit-preview-only-timeline"
              >
                Só linha do tempo
              </Button>
              <Button
                variant="ghost" size="sm" className="h-7 text-xs"
                onClick={() => { setAuditSections([...AUDIT_REPORT_SECTIONS]); setAuditJobId(""); }}
                data-testid="bg-exports-audit-preview-reset-filters"
              >
                Limpar filtros
              </Button>
              <Button
                variant="outline" size="sm" className="h-7 text-xs"
                onClick={() => { void copyAuditOverview(); }}
                data-testid="bg-exports-audit-preview-copy-summary"
              >
                <Copy className="h-3 w-3 mr-1" /> Copiar resumo
              </Button>
            </div>

            <iframe
              title="Prévia do relatório de auditoria"
              srcDoc={previewHtml}
              className="h-[420px] w-full rounded border bg-white"
              sandbox=""
              data-testid="bg-exports-audit-preview-frame"
            />

            <DialogFooter className="gap-2">
              <Button
                variant="outline" size="sm"
                disabled={auditLinkExpired || auditReport !== null}
                onClick={() => { void downloadAuditReport("html"); }}
                data-testid="bg-exports-audit-preview-download-html"
              >
                <Download className="h-3 w-3 mr-1" /> Baixar HTML
              </Button>
              <Button
                variant="outline" size="sm"
                disabled={auditLinkExpired || auditReport !== null}
                onClick={() => { void downloadAuditReport("pdf"); }}
                data-testid="bg-exports-audit-preview-download-pdf"
              >
                <Download className="h-3 w-3 mr-1" /> Baixar PDF
              </Button>
              <Button
                variant="outline" size="sm"
                disabled={auditLinkExpired || auditReport !== null}
                onClick={() => { void downloadAuditReport("csv"); }}
                data-testid="bg-exports-audit-preview-download-csv"
              >
                <Download className="h-3 w-3 mr-1" /> Baixar CSV
              </Button>
              <Button
                variant="outline" size="sm"
                disabled={auditLinkExpired || auditReport !== null}
                onClick={() => { void downloadAuditReport("xlsx"); }}
                data-testid="bg-exports-audit-preview-download-xlsx"
              >
                <FileSpreadsheet className="h-3 w-3 mr-1" /> Baixar XLSX
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>


        {canResumeCsv && csvState.kind !== "running" && (
          <>
            <Button
              variant="outline" size="sm" className="h-6 text-xs"
              onClick={() => { void runCsvExport(true); }}
              data-testid="bg-exports-stats-csv-resume"
            >
              <RotateCw className="h-3 w-3 mr-1" />
              Retomar do chunk {csvPartial?.chunkIndex}
            </Button>
            <Button
              variant="ghost" size="sm" className="h-6 text-[10px]"
              onClick={discardCsvPartial}
              data-testid="bg-exports-stats-csv-resume-discard"
            >
              Descartar checkpoint
            </Button>
          </>
        )}
      </div>

      {csvState.kind === "running" && (
        <div className="space-y-0.5" role="status" aria-live="polite" data-testid="bg-exports-stats-csv-progress">
          <div className="flex justify-between items-center gap-2 text-[10px] text-muted-foreground">
            <span>
              {csvState.phase}
              {csvState.attempt > 1 ? ` · tentativa ${csvState.attempt}` : ""}
            </span>
            <span className="font-mono tabular-nums">{csvState.processed}/{csvState.total}</span>
            <Button
              size="sm" variant="outline" className="h-5 text-[10px]"
              onClick={cancelCsvExport}
              aria-label="Cancelar exportação do resumo CSV"
              data-testid="bg-exports-stats-csv-cancel"
            >
              <Ban className="h-3 w-3 mr-1" /> Cancelar
            </Button>
          </div>
          <div className="h-1 w-full rounded bg-muted overflow-hidden">
            <div
              className="h-full bg-primary transition-all"
              style={{ width: `${Math.min(100, Math.round((csvState.processed / csvState.total) * 100))}%` }}
            />
          </div>
          <div className="text-[10px] text-muted-foreground">
            correlação <span className="font-mono">{csvState.correlationId}</span>
          </div>
        </div>
      )}

      {queue.length > 0 && (
        <ul className="space-y-0.5" data-testid="bg-exports-queue" aria-label="Fila de exportações">
          {queue.map((q) => (
            <li key={q.id} className="rounded border bg-background/60 px-2 py-1" data-testid={`bg-exports-queue-${q.state}`}>
              <div className="flex items-center justify-between gap-2 text-[10px]">
                <span className="font-mono truncate">{q.correlationId}</span>
                <span className="uppercase">{q.format}</span>
                <span className="text-muted-foreground">{q.detail ?? q.phase}</span>
                <span className="font-mono tabular-nums">{q.processed}/{Math.max(q.total, 1)}</span>
              </div>
              <div className="mt-0.5 h-1 w-full rounded bg-muted overflow-hidden">
                <div
                  className="h-full bg-primary transition-all"
                  style={{ width: `${Math.min(100, Math.round((q.processed / Math.max(q.total, 1)) * 100))}%` }}
                />
              </div>
            </li>
          ))}
        </ul>
      )}

      {csvTimeline.length > 0 && csvState.kind !== "idle" && (
        <details className="rounded border bg-background/60 px-2 py-1" data-testid="bg-exports-stats-csv-timeline">
          <summary className="cursor-pointer text-[10px] text-muted-foreground">
            Linha do tempo do export ({csvTimeline.length} evento(s))
          </summary>
          <ol className="mt-1 space-y-0.5 max-h-40 overflow-auto">
            {csvTimeline.map((ev, i) => (
              <li
                key={`${ev.at}-${i}`}
                className="flex gap-2 text-[10px]"
                data-testid={`bg-exports-stats-csv-timeline-${ev.kind}`}
              >
                <span className="font-mono text-muted-foreground tabular-nums">
                  {new Date(ev.at).toLocaleTimeString("pt-BR", { hour12: false })}
                </span>
                <span className="font-medium">{BG_CSV_TIMELINE_LABELS[ev.kind]}</span>
                {ev.detail ? <span className="text-muted-foreground">{ev.detail}</span> : null}
              </li>
            ))}
          </ol>
        </details>
      )}

      {csvState.kind === "canceled" && (
        <div
          className="flex flex-wrap items-center gap-2 rounded border border-amber-500/50 bg-amber-500/10 px-2 py-1 text-[10px]"
          role="status" aria-live="polite"
          data-testid="bg-exports-stats-csv-canceled"
        >
          <Ban className="h-3 w-3 text-amber-600" />
          <span>
            Exportação cancelada em <span className="font-medium">{csvState.stage}</span> — nenhum arquivo foi gerado
            {" "}({csvState.attempts} tentativa(s) · {formatDuration(csvState.durationMs)} · correlação{" "}
            <span className="font-mono">{csvState.correlationId}</span>)
          </span>
          {csvState.resumable && (
            <Button
              size="sm" variant="outline" className="h-5 text-[10px] ml-auto"
              onClick={() => { void runCsvExport(true); }}
              data-testid="bg-exports-stats-csv-canceled-resume"
            >
              <RotateCw className="h-3 w-3 mr-1" /> Retomar do último chunk
            </Button>
          )}
          <Button
            size="sm" variant="outline" className={`h-5 text-[10px] ${csvState.resumable ? "" : "ml-auto"}`}
            onClick={() => { void runCsvExport(false); }}
            data-testid="bg-exports-stats-csv-canceled-retry"
          >
            <RotateCw className="h-3 w-3 mr-1" /> Exportar novamente
          </Button>
          <Button
            size="sm" variant="ghost" className="h-5 text-[10px]"
            onClick={() => setCsvState({ kind: "idle" })}
            data-testid="bg-exports-stats-csv-canceled-dismiss"
          >
            Fechar
          </Button>
        </div>
      )}

      {csvState.kind === "error" && (
        <div
          className="flex flex-wrap items-center gap-2 rounded border border-destructive/50 bg-destructive/10 px-2 py-1 text-[10px]"
          role="alert" aria-live="assertive"
          data-testid="bg-exports-stats-csv-error"
        >
          <AlertCircle className="h-3 w-3 text-destructive" />
          <span>
            Falha ao exportar em <span className="font-medium">{csvState.stage}</span>: {csvState.message}
            {csvState.rootCause ? (
              <> · causa raiz: <span className="font-medium">{csvState.rootCause}</span></>
            ) : null}
            {" "}(tentativas: {csvState.attempts} · {formatDuration(csvState.durationMs)} · correlação{" "}
            <span className="font-mono">{csvState.correlationId}</span>)
          </span>
          {csvState.resumable && (
            <Button
              size="sm" variant="outline" className="h-5 text-[10px] ml-auto"
              onClick={() => { void runCsvExport(true); }}
              data-testid="bg-exports-stats-csv-error-resume"
            >
              <RotateCw className="h-3 w-3 mr-1" /> Retomar do último chunk
            </Button>
          )}
          <Button
            size="sm" variant="outline" className={`h-5 text-[10px] ${csvState.resumable ? "" : "ml-auto"}`}
            onClick={() => { void runCsvExport(false); }}
            data-testid="bg-exports-stats-csv-retry"
          >
            <RotateCw className="h-3 w-3 mr-1" />
            Tentar novamente
          </Button>
          <Button
            size="sm" variant="ghost" className="h-5 text-[10px]"
            onClick={() => setCsvState({ kind: "idle" })}
            data-testid="bg-exports-stats-csv-error-dismiss"
          >
            Fechar
          </Button>
        </div>
      )}


      {csvState.kind === "ready" && (
        <div
          className="flex flex-wrap items-center gap-2 rounded border border-emerald-500/40 bg-emerald-500/10 px-2 py-1 text-[10px]"
          role="status" aria-live="polite"
          data-testid="bg-exports-stats-csv-summary"
        >
          <CheckCircle2 className="h-3 w-3 text-emerald-600" />
          <span>
            Arquivo pronto: <span className="font-mono">{csvState.filename}</span> — {csvState.jobs} job(s) processados
            {csvState.jobIds > 0 ? `, ${csvState.jobIds} job_id(s) na seção de auditoria` : ""}
            {" · "}<span data-testid="bg-exports-stats-csv-size">{formatBytes(csvState.bytes)}</span>
            {" · "}<span data-testid="bg-exports-stats-csv-duration">{formatDuration(csvState.durationMs)}</span>
            {" · "}auditoria <span className="font-mono">{csvState.correlationId}</span>
            {csvState.resumed ? " · retomado de checkpoint" : ""}
          </span>
          <span className="flex items-center gap-1" data-testid="bg-exports-stats-csv-sha">
            {csvState.verification.status === "mismatch" ? (
              <AlertCircle className="h-3 w-3 text-red-600" />
            ) : (
              <CheckCircle2 className="h-3 w-3 text-emerald-600" />
            )}
            integridade SHA-256{" "}
            <span className="font-mono" title={csvState.sha256} data-sha={csvState.sha256}>
              {shortHash(csvState.sha256)}
            </span>
          </span>
          <span
            className={
              csvState.verification.status === "ok"
                ? "text-emerald-700"
                : csvState.verification.status === "mismatch"
                  ? "text-red-700 font-medium"
                  : "text-muted-foreground"
            }
            data-testid="bg-exports-stats-csv-verify"
            data-verify={csvState.verification.status}
            title={csvState.verification.actualSha256 ?? csvState.verification.reason ?? ""}
          >
            {csvState.verification.status === "ok"
              ? "arquivo baixado verificado ✓"
              : csvState.verification.status === "mismatch"
                ? `arquivo baixado DIVERGENTE (${shortHash(csvState.verification.actualSha256 ?? "")})`
                : `verificação não realizada${csvState.verification.reason ? ` (${csvState.verification.reason})` : ""}`}
          </span>
          <Button
            size="sm" variant="outline" className="h-5 text-[10px]"
            onClick={() => {
              void navigator.clipboard?.writeText(csvState.sha256);
              toast.success("SHA-256 copiado");
            }}
            data-testid="bg-exports-stats-csv-sha-copy"
          >
            Copiar hash
          </Button>
          <Button
            size="sm" variant="ghost" className="h-5 text-[10px] ml-auto"
            onClick={() => setCsvState({ kind: "idle" })}
            data-testid="bg-exports-stats-csv-dismiss"
          >
            Fechar
          </Button>
        </div>
      )}

      <div
        className="flex flex-wrap items-center gap-2 text-[10px] text-muted-foreground"
        data-testid="bg-exports-stats-retention"
      >
        <span>Expiração dos exports:</span>
        <Input
          type="number"
          min={1}
          max={3650}
          value={retentionDays}
          onChange={(e) => {
            const d = Math.max(1, Number(e.target.value) || BG_CSV_RETENTION_DEFAULT_DAYS);
            setRetentionDays(d);
            setBgCsvRetentionDays(d);
          }}
          className="h-6 w-16 text-[10px]"
          aria-label="Dias de retenção dos exports"
          data-testid="bg-exports-stats-retention-days"
        />
        <span>dia(s) — registros mais antigos são removidos automaticamente.</span>
        <Button
          size="sm"
          variant="outline"
          className="h-5 text-[10px]"
          disabled={purging}
          onClick={async () => {
            setPurging(true);
            try {
              const local = pruneBgCsvExportAudit({ olderThanDays: retentionDays });
              let remote = 0;
              try {
                const r = await purgeExportAudit({ data: { olderThanDays: retentionDays } });
                remote = r.deleted;
              } catch {
                toast.warning("Histórico local limpo; não foi possível limpar o histórico do servidor agora.");
              }
              toast.success(`Exports antigos removidos: ${local} local(is) · ${remote} no servidor`);
            } finally {
              setPurging(false);
            }
          }}
          data-testid="bg-exports-stats-retention-purge"
        >
          <Trash2 className="h-3 w-3 mr-1" />
          {purging ? "Limpando…" : `Limpar exports > ${retentionDays}d`}
        </Button>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2 text-[11px]">
        <StatCard label="Total" value={s.total} onClick={() => onApplyFilter("all", period)} testid="stat-total" />
        <StatCard label="Concluídos" value={s.done} cls="text-emerald-600" onClick={() => onApplyFilter("done", period)} testid="stat-done" />
        <StatCard label="Falhados" value={s.error} cls="text-red-600" onClick={() => onApplyFilter("error", period)} testid="stat-error" />
        <StatCard label="Cancelados" value={s.canceled} cls="text-amber-600" onClick={() => onApplyFilter("canceled", period)} testid="stat-canceled" />
        <StatCard label="Em execução" value={s.running + s.pending + s.retrying} onClick={() => onApplyFilter("running", period)} testid="stat-running" />
        <StatCard label="Sucesso" value={`${successRate}%`} />
        <StatCard label="Duração média" value={avgSec > 0 ? `${avgSec}s` : "—"} />
      </div>
    </div>
  );
}

function StatCard({ label, value, cls, onClick, testid }: {
  label: string; value: string | number; cls?: string; onClick?: () => void; testid?: string;
}) {
  const content = (
    <>
      <div className="text-[9px] uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className={`font-mono tabular-nums text-xs ${cls ?? ""}`}>{value}</div>
    </>
  );
  if (!onClick) return <div className="rounded bg-background border px-2 py-1">{content}</div>;
  return (
    <button
      type="button"
      onClick={onClick}
      className="rounded bg-background border px-2 py-1 text-left hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
      aria-label={`Filtrar jobs por ${label}`}
      data-testid={testid ? `bg-exports-${testid}` : undefined}
    >
      {content}
    </button>
  );
}


