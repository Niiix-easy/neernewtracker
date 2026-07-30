/**
 * MÓDULO INDEPENDENTE — Admin: reconciliação eventos x agregados.
 * Compara por dia e origem as contagens brutas (tracking_events /
 * visitor_sessions) com o consolidado em campaign_metrics.
 */
import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Loader2, RefreshCw, Download, Wrench } from "lucide-react";
import { toast } from "sonner";
import { useRequireRole } from "@/lib/require-role";
import {
  evaluateRecon,
  summarizeRecon,
  daysNeedingRecompute,
  reconCsvColumns,
  type ReconRow,
} from "@/lib/campaign-reconciliation";
import { runCampaignReconciliation } from "@/lib/campaign-reconciliation.functions";
import { rollupCampaignRange } from "@/lib/campaign-incremental.functions";
import { toCsv, downloadCsv } from "@/lib/csv";

export const Route = createFileRoute("/_authenticated/admin/campaign-reconciliation")({
  head: () => ({
    meta: [
      { title: "Reconciliação de campanhas — Admin NerTracker" },
      {
        name: "description",
        content: "Compara eventos normalizados com os agregados de campanha por dia e origem.",
      },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: ReconciliationPage,
});

function ReconciliationPage() {
  const { allowed, loading } = useRequireRole("admin");
  const runRecon = useServerFn(runCampaignReconciliation);
  const runRange = useServerFn(rollupCampaignRange);

  const [days, setDays] = useState(14);
  const [rows, setRows] = useState<ReconRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [onlyDiff, setOnlyDiff] = useState(true);

  const load = useCallback(async () => {
    setBusy(true);
    try {
      const res = await runRecon({ data: { days } });
      if (res.error) toast.error(res.error);
      setRows(res.rows);
    } finally {
      setBusy(false);
    }
  }, [runRecon, days]);

  useEffect(() => {
    if (allowed) void load();
  }, [allowed, load]);

  const evaluated = useMemo(() => evaluateRecon(rows), [rows]);
  const summary = useMemo(() => summarizeRecon(evaluated), [evaluated]);
  const visible = onlyDiff ? evaluated.filter((r) => r.severity !== "ok") : evaluated;
  const pending = useMemo(() => daysNeedingRecompute(evaluated), [evaluated]);

  const fixDivergences = async () => {
    if (pending.length === 0) return;
    setBusy(true);
    try {
      const res = await runRange({ data: { from: pending[0], to: pending[pending.length - 1], chunkDays: 7 } });
      if (res.error) toast.error(res.error);
      else toast.success(`Recalculado ${pending[0]} → ${pending[pending.length - 1]} (${res.rowsUpserted} linha(s)).`);
      await load();
    } finally {
      setBusy(false);
    }
  };

  if (loading) return <Loader2 className="h-5 w-5 animate-spin" />;
  if (!allowed) return null;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Reconciliação de campanhas"
        description="Detecta inconsistências entre os eventos normalizados do Event Engine e o consolidado em campaign_metrics."
      />

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Filtros</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <Label htmlFor="days">Período (dias)</Label>
            <Input
              id="days"
              type="number"
              min={1}
              max={180}
              className="w-24"
              value={days}
              onChange={(e) => setDays(Math.max(1, Math.min(180, Number(e.target.value) || 1)))}
            />
          </div>
          <Button onClick={() => void load()} disabled={busy}>
            {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
            Atualizar
          </Button>
          <Button variant="outline" onClick={() => setOnlyDiff((v) => !v)}>
            {onlyDiff ? "Mostrar tudo" : "Só divergências"}
          </Button>
          <Button
            variant="outline"
            onClick={() => downloadCsv(`reconciliacao-${days}d.csv`, toCsv(visible, reconCsvColumns))}
            disabled={visible.length === 0}
          >
            <Download className="mr-2 h-4 w-4" /> CSV
          </Button>
          <Button variant="secondary" onClick={() => void fixDivergences()} disabled={busy || pending.length === 0}>
            <Wrench className="mr-2 h-4 w-4" /> Recalcular dias divergentes ({pending.length})
          </Button>
        </CardContent>
      </Card>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { label: "Linhas comparadas", v: String(summary.rows) },
          { label: "Divergências", v: `${summary.warn + summary.critical}` },
          { label: "Eventos brutos", v: summary.eventsRaw.toLocaleString("pt-BR") },
          { label: "Eventos agregados", v: summary.eventsAgg.toLocaleString("pt-BR") },
        ].map((c) => (
          <Card key={c.label}>
            <CardContent className="p-4">
              <p className="text-xs text-muted-foreground">{c.label}</p>
              <p className="text-xl font-semibold">{c.v}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Dia</TableHead>
                <TableHead>Origem</TableHead>
                <TableHead className="text-right">Eventos brutos</TableHead>
                <TableHead className="text-right">Eventos agregados</TableHead>
                <TableHead className="text-right">Δ eventos</TableHead>
                <TableHead className="text-right">Δ sessões</TableHead>
                <TableHead className="text-right">Divergência</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.length === 0 && (
                <TableRow>
                  <TableCell colSpan={7} className="py-8 text-center text-sm text-muted-foreground">
                    Nenhuma inconsistência encontrada no período.
                  </TableCell>
                </TableRow>
              )}
              {visible.map((r) => (
                <TableRow key={`${r.day}-${r.source}`}>
                  <TableCell className="font-mono text-xs">{r.day}</TableCell>
                  <TableCell>
                    <Badge variant="secondary">{r.source}</Badge>
                  </TableCell>
                  <TableCell className="text-right">{r.events_raw}</TableCell>
                  <TableCell className="text-right">{r.events_agg}</TableCell>
                  <TableCell className="text-right">{r.events_diff}</TableCell>
                  <TableCell className="text-right">{r.sessions_diff}</TableCell>
                  <TableCell className="text-right">
                    <Badge
                      variant={
                        r.severity === "critical" ? "destructive" : r.severity === "warn" ? "outline" : "secondary"
                      }
                    >
                      {r.driftPct}%
                    </Badge>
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
