import { useEffect, useState, useCallback } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Download, Trash2, RefreshCw, Copy, PlayCircle } from "lucide-react";
import { toast } from "sonner";
import {
  listBgCsvJobs, deleteBgCsvJob, getBgCsvText, fmtBytes,
  type BgCsvJob,
} from "@/lib/bg-csv-history";

type Props = {
  onResume?: (job: BgCsvJob) => void;
  refreshKey?: number;
};

export function BgCsvHistoryPanel({ onResume, refreshKey }: Props) {
  const [jobs, setJobs] = useState<BgCsvJob[]>([]);

  const reload = useCallback(async () => {
    setJobs(await listBgCsvJobs());
  }, []);

  useEffect(() => { void reload(); }, [reload, refreshKey]);

  const downloadJob = useCallback(async (job: BgCsvJob) => {
    const csv = await getBgCsvText(job.id);
    if (!csv) { toast.error("CSV indisponível (arquivo expirado ou removido)."); return; }
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = job.filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, []);

  const copyMeta = useCallback((job: BgCsvJob) => {
    const meta = JSON.stringify({
      id: job.id, startedAt: new Date(job.startedAt).toISOString(),
      finishedAt: job.finishedAt ? new Date(job.finishedAt).toISOString() : null,
      status: job.status, rows: job.rows, sizeBytes: job.sizeBytes,
      filters: job.filters, filename: job.filename,
    }, null, 2);
    navigator.clipboard.writeText(meta).then(
      () => toast.success("Metadados copiados"),
      () => toast.error("Falha ao copiar"),
    );
  }, []);

  const removeJob = useCallback(async (id: string) => {
    await deleteBgCsvJob(id);
    await reload();
  }, [reload]);

  if (jobs.length === 0) {
    return (
      <Card className="mt-4">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">Histórico de exports em background</CardTitle>
        </CardHeader>
        <CardContent className="text-xs text-muted-foreground">
          Nenhum export gerado ainda nesta sessão.
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="mt-4" data-testid="bg-csv-history-panel">
      <CardHeader className="flex flex-row items-center justify-between pb-2">
        <CardTitle className="text-sm">Histórico de exports em background</CardTitle>
        <Button size="sm" variant="ghost" onClick={() => void reload()} title="Atualizar">
          <RefreshCw className="h-3 w-3" />
        </Button>
      </CardHeader>
      <CardContent className="space-y-2">
        {jobs.map((job) => {
          const started = new Date(job.startedAt).toLocaleString("pt-BR");
          const duration = job.finishedAt ? Math.round((job.finishedAt - job.startedAt) / 1000) : null;
          const statusVariant =
            job.status === "completed" ? "default"
              : job.status === "failed" ? "destructive"
              : job.status === "canceled" ? "outline"
              : "secondary";
          return (
            <div
              key={job.id}
              data-testid="bg-csv-history-row"
              data-status={job.status}
              className="flex flex-wrap items-center gap-2 rounded-md border p-2 text-xs"
            >
              <Badge variant={statusVariant as never}>{job.status}</Badge>
              <div className="flex-1 min-w-[200px]">
                <div className="font-mono truncate" title={job.filename}>{job.filename}</div>
                <div className="text-muted-foreground text-[11px]">
                  iniciado {started}
                  {duration !== null && ` · ${duration}s`}
                  {" · "}{job.rows.toLocaleString("pt-BR")} linhas
                  {" · "}{fmtBytes(job.sizeBytes)}
                  {job.filters.scope && ` · escopo: ${job.filters.scope}`}
                </div>
                {job.errorMessage && (
                  <div className="text-red-600 dark:text-red-400 text-[11px] mt-1 break-all">
                    {job.errorMessage}
                  </div>
                )}
              </div>
              {job.status === "running" && onResume && (
                <Button size="sm" variant="secondary" onClick={() => onResume(job)}>
                  <PlayCircle className="h-3 w-3 mr-1" /> Retomar
                </Button>
              )}
              {job.status === "completed" && (
                <Button size="sm" variant="outline" onClick={() => void downloadJob(job)}>
                  <Download className="h-3 w-3 mr-1" /> Baixar
                </Button>
              )}
              <Button size="sm" variant="ghost" onClick={() => copyMeta(job)} title="Copiar metadados">
                <Copy className="h-3 w-3" />
              </Button>
              <Button size="sm" variant="ghost" onClick={() => void removeJob(job.id)} title="Remover">
                <Trash2 className="h-3 w-3" />
              </Button>
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
