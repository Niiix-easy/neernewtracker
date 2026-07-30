/**
 * MÓDULO INDEPENDENTE — Admin: reconciliação diária agendada.
 * Resumo da execução automática (após o rollup) com dias/origens divergentes
 * e ações rápidas de correção.
 */
import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Loader2, RefreshCw, Play, Wrench } from "lucide-react";
import { toast } from "sonner";
import { useRequireRole } from "@/lib/require-role";
import {
  daysToRecompute,
  reconRunHealth,
  reconRunHealthLabel,
  type DivergentEntry,
  type ReconRunRow,
} from "@/lib/recon-schedule";
import { fixReconDrift, listReconRuns, runReconNow } from "@/lib/recon-schedule.functions";

export const Route = createFileRoute("/_authenticated/admin/recon-daily")({
  head: () => ({
    meta: [
      { title: "Reconciliação diária — Admin NerTracker" },
      {
        name: "description",
        content: "Execução diária da reconciliação com resumo de dias e origens divergentes e correção rápida.",
      },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: ReconDailyPage,
});

function ReconDailyPage() {
  const { allowed, loading } = useRequireRole("admin");
  const fetchRuns = useServerFn(listReconRuns);
  const runNow = useServerFn(runReconNow);
  const fix = useServerFn(fixReconDrift);

  const [runs, setRuns] = useState<ReconRunRow[]>([]);
  const [days, setDays] = useState(14);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    try {
      const res = await fetchRuns({ data: { limit: 20 } });
      if (res.error) toast.error(res.error);
      setRuns(res.runs);
    } finally {
      setBusy(false);
    }
  }, [fetchRuns]);

  useEffect(() => {
    if (allowed) void load();
  }, [allowed, load]);

  const last = runs[0] ?? null;
  const health = reconRunHealth(last);
  const divergent: DivergentEntry[] = useMemo(() => last?.summary?.divergent ?? [], [last]);
  const fixDays = useMemo(() => daysToRecompute(divergent), [divergent]);

  if (loading || !allowed) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="space-y-6 p-4 md:p-8">
      <PageHeader
        title="Reconciliação diária"
        description="Roda automaticamente após o rollup e mostra os dias/origens divergentes com correção rápida."
      />

      <Card>
        <CardHeader className="flex-row items-center justify-between gap-4">
          <CardTitle className="text-base">Última execução</CardTitle>
          <div className="flex items-end gap-2">
            <div className="space-y-1">
              <Label htmlFor="days" className="text-xs">
                Janela (dias)
              </Label>
              <Input
                id="days"
                type="number"
                min={1}
                max={180}
                className="h-9 w-24"
                value={days}
                onChange={(e) => setDays(Math.max(1, Math.min(180, Number(e.target.value) || 1)))}
              />
            </div>
            <Button
              size="sm"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  const res = await runReconNow ? await runNow({ data: { days } }) : null;
                  if (res?.error) toast.error(res.error);
                  else toast.success("Reconciliação executada");
                  void load();
                } finally {
                  setBusy(false);
                }
              }}
            >
              <Play className="mr-2 h-4 w-4" /> Executar agora
            </Button>
            <Button size="sm" variant="outline" onClick={() => void load()} disabled={busy}>
              <RefreshCw className={`mr-2 h-4 w-4 ${busy ? "animate-spin" : ""}`} /> Atualizar
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <Badge
              variant={health === "ok" ? "secondary" : health === "drift" ? "outline" : "destructive"}
              className="text-sm"
            >
              {reconRunHealthLabel(health)}
            </Badge>
            {last && (
              <span className="text-xs text-muted-foreground">
                {new Date(last.created_at).toLocaleString("pt-BR")} · origem {last.source} · {last.rows_total} linha(s)
                · pior desvio {last.worst_drift_pct}%
              </span>
            )}
            {last?.error && <span className="text-xs text-destructive">{last.error}</span>}
          </div>

          {divergent.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 rounded-md border p-3">
              <Wrench className="h-4 w-4 text-muted-foreground" />
              <span className="text-sm">
                {divergent.length} divergência(s) — recalcular os últimos {fixDays} dia(s) corrige o período.
              </span>
              <Button
                size="sm"
                disabled={busy || fixDays === 0}
                onClick={async () => {
                  setBusy(true);
                  try {
                    const res = await fix({ data: { days: fixDays } });
                    if (res.error) toast.error(res.error);
                    else toast.success(`Recalculado: ${res.rowsUpserted} linha(s)`);
                    void load();
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Corrigir agora
              </Button>
            </div>
          )}

          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Dia</TableHead>
                  <TableHead>Origem</TableHead>
                  <TableHead>Δ eventos</TableHead>
                  <TableHead>Δ sessões</TableHead>
                  <TableHead>Desvio</TableHead>
                  <TableHead>Severidade</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {divergent.map((d) => (
                  <TableRow key={`${d.day}-${d.source}`}>
                    <TableCell className="text-xs">{d.day}</TableCell>
                    <TableCell className="text-xs">{d.source}</TableCell>
                    <TableCell className="text-xs">{d.events_diff}</TableCell>
                    <TableCell className="text-xs">{d.sessions_diff}</TableCell>
                    <TableCell className="text-xs">{d.driftPct}%</TableCell>
                    <TableCell>
                      <Badge variant={d.severity === "critical" ? "destructive" : "outline"}>{d.severity}</Badge>
                    </TableCell>
                  </TableRow>
                ))}
                {divergent.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={6} className="py-6 text-center text-sm text-muted-foreground">
                      Nenhuma divergência na última execução.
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
          <CardTitle className="text-base">Histórico de execuções</CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Quando</TableHead>
                <TableHead>Origem</TableHead>
                <TableHead>Situação</TableHead>
                <TableHead>Linhas</TableHead>
                <TableHead>Leves</TableHead>
                <TableHead>Críticas</TableHead>
                <TableHead>Pior desvio</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {runs.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="whitespace-nowrap text-xs">
                    {new Date(r.created_at).toLocaleString("pt-BR")}
                  </TableCell>
                  <TableCell className="text-xs">{r.source}</TableCell>
                  <TableCell>
                    <Badge variant={r.status === "success" ? "secondary" : "destructive"}>{r.status}</Badge>
                  </TableCell>
                  <TableCell className="text-xs">{r.rows_total}</TableCell>
                  <TableCell className="text-xs">{r.warn_count}</TableCell>
                  <TableCell className="text-xs">{r.critical_count}</TableCell>
                  <TableCell className="text-xs">{r.worst_drift_pct}%</TableCell>
                </TableRow>
              ))}
              {runs.length === 0 && (
                <TableRow>
                  <TableCell colSpan={7} className="py-8 text-center text-sm text-muted-foreground">
                    Nenhuma execução registrada.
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
