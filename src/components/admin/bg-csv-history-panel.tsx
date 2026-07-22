import { useEffect, useState, useCallback } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Download, Trash2, RefreshCw, Copy, PlayCircle, Share2, XCircle, Mail } from "lucide-react";
import { toast } from "sonner";
import {
  listBgCsvJobs, deleteBgCsvJob, getBgCsvText, fmtBytes,
  requestCancelBgCsvJob, getBgCsvJob, saveBgCsvJob,
  type BgCsvJob,
} from "@/lib/bg-csv-history";
import { useServerFn } from "@tanstack/react-start";
import { shareBgCsv } from "@/lib/bg-csv-share.functions";

type Props = {
  onResume?: (job: BgCsvJob) => void;
  refreshKey?: number;
};

export function BgCsvHistoryPanel({ onResume, refreshKey }: Props) {
  const [jobs, setJobs] = useState<BgCsvJob[]>([]);
  const [sharingId, setSharingId] = useState<string | null>(null);
  const shareBgCsvFn = useServerFn(shareBgCsv);

  const reload = useCallback(async () => {
    setJobs(await listBgCsvJobs());
  }, []);

  useEffect(() => { void reload(); }, [reload, refreshKey]);

  // Auto-refresh enquanto houver job running (para atualizar status/rows sem F5).
  useEffect(() => {
    if (!jobs.some((j) => j.status === "running")) return;
    const t = setInterval(() => void reload(), 2000);
    return () => clearInterval(t);
  }, [jobs, reload]);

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
              {job.status === "running" && (
                <>
                  <Badge variant="outline" className="animate-pulse">executando</Badge>
                  <Button
                    size="sm" variant="destructive"
                    data-testid="bg-csv-cancel"
                    onClick={async () => {
                      await requestCancelBgCsvJob(job.id);
                      toast.info("Cancelamento solicitado — encerrando na próxima página.");
                      void reload();
                    }}
                    title="Interrompe a exportação assim que a página atual terminar"
                  >
                    <XCircle className="h-3 w-3 mr-1" /> Cancelar
                  </Button>
                </>
              )}
              {(job.status === "failed" || (job.status === "running" && (Date.now() - job.startedAt) > 60_000))
                && onResume && (
                <Button
                  size="sm" variant="secondary"
                  data-testid="bg-csv-resume"
                  onClick={() => onResume(job)}
                  title={job.status === "failed"
                    ? `Retoma da página ${((job.failedAtPage ?? 0) + 1)} sem reprocessar as concluídas`
                    : "Retomar (job ficou preso em running)"}
                >
                  <PlayCircle className="h-3 w-3 mr-1" /> Retomar
                </Button>
              )}
              {job.status === "completed" && (
                <>
                  <Button size="sm" variant="outline" onClick={() => void downloadJob(job)}>
                    <Download className="h-3 w-3 mr-1" /> Baixar
                  </Button>
                  <Button
                    size="sm" variant="outline"
                    data-testid="bg-csv-share"
                    disabled={sharingId === job.id}
                    onClick={async () => {
                      // Reaproveita link válido, se ainda não expirou.
                      const now = Date.now();
                      if (job.sharedUrl && job.sharedUrlExpiresAt && job.sharedUrlExpiresAt > now + 60_000) {
                        try { await navigator.clipboard.writeText(job.sharedUrl); } catch { /* noop */ }
                        toast.success("Link seguro copiado", {
                          description: `Expira em ${new Date(job.sharedUrlExpiresAt).toLocaleString("pt-BR")}`,
                        });
                        return;
                      }
                      const csv = await getBgCsvText(job.id);
                      if (!csv) { toast.error("CSV indisponível para compartilhar."); return; }
                      setSharingId(job.id);
                      try {
                        const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
                        const b64 = await new Promise<string>((resolve, reject) => {
                          const r = new FileReader();
                          r.onload = () => {
                            const s = String(r.result || "");
                            const i = s.indexOf(",");
                            resolve(i >= 0 ? s.slice(i + 1) : s);
                          };
                          r.onerror = () => reject(r.error ?? new Error("read error"));
                          r.readAsDataURL(blob);
                        });
                        const res = await shareBgCsvFn({
                          data: { jobId: job.id, filename: job.filename, csvBase64: b64, rows: job.rows, sizeBytes: job.sizeBytes },
                        });
                        const fresh = await getBgCsvJob(job.id);
                        if (fresh) {
                          await saveBgCsvJob({
                            ...fresh,
                            sharedUrl: res.signedUrl,
                            sharedUrlExpiresAt: new Date(res.expiresAt).getTime(),
                          });
                        }
                        try { await navigator.clipboard.writeText(res.signedUrl); } catch { /* noop */ }
                        toast.success("Link seguro copiado", {
                          description: `Expira em ${new Date(res.expiresAt).toLocaleString("pt-BR")}`,
                        });
                        await reload();
                      } catch (e) {
                        toast.error("Falha ao gerar link seguro", { description: (e as Error).message });
                      } finally {
                        setSharingId(null);
                      }
                    }}
                    title="Faz upload para storage seguro e copia link com validade de 24h"
                  >
                    <Share2 className="h-3 w-3 mr-1" /> {sharingId === job.id ? "Gerando…" : "Compartilhar"}
                  </Button>
                  {job.notifiedAt && (
                    <span className="inline-flex items-center gap-1 text-[11px] text-emerald-600" title="Notificação por e-mail enviada">
                      <Mail className="h-3 w-3" /> notificado
                    </span>
                  )}
                </>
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
