import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { listCronHealth, listCronRecentRuns } from "@/lib/cron-health.functions";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { RefreshCw, AlertTriangle, CheckCircle2, Clock, Loader2 } from "lucide-react";
import { useRequireRole } from "@/lib/require-role";

type CronJob = {
  jobid: number;
  jobname: string;
  schedule: string;
  active: boolean;
  last_start: string | null;
  last_end: string | null;
  last_status: string | null;
  runs_24h: number;
  failures_24h: number;
};

type CronRun = {
  runid: number;
  status: string;
  return_message: string | null;
  start_time: string;
  end_time: string | null;
};

export const Route = createFileRoute("/_authenticated/admin/cron-health")({
  head: () => ({ meta: [{ title: "Saúde dos Jobs · NerTracker" }] }),
  component: CronHealthPage,
  errorComponent: ({ error }) => (
    <div className="p-6 text-sm text-destructive">Erro: {error.message}</div>
  ),
  notFoundComponent: () => <div className="p-6">Não encontrado</div>,
});

function fmt(ts: string | null) {
  if (!ts) return "—";
  return new Date(ts).toLocaleString("pt-BR");
}

function statusBadge(status: string | null, failures: number) {
  if (!status) return <Badge variant="secondary">Nunca executou</Badge>;
  if (status === "succeeded" && failures === 0)
    return (
      <Badge className="bg-emerald-600 text-white">
        <CheckCircle2 className="h-3 w-3 mr-1" /> Saudável
      </Badge>
    );
  if (failures > 0)
    return (
      <Badge variant="destructive">
        <AlertTriangle className="h-3 w-3 mr-1" /> {failures} falha(s) 24h
      </Badge>
    );
  return (
    <Badge variant="secondary">
      <Clock className="h-3 w-3 mr-1" /> {status}
    </Badge>
  );
}

function CronHealthPage() {
  const { allowed, loading: gateLoading } = useRequireRole("admin");
  const fetchHealth = useServerFn(listCronHealth);
  const fetchRuns = useServerFn(listCronRecentRuns);
  const [jobs, setJobs] = useState<CronJob[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [selected, setSelected] = useState<CronJob | null>(null);
  const [runs, setRuns] = useState<CronRun[]>([]);
  const [runsLoading, setRunsLoading] = useState(false);

  async function reload() {
    setLoading(true);
    setErr(null);
    try {
      const rows = (await fetchHealth()) as CronJob[];
      setJobs(rows);
    } catch (e: any) {
      setErr(e?.message ?? "Falha ao carregar");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!allowed) return;
    void reload();
    const id = setInterval(reload, 30_000);
    return () => clearInterval(id);
  }, [allowed]);

  if (gateLoading || !allowed) return <div className="flex min-h-[40vh] items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;


  async function openDetails(job: CronJob) {
    setSelected(job);
    setRunsLoading(true);
    setRuns([]);
    try {
      const rows = (await fetchRuns({ data: { jobId: job.jobid, limit: 20 } })) as CronRun[];
      setRuns(rows);
    } catch (e: any) {
      setErr(e?.message ?? "Falha ao carregar execuções");
    } finally {
      setRunsLoading(false);
    }
  }

  const total = jobs.length;
  const failing = jobs.filter((j) => j.failures_24h > 0).length;
  const idle = jobs.filter((j) => !j.last_start).length;

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold">Saúde dos Jobs (pg_cron)</h1>
          <p className="text-sm text-muted-foreground">
            Monitoramento de retenção e limpeza automática das tabelas críticas.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={reload} disabled={loading}>
          <RefreshCw className={`h-4 w-4 mr-2 ${loading ? "animate-spin" : ""}`} />
          Atualizar
        </Button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm text-muted-foreground">Jobs ativos</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{total}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm text-muted-foreground">Com falhas 24h</CardTitle>
          </CardHeader>
          <CardContent>
            <div className={`text-2xl font-bold ${failing > 0 ? "text-destructive" : ""}`}>
              {failing}
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm text-muted-foreground">Nunca executaram</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{idle}</div>
          </CardContent>
        </Card>
      </div>

      {err && (
        <div className="p-3 rounded-md bg-destructive/10 text-destructive text-sm">{err}</div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Jobs agendados</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Nome</TableHead>
                <TableHead>Cronograma</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Última execução</TableHead>
                <TableHead className="text-right">Execuções 24h</TableHead>
                <TableHead className="text-right">Ações</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {jobs.map((j) => (
                <TableRow key={j.jobid}>
                  <TableCell className="font-medium">{j.jobname}</TableCell>
                  <TableCell className="font-mono text-xs">{j.schedule}</TableCell>
                  <TableCell>{statusBadge(j.last_status, j.failures_24h)}</TableCell>
                  <TableCell className="text-xs">{fmt(j.last_start)}</TableCell>
                  <TableCell className="text-right">{j.runs_24h}</TableCell>
                  <TableCell className="text-right">
                    <Button size="sm" variant="ghost" onClick={() => openDetails(j)}>
                      Ver execuções
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
              {jobs.length === 0 && !loading && (
                <TableRow>
                  <TableCell colSpan={6} className="text-center text-muted-foreground py-8">
                    Nenhum job encontrado.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog open={!!selected} onOpenChange={(o) => !o && setSelected(null)}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>{selected?.jobname}</DialogTitle>
          </DialogHeader>
          {runsLoading ? (
            <div className="py-6 text-sm text-muted-foreground">Carregando…</div>
          ) : (
            <div className="max-h-[60vh] overflow-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Status</TableHead>
                    <TableHead>Início</TableHead>
                    <TableHead>Fim</TableHead>
                    <TableHead>Mensagem</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {runs.map((r) => (
                    <TableRow key={r.runid}>
                      <TableCell>
                        <Badge
                          variant={r.status === "succeeded" ? "default" : "destructive"}
                          className={r.status === "succeeded" ? "bg-emerald-600 text-white" : ""}
                        >
                          {r.status}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-xs">{fmt(r.start_time)}</TableCell>
                      <TableCell className="text-xs">{fmt(r.end_time)}</TableCell>
                      <TableCell className="text-xs font-mono max-w-[300px] truncate">
                        {r.return_message ?? "—"}
                      </TableCell>
                    </TableRow>
                  ))}
                  {runs.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={4} className="text-center text-muted-foreground py-6">
                        Sem execuções registradas.
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
