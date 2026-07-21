import { createFileRoute, Link, useSearch } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { z } from "zod";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Loader2, Save, Play, ShieldCheck, History, RefreshCw, ListChecks, ExternalLink, Download, FileJson, ChevronLeft, ChevronRight } from "lucide-react";
import { toCsv, downloadCsv } from "@/lib/csv";

import { useRequireRole } from "@/lib/require-role";
import {
  getMonitorSettings,
  setMonitorSettings,
  runDuplicateCheck,
  listMonitorSettingsAudit,
  getMonitorRunSummary,
  listMonitorCheckRuns,
} from "@/lib/monitor-admin.functions";

const searchSchema = z.object({
  runFrom: z.string().optional(),
  runTo: z.string().optional(),
  status: z.enum(["all", "triggered", "ok"]).optional(),
});

export const Route = createFileRoute("/_authenticated/admin/duplicate-monitor")({
  head: () => ({ meta: [{ title: "Duplicate monitor — NerTracker" }, { name: "robots", content: "noindex" }] }),
  validateSearch: (s) => searchSchema.parse(s),
  component: DuplicateMonitorPage,
});

function toLocalInput(iso?: string) {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  const off = d.getTimezoneOffset() * 60_000;
  return new Date(d.getTime() - off).toISOString().slice(0, 16);
}
function toIso(local: string): string | undefined {
  if (!local) return undefined;
  const d = new Date(local);
  return isNaN(d.getTime()) ? undefined : d.toISOString();
}

