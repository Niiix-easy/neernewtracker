/**
 * Módulo — Campaign Intelligence (agregados de sessão e campanha).
 * Lê os agregados calculados a partir do Event Engine + Visitor Identity.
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
import { Loader2, RefreshCw, Download, Play } from "lucide-react";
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
  listCampaignMetrics,
  rollupCampaignMetrics,
  listSessions,
  type SessionRow,
} from "@/lib/campaign-metrics.functions";
import { toCsv, downloadCsv, type CsvColumn } from "@/lib/csv";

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

function CampaignMetricsPage() {
  const { allowed, loading } = useRequireRole("admin");
  const listMetrics = useServerFn(listCampaignMetrics);
  const rollup = useServerFn(rollupCampaignMetrics);
  const listSess = useServerFn(listSessions);

  const [rows, setRows] = useState<CampaignMetricRow[]>([]);
  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [days, setDays] = useState(30);
  const [source, setSource] = useState("");
  const [campaign, setCampaign] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    try {
      const [m, s] = await Promise.all([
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
      ]);
      setRows(m.rows);
      setSessions(s.rows);
      if (m.error) toast.error(m.error);
    } finally {
      setBusy(false);
    }
  }, [listMetrics, listSess, days, source, campaign]);

  useEffect(() => {
    if (allowed) void load();
  }, [allowed, load]);

  const recompute = async () => {
    setBusy(true);
    try {
      const res = await rollup({ data: { days: Math.min(days, 180) } });
      if (res.error) toast.error(res.error);
      else toast.success(`Agregados recalculados (${res.rowsUpserted} linhas).`);
      await load();
    } finally {
      setBusy(false);
    }
  };

  const aggs = useMemo(() => aggregateCampaigns(rows), [rows]);
  const totals = useMemo(() => totalsFor(aggs), [aggs]);
  const series = useMemo(() => dailySeries(rows, "sessions_count"), [rows]);
  const maxSeries = Math.max(1, ...series.map((p) => p.value));

  const campaignCsv: CsvColumn<(typeof aggs)[number]>[] = [
    { key: "source", header: "Origem", value: (r) => r.source },
    { key: "medium", header: "Meio", value: (r) => r.medium },
    { key: "campaign", header: "Campanha", value: (r) => r.campaign },
    { key: "sessions", header: "Sessões", value: (r) => r.sessions },
    { key: "visitors", header: "Visitantes", value: (r) => r.visitors },
    { key: "conversions", header: "Conversões", value: (r) => r.conversions },
    { key: "conversionRate", header: "Conversão %", value: (r) => r.conversionRate },
    { key: "bounceRate", header: "Rejeição %", value: (r) => r.bounceRate },
    { key: "revenue", header: "Receita", value: (r) => r.revenue },
    { key: "revenuePerSession", header: "Receita/sessão", value: (r) => r.revenuePerSession },
  ];

  if (loading) return <Loader2 className="h-5 w-5 animate-spin" />;
  if (!allowed) return null;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Campanhas e sessões"
        description="Agregados diários por origem, meio e campanha, calculados a partir dos eventos normalizados (Event Engine) e das sessões unificadas (Visitor Identity)."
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
          <Button
            variant="outline"
            onClick={() => downloadCsv("campanhas.csv", toCsv(aggs, campaignCsv))}
            disabled={!aggs.length}
          >
            <Download className="mr-2 h-4 w-4" /> CSV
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
                <div key={p.day} className="flex flex-1 flex-col items-center gap-1" title={`${p.day}: ${p.value}`}>
                  <div
                    className="w-full rounded-t bg-primary/70"
                    style={{ height: `${Math.max(4, (p.value / maxSeries) * 100)}%` }}
                  />
                  <span className="text-[9px] text-muted-foreground">{p.day.slice(5)}</span>
                </div>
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
                    <TableRow key={a.key}>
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
    </div>
  );
}
