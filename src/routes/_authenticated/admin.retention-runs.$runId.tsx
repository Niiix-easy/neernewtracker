import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowLeft, Copy, Download, PlayCircle, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useRequireRole, AccessDeniedCard } from "@/lib/require-role";
import { getRetentionRun } from "@/lib/retention-runs.functions";
import { rerunRetentionCleanup } from "@/lib/retention-rerun.functions";
import { retentionStatusLabel, toTableMetrics } from "@/lib/retention-metrics";
import { readTraces, summarizeTraces } from "@/lib/retention-trace";
import { summarizeRetentionError } from "@/lib/retention-alerts";


export const Route = createFileRoute("/_authenticated/admin/retention-runs/$runId")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Detalhe da execução do cleanup — Admin" },
      { name: "description", content: "Logs estruturados, duração e breakdown por tabela de uma execução do cron de retenção." },
      { property: "og:title", content: "Detalhe da execução do cleanup de retenção" },
      { property: "og:description", content: "Status por tabela, correlation id, erro e log JSON da execução." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: Page,
});

function statusVariant(status: string): "default" | "secondary" | "destructive" | "outline" {
  if (status === "error") return "destructive";
  if (status === "partial") return "secondary";
  if (status === "skipped") return "outline";
  return "default";
}

function Page() {
  const role = useRequireRole("admin", { mode: "deny" });
  const { runId } = Route.useParams();
  const getFn = useServerFn(getRetentionRun);

  const { data, refetch, isFetching } = useQuery({
    queryKey: ["admin", "retention-run", runId],
    queryFn: () => getFn({ data: { id: runId } }),
    enabled: role.allowed,
  });

  const rerunFn = useServerFn(rerunRetentionCleanup);
  const rerun = useMutation({
    mutationFn: () => rerunFn({ data: { runId } }),
    onSuccess: (res) => {
      if (res.blocked) {
        toast.warning(res.reason ?? "Reexecução bloqueada por idempotência.");
        return;
      }
      if (!res.ok) {
        toast.error(res.reason ?? "Falha na reexecução.");
        return;
      }
      toast.success(`Reexecução concluída (correlation id ${res.correlationId ?? "—"}).`);
      void refetch();
    },
    onError: (e: unknown) =>
      toast.error(e instanceof Error ? e.message : "Falha ao reexecutar o cleanup."),
  });

  if (!role.allowed) return <AccessDeniedCard />;

  const run = data?.run ?? null;
  const tables = run ? toTableMetrics((run.metrics?.raw ?? {}) as Record<string, number>) : [];
  const traces = run ? readTraces(run.metrics) : [];
  const traceStats = summarizeTraces(traces);
  const structuredLog = run
    ? {

        evt: "retention_cleanup",
        correlation_id: run.correlation_id,
        source: run.source,
        status: run.status,
        started_at: run.started_at,
        finished_at: run.finished_at,
        duration_ms: run.duration_ms,
        deleted_total: run.deleted_total,
        tables_ok: run.tables_ok,
        tables_failed: run.tables_failed,
        tables: run.metrics?.tables ?? [],
        raw: run.metrics?.raw ?? {},
        error: run.error,
        actor_id: run.actor_id,
      }
    : null;

  const copyLog = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(structuredLog, null, 2));
      toast.success("Log copiado");
    } catch {
      toast.error("Não foi possível copiar");
    }
  };

  const downloadLog = () => {
    const blob = new Blob([JSON.stringify(structuredLog, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `retention-run-${run?.correlation_id ?? runId}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Detalhe da execução do cleanup"
        description="Logs estruturados, duração e breakdown por tabela com status de sucesso/erro."
      />

      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" asChild>
          <Link to="/admin/retention-runs">
            <ArrowLeft className="mr-1 h-3.5 w-3.5" /> Voltar ao histórico
          </Link>
        </Button>
        <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching}>
          <RefreshCw className={`mr-1 h-3.5 w-3.5 ${isFetching ? "animate-spin" : ""}`} /> Atualizar
        </Button>
        <Button variant="outline" size="sm" onClick={copyLog} disabled={!run}>
          <Copy className="mr-1 h-3.5 w-3.5" /> Copiar log
        </Button>
        <Button variant="outline" size="sm" onClick={downloadLog} disabled={!run}>
          <Download className="mr-1 h-3.5 w-3.5" /> Baixar JSON
        </Button>
        <Button size="sm" onClick={() => rerun.mutate()} disabled={!run || rerun.isPending}>
          <PlayCircle className="mr-1 h-3.5 w-3.5" />
          {rerun.isPending ? "Reexecutando…" : "Reexecutar cleanup"}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        A reexecução é protegida por idempotência (uma por execução/usuário a cada 5 minutos) e registrada
        na auditoria sensível.
      </p>


      {data?.error && (
        <Card className="border-destructive/50">
          <CardContent className="p-4 text-sm text-destructive">{data.error}</CardContent>
        </Card>
      )}

      {!run && !isFetching && !data?.error && (
        <Card>
          <CardContent className="p-8 text-center text-sm text-muted-foreground">
            Execução não encontrada.
          </CardContent>
        </Card>
      )}

      {run && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Metric label="Status" value={retentionStatusLabel(run.status)} />
            <Metric label="Duração" value={`${run.duration_ms} ms`} />
            <Metric label="Registros removidos" value={String(run.deleted_total)} />
            <Metric label="Tabelas ok / falha" value={`${run.tables_ok} / ${run.tables_failed}`} />
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Resumo</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              <Row label="Correlation ID" value={<span className="font-mono text-xs">{run.correlation_id}</span>} />
              <Row label="Origem" value={run.source} />
              <Row label="Status" value={<Badge variant={statusVariant(run.status)}>{retentionStatusLabel(run.status)}</Badge>} />
              <Row label="Início" value={new Date(run.started_at).toLocaleString("pt-BR")} />
              <Row
                label="Fim"
                value={run.finished_at ? new Date(run.finished_at).toLocaleString("pt-BR") : "—"}
              />
              <Row label="Ator" value={run.actor_id ?? "cron"} />
              <Row
                label="Erro resumido"
                value={
                  run.status === "success" || run.status === "skipped" ? "—" : summarizeRetentionError(run)
                }
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Tracing por tabela (tempo, linhas, status)</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {traceStats.bottlenecks.length > 0 && (
                <p className="text-xs text-muted-foreground">
                  Gargalos detectados: <span className="font-medium">{traceStats.bottlenecks.join(", ")}</span>
                  {traceStats.slowest ? ` · mais lenta: ${traceStats.slowest.table} (${traceStats.slowest.durationMs} ms)` : ""}
                </p>
              )}
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Tabela</TableHead>
                      <TableHead className="text-right">Duração</TableHead>
                      <TableHead className="text-right">Linhas</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Erro</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {traces.map((t) => (
                      <TableRow key={`${t.table}-${t.startedAt ?? t.durationMs}`}>
                        <TableCell className="font-mono text-xs">{t.table}</TableCell>
                        <TableCell className="text-right text-xs">{t.durationMs} ms</TableCell>
                        <TableCell className="text-right text-xs">{t.rows}</TableCell>
                        <TableCell>
                          <Badge variant={t.status === "ok" ? "default" : "destructive"}>{t.status}</Badge>
                        </TableCell>
                        <TableCell className="max-w-[280px] truncate text-xs text-muted-foreground">
                          {t.error ?? "—"}
                        </TableCell>
                      </TableRow>
                    ))}
                    {!traces.length && (
                      <TableRow>
                        <TableCell colSpan={5} className="py-8 text-center text-sm text-muted-foreground">
                          Sem tracing registrado nesta execução (anterior à instrumentação).
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>

              <CardTitle className="text-base">Breakdown por tabela</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Tabela</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Registros removidos</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {tables.map((t) => (
                      <TableRow key={t.table}>
                        <TableCell className="font-mono text-xs">{t.table}</TableCell>
                        <TableCell>
                          <Badge variant={t.ok ? "default" : "destructive"}>{t.ok ? "Sucesso" : "Erro"}</Badge>
                        </TableCell>
                        <TableCell className="text-right text-xs">{t.ok ? t.deleted : "—"}</TableCell>
                      </TableRow>
                    ))}
                    {!tables.length && (
                      <TableRow>
                        <TableCell colSpan={3} className="py-8 text-center text-sm text-muted-foreground">
                          Execução sem limpeza registrada (ignorada ou interrompida antes do início).
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Log estruturado</CardTitle>
            </CardHeader>
            <CardContent>
              <pre className="max-h-[420px] overflow-auto rounded-md bg-muted p-3 text-[11px] leading-relaxed">
                {JSON.stringify(structuredLog, null, 2)}
              </pre>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2 last:border-0">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="text-sm">{value}</span>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <Card>
      <CardContent className="p-4">
        <p className="text-xs text-muted-foreground">{label}</p>
        <p className="mt-1 text-2xl font-semibold">{value}</p>
      </CardContent>
    </Card>
  );
}
