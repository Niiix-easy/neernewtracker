/**
 * MÓDULO INDEPENDENTE — Admin: SLA do rollup diário.
 * Resumo único com SLA/atraso médio por dia, taxa de falhas e status geral.
 */
import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Loader2, RefreshCw, Timer } from "lucide-react";
import { toast } from "sonner";
import { useRequireRole } from "@/lib/require-role";
import { formatDurationMs, slaExportColumns, slaStatusLabel, type SlaDay, type SlaSummary } from "@/lib/rollup-sla";
import { OpsExportButtons } from "@/components/admin/OpsExportButtons";
import { Link } from "@tanstack/react-router";
import { listSlaAlerts } from "@/lib/sla-alerts.functions";
import { summarizeSlaAlerts, type SlaAlertRow } from "@/lib/sla-alerts";
import { getRollupSla } from "@/lib/rollup-sla.functions";

export const Route = createFileRoute("/_authenticated/admin/rollup-sla")({
  head: () => ({
    meta: [
      { title: "SLA do rollup — Admin NerTracker" },
      {
        name: "description",
        content: "Resumo único de SLA, atraso médio por dia, taxa de falhas e status geral do rollup diário.",
      },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: RollupSlaPage,
});

function Metric({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-lg border p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-xl font-semibold tabular-nums">{value}</p>
      {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

function RollupSlaPage() {
  const { allowed, loading } = useRequireRole("admin");
  const fetchSla = useServerFn(getRollupSla);

  const [days, setDays] = useState(14);
  const [targetHour, setTargetHour] = useState(3);
  const [maxDelay, setMaxDelay] = useState(2);
  const [summary, setSummary] = useState<SlaSummary | null>(null);
  const [rows, setRows] = useState<SlaDay[]>([]);
  const [busy, setBusy] = useState(false);
  const [openAlerts, setOpenAlerts] = useState<SlaAlertRow[]>([]);
  const fetchAlerts = useServerFn(listSlaAlerts);

  const load = useCallback(async () => {
    setBusy(true);
    try {
      const res = await fetchSla({
        data: { days, targetHourUtc: targetHour, maxDelayHours: maxDelay, maxFailureRatePct: 20 },
      });
      if (res.error) toast.error(res.error);
      setSummary(res.summary);
      setRows(res.days);
    } finally {
      setBusy(false);
    }
  }, [fetchSla, days, targetHour, maxDelay]);

  useEffect(() => {
    if (allowed) void load();
  }, [allowed, load]);

  // Destaque dos alertas de SLA em aberto no painel principal.
  useEffect(() => {
    if (!allowed) return;
    void fetchAlerts({ data: { limit: 50, onlyOpen: true } }).then((res) => setOpenAlerts(res.rows ?? []));
  }, [allowed, fetchAlerts]);

  if (loading || !allowed) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  const status = summary?.status ?? "unknown";

  return (
    <div className="space-y-6 p-4 md:p-8">
      <PageHeader
        title="SLA do rollup diário"
        description="Atraso médio por dia, taxa de falhas e status geral consolidados em um resumo único."
      />

      {openAlerts.length > 0 && (
        <Card className="border-destructive bg-destructive/5">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">
              {openAlerts.length} alerta(s) de SLA em aberto
              {summarizeSlaAlerts(openAlerts).critical > 0 &&
                ` — ${summarizeSlaAlerts(openAlerts).critical} crítico(s)`}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            <ul className="space-y-1 text-sm">
              {openAlerts.slice(0, 3).map((a) => (
                <li key={a.id}>
                  <span className="font-medium">{a.profile_name}:</span> {a.condition}
                </li>
              ))}
            </ul>
            <Button variant="outline" size="sm" asChild>
              <Link to="/admin/sla-alerts">Ver todos os alertas</Link>
            </Button>
          </CardContent>
        </Card>
      )}

      <OpsExportButtons rows={rows} name="sla-rollup" columns={slaExportColumns} />

      <Card>
        <CardHeader className="flex-row flex-wrap items-end justify-between gap-4">
          <CardTitle className="text-base">Resumo</CardTitle>
          <div className="flex flex-wrap items-end gap-2">
            <div className="space-y-1">
              <Label htmlFor="sla-days" className="text-xs">
                Janela (dias)
              </Label>
              <Input
                id="sla-days"
                type="number"
                min={1}
                max={90}
                className="h-9 w-24"
                value={days}
                onChange={(e) => setDays(Math.max(1, Math.min(90, Number(e.target.value) || 1)))}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="sla-hour" className="text-xs">
                Horário-alvo (UTC)
              </Label>
              <Input
                id="sla-hour"
                type="number"
                min={0}
                max={23}
                className="h-9 w-24"
                value={targetHour}
                onChange={(e) => setTargetHour(Math.max(0, Math.min(23, Number(e.target.value) || 0)))}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="sla-max" className="text-xs">
                Atraso tolerado (h)
              </Label>
              <Input
                id="sla-max"
                type="number"
                min={0.5}
                max={48}
                step={0.5}
                className="h-9 w-28"
                value={maxDelay}
                onChange={(e) => setMaxDelay(Math.max(0.5, Math.min(48, Number(e.target.value) || 0.5)))}
              />
            </div>
            <Button size="sm" variant="outline" onClick={() => void load()} disabled={busy}>
              <RefreshCw className={`mr-2 h-4 w-4 ${busy ? "animate-spin" : ""}`} /> Atualizar
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <Badge
              variant={status === "ok" ? "secondary" : status === "attention" ? "outline" : "destructive"}
              className="text-sm"
            >
              <Timer className="mr-1 h-3.5 w-3.5" /> {slaStatusLabel(status)}
            </Badge>
            <span className="text-xs text-muted-foreground">{summary?.headline ?? "Sem dados."}</span>
          </div>

          <div>
            <Progress value={summary?.slaCompliancePct ?? 0} className="h-2" />
            <p className="mt-1 text-xs text-muted-foreground">
              {summary?.daysWithinSla ?? 0} de {summary?.daysCovered ?? 0} dia(s) dentro do SLA
            </p>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Metric
              label="Atraso médio"
              value={summary?.avgDelayHours === null || !summary ? "—" : `${summary.avgDelayHours}h`}
              hint={summary?.worstDelayHours !== null && summary ? `pior: ${summary.worstDelayHours}h` : undefined}
            />
            <Metric
              label="Taxa de falhas"
              value={`${summary?.failureRatePct ?? 0}%`}
              hint={`${summary?.totalFailures ?? 0} de ${summary?.totalRuns ?? 0} execuções`}
            />
            <Metric label="Duração média" value={formatDurationMs(summary?.avgDurationMs ?? null)} />
            <Metric
              label="Último sucesso"
              value={summary?.lastSuccessAt ? new Date(summary.lastSuccessAt).toLocaleString("pt-BR") : "—"}
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">SLA por dia</CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Dia</TableHead>
                <TableHead>Execuções</TableHead>
                <TableHead>Sucessos</TableHead>
                <TableHead>Falhas</TableHead>
                <TableHead>Atraso</TableHead>
                <TableHead>Duração média</TableHead>
                <TableHead>Linhas</TableHead>
                <TableHead>SLA</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((d) => (
                <TableRow key={d.day}>
                  <TableCell className="whitespace-nowrap text-xs">{d.day}</TableCell>
                  <TableCell className="text-xs">{d.runs}</TableCell>
                  <TableCell className="text-xs">{d.successes}</TableCell>
                  <TableCell className="text-xs">{d.failures}</TableCell>
                  <TableCell className="text-xs">{d.delayHours === null ? "—" : `${d.delayHours}h`}</TableCell>
                  <TableCell className="text-xs">{formatDurationMs(d.avgDurationMs)}</TableCell>
                  <TableCell className="text-xs">{d.rowsUpserted}</TableCell>
                  <TableCell>
                    <Badge variant={d.withinSla ? "secondary" : "destructive"}>{d.withinSla ? "ok" : "fora"}</Badge>
                  </TableCell>
                </TableRow>
              ))}
              {rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={8} className="py-8 text-center text-sm text-muted-foreground">
                    Nenhuma execução na janela selecionada.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