function DuplicateMonitorPage() {
  useRequireRole("admin");
  const search = useSearch({ from: "/_authenticated/admin/duplicate-monitor" });
  const load = useServerFn(getMonitorSettings);
  const save = useServerFn(setMonitorSettings);
  const runCheck = useServerFn(runDuplicateCheck);
  const listAudit = useServerFn(listMonitorSettingsAudit);
  const loadSummary = useServerFn(getMonitorRunSummary);
  const listRuns = useServerFn(listMonitorCheckRuns);

  const summaryQuery = useQuery({
    queryKey: ["monitor-run-summary"],
    queryFn: () => loadSummary(),
    refetchInterval: 30_000,
  });

  const auditQuery = useQuery({
    queryKey: ["monitor-settings-audit"],
    queryFn: () => listAudit({ data: { limit: 50 } }),
  });

  const [runFilters, setRunFilters] = useState({
    from: toLocalInput(search.runFrom),
    to: toLocalInput(search.runTo),
    status: (search.status ?? "all") as "all" | "triggered" | "ok",
    correlationSearch: "",
    limit: 100,
  });
  const [offset, setOffset] = useState(0);
  useEffect(() => { setOffset(0); }, [runFilters.from, runFilters.to, runFilters.status, runFilters.limit, runFilters.correlationSearch]);

  const runsQuery = useQuery({
    queryKey: ["monitor-check-runs", runFilters, offset],
    queryFn: () => listRuns({
      data: {
        from: toIso(runFilters.from),
        to: toIso(runFilters.to),
        status: runFilters.status,
        correlationSearch: runFilters.correlationSearch || undefined,
        limit: runFilters.limit,
        offset,
      },
    }),
    refetchInterval: 30_000,
  });

  const rowsAll = runsQuery.data?.rows ?? [];
  const total = runsQuery.data?.total ?? rowsAll.length;
  const historyStats = useMemo(() => {
    const triggered = rowsAll.filter((r: any) => r.triggered).length;
    return { total: rowsAll.length, triggered };
  }, [rowsAll]);

  function exportRuns(fmt: "csv" | "json") {
    if (rowsAll.length === 0) return;
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    if (fmt === "json") {
      const blob = new Blob([JSON.stringify(rowsAll, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = `monitor-runs-${stamp}.json`; a.click();
      URL.revokeObjectURL(url);
      return;
    }
    const csv = toCsv(rowsAll, [
      { key: "created_at", header: "created_at", value: (r: any) => r.created_at },
      { key: "triggered", header: "triggered", value: (r: any) => (r.triggered ? "true" : "false") },
      { key: "window_evaluated", header: "window_evaluated", value: (r: any) => r.window_evaluated },
      { key: "duplicates", header: "duplicates", value: (r: any) => r.duplicates },
      { key: "rate_pct", header: "rate_pct", value: (r: any) => (Number(r.rate ?? 0) * 100).toFixed(2) },
      { key: "threshold_pct", header: "threshold_pct", value: (r: any) => (Number(r.threshold ?? 0) * 100).toFixed(2) },
      { key: "correlation_filter", header: "correlation_filter", value: (r: any) => r.correlation_filter ?? "" },
      { key: "sample_event_ids", header: "sample_event_ids", value: (r: any) => (r.sample_event_ids ?? []).join("|") },
      { key: "sample_correlation_ids", header: "sample_correlation_ids", value: (r: any) => (r.sample_correlation_ids ?? []).join("|") },
      { key: "run_id", header: "run_id", value: (r: any) => r.id },
    ]);
    downloadCsv(`monitor-runs-${stamp}.csv`, csv);
  }


  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [running, setRunning] = useState(false);
  const [w, setW] = useState(200);
  const [t, setT] = useState(0.25);
  const [secret, setSecret] = useState("");
  const [meta, setMeta] = useState<{ has_secret: boolean; secret_preview: string | null; updated_at: string | null } | null>(null);
  const [lastRun, setLastRun] = useState<any>(null);
  const [prefix, setPrefix] = useState("");

  useEffect(() => {
    load().then((s) => {
      setW(s.duplicate_window);
      setT(s.duplicate_threshold);
      setMeta({ has_secret: s.has_secret, secret_preview: s.secret_preview, updated_at: s.updated_at });
    }).catch((e) => toast.error(String(e?.message ?? e)))
      .finally(() => setLoading(false));
  }, [load]);

  async function onSave() {
    if (w < 10 || w > 5000) return toast.error("window deve estar entre 10 e 5000");
    if (t < 0 || t > 1) return toast.error("threshold deve estar entre 0 e 1");
    if (secret && (secret.length < 16 || !/^[A-Za-z0-9._~\-+/=]+$/.test(secret))) {
      return toast.error("secret precisa ter ≥16 chars URL-safe");
    }
    setSaving(true);
    try {
      await save({ data: { duplicate_window: w, duplicate_threshold: t, monitor_shared_secret: secret || undefined } });
      toast.success("Configurações salvas");
      setSecret("");
      const s = await load();
      setMeta({ has_secret: s.has_secret, secret_preview: s.secret_preview, updated_at: s.updated_at });
      auditQuery.refetch();
    } catch (e: any) {
      toast.error(String(e?.message ?? e));
    } finally { setSaving(false); }
  }

  async function onRun() {
    setRunning(true);
    try {
      const r = await runCheck({ data: { correlationIdPrefix: prefix || undefined } });
      setLastRun(r);
      if (r.triggered) toast.warning(`Taxa ${(r.rate * 100).toFixed(1)}% > limite`);
      else toast.success(`OK — taxa ${(r.rate * 100).toFixed(1)}%`);
    } catch (e: any) { toast.error(String(e?.message ?? e)); }
    finally { setRunning(false); summaryQuery.refetch(); }
  }

  if (loading) return <div className="container py-8"><Loader2 className="h-5 w-5 animate-spin" /></div>;

  return (
    <div className="container max-w-4xl py-8 space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Monitor de duplicatas — configuração</h1>
        <p className="text-muted-foreground mt-1">
          Ajusta janela, limite e secret do cron sem mexer em código. Valores em <code>monitor_settings</code>
          têm precedência sobre as env vars.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Resumo do monitor</CardTitle>
          <CardDescription>
            Última execução do <b>Executar check</b>, quantos eventos foram avaliados e quantas duplicatas
            dispararam alerta. Atualiza a cada 30s.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {summaryQuery.isLoading ? (
            <Loader2 className="h-5 w-5 animate-spin" />
          ) : summaryQuery.data?.last ? (
            <div className="grid gap-3 md:grid-cols-4 text-sm">
              <div>
                <div className="text-muted-foreground text-xs">Última execução</div>
                <div className="font-medium">{new Date(summaryQuery.data.last.created_at).toLocaleString()}</div>
              </div>
              <div>
                <div className="text-muted-foreground text-xs">Eventos avaliados</div>
                <div className="font-medium">{summaryQuery.data.last.window_evaluated}</div>
              </div>
              <div>
                <div className="text-muted-foreground text-xs">Duplicatas</div>
                <div className="font-medium">
                  {summaryQuery.data.last.duplicates}
                  <span className="text-muted-foreground ml-1">
                    ({(Number(summaryQuery.data.last.rate) * 100).toFixed(1)}%)
                  </span>
                </div>
              </div>
              <div>
                <div className="text-muted-foreground text-xs">Status</div>
                <Badge variant={summaryQuery.data.last.triggered ? "destructive" : "secondary"}>
                  {summaryQuery.data.last.triggered ? "⚠️ alerta disparado" : "✔ dentro do limite"}
                </Badge>
              </div>
              <div className="md:col-span-4 text-xs text-muted-foreground pt-2 border-t">
                Últimas 24h: <b>{summaryQuery.data.runs24h}</b> execuções •{" "}
                <b>{summaryQuery.data.triggered24h}</b> com alerta
                {summaryQuery.data.last.correlation_filter && (
                  <> • filtro: <code>{summaryQuery.data.last.correlation_filter}</code></>
                )}
              </div>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              Nenhuma execução registrada ainda. Rode <b>Executar check</b> abaixo.
            </p>
          )}
        </CardContent>
      </Card>

      <Alert>
        <ShieldCheck className="h-4 w-4" />
        <AlertTitle>Segurança</AlertTitle>
        <AlertDescription>
          O secret é armazenado no banco protegido por RLS (apenas admins). O endpoint
          <code className="mx-1">/api/public/monitors/duplicate-rate</code> usa <b>timingSafeEqual</b>
          e aceita o valor salvo aqui <b>ou</b> a env <code>MONITOR_SHARED_SECRET</code> (compat).
        </AlertDescription>
      </Alert>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Configuração</CardTitle>
          <CardDescription>
            {meta?.updated_at ? `Última atualização: ${new Date(meta.updated_at).toLocaleString()}` : "Sem alterações registradas"}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <Label>DUPLICATE_ALERT_WINDOW (10–5000)</Label>
              <Input type="number" min={10} max={5000} value={w} onChange={(e) => setW(Number(e.target.value))} />
            </div>
            <div>
              <Label>DUPLICATE_ALERT_THRESHOLD (0–1)</Label>
              <Input type="number" min={0} max={1} step="0.01" value={t} onChange={(e) => setT(Number(e.target.value))} />
            </div>
          </div>
          <div>
            <Label>MONITOR_SHARED_SECRET</Label>
            <Input type="password" placeholder={meta?.has_secret ? `Deixe em branco para manter (${meta.secret_preview})` : "≥16 chars URL-safe"}
              value={secret} onChange={(e) => setSecret(e.target.value)} />
            <p className="text-xs text-muted-foreground mt-1">
              {meta?.has_secret ? <>Salvo: <Badge variant="secondary">{meta.secret_preview}</Badge></> : <>Nenhum secret salvo — o endpoint usa a env <code>MONITOR_SHARED_SECRET</code>.</>}
            </p>
          </div>
          <Button onClick={onSave} disabled={saving}>
            {saving ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Save className="h-4 w-4 mr-2" />}
            Salvar
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Testar agora</CardTitle>
          <CardDescription>Roda <code>checkDuplicateRate()</code> com as configurações atuais.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div>
            <Label>Filtro correlation_id (prefixo, opcional)</Label>
            <Input placeholder="swh_real_ ou swh_mock_" value={prefix} onChange={(e) => setPrefix(e.target.value)} />
          </div>
          <Button variant="outline" onClick={onRun} disabled={running}>
            {running ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Play className="h-4 w-4 mr-2" />}
            Executar check
          </Button>
          {lastRun && (
            <pre className="text-xs bg-muted rounded p-3 overflow-x-auto">{JSON.stringify(lastRun, null, 2)}</pre>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="flex flex-row items-start justify-between space-y-0">
          <div>
            <CardTitle className="text-base flex items-center gap-2">
              <History className="h-4 w-4" /> Histórico de alterações
            </CardTitle>
            <CardDescription>
              Auditoria de mudanças em <code>DUPLICATE_ALERT_WINDOW</code>,{" "}
              <code>DUPLICATE_ALERT_THRESHOLD</code> e <code>MONITOR_SHARED_SECRET</code>.
              Revise antes de rodar “Executar check”.
            </CardDescription>
          </div>
          <Button
            size="sm"
            variant="outline"
            onClick={() => auditQuery.refetch()}
            disabled={auditQuery.isFetching}
          >
            {auditQuery.isFetching
              ? <Loader2 className="h-4 w-4 animate-spin" />
              : <RefreshCw className="h-4 w-4" />}
          </Button>
        </CardHeader>
        <CardContent>
          {auditQuery.isLoading ? (
            <div className="py-6 text-center"><Loader2 className="h-5 w-5 animate-spin inline" /></div>
          ) : (auditQuery.data?.rows ?? []).length === 0 ? (
            <p className="text-sm text-muted-foreground">Sem alterações registradas ainda.</p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Quando</TableHead>
                    <TableHead>Ator</TableHead>
                    <TableHead>Campos</TableHead>
                    <TableHead>Diff</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(auditQuery.data?.rows ?? []).map((r: any) => {
                    const changed = (r.payload && (r.payload as any).changed) || {};
                    return (
                      <TableRow key={r.id}>
                        <TableCell className="whitespace-nowrap text-xs">
                          {new Date(r.created_at).toLocaleString()}
                        </TableCell>
                        <TableCell className="text-xs">
                          <div>{r.actor_email ?? "—"}</div>
                          <div className="font-mono text-[10px] text-muted-foreground">
                            {r.actor_id ?? "—"}
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-wrap gap-1">
                            {(r.details ?? "").split(",").filter(Boolean).map((f: string) => (
                              <Badge key={f} variant="outline" className="text-[10px]">{f}</Badge>
                            ))}
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="space-y-1 text-xs">
                            {Object.entries(changed).map(([k, v]: any) => (
                              <div key={k} className="font-mono">
                                <span className="text-muted-foreground">{k}:</span>{" "}
                                <span className="line-through opacity-60">{JSON.stringify(v.before)}</span>
                                {" → "}
                                <span>{JSON.stringify(v.after)}</span>
                              </div>
                            ))}
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      <Card id="history">
        <CardHeader className="flex flex-row items-start justify-between space-y-0">
          <div>
            <CardTitle className="text-base flex items-center gap-2">
              <ListChecks className="h-4 w-4" /> Histórico de execuções do check
            </CardTitle>
            <CardDescription>
              Entradas de <code>monitor_check_runs</code>. Total: <b>{historyStats.total}</b> •
              Com alerta: <b>{historyStats.triggered}</b>.
              {(search.runFrom || search.runTo) && (
                <> Filtrado pelo link do alerta Slack.</>
              )}
            </CardDescription>
          </div>
          <Button size="sm" variant="outline" onClick={() => runsQuery.refetch()} disabled={runsQuery.isFetching}>
            {runsQuery.isFetching ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
          </Button>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 justify-end">
            <Button size="sm" variant="outline" onClick={() => exportRuns("csv")} disabled={rowsAll.length === 0}>
              <Download className="h-3 w-3 mr-1" /> CSV
            </Button>
            <Button size="sm" variant="outline" onClick={() => exportRuns("json")} disabled={rowsAll.length === 0}>
              <FileJson className="h-3 w-3 mr-1" /> JSON
            </Button>
          </div>
          <div className="grid gap-3 md:grid-cols-4">
            <div>
              <Label>De</Label>
              <Input type="datetime-local" value={runFilters.from}
                onChange={(e) => setRunFilters({ ...runFilters, from: e.target.value })} />
            </div>
            <div>
              <Label>Até</Label>
              <Input type="datetime-local" value={runFilters.to}
                onChange={(e) => setRunFilters({ ...runFilters, to: e.target.value })} />
            </div>
            <div>
              <Label>Status</Label>
              <Select value={runFilters.status} onValueChange={(v) => setRunFilters({ ...runFilters, status: v as any })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todos</SelectItem>
                  <SelectItem value="triggered">⚠️ Com alerta</SelectItem>
                  <SelectItem value="ok">✔ Dentro do limite</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Limit</Label>
              <Input type="number" min={10} max={500} value={runFilters.limit}
                onChange={(e) => setRunFilters({ ...runFilters, limit: Number(e.target.value) || 100 })} />
            </div>
            <div className="md:col-span-4">
              <Label>Buscar correlation_id</Label>
              <Input
                placeholder="ex.: swh_replay_… — casa em correlation_filter e nas amostras"
                value={runFilters.correlationSearch}
                onChange={(e) => setRunFilters({ ...runFilters, correlationSearch: e.target.value })}
              />
            </div>
            <div className="md:col-span-4 flex gap-2">
              <Button size="sm" variant="ghost"
                onClick={() => setRunFilters({ from: "", to: "", status: "all", correlationSearch: "", limit: 100 })}>
                Limpar filtros
              </Button>
            </div>
          </div>

          {runsQuery.isLoading ? (
            <div className="py-6 text-center"><Loader2 className="h-5 w-5 animate-spin inline" /></div>
          ) : (runsQuery.data?.rows ?? []).length === 0 ? (
            <p className="text-sm text-muted-foreground">Nenhuma execução para estes filtros.</p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Quando</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Janela</TableHead>
                    <TableHead className="text-right">Duplicatas</TableHead>
                    <TableHead className="text-right">Taxa</TableHead>
                    <TableHead className="text-right">Limite</TableHead>
                    <TableHead>Filtro</TableHead>
                    <TableHead>Entregas</TableHead>
                    <TableHead>Detalhes</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rowsAll.map((r: any) => {
                    const created = new Date(r.created_at);
                    const from = new Date(created.getTime() - 60 * 60_000).toISOString();
                    const to = new Date(created.getTime() + 5 * 60_000).toISOString();
                    const link = `/admin/stripe-deliveries?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&duplicateOnly=1${r.correlation_filter ? `&cid=${encodeURIComponent(r.correlation_filter)}` : ""}`;
                    return (
                      <TableRow key={r.id} id={`run-${r.id}`}>
                        <TableCell className="whitespace-nowrap text-xs">{created.toLocaleString()}</TableCell>
                        <TableCell>
                          <Badge variant={r.triggered ? "destructive" : "secondary"}>
                            {r.triggered ? "⚠️ alerta" : "✔ ok"}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right text-xs">{r.window_evaluated}</TableCell>
                        <TableCell className="text-right text-xs">{r.duplicates}</TableCell>
                        <TableCell className="text-right text-xs">{(Number(r.rate) * 100).toFixed(1)}%</TableCell>
                        <TableCell className="text-right text-xs">{(Number(r.threshold) * 100).toFixed(1)}%</TableCell>
                        <TableCell className="font-mono text-[10px]">
                          {r.correlation_filter ? <code>{r.correlation_filter}</code> : "—"}
                        </TableCell>
                        <TableCell>
                          <a href={link} className="text-primary text-xs inline-flex items-center gap-1 hover:underline">
                            Ver <ExternalLink className="h-3 w-3" />
                          </a>
                        </TableCell>
                        <TableCell>
                          <Link
                            to="/admin/duplicate-monitor/$runId"
                            params={{ runId: r.id }}
                            className="text-primary text-xs inline-flex items-center gap-1 hover:underline"
                          >
                            Abrir <ExternalLink className="h-3 w-3" />
                          </Link>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
              <div className="flex items-center justify-between mt-3 text-xs text-muted-foreground">
                <span>
                  Mostrando <b>{offset + 1}</b>–<b>{offset + rowsAll.length}</b> de <b>{total}</b>
                </span>
                <div className="flex items-center gap-2">
                  <Button size="sm" variant="outline" disabled={offset === 0}
                    onClick={() => setOffset(Math.max(0, offset - runFilters.limit))}>
                    <ChevronLeft className="h-3 w-3" /> Anterior
                  </Button>
                  <Button size="sm" variant="outline"
                    disabled={offset + rowsAll.length >= total}
                    onClick={() => setOffset(offset + runFilters.limit)}>
                    Próxima <ChevronRight className="h-3 w-3" />
                  </Button>
                </div>
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

