/**
 * MÓDULO INDEPENDENTE (UI) — Exportação assíncrona do histórico
 * "Testar conexão" da Amazon, com job em background, progresso,
 * cancelamento e download quando pronto.
 */
import { useCallback, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Ban, Download, FileJson, Loader2, Play } from "lucide-react";
import { toast } from "sonner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { listConnectionTests } from "@/lib/marketplace-connection-tests.functions";
import type { TestHistoryFilters } from "@/lib/amazon-test-history";
import {
  EXPORT_PAGE_SIZE,
  initialExportJob,
  runAmazonHistoryExportJob,
  type ExportJobState,
} from "@/lib/amazon-history-export-job";

type Ready = { url: string; filename: string; sizeBytes: number } | null;

export function AmazonHistoryExportJob({ filters }: { filters: TestHistoryFilters }) {
  const listFn = useServerFn(listConnectionTests);
  const [job, setJob] = useState<ExportJobState>(() => initialExportJob("csv"));
  const [ready, setReady] = useState<Ready>(null);
  const canceledRef = useRef(false);

  const start = useCallback(
    async (format: "csv" | "json") => {
      canceledRef.current = false;
      if (ready?.url) URL.revokeObjectURL(ready.url);
      setReady(null);
      const base = initialExportJob(format);
      setJob({ ...base, status: "running", startedAt: new Date().toISOString() });

      const result = await runAmazonHistoryExportJob({
        format,
        filters,
        pageSize: EXPORT_PAGE_SIZE,
        isCanceled: () => canceledRef.current,
        onProgress: (p) => setJob((j) => ({ ...j, ...p })),
        fetchPage: async ({ offset, limit }) =>
          listFn({
            data: {
              account: filters.account || undefined,
              from: filters.from || undefined,
              to: filters.to || undefined,
              result: filters.result ?? "any",
              connectionId: filters.connectionId || undefined,
              limit,
              offset,
            },
          }),
      });

      const finishedAt = new Date().toISOString();
      if (result.status === "canceled") {
        setJob((j) => ({ ...j, status: "canceled", finishedAt }));
        toast.info("Exportação cancelada");
        return;
      }
      if (result.status === "error") {
        setJob((j) => ({ ...j, status: "error", error: result.error, finishedAt }));
        toast.error(`Falha na exportação: ${result.error}`);
        return;
      }

      const blob = new Blob([result.content ?? ""], { type: result.mimeType ?? "text/plain" });
      const url = URL.createObjectURL(blob);
      setReady({ url, filename: result.filename ?? `export.${format}`, sizeBytes: blob.size });
      setJob((j) => ({
        ...j,
        status: "done",
        progressPct: 100,
        finishedAt,
        filename: result.filename,
        sizeBytes: blob.size,
      }));
      toast.success(`Exportação pronta (${result.rows.length} registros)`);
    },
    [filters, listFn, ready],
  );

  const running = job.status === "running";

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-base">
          <span>Exportação assíncrona (períodos grandes)</span>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" disabled={running} onClick={() => start("csv")}>
              <Play className="mr-1 h-3.5 w-3.5" /> CSV em background
            </Button>
            <Button size="sm" variant="outline" disabled={running} onClick={() => start("json")}>
              <FileJson className="mr-1 h-3.5 w-3.5" /> JSON em background
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={!running}
              onClick={() => {
                canceledRef.current = true;
              }}
            >
              <Ban className="mr-1 h-3.5 w-3.5" /> Cancelar
            </Button>
          </div>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <Badge variant="outline" className="font-mono">{job.id}</Badge>
          <Badge
            variant={
              job.status === "error" ? "destructive" : job.status === "done" ? "default" : "secondary"
            }
          >
            {job.status === "idle"
              ? "Aguardando"
              : job.status === "running"
                ? "Em execução"
                : job.status === "done"
                  ? "Concluído"
                  : job.status === "canceled"
                    ? "Cancelado"
                    : "Erro"}
          </Badge>
          <span>
            {job.fetched} registros · {job.pages} página(s) de {EXPORT_PAGE_SIZE}
          </span>
          {running && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
        </div>

        <Progress value={job.progressPct} />

        {job.error && <p className="text-sm text-destructive">{job.error}</p>}

        {ready && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3">
            <span className="text-xs text-muted-foreground">
              {ready.filename} · {(ready.sizeBytes / 1024).toFixed(1)} KB
            </span>
            <Button size="sm" asChild>
              <a href={ready.url} download={ready.filename}>
                <Download className="mr-1 h-3.5 w-3.5" /> Baixar
              </a>
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
