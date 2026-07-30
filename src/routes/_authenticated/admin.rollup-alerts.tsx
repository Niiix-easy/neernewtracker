/**
 * MÓDULO INDEPENDENTE — Admin: histórico de falhas e atrasos do rollup diário.
 * Filtros por período, tipo, origem/campanha e situação, com reconhecimento
 * do alerta e reenfileiramento direto.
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
import { Loader2, RefreshCw, CheckCircle2, Play, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { useRequireRole } from "@/lib/require-role";
import {
  alertFacets,
  alertStatus,
  filterRollupAlerts,
  summarizeRollupAlerts,
  type RollupAlertFilters,
  type RollupAlertHistoryRow,
} from "@/lib/rollup-alert-history";
import {
  acknowledgeRollupAlert,
  listRollupAlertHistory,
  unacknowledgeRollupAlert,
} from "@/lib/rollup-alert-history.functions";
import { requeueRollup } from "@/lib/rollup-health.functions";

export const Route = createFileRoute("/_authenticated/admin/rollup-alerts")({
  head: () => ({
    meta: [
      { title: "Histórico de alertas do rollup — Admin NerTracker" },
      {
        name: "description",
        content: "Falhas e atrasos do rollup diário com filtros, reconhecimento e reenfileiramento.",
      },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: RollupAlertsPage,
});

function statusBadge(row: RollupAlertHistoryRow) {
  const s = alertStatus(row);
  if (s === "resolved") return <Badge variant="secondary">Resolvido</Badge>;
  if (s === "acknowledged") return <Badge variant="outline">Reconhecido</Badge>;
  return <Badge variant="destructive">Aberto</Badge>;
}

function RollupAlertsPage() {
  const { allowed, loading } = useRequireRole("admin");
  const fetchHistory = useServerFn(listRollupAlertHistory);
  const ack = useServerFn(acknowledgeRollupAlert);
  const unack = useServerFn(unacknowledgeRollupAlert);
  const requeue = useServerFn(requeueRollup);

  const [rows, setRows] = useState<RollupAlertHistoryRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [filters, setFilters] = useState<RollupAlertFilters>({ kind: "all", status: "all" });

  const load = useCallback(async () => {
    setBusy(true);
    try {
      const res = await fetchHistory({ data: { from: filters.from, to: filters.to, limit: 200 } });
      if (res.error) toast.error(res.error);
      setRows(res.rows);
    } finally {
      setBusy(false);
    }
  }, [fetchHistory, filters.from, filters.to]);

  useEffect(() => {
    if (allowed) void load();
  }, [allowed, load]);

  const visible = useMemo(() => filterRollupAlerts(rows, filters), [rows, filters]);
  const summary = useMemo(() => summarizeRollupAlerts(visible), [visible]);
  const facets = useMemo(() => alertFacets(rows), [rows]);

  if (loading || !allowed) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  const onAck = async (row: RollupAlertHistoryRow) => {
    const res = row.acknowledged_at
      ? await unack({ data: { alertId: row.id } })
      : await ack({ data: { alertId: row.id } });
    if (res.error) toast.error(res.error);
    else toast.success(row.acknowledged_at ? "Reconhecimento desfeito" : "Alerta reconhecido");
    void load();
  };

  const onRequeue = async (row: RollupAlertHistoryRow) => {
    setBusy(true);
    try {
      const res = await requeue({ data: { alertId: row.id } });
      if (res.error) toast.error(res.error);
      else toast.success(`Rollup reexecutado: ${res.rowsUpserted} linha(s)`);
      void load();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6 p-4 md:p-8">
      <PageHeader
        title="Histórico de alertas do rollup"
        description="Falhas e atrasos do recálculo diário de métricas, com filtros e reconhecimento."
      />

      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {[
          { label: "Total", value: summary.total },
          { label: "Abertos", value: summary.open },
          { label: "Reconhecidos", value: summary.acknowledged },
          { label: "Resolvidos", value: summary.resolved },
          { label: "Falhas", value: summary.failures },
          { label: "Atrasos", value: summary.delays },
        ].map((c) => (
          <Card key={c.label}>
            <CardContent className="p-4">
              <p className="text-xs text-muted-foreground">{c.label}</p>
              <p className="text-2xl font-semibold">{c.value}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Filtros</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-3 lg:grid-cols-6">
          <div className="space-y-1">
            <Label htmlFor="from">De</Label>
            <Input
              id="from"
              type="date"
              value={filters.from ?? ""}
              onChange={(e) => setFilters((f) => ({ ...f, from: e.target.value || undefined }))}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="to">Até</Label>
            <Input
              id="to"
              type="date"
              value={filters.to ?? ""}
              onChange={(e) => setFilters((f) => ({ ...f, to: e.target.value || undefined }))}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="kind">Tipo</Label>
            <select
              id="kind"
              className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
              value={filters.kind ?? "all"}
              onChange={(e) => setFilters((f) => ({ ...f, kind: e.target.value as RollupAlertFilters["kind"] }))}
            >
              <option value="all">Todos</option>
              <option value="failure">Falha</option>
              <option value="delay">Atraso</option>
            </select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="status">Situação</Label>
            <select
              id="status"
              className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
              value={filters.status ?? "all"}
              onChange={(e) => setFilters((f) => ({ ...f, status: e.target.value as RollupAlertFilters["status"] }))}
            >
              <option value="all">Todas</option>
              <option value="open">Aberto</option>
              <option value="acknowledged">Reconhecido</option>
              <option value="resolved">Resolvido</option>
            </select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="source">Origem</Label>
            <select
              id="source"
              className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
              value={filters.source ?? ""}
              onChange={(e) => setFilters((f) => ({ ...f, source: e.target.value || undefined }))}
            >
              <option value="">Todas</option>
              {facets.sources.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="search">Busca</Label>
            <Input
              id="search"
              placeholder="erro, observação…"
              value={filters.search ?? ""}
              onChange={(e) => setFilters((f) => ({ ...f, search: e.target.value || undefined }))}
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex-row items-center justify-between">
          <CardTitle className="text-base">Alertas ({visible.length})</CardTitle>
          <Button variant="outline" size="sm" onClick={() => void load()} disabled={busy}>
            <RefreshCw className={`mr-2 h-4 w-4 ${busy ? "animate-spin" : ""}`} /> Atualizar
          </Button>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Quando</TableHead>
                <TableHead>Tipo</TableHead>
                <TableHead>Detalhe</TableHead>
                <TableHead>Atraso</TableHead>
                <TableHead>Tentativas</TableHead>
                <TableHead>Situação</TableHead>
                <TableHead className="text-right">Ações</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="whitespace-nowrap text-xs">
                    {new Date(r.created_at).toLocaleString("pt-BR")}
                  </TableCell>
                  <TableCell>
                    <Badge variant={r.kind === "failure" ? "destructive" : "outline"}>
                      {r.kind === "failure" ? "Falha" : "Atraso"}
                    </Badge>
                  </TableCell>
                  <TableCell className="max-w-[320px] truncate text-xs" title={r.detail ?? ""}>
                    {r.detail ?? "—"}
                  </TableCell>
                  <TableCell className="text-xs">{r.delay_hours !== null ? `${r.delay_hours}h` : "—"}</TableCell>
                  <TableCell className="text-xs">{r.retry_count ?? 0}</TableCell>
                  <TableCell>{statusBadge(r)}</TableCell>
                  <TableCell className="space-x-2 text-right">
                    <Button size="sm" variant="outline" onClick={() => void onAck(r)}>
                      {r.acknowledged_at ? (
                        <>
                          <Undo2 className="mr-1 h-3 w-3" /> Desfazer
                        </>
                      ) : (
                        <>
                          <CheckCircle2 className="mr-1 h-3 w-3" /> Reconhecer
                        </>
                      )}
                    </Button>
                    <Button size="sm" onClick={() => void onRequeue(r)} disabled={busy}>
                      <Play className="mr-1 h-3 w-3" /> Reenfileirar
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
              {visible.length === 0 && (
                <TableRow>
                  <TableCell colSpan={7} className="py-8 text-center text-sm text-muted-foreground">
                    Nenhum alerta no período/filtro selecionado.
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
