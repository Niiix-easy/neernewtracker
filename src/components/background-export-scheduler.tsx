import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { CalendarClock, X, CheckCircle2, AlertCircle, Loader2, Ban, RefreshCw, RotateCw, Download, Search, Filter, Trash2, ChevronRight, ChevronDown } from "lucide-react";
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
  subscribeBgJobTerminal,
  type BgExportJob, type BgExportStatus,
} from "@/lib/background-export";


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

export function BackgroundExportsPanel() {
  const jobs = useBgJobs();
  useEffect(() => { startBgExportRunner(); }, []);
  const [q, setQ] = useState("");
  const [statusFilter, setStatusFilter] = useState<BgExportStatus | "all">("all");
  const [errorFilter, setErrorFilter] = useState<string>("all");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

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

  const resetFilters = () => { setQ(""); setStatusFilter("all"); setErrorFilter("all"); setDateFrom(""); setDateTo(""); };

  if (jobs.length === 0) return null;
  const now = Date.now();
  return (
    <div className="rounded-md border p-2 text-xs space-y-2" data-testid="bg-exports-panel" aria-live="polite">
      <div className="flex flex-wrap items-center gap-2">
        <div className="font-medium text-muted-foreground flex-1">
          Exportações agendadas
          <span className="ml-1 text-[10px] text-muted-foreground" data-testid="bg-exports-count">
            ({filtered.length}/{jobs.length})
          </span>
        </div>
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
        return (
          <div key={j.id} className="space-y-0.5" data-testid={`bg-export-${j.id}`} data-status={j.status}>
            <div className="flex flex-wrap items-center gap-2">
              <Icon className={`h-3.5 w-3.5 ${meta.cls} ${j.status === "running" ? "animate-spin" : ""}`} />
              <span className={`w-24 shrink-0 ${meta.cls}`}>{meta.label}</span>
              <span className="flex-1 min-w-[8rem] truncate">{j.filename}</span>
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
              <div className="flex items-center gap-2 pl-6" data-testid={`bg-export-progress-${j.id}`}>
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
            )}
          </div>
        );
      })}
    </div>
  );
}
