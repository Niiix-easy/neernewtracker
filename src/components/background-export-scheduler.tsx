import { useEffect, useState, useSyncExternalStore } from "react";
import { CalendarClock, X, CheckCircle2, AlertCircle, Loader2, Ban, RefreshCw, RotateCw } from "lucide-react";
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

const STATUS_META: Record<BgExportJob["status"], { icon: React.ComponentType<{ className?: string }>; cls: string; label: string }> = {
  pending:  { icon: CalendarClock, cls: "text-blue-600",    label: "Agendado" },
  running:  { icon: Loader2,       cls: "text-slate-600",   label: "Executando" },
  done:     { icon: CheckCircle2,  cls: "text-emerald-600", label: "Concluído" },
  error:    { icon: AlertCircle,   cls: "text-red-600",     label: "Erro" },
  canceled: { icon: Ban,           cls: "text-amber-600",   label: "Cancelado" },
};

export function BackgroundExportsPanel() {
  const jobs = useBgJobs();
  useEffect(() => { startBgExportRunner(); }, []);
  if (jobs.length === 0) return null;
  return (
    <div className="rounded-md border p-2 text-xs space-y-1" data-testid="bg-exports-panel" aria-live="polite">
      <div className="font-medium text-muted-foreground">Exportações agendadas</div>
      {jobs.map((j) => {
        const meta = STATUS_META[j.status];
        const Icon = meta.icon;
        return (
          <div key={j.id} className="flex items-center gap-2" data-testid={`bg-export-${j.id}`} data-status={j.status}>
            <Icon className={`h-3.5 w-3.5 ${meta.cls} ${j.status === "running" ? "animate-spin" : ""}`} />
            <span className={`w-20 shrink-0 ${meta.cls}`}>{meta.label}</span>
            <span className="flex-1 truncate">{j.filename}</span>
            <span className="text-muted-foreground">{new Date(j.runAt).toLocaleString("pt-BR")}</span>
            {j.status === "pending" ? (
              <Button variant="ghost" size="icon" onClick={() => cancelBgJob(j.id)} aria-label="Cancelar">
                <X className="h-3.5 w-3.5" />
              </Button>
            ) : (
              <Button variant="ghost" size="icon" onClick={() => removeBgJob(j.id)} aria-label="Remover">
                <X className="h-3.5 w-3.5" />
              </Button>
            )}
          </div>
        );
      })}
    </div>
  );
}
