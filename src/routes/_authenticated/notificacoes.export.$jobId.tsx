import { createFileRoute, Link, useParams } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Loader2, Download, XCircle, RefreshCw, ChevronLeft } from "lucide-react";
import {
  getDeliveryExportContent,
  cancelDeliveryExportJob,
  retryDeliveryExportJob,
} from "@/lib/notification-prefs.functions";

export const Route = createFileRoute("/_authenticated/notificacoes/export/$jobId")({
  head: () => ({ meta: [{ title: "Detalhes do export — Notificações" }] }),
  component: ExportJobDetailsPage,
});

function ExportJobDetailsPage() {
  const { jobId } = useParams({ from: "/_authenticated/notificacoes/export/$jobId" });
  const qc = useQueryClient();
  const get = useServerFn(getDeliveryExportContent);
  const cancel = useServerFn(cancelDeliveryExportJob);
  const retry = useServerFn(retryDeliveryExportJob);

  const q = useQuery({
    queryKey: ["export-job", jobId],
    queryFn: () => get({ data: { id: jobId } }),
    refetchInterval: (query) => {
      const s = (query.state.data as any)?.status;
      return s === "running" ? 2000 : false;
    },
  });

  const cancelM = useMutation({
    mutationFn: () => cancel({ data: { id: jobId } }),
    onSuccess: () => { toast.success("Job cancelado."); qc.invalidateQueries({ queryKey: ["export-job", jobId] }); },
    onError: (e: any) => toast.error(e.message),
  });
  const retryM = useMutation({
    mutationFn: () => retry({ data: { id: jobId } }),
    onSuccess: (r: any) => { toast.success("Novo job criado."); window.location.href = `/notificacoes/export/${r.id}`; },
    onError: (e: any) => toast.error(e.message),
  });

  if (q.isLoading) return <div className="flex min-h-[40vh] items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;
  if (q.isError || !q.data) return <div className="p-6 text-sm text-destructive">Erro ao carregar job.</div>;

  const job: any = q.data;
  const statusColor: Record<string, string> = {
    running: "bg-blue-500/15 text-blue-600",
    done: "bg-emerald-500/15 text-emerald-600",
    error: "bg-destructive/15 text-destructive",
    canceled: "bg-muted",
  };

  const download = () => {
    if (!job.content) return;
    const blob = new Blob([job.content], {
      type: job.format === "json" ? "application/json;charset=utf-8" : "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `entregas-${jobId.slice(0, 8)}.${job.format}`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const pct = job.total && job.progress ? Math.min(100, Math.round((job.progress / job.total) * 100)) : (job.status === "done" ? 100 : job.status === "running" ? null : 0);

  return (
    <div>
      <div className="mb-2">
        <Button asChild variant="ghost" size="sm"><Link to="/notificacoes"><ChevronLeft className="mr-1 h-4 w-4" /> Voltar</Link></Button>
      </div>
      <PageHeader title="Detalhes do export" description={`Job ${jobId}`} />

      <div className="grid gap-4 md:grid-cols-4">
        <StatCard label="Status" value={<Badge className={statusColor[job.status] ?? "bg-muted"} data-testid="export-status">{job.status}</Badge>} />
        <StatCard label="Formato" value={<Badge variant="outline">{job.format?.toUpperCase()}</Badge>} />
        <StatCard label="Linhas processadas" value={<strong>{job.row_count ?? job.progress ?? 0}</strong>} sub={job.total ? `de ${job.total}` : undefined} />
        <StatCard label="Criado" value={<span className="text-xs">{new Date(job.created_at).toLocaleString("pt-BR")}</span>} sub={job.finished_at ? `Terminou: ${new Date(job.finished_at).toLocaleString("pt-BR")}` : undefined} />
      </div>

      {pct !== null && job.status === "running" && (
        <Card className="mt-4"><CardContent className="p-4">
          <div className="mb-1 flex justify-between text-xs"><span>Progresso</span><span>{pct}%</span></div>
          <div className="h-2 overflow-hidden rounded bg-muted"><div className="h-full bg-primary transition-all" style={{ width: `${pct}%` }} /></div>
        </CardContent></Card>
      )}

      <Card className="mt-4">
        <CardHeader><CardTitle className="text-base">Ações</CardTitle></CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          {job.status === "done" && job.content && (
            <Button data-testid="export-download" onClick={download}><Download className="mr-2 h-4 w-4" /> Baixar {job.format?.toUpperCase()}</Button>
          )}
          {job.status === "running" && (
            <Button data-testid="export-cancel" variant="destructive" onClick={() => cancelM.mutate()} disabled={cancelM.isPending}>
              <XCircle className="mr-2 h-4 w-4" /> Cancelar
            </Button>
          )}
          {(job.status === "error" || job.status === "canceled") && (
            <Button data-testid="export-retry" variant="outline" onClick={() => retryM.mutate()} disabled={retryM.isPending}>
              <RefreshCw className="mr-2 h-4 w-4" /> Reenviar job
            </Button>
          )}
        </CardContent>
      </Card>

      {job.error && (
        <Card className="mt-4 border-destructive/40">
          <CardHeader><CardTitle className="text-sm text-destructive">Erro</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            <p className="text-sm">{job.error}</p>
            {job.error_stack && (
              <pre className="max-h-64 overflow-auto rounded bg-muted p-2 text-[11px]">{job.error_stack}</pre>
            )}
          </CardContent>
        </Card>
      )}

      {job.filters && (
        <Card className="mt-4">
          <CardHeader><CardTitle className="text-sm">Filtros aplicados</CardTitle></CardHeader>
          <CardContent><pre className="overflow-auto rounded bg-muted p-2 text-[11px]">{JSON.stringify(job.filters, null, 2)}</pre></CardContent>
        </Card>
      )}
    </div>
  );
}

function StatCard({ label, value, sub }: { label: string; value: React.ReactNode; sub?: string }) {
  return (
    <Card><CardContent className="p-4">
      <div className="text-xs uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className="mt-1 text-sm">{value}</div>
      {sub && <div className="mt-1 text-[11px] text-muted-foreground">{sub}</div>}
    </CardContent></Card>
  );
}
