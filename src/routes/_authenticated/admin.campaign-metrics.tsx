/**
 * Módulo — Campaign Intelligence (agregados de sessão e campanha).
 * Lê os agregados calculados a partir do Event Engine + Visitor Identity,
 * exibe o status do rollup automático diário, exporta CSV/JSON e permite
 * drilldown de sessões por dia/campanha/origem.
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Loader2, RefreshCw, Download, Play, Search, Clock } from "lucide-react";
import { toast } from "sonner";
import { useRequireRole } from "@/lib/require-role";
import { TRAFFIC_SOURCES } from "@/lib/event-engine";
import {
  aggregateCampaigns,
  totalsFor,
  dailySeries,
  formatDuration,
  type CampaignMetricRow,
} from "@/lib/campaign-metrics";
import {
  applyCampaignFilters,
  buildCampaignJson,
  campaignCsvColumns,
  campaignExportFilename,
  dailyCsvColumns,
} from "@/lib/campaign-metrics-export";
import {
  listCampaignMetrics,
  rollupCampaignMetrics,
  listSessions,
  listRollupRuns,
  drilldownSessions,
  type SessionRow,
  type RollupRunRow,
} from "@/lib/campaign-metrics.functions";
import { toCsv, downloadCsv } from "@/lib/csv";

export const Route = createFileRoute("/_authenticated/admin/campaign-metrics")({
  head: () => ({
    meta: [
      { title: "Campanhas e sessões — Admin NerTracker" },
      {
        name: "description",
        content: "Agregados de sessões e campanhas a partir do Event Engine e do Visitor Identity.",
      },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: CampaignMetricsPage,
});

function downloadJson(filename: string, payload: unknown) {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

type DrillFilter = {
  day?: string;
  source?: string | null;
  medium?: string | null;
  campaign?: string | null;
  label: string;
};

function CampaignMetricsPage() {
  const { allowed, loading } = useRequireRole("admin");
  const listMetrics = useServerFn(listCampaignMetrics);
  const rollup = useServerFn(rollupCampaignMetrics);
  const listSess = useServerFn(listSessions);
  const listRuns = useServerFn(listRollupRuns);
  const drill = useServerFn(drilldownSessions);

  const [rows, setRows] = useState<CampaignMetricRow[]>([]);
  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [runs, setRuns] = useState<RollupRunRow[]>([]);
  const [days, setDays] = useState(30);
  const [source, setSource] = useState("");
  const [campaign, setCampaign] = useState("");
  const [busy, setBusy] = useState(false);

  // Drilldown
  const [drillFilter, setDrillFilter] = useState<DrillFilter | null>(null);
  const [drillRows, setDrillRows] = useState<SessionRow[]>([]);
  const [drillTotal, setDrillTotal] = useState(0);
  const [drillPage, setDrillPage] = useState(1);
  const [drillPageSize, setDrillPageSize] = useState(25);
  const [drillMinEvents, setDrillMinEvents] = useState(0);
  const [drillBusy, setDrillBusy] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    try {
      const [m, s, r] = await Promise.all([
        listMetrics({
          data: { days, source: source || undefined, campaign: campaign.trim() || undefined },
        }),
        listSess({
          data: {
            limit: 200,
            offset: 0,
            days: Math.min(days, 180),
            source: source || undefined,
            campaign: campaign.trim() || undefined,
          },
        }),
        listRuns({ data: { limit: 10 } }),
      ]);
      setRows(m.rows);
      setSessions(s.rows);
      setRuns(r.runs);
      if (m.error) toast.error(m.error);
    } finally {
      setBusy(false);
    }
  }, [listMetrics, listSess, listRuns, days, source, campaign]);

  useEffect(() => {
    if (allowed) void load();
  }, [allowed, load]);

  const recompute = async () => {
    setBusy(true);
    try {
      const res = await rollup({ data: { days: Math.min(days, 180) } });
      if (res.error) toast.error(res.error);
      else toast.success(`Agregados recalculados (${res.rowsUpserted} linhas). Registrado na auditoria.`);
      await load();
    } finally {
      setBusy(false);
    }
  };

  const loadDrill = useCallback(
    async (f: DrillFilter, page = 1, pageSize = drillPageSize, minEvents = drillMinEvents) => {
      setDrillBusy(true);
      try {
        const res = await drill({
          data: {
            day: f.day,
            source: f.source ?? undefined,
            medium: f.medium ?? undefined,
            campaign: f.campaign ?? undefined,
            days: Math.min(days, 180),
            page,
            pageSize,
            minEvents,
          },
        });
        if (res.error) toast.error(res.error);
        setDrillRows(res.rows);
        setDrillTotal(res.total);
        setDrillPage(res.page);
      } finally {
        setDrillBusy(false);
      }
    },
    [drill, days, drillPageSize, drillMinEvents],
  );

  const openDrill = (f: DrillFilter) => {
    setDrillFilter(f);
    setDrillPage(1);
    void loadDrill(f, 1);
  };

  const filters = useMemo(
    () => ({ days, source: source || null, campaign: campaign.trim() || null }),
    [days, source, campaign],
  );
  const filteredRows = useMemo(() => applyCampaignFilters(rows, filters), [rows, filters]);
  const aggs = useMemo(() => aggregateCampaigns(filteredRows), [filteredRows]);
  const totals = useMemo(() => totalsFor(aggs), [aggs]);
  const series = useMemo(() => dailySeries(filteredRows, "sessions_count"), [filteredRows]);
  const maxSeries = Math.max(1, ...series.map((p) => p.value));
  const lastRun = runs[0] ?? null;

  const exportCsv = () => {
    downloadCsv(campaignExportFilename("csv", filters), toCsv(aggs, campaignCsvColumns));
    toast.success("CSV de campanhas exportado.");
  };
  const exportDailyCsv = () => {
    downloadCsv(
      campaignExportFilename("csv", filters).replace(".csv", "_diario.csv"),
      toCsv(filteredRows, dailyCsvColumns),
    );
  };
  const exportJson = () => {
    downloadJson(campaignExportFilename("json", filters), buildCampaignJson(aggs, filteredRows, filters));
    toast.success("JSON exportado.");
  };

  if (loading) return <Loader2 className="h-5 w-5 animate-spin" />;
  if (!allowed) return null;

  const drillPages = Math.max(1, Math.ceil(drillTotal / drillPageSize));

  return (
    <div className="space-y-4">
      <PageHeader
        title="Campanhas e sessões"
        description="Agregados diários por origem, meio e campanha, calculados a partir dos eventos normalizados (Event Engine) e das sessões unificadas (Visitor Identity)."
      />

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <Clock className="h-4 w-4" /> Rollup automático (diário, 03:10 UTC)
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2" data-testid="rollup-status">
          {!lastRun ? (
            <p className="text-sm text-muted-foreground">Nenhuma execução registrada ainda.</p>
          ) : (
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <Badge variant={lastRun.status === "success" ? "secondary" : "destructive"}>{lastRun.status}</Badge>
              <span>
                Última execução: <strong>{new Date(lastRun.started_at).toLocaleString("pt-BR")}</strong>
              </span>
              <span className="text-muted-foreground">
                origem {lastRun.source} · janela {lastRun.window_days}d · {lastRun.rows_upserted} linha(s)
                {lastRun.actor_email ? ` · por ${lastRun.actor_email}` : ""}
              </span>
              {lastRun.error && <span className="text-destructive">{lastRun.error}</span>}
            </div>
          )}
          {runs.length > 1 && (
            <details className="text-xs text-muted-foreground">
              <summary className="cursor-pointer">Ver histórico ({runs.length})</summary>
              <ul className="mt-2 space-y-1">
                {runs.map((r) => (
                  <li key={r.id}>
                    {new Date(r.started_at).toLocaleString("pt-BR")} — {r.source} — {r.status} — {r.rows_upserted}{" "}
                    linha(s)
                  </li>
                ))}
              </ul>
            </details>
          )}
        </CardContent>
      </Card>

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
          <div className="space-y-1">
            <Label htmlFor="src">Origem</Label>
            <select
              id="src"
              className="h-9 rounded-md border bg-background px-2 text-sm"
              value={source}
              onChange={(e) => setSource(e.target.value)}
            >
              <option value="">Todas</option>
              {TRAFFIC_SOURCES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="camp">Campanha</Label>
            <Input id="camp" value={campaign} onChange={(e) => setCampaign(e.target.value)} placeholder="black-friday" />
          </div>
          <Button onClick={() => void load()} disabled={busy}>
            {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
            Atualizar
          </Button>
          <Button variant="secondary" onClick={() => void recompute()} disabled={busy}>
            <Play className="mr-2 h-4 w-4" /> Recalcular agregados
          </Button>
          <Button variant="outline" onClick={exportCsv} disabled={!aggs.length} data-testid="export-csv">
            <Download className="mr-2 h-4 w-4" /> CSV
          </Button>
          <Button variant="outline" onClick={exportDailyCsv} disabled={!filteredRows.length}>
            <Download className="mr-2 h-4 w-4" /> CSV diário
          </Button>
          <Button variant="outline" onClick={exportJson} disabled={!filteredRows.length} data-testid="export-json">
            <Download className="mr-2 h-4 w-4" /> JSON
          </Button>
        </CardContent>
      </Card>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { label: "Sessões", v: totals.sessions.toLocaleString("pt-BR") },
          { label: "Visitantes", v: totals.visitors.toLocaleString("pt-BR") },
          { label: "Conversões", v: `${totals.conversions} (${totals.conversionRate}%)` },
          { label: "Receita", v: totals.revenue.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) },
        ].map((c) => (
          <Card key={c.label}>
            <CardContent className="p-4">
              <p className="text-xs text-muted-foreground">{c.label}</p>
              <p className="text-xl font-semibold">{c.v}</p>
              <Button
                variant="link"
                size="sm"
                className="h-auto p-0 text-xs"
                onClick={() =>
                  openDrill({
                    source: source || null,
                    campaign: campaign.trim() || null,
                    label: `${c.label} — período de ${days} dia(s)`,
                  })
                }
              >
                <Search className="mr-1 h-3 w-3" /> ver sessões
              </Button>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Sessões por dia</CardTitle>
        </CardHeader>
        <CardContent>
          {series.length === 0 ? (
            <p className="text-sm text-muted-foreground">Sem dados no período.</p>
          ) : (
            <div className="flex h-32 items-end gap-1">
              {series.map((p) => (
                <button
                  type="button"
                  key={p.day}
                  className="flex flex-1 flex-col items-center gap-1"
                  title={`${p.day}: ${p.value} — clique para ver as sessões`}
                  onClick={() =>
                    openDrill({
                      day: p.day,
                      source: source || null,
                      campaign: campaign.trim() || null,
                      label: `Sessões de ${p.day}`,
                    })
                  }
                >
                  <div
                    className="w-full rounded-t bg-primary/70 hover:bg-primary"
                    style={{ height: `${Math.max(4, (p.value / maxSeries) * 100)}%` }}
                  />
                  <span className="text-[9px] text-muted-foreground">{p.day.slice(5)}</span>
                </button>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Tabs defaultValue="campanhas">
        <TabsList>
          <TabsTrigger value="campanhas">Campanhas</TabsTrigger>
          <TabsTrigger value="sessoes">Sessões</TabsTrigger>
        </TabsList>

        <TabsContent value="campanhas">
          <Card>
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Origem / meio / campanha</TableHead>
                    <TableHead className="text-right">Sessões</TableHead>
                    <TableHead className="text-right">Visitantes</TableHead>
                    <TableHead className="text-right">Conversão</TableHead>
                    <TableHead className="text-right">Rejeição</TableHead>
                    <TableHead className="text-right">Duração média</TableHead>
                    <TableHead className="text-right">Receita</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {aggs.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={7} className="py-8 text-center text-sm text-muted-foreground">
                        Nenhum agregado. Clique em “Recalcular agregados” após receber eventos.
                      </TableCell>
                    </TableRow>
                  )}
                  {aggs.map((a) => (
                    <TableRow
                      key={a.key}
                      className="cursor-pointer"
                      onClick={() =>
                        openDrill({
                          source: a.source,
                          medium: a.medium,
                          campaign: a.campaign,
                          label: a.key,
                        })
                      }
                    >
                      <TableCell className="font-medium">{a.key}</TableCell>
                      <TableCell className="text-right">{a.sessions}</TableCell>
                      <TableCell className="text-right">{a.visitors}</TableCell>
                      <TableCell className="text-right">
                        {a.conversions} <span className="text-muted-foreground">({a.conversionRate}%)</span>
                      </TableCell>
                      <TableCell className="text-right">{a.bounceRate}%</TableCell>
                      <TableCell className="text-right">{formatDuration(a.avgDurationMs)}</TableCell>
                      <TableCell className="text-right font-semibold">
                        {a.revenue.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="sessoes">
          <Card>
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Sessão</TableHead>
                    <TableHead>Origem</TableHead>
                    <TableHead>Campanha</TableHead>
                    <TableHead className="text-right">Eventos</TableHead>
                    <TableHead className="text-right">Páginas</TableHead>
                    <TableHead className="text-right">Duração</TableHead>
                    <TableHead className="text-right">Início</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {sessions.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={7} className="py-8 text-center text-sm text-muted-foreground">
                        Nenhuma sessão registrada no período.
                      </TableCell>
                    </TableRow>
                  )}
                  {sessions.map((s) => (
                    <TableRow key={s.id}>
                      <TableCell className="max-w-[200px] truncate font-mono text-xs">{s.session_key}</TableCell>
                      <TableCell>
                        <Badge variant="secondary">{s.source ?? "direct"}</Badge>
                      </TableCell>
                      <TableCell className="text-sm">{s.campaign ?? "—"}</TableCell>
                      <TableCell className="text-right">{s.events_count}</TableCell>
                      <TableCell className="text-right">{s.pages_count}</TableCell>
                      <TableCell className="text-right">{formatDuration(s.duration_ms)}</TableCell>
                      <TableCell className="text-right text-xs text-muted-foreground">
                        {new Date(s.started_at).toLocaleString("pt-BR")}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      <Dialog open={!!drillFilter} onOpenChange={(o) => !o && setDrillFilter(null)}>
        <DialogContent className="max-w-4xl">
          <DialogHeader>
            <DialogTitle>Sessões detalhadas — {drillFilter?.label}</DialogTitle>
          </DialogHeader>

          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1">
              <Label htmlFor="drill-min">Mín. eventos</Label>
              <Input
                id="drill-min"
                type="number"
                min={0}
                className="w-24"
                value={drillMinEvents}
                onChange={(e) => setDrillMinEvents(Math.max(0, Number(e.target.value) || 0))}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="drill-size">Por página</Label>
              <select
                id="drill-size"
                className="h-9 rounded-md border bg-background px-2 text-sm"
                value={drillPageSize}
                onChange={(e) => setDrillPageSize(Number(e.target.value))}
              >
                {[10, 25, 50, 100].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </div>
            <Button
              variant="secondary"
              disabled={drillBusy || !drillFilter}
              onClick={() => drillFilter && void loadDrill(drillFilter, 1, drillPageSize, drillMinEvents)}
            >
              {drillBusy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Search className="mr-2 h-4 w-4" />}
              Aplicar
            </Button>
            <Button
              variant="outline"
              disabled={!drillRows.length}
              onClick={() =>
                downloadCsv(
                  `sessoes_${drillFilter?.day ?? "periodo"}.csv`,
                  toCsv(drillRows, [
                    { key: "session_key", header: "Sessao", value: (r: SessionRow) => r.session_key },
                    { key: "source", header: "Origem", value: (r: SessionRow) => r.source ?? "" },
                    { key: "campaign", header: "Campanha", value: (r: SessionRow) => r.campaign ?? "" },
                    { key: "events_count", header: "Eventos", value: (r: SessionRow) => r.events_count },
                    { key: "pages_count", header: "Paginas", value: (r: SessionRow) => r.pages_count },
                    { key: "duration_ms", header: "Duracao (ms)", value: (r: SessionRow) => r.duration_ms },
                    { key: "started_at", header: "Inicio", value: (r: SessionRow) => r.started_at },
                  ]),
                )
              }
            >
              <Download className="mr-2 h-4 w-4" /> CSV
            </Button>
          </div>

          <div className="max-h-[50vh] overflow-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Sessão</TableHead>
                  <TableHead>Origem / campanha</TableHead>
                  <TableHead className="text-right">Eventos</TableHead>
                  <TableHead className="text-right">Páginas</TableHead>
                  <TableHead className="text-right">Duração</TableHead>
                  <TableHead className="text-right">Início</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {drillRows.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={6} className="py-6 text-center text-sm text-muted-foreground">
                      Nenhuma sessão para este recorte.
                    </TableCell>
                  </TableRow>
                )}
                {drillRows.map((s) => (
                  <TableRow key={s.id}>
                    <TableCell className="max-w-[220px] truncate font-mono text-xs">{s.session_key}</TableCell>
                    <TableCell className="text-sm">
                      {(s.source ?? "direct")} / {s.campaign ?? "—"}
                    </TableCell>
                    <TableCell className="text-right">{s.events_count}</TableCell>
                    <TableCell className="text-right">{s.pages_count}</TableCell>
                    <TableCell className="text-right">{formatDuration(s.duration_ms)}</TableCell>
                    <TableCell className="text-right text-xs text-muted-foreground">
                      {new Date(s.started_at).toLocaleString("pt-BR")}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          <div className="flex items-center justify-between text-sm">
            <span className="text-muted-foreground">
              {drillTotal} sessão(ões) · página {drillPage} de {drillPages}
            </span>
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={drillPage <= 1 || drillBusy || !drillFilter}
                onClick={() => drillFilter && void loadDrill(drillFilter, drillPage - 1)}
              >
                Anterior
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={drillPage >= drillPages || drillBusy || !drillFilter}
                onClick={() => drillFilter && void loadDrill(drillFilter, drillPage + 1)}
              >
                Próxima
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
