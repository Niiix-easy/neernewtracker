/**
 * MÓDULO INDEPENDENTE — Admin: saúde dos jobs.
 * Latência, backlog, gargalos e links diretos para os logs de cada job.
 */
import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Activity, ExternalLink, Loader2, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { useRequireRole } from "@/lib/require-role";
import {
  buildJobsHealth,
  formatLatency,
  jobsHealthExportColumns,
  overviewJobs,
  type JobRow,
} from "@/lib/jobs-health";
import { listJobsHealthRows } from "@/lib/jobs-health.functions";
import { OpsExportButtons } from "@/components/admin/OpsExportButtons";

export const Route = createFileRoute("/_authenticated/admin/jobs-health")({
  head: () => ({
    meta: [
      { title: "Saúde dos jobs — Admin NerTracker" },
      {
        name: "description",
        content: "Latência, backlog e gargalos dos jobs pendentes e falhos, com links diretos para cada log.",
      },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: JobsHealthPage,
});

const STATUS_VARIANT = {
  ok: "secondary",
  warn: "outline",
  critical: "destructive",
} as const;

const STATUS_LABEL = { ok: "Saudável", warn: "Atenção", critical: "Crítico" } as const;

function JobsHealthPage() {
  const { allowed, loading } = useRequireRole("admin");
  const fetchRows = useServerFn(listJobsHealthRows);
  const [rows, setRows] = useState<JobRow[]>([]);
  const [hours, setHours] = useState("72");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    try {
      const res = await fetchRows({ data: { hours: Number(hours) } });
      if (res.error) toast.error(res.error);
      setRows(res.rows);
    } finally {
      setBusy(false);
    }
  }, [fetchRows, hours]);

  useEffect(() => {
    if (allowed) void load();
  }, [allowed, load]);

  const health = useMemo(() => buildJobsHealth(rows), [rows]);
  const overview = useMemo(() => overviewJobs(health), [health]);

  if (loading || !allowed) return null;

  return (
    <div className="space-y-6 p-6" data-testid="jobs-health-page">
      <PageHeader
        title="Saúde dos jobs"
        description="Métricas de jobs pendentes e falhos: latência, backlog e gargalos, com link para o log de cada tipo."
      />

      <div className="flex flex-wrap items-center gap-2">
        <Select value={hours} onValueChange={setHours}>
          <SelectTrigger className="w-44" data-testid="jobs-health-window">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="24">Últimas 24 horas</SelectItem>
            <SelectItem value="72">Últimos 3 dias</SelectItem>
            <SelectItem value="168">Últimos 7 dias</SelectItem>
            <SelectItem value="720">Últimos 30 dias</SelectItem>
          </SelectContent>
        </Select>
        <Button variant="outline" onClick={() => void load()} disabled={busy} data-testid="jobs-health-refresh">
          {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
          Atualizar
        </Button>
        <OpsExportButtons
          baseName="jobs-health"
          rows={health}
          columns={jobsHealthExportColumns}
          filters={{ hours }}
        />
      </div>

      <div className="grid gap-4 md:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm text-muted-foreground">Situação geral</CardTitle>
          </CardHeader>
          <CardContent>
            <Badge variant={STATUS_VARIANT[overview.overall]} data-testid="jobs-overall">
              <Activity className="mr-1 h-3 w-3" />
              {STATUS_LABEL[overview.overall]}
            </Badge>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm text-muted-foreground">Jobs na fila</CardTitle>
          </CardHeader>
          <CardContent className="text-2xl font-semibold">{overview.totalPending}</CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm text-muted-foreground">Jobs falhos</CardTitle>
          </CardHeader>
          <CardContent className="text-2xl font-semibold">{overview.totalFailed}</CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm text-muted-foreground">Gargalo</CardTitle>
          </CardHeader>
          <CardContent className="text-sm">
            {overview.bottleneck ? (
              <Link to={overview.bottleneck.logHref} className="underline underline-offset-4">
                {overview.bottleneck.label}
              </Link>
            ) : (
              "—"
            )}
            <p className="text-xs text-muted-foreground">
              p95 {formatLatency(overview.bottleneck?.p95LatencyMs ?? null)}
            </p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Por tipo de job</CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Tipo</TableHead>
                <TableHead className="text-right">Fila</TableHead>
                <TableHead className="text-right">Falhos</TableHead>
                <TableHead className="text-right">Backlog</TableHead>
                <TableHead className="text-right">Taxa de falhas</TableHead>
                <TableHead className="text-right">Latência média</TableHead>
                <TableHead className="text-right">p95</TableHead>
                <TableHead className="text-right">Espera</TableHead>
                <TableHead className="text-right">Log</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {health.length === 0 && (
                <TableRow>
                  <TableCell colSpan={9} className="text-center text-sm text-muted-foreground">
                    Nenhum job registrado no período.
                  </TableCell>
                </TableRow>
              )}
              {health.map((h) => (
                <TableRow key={h.kind} data-testid={`job-kind-${h.kind}`}>
                  <TableCell>
                    <div className="flex items-center gap-2">
                      <Badge variant={STATUS_VARIANT[h.status]}>{STATUS_LABEL[h.status]}</Badge>
                      <span className="font-medium">{h.label}</span>
                    </div>
                    {h.lastError && (
                      <p className="mt-1 max-w-md truncate text-xs text-destructive" title={h.lastError}>
                        {h.lastError}
                      </p>
                    )}
                  </TableCell>
                  <TableCell className="text-right">{h.pending + h.running}</TableCell>
                  <TableCell className="text-right">{h.failed}</TableCell>
                  <TableCell className="text-right">{h.backlogPct}%</TableCell>
                  <TableCell className="text-right">{h.failureRatePct}%</TableCell>
                  <TableCell className="text-right">{formatLatency(h.avgLatencyMs)}</TableCell>
                  <TableCell className="text-right">{formatLatency(h.p95LatencyMs)}</TableCell>
                  <TableCell className="text-right">
                    {h.oldestPendingMinutes === null ? "—" : `${h.oldestPendingMinutes} min`}
                  </TableCell>
                  <TableCell className="text-right">
                    <Button asChild size="sm" variant="ghost">
                      <Link to={h.logHref}>
                        Abrir <ExternalLink className="ml-1 h-3 w-3" />
                      </Link>
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
