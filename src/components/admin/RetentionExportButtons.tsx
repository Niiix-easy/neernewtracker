import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { Download, X } from "lucide-react";
import { listRetentionRuns } from "@/lib/retention-runs.functions";
import {
  RETENTION_EXPORT_PAGE_SIZE,
  initialRetentionExportJob,
  runRetentionExportJob,
  type RetentionExportFilters,
  type RetentionExportFormat,
  type RetentionExportJobState,
} from "@/lib/retention-export-job";

/**
 * MÓDULO INDEPENDENTE (UI) — Exportação assíncrona (CSV/JSON) do histórico de
 * retention-cleanup, com filtros da tela, progresso, cancelamento e logs
 * estruturados redigidos.
 */
export function RetentionExportButtons({ filters }: { filters: RetentionExportFilters }) {
  const [job, setJob] = useState<RetentionExportJobState | null>(null);
  const canceledRef = useRef(false);
  const running = job?.status === "running";

  const start = async (format: RetentionExportFormat) => {
    if (running) return;
    canceledRef.current = false;
    const base = initialRetentionExportJob(format);
    setJob({ ...base, status: "running", startedAt: new Date().toISOString() });

    const result = await runRetentionExportJob({
      format,
      filters,
      pageSize: RETENTION_EXPORT_PAGE_SIZE,
      isCanceled: () => canceledRef.current,
      onProgress: (p) =>
        setJob((prev) =>
          prev ? { ...prev, pages: p.pages, fetched: p.fetched, progressPct: p.progressPct } : prev,
        ),
      fetchPage: async ({ offset, limit }) => {
        try {
          const res = await listRetentionRuns({
            data: {
              offset,
              limit,
              from: filters.from,
              to: filters.to,
              source: filters.source as "cron" | "manual" | undefined,
              status: filters.status as "success" | "partial" | "error" | "skipped" | undefined,
              correlationId: filters.correlationId,
            },
          });
          return { rows: res.rows ?? [], error: res.error ?? null };
        } catch (e) {
          return { rows: [], error: e instanceof Error ? e.message : "Falha ao carregar página." };
        }
      },
    });

    if (result.status === "canceled") {
      setJob((prev) => (prev ? { ...prev, status: "canceled", finishedAt: new Date().toISOString() } : prev));
      toast.info("Exportação cancelada.");
      return;
    }
    if (result.status === "error" || !result.content || !result.filename) {
      setJob((prev) =>
        prev ? { ...prev, status: "error", error: result.error ?? "Falha na exportação." } : prev,
      );
      toast.error(result.error ?? "Falha na exportação.");
      return;
    }

    const blob = new Blob([result.content], { type: result.mimeType ?? "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = result.filename;
    a.click();
    URL.revokeObjectURL(url);

    setJob((prev) =>
      prev
        ? {
            ...prev,
            status: "done",
            progressPct: 100,
            fetched: result.rows.length,
            pages: result.pages,
            filename: result.filename,
            sizeBytes: blob.size,
            finishedAt: new Date().toISOString(),
          }
        : prev,
    );
    toast.success(`Exportação concluída: ${result.rows.length} execuções.`);
  };

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">Exportação assíncrona do histórico</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" disabled={running} onClick={() => void start("csv")}>
            <Download className="mr-2 h-4 w-4" /> CSV
          </Button>
          <Button size="sm" variant="outline" disabled={running} onClick={() => void start("json")}>
            <Download className="mr-2 h-4 w-4" /> JSON
          </Button>
          {running && (
            <Button size="sm" variant="ghost" onClick={() => (canceledRef.current = true)}>
              <X className="mr-2 h-4 w-4" /> Cancelar
            </Button>
          )}
          {job && (
            <Badge variant={job.status === "error" ? "destructive" : "secondary"}>
              {job.status} · {job.fetched} execuções
              {job.sizeBytes ? ` · ${(job.sizeBytes / 1024).toFixed(1)} KB` : ""}
            </Badge>
          )}
        </div>
        {job && running && <Progress value={job.progressPct} />}
        {job?.error && <p className="text-sm text-destructive">{job.error}</p>}
        <p className="text-xs text-muted-foreground">
          Usa os filtros atuais da tela. Os logs estruturados são redigidos automaticamente (sem URLs,
          e-mails, ids de usuário ou segredos).
        </p>
      </CardContent>
    </Card>
  );
}

export default RetentionExportButtons;
