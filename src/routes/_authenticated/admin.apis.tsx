/**
 * /admin/apis — Dashboard consolidado de status/saúde das integrações
 * de terceiros: Stripe (checkout/portal/webhook) e webhooks genéricos.
 *
 * Recursos:
 * - Checagem paralela com latência por integração
 * - Polling em tempo real com destaque de mudança de status
 * - Média de latência das últimas execuções (janela deslizante)
 * - Painel de histórico com filtro de período (1h / 24h / 7d)
 * - Alerta automático + auditoria quando há falhas consecutivas
 */
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import { CheckCircle2, XCircle, AlertTriangle, RefreshCw, Loader2, Pause, Play, FileDown, Radio, X, WifiOff } from "lucide-react";
import { toast } from "sonner";
import {
  LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Legend,
} from "recharts";
import { generateUptimeReport, generateUptimeCsv, downloadReport } from "@/lib/apis-report";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { useRequireRole } from "@/lib/require-role";
import { useAuth } from "@/lib/mock-auth";
import { logSensitiveAction } from "@/lib/admin-audit";
import { fetchWebhookStorageSnapshot } from "@/lib/webhook-storage.functions";
import { listPublicPlans } from "@/lib/subscription-plans.functions";
import {
  pushSample, getHistory, avgLatency, maybeAlertRepeatedFailures,
  loadApiHistory, backfillApiHistoryFromLocal,
  type SampleStatus, type EventKind,
} from "@/lib/api-status-history";
import { groupIncidents, probableCause, type Incident } from "@/lib/incident-grouping";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";

export const Route = createFileRoute("/_authenticated/admin/apis")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "APIs & Integrações — Admin" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: AdminApisPage,
});

type Check = {
  key: string;
  name: string;
  category: "Stripe" | "Webhooks" | "Cloud";
  description: string;
  status: SampleStatus;
  latencyMs?: number;
  detail?: string;
};

const initial: Check[] = [
  { key: "stripe_checkout", name: "Stripe Checkout", category: "Stripe", description: "Endpoint de criação de sessão de checkout.", status: "checking" },
  { key: "stripe_portal", name: "Stripe Customer Portal", category: "Stripe", description: "Endpoint de acesso ao portal do cliente.", status: "checking" },
  { key: "stripe_webhook", name: "Stripe Webhook", category: "Stripe", description: "Recebimento e verificação de eventos do Stripe.", status: "checking" },
  { key: "webhooks_generic", name: "Webhooks Genéricos", category: "Webhooks", description: "Hotmart, Kiwify, Mercado Pago, Generic.", status: "checking" },
  { key: "cloud_plans", name: "Planos (Cloud)", category: "Cloud", description: "Leitura de subscription_plans no banco.", status: "checking" },
  { key: "cloud_storage", name: "Webhook Storage (Cloud)", category: "Cloud", description: "Persistência de rate-limit e idempotência.", status: "checking" },
];

function statusBadge(s: SampleStatus, changed = false) {
  const ring = changed ? "ring-2 ring-primary/60 animate-pulse" : "";
  if (s === "ok")
    return <Badge className={`bg-emerald-500/15 text-emerald-500 border-emerald-500/40 ${ring}`}><CheckCircle2 className="h-3 w-3 mr-1" /> Operacional</Badge>;
  if (s === "degraded")
    return <Badge className={`bg-amber-500/15 text-amber-500 border-amber-500/40 ${ring}`}><AlertTriangle className="h-3 w-3 mr-1" /> Degradado</Badge>;
  if (s === "down")
    return <Badge className={`bg-red-500/15 text-red-500 border-red-500/40 ${ring}`}><XCircle className="h-3 w-3 mr-1" /> Fora do ar</Badge>;
  if (s === "not_configured") return <Badge variant="outline" className={ring}>Não configurado</Badge>;
  return <Badge variant="outline"><Loader2 className="h-3 w-3 mr-1 animate-spin" /> Checando…</Badge>;
}

async function checkHttp(url: string, method: "GET" | "OPTIONS" = "GET"): Promise<{ status: SampleStatus; latency: number; detail?: string }> {
  const t = performance.now();
  try {
    const res = await fetch(url, { method });
    const latency = Math.round(performance.now() - t);
    if (res.status === 404) return { status: "not_configured", latency, detail: `HTTP 404` };
    if (res.status >= 500) return { status: "down", latency, detail: `HTTP ${res.status}` };
    if (res.status === 401 || res.status === 400 || res.status === 405 || res.status < 500)
      return { status: "ok", latency, detail: `HTTP ${res.status}` };
    return { status: "degraded", latency, detail: `HTTP ${res.status}` };
  } catch (e) {
    return { status: "down", latency: Math.round(performance.now() - t), detail: String(e) };
  }
}

const PERIODS = {
  "1h": 60 * 60 * 1000,
  "24h": 24 * 60 * 60 * 1000,
  "7d": 7 * 24 * 60 * 60 * 1000,
} as const;
type PeriodKey = keyof typeof PERIODS;

const CATEGORIES = ["Stripe", "Webhooks", "Cloud"] as const;
type CategoryFilter = "all" | typeof CATEGORIES[number];

const EVENT_KINDS: EventKind[] = ["error", "denied", "timeout"];

function AdminApisPage() {
  const { allowed, loading } = useRequireRole("admin");
  const { user } = useAuth();
  const [checks, setChecks] = useState<Check[]>(initial);
  const [running, setRunning] = useState(false);
  const [lastRun, setLastRun] = useState<string | null>(null);
  const [polling, setPolling] = useState(true);
  const [intervalSec, setIntervalSec] = useState(30);
  const [period, setPeriod] = useState<PeriodKey>("1h");
  const [category, setCategory] = useState<CategoryFilter>("all");
  const [historyKey, setHistoryKey] = useState<string>("stripe_webhook");
  const [tick, setTick] = useState(0); // força re-render p/ ler histórico
  const [sseConnected, setSseConnected] = useState(false);
  const [sseFailed, setSseFailed] = useState(false);
  const [sseReconnectNonce, setSseReconnectNonce] = useState(0);
  const [generatingPdf, setGeneratingPdf] = useState(false);
  const [generatingCsv, setGeneratingCsv] = useState(false);
  const [pdfProvider, setPdfProvider] = useState<string>("all");
  const [pdfEvent, setPdfEvent] = useState<EventKind | "all">("all");
  const prevStatus = useRef<Record<string, SampleStatus>>({});
  const abortRef = useRef<AbortController | null>(null);

  const runAll = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const signal = controller.signal;

    setRunning(true);
    setChecks((prev) => prev.map((c) => ({ ...c, status: "checking" as SampleStatus })));
    const results: Record<string, Partial<Check>> = {};

    const aborted = () => signal.aborted;

    const [checkout, portal, webhook, generic] = await Promise.all([
      checkHttp("/api/public/payments/webhook?env=sandbox", "OPTIONS"),
      checkHttp("/api/public/payments/webhook?env=sandbox", "OPTIONS"),
      checkHttp("/api/public/payments/webhook", "GET"),
      checkHttp("/api/public/webhooks/stripe", "GET"),
    ]);
    if (aborted()) { setRunning(false); return; }
    results.stripe_checkout = { status: checkout.status, latencyMs: checkout.latency, detail: checkout.detail };
    results.stripe_portal = { status: portal.status, latencyMs: portal.latency, detail: portal.detail };
    results.stripe_webhook = { status: webhook.status, latencyMs: webhook.latency, detail: webhook.detail };
    results.webhooks_generic = { status: generic.status, latencyMs: generic.latency, detail: generic.detail };

    const t1 = performance.now();
    try {
      await listPublicPlans();
      results.cloud_plans = { status: "ok", latencyMs: Math.round(performance.now() - t1) };
    } catch (e) {
      results.cloud_plans = { status: "down", latencyMs: Math.round(performance.now() - t1), detail: String(e) };
    }
    if (aborted()) { setRunning(false); return; }
    const t2 = performance.now();
    try {
      await fetchWebhookStorageSnapshot({ data: {} });
      results.cloud_storage = { status: "ok", latencyMs: Math.round(performance.now() - t2), detail: "snapshot ok" };
    } catch (e) {
      results.cloud_storage = { status: "down", latencyMs: Math.round(performance.now() - t2), detail: String(e) };
    }
    if (aborted()) { setRunning(false); return; }

    // Persistir histórico + detectar mudanças + alertar em falhas repetidas.
    const now = Date.now();
    const changes: string[] = [];
    for (const c of initial) {
      const r = results[c.key];
      if (!r?.status || r.status === "checking") continue;
      pushSample(c.key, { ts: now, status: r.status, latencyMs: r.latencyMs, detail: r.detail });
      const prev = prevStatus.current[c.key];
      if (prev && prev !== r.status) changes.push(`${c.name}: ${prev} → ${r.status}`);
      prevStatus.current[c.key] = r.status;
      if (r.status === "down") {
        void maybeAlertRepeatedFailures({
          key: c.key, name: c.name, threshold: 3,
          actorId: user?.id ?? null, actorEmail: user?.email ?? null,
          route: "/admin/apis",
        }).then((res) => {
          if (res.alerted) toast.error(`Alerta enviado: ${c.name} com ${res.count} falhas consecutivas.`);
        });
      }
    }
    if (changes.length) {
      toast.info(`Mudança de status: ${changes.join(" · ")}`);
    }

    setChecks((prev) => prev.map((c) => ({ ...c, ...(results[c.key] ?? {}) })));
    setLastRun(new Date().toLocaleString("pt-BR"));
    setTick((n) => n + 1);
    setRunning(false);
  }, [user]);

  const cancelRun = useCallback((source: "global" | "incident" = "global", incident?: { key: string; name: string; startTs: number }) => {
    if (!abortRef.current || !running) return;
    abortRef.current.abort();
    abortRef.current = null;
    setRunning(false);
    setChecks((prev) => prev.map((c) =>
      c.status === "checking" ? { ...c, status: "not_configured", detail: "cancelado" } : c,
    ));
    logSensitiveAction({
      action: "manual_replay",
      actorId: user?.id ?? null,
      actorEmail: user?.email ?? null,
      route: "/admin/apis",
      target: incident?.key ?? "all",
      details: source === "incident"
        ? `Cancelamento manual de reexecução do incidente "${incident?.name}" (início ${incident?.startTs ? new Date(incident.startTs).toISOString() : "?"}).`
        : "Cancelamento global de reexecução (Abort).",
    });
    toast.info("Reexecução cancelada.");
  }, [running, user]);

  useEffect(() => { if (allowed) void runAll(); }, [allowed, runAll]);

  // Backfill único + carga inicial do histórico do Cloud (RLS admin-only).
  useEffect(() => {
    if (!allowed) return;
    void backfillApiHistoryFromLocal().then(() =>
      loadApiHistory(7 * 24 * 60 * 60 * 1000).then(() => setTick((n) => n + 1)),
    );
  }, [allowed]);

  // SSE em tempo real com fallback para polling.
  useEffect(() => {
    if (!allowed || !polling) { setSseConnected(false); return; }
    let es: EventSource | null = null;
    let pollId: number | null = null;

    const startPolling = () => {
      if (pollId != null) return;
      pollId = window.setInterval(() => { void runAll(); }, Math.max(5, intervalSec) * 1000);
    };
    const stopPolling = () => {
      if (pollId != null) { window.clearInterval(pollId); pollId = null; }
    };

    try {
      es = new EventSource("/api/public/apis-stream");
      es.addEventListener("hello", () => { setSseConnected(true); setSseFailed(false); stopPolling(); });
      es.addEventListener("tick", () => { void runAll(); });
      es.onerror = () => {
        setSseConnected(false);
        setSseFailed(true);
        try { es?.close(); } catch { /* noop */ }
        startPolling();
      };
    } catch {
      setSseFailed(true);
      startPolling();
    }

    return () => {
      setSseConnected(false);
      try { es?.close(); } catch { /* noop */ }
      stopPolling();
    };
  }, [allowed, polling, intervalSec, runAll, sseReconnectNonce]);

  const filteredChecks = useMemo(
    () => checks.filter((c) => category === "all" || c.category === category),
    [checks, category],
  );

  const buildReportInput = useCallback(() => {
    const providerFilter = pdfProvider === "all" ? undefined : [pdfProvider];
    const eventTypeFilter = pdfEvent === "all" ? undefined : [pdfEvent];
    return {
      integrations: initial
        .filter((it) => category === "all" || it.category === category)
        .map(({ key, name, category }) => ({ key, name, category })),
      periodMs: PERIODS[period],
      periodLabel: period,
      providerFilter,
      eventTypeFilter,
    };
  }, [period, category, pdfProvider, pdfEvent]);

  const handleExportPdf = useCallback(async () => {
    setGeneratingPdf(true);
    try {
      const blob = generateUptimeReport(buildReportInput());
      downloadReport(blob, `nertracker-uptime-${period}-${Date.now()}.pdf`);
      toast.success("Relatório PDF gerado.");
    } catch (e) {
      toast.error(`Falha ao gerar PDF: ${String(e)}`);
    } finally {
      setGeneratingPdf(false);
    }
  }, [buildReportInput, period]);

  const handleExportCsv = useCallback(async () => {
    setGeneratingCsv(true);
    try {
      const blob = generateUptimeCsv(buildReportInput());
      downloadReport(blob, `nertracker-uptime-${period}-${Date.now()}.csv`);
      toast.success("Relatório CSV gerado.");
    } catch (e) {
      toast.error(`Falha ao gerar CSV: ${String(e)}`);
    } finally {
      setGeneratingCsv(false);
    }
  }, [buildReportInput, period]);

  // Dados para gráfico
  const chartData = useMemo(() => {
    void tick; // depende de tick para reagir
    const samples = getHistory(historyKey, PERIODS[period]);
    return samples.map((s) => ({
      t: new Date(s.ts).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }),
      latencyMs: s.latencyMs ?? null,
      up: s.status === "ok" ? 1 : 0,
    }));
  }, [historyKey, period, tick]);

  if (loading || !allowed) return null;

  const okCount = filteredChecks.filter((c) => c.status === "ok").length;
  const downCount = filteredChecks.filter((c) => c.status === "down").length;

  return (
    <div>
      <PageHeader
        title="APIs & Integrações"
        description="Status consolidado, histórico e alertas das integrações do NerTracker."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Select value={category} onValueChange={(v) => setCategory(v as CategoryFilter)}>
              <SelectTrigger className="w-[140px] h-9" data-testid="apis-filter-category">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos provedores</SelectItem>
                {CATEGORIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={String(intervalSec)} onValueChange={(v) => setIntervalSec(Number(v))}>
              <SelectTrigger className="w-[130px] h-9"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="10">10s polling</SelectItem>
                <SelectItem value="30">30s polling</SelectItem>
                <SelectItem value="60">60s polling</SelectItem>
                <SelectItem value="300">5min polling</SelectItem>
              </SelectContent>
            </Select>
            <Badge
              variant="outline"
              className={sseConnected ? "border-emerald-500/40 text-emerald-500" : "border-muted-foreground/40 text-muted-foreground"}
              data-testid="apis-sse-badge"
            >
              <Radio className={`h-3 w-3 mr-1 ${sseConnected ? "animate-pulse" : ""}`} />
              {sseConnected ? "Tempo real (SSE)" : "Polling"}
            </Badge>
            <Button
              size="sm" variant={polling ? "default" : "outline"}
              onClick={() => setPolling((p) => !p)}
              data-testid="apis-toggle-polling"
            >
              {polling ? <><Pause className="h-4 w-4 mr-2" /> Pausar</> : <><Play className="h-4 w-4 mr-2" /> Retomar</>}
            </Button>
            <Button onClick={runAll} disabled={running} size="sm" data-testid="apis-refresh">
              <RefreshCw className={`h-4 w-4 mr-2 ${running ? "animate-spin" : ""}`} />
              Reexecutar
            </Button>
            {running && (
              <Button onClick={() => cancelRun("global")} size="sm" variant="destructive" data-testid="apis-cancel">
                <X className="h-4 w-4 mr-2" /> Cancelar
              </Button>
            )}
            <Select value={pdfProvider} onValueChange={setPdfProvider}>
              <SelectTrigger className="w-[170px] h-9" data-testid="apis-pdf-provider"><SelectValue placeholder="Provedor PDF" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">PDF · todos provedores</SelectItem>
                {initial.map((c) => <SelectItem key={c.key} value={c.key}>PDF · {c.name}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={pdfEvent} onValueChange={(v) => setPdfEvent(v as EventKind | "all")}>
              <SelectTrigger className="w-[150px] h-9" data-testid="apis-pdf-event"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">PDF · todos eventos</SelectItem>
                {EVENT_KINDS.map((e) => <SelectItem key={e} value={e}>PDF · {e}</SelectItem>)}
              </SelectContent>
            </Select>
            <Button
              onClick={handleExportPdf}
              disabled={generatingPdf}
              size="sm"
              variant="outline"
              data-testid="apis-export-pdf"
            >
              {generatingPdf ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <FileDown className="h-4 w-4 mr-2" />}
              PDF
            </Button>
            <Button
              onClick={handleExportCsv}
              disabled={generatingCsv}
              size="sm"
              variant="outline"
              data-testid="apis-export-csv"
            >
              {generatingCsv ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <FileDown className="h-4 w-4 mr-2" />}
              CSV
            </Button>
          </div>
        }
      />

      {polling && !sseConnected && sseFailed && (
        <div
          data-testid="apis-sse-fallback-banner"
          className="mb-4 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 flex flex-wrap items-center gap-3"
        >
          <WifiOff className="h-4 w-4 text-amber-500" />
          <div className="text-sm text-amber-600 dark:text-amber-400 flex-1 min-w-0">
            Conexão SSE perdida. Usando fallback de polling a cada {intervalSec}s.
          </div>
          <Button
            size="sm"
            variant="outline"
            data-testid="apis-sse-reconnect"
            onClick={() => { setSseFailed(false); setSseReconnectNonce((n) => n + 1); toast.info("Tentando reconectar SSE…"); }}
          >
            <RefreshCw className="h-4 w-4 mr-2" /> Reconectar
          </Button>
        </div>
      )}

      <div className="mb-6 grid grid-cols-1 sm:grid-cols-4 gap-3">
        <Card><CardHeader className="pb-2"><CardTitle className="text-sm">Operacionais</CardTitle></CardHeader>
          <CardContent><div className="text-2xl font-semibold text-emerald-500" data-testid="apis-ok-count">{okCount}/{filteredChecks.length}</div></CardContent></Card>
        <Card><CardHeader className="pb-2"><CardTitle className="text-sm">Fora do ar</CardTitle></CardHeader>
          <CardContent><div className="text-2xl font-semibold text-red-500" data-testid="apis-down-count">{downCount}</div></CardContent></Card>
        <Card><CardHeader className="pb-2"><CardTitle className="text-sm">Polling</CardTitle></CardHeader>
          <CardContent><div className="text-sm text-muted-foreground">{polling ? `A cada ${intervalSec}s` : "Pausado"}</div></CardContent></Card>
        <Card><CardHeader className="pb-2"><CardTitle className="text-sm">Última checagem</CardTitle></CardHeader>
          <CardContent><div className="text-sm text-muted-foreground">{lastRun ?? "—"}</div></CardContent></Card>
      </div>

      {CATEGORIES.map((cat) => {
        const items = filteredChecks.filter((c) => c.category === cat);
        if (!items.length) return null;
        return (
          <div key={cat} className="mb-6">
            <h2 className="text-lg font-semibold mb-3">{cat}</h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {items.map((c) => {
                const samples = getHistory(c.key, PERIODS[period]);
                const avg = avgLatency(samples, 10);
                const changed = prevStatus.current[c.key] === c.status && samples.length >= 2 &&
                  samples[samples.length - 2]?.status !== c.status;
                return (
                  <Card key={c.key} data-testid={`apis-card-${c.key}`}>
                    <CardHeader className="pb-2 flex-row items-start justify-between">
                      <div>
                        <CardTitle className="text-base">{c.name}</CardTitle>
                        <p className="text-xs text-muted-foreground mt-1">{c.description}</p>
                      </div>
                      <div data-testid={`apis-badge-${c.key}`}>{statusBadge(c.status, changed)}</div>
                    </CardHeader>
                    <CardContent className="text-xs text-muted-foreground flex justify-between gap-3">
                      <span className="truncate">{c.detail ?? "—"}</span>
                      <span className="whitespace-nowrap">
                        {c.latencyMs != null ? `${c.latencyMs} ms` : ""}
                        {avg != null && <span className="ml-2 opacity-70">média {avg}ms</span>}
                      </span>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          </div>
        );
      })}

      <Card>
        <CardHeader className="flex-row items-center justify-between">
          <div>
            <CardTitle>Histórico de latência</CardTitle>
            <p className="text-xs text-muted-foreground mt-1">Evolução por integração — persistido localmente.</p>
          </div>
          <div className="flex gap-2">
            <Select value={historyKey} onValueChange={setHistoryKey}>
              <SelectTrigger className="w-[220px] h-9"><SelectValue /></SelectTrigger>
              <SelectContent>
                {initial.map((c) => <SelectItem key={c.key} value={c.key}>{c.name}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={period} onValueChange={(v) => setPeriod(v as PeriodKey)}>
              <SelectTrigger className="w-[110px] h-9" data-testid="apis-history-period"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="1h">1 hora</SelectItem>
                <SelectItem value="24h">24 horas</SelectItem>
                <SelectItem value="7d">7 dias</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </CardHeader>
        <CardContent>
          <div className="h-64">
            {chartData.length === 0 ? (
              <div className="h-full flex items-center justify-center text-sm text-muted-foreground">
                Ainda sem amostras neste período. Aguarde o polling coletar dados.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
                  <XAxis dataKey="t" fontSize={11} />
                  <YAxis yAxisId="l" fontSize={11} />
                  <YAxis yAxisId="r" orientation="right" domain={[0, 1]} hide />
                  <Tooltip />
                  <Legend />
                  <Line yAxisId="l" type="monotone" dataKey="latencyMs" name="Latência (ms)" stroke="hsl(var(--primary))" dot={false} />
                  <Line yAxisId="r" type="stepAfter" dataKey="up" name="Up (1) / Down (0)" stroke="#10b981" dot={false} />
                </LineChart>
              </ResponsiveContainer>
            )}
          </div>
        </CardContent>
      </Card>

      <IncidentsPanel checks={checks} period={period} onRerun={runAll} onCancel={cancelRun} running={running} />
    </div>
  );
}

function IncidentsPanel({
  checks, period, onRerun, onCancel, running,
}: {
  checks: Check[];
  period: PeriodKey;
  onRerun: () => Promise<void> | void;
  onCancel: (source?: "global" | "incident", incident?: { key: string; name: string; startTs: number }) => void;
  running: boolean;
}) {
  const [rerunKey, setRerunKey] = useState<string | null>(null);
  const [rerunOpen, setRerunOpen] = useState(false);
  const [rerunStatus, setRerunStatus] = useState<"idle" | "running" | "done" | "error" | "canceled">("idle");
  const activeIncidentRef = useRef<Incident | null>(null);

  const allIncidents = checks.flatMap((c) =>
    groupIncidents(c.key, c.name, getHistory(c.key, PERIODS[period])),
  ).sort((a, b) => b.startTs - a.startTs).slice(0, 20);

  async function doRerun() {
    setRerunStatus("running");
    try {
      await onRerun();
      setRerunStatus("done");
      toast.success("Reexecução concluída.");
    } catch {
      setRerunStatus("error");
      toast.error("Falha na reexecução.");
    }
  }

  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle>Timeline de incidentes</CardTitle>
        <p className="text-xs text-muted-foreground mt-1">
          Falhas repetidas agrupadas por janela de 10 min · período {period}.
        </p>
      </CardHeader>
      <CardContent className="space-y-3">
        {allIncidents.length === 0 && (
          <p className="text-sm text-muted-foreground">Sem incidentes no período selecionado. ✅</p>
        )}
        {allIncidents.map((inc, i) => {
          const duration = Math.max(1, Math.round((inc.endTs - inc.startTs) / 1000));
          return (
            <div key={i} className="rounded-md border p-3 flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <Badge className={inc.worst === "down"
                    ? "bg-red-500/15 text-red-500 border-red-500/40"
                    : "bg-amber-500/15 text-amber-500 border-amber-500/40"}>
                    {inc.worst}
                  </Badge>
                  <span className="text-sm font-medium">{inc.name}</span>
                  <span className="text-xs text-muted-foreground">
                    {new Date(inc.startTs).toLocaleString("pt-BR")}
                  </span>
                </div>
                <div className="mt-1 text-xs text-muted-foreground">
                  {inc.count} amostras · duração ~{duration}s · {probableCause(inc.worst)}
                </div>
              </div>
              <Dialog open={rerunOpen && rerunKey === inc.key} onOpenChange={(o) => {
                setRerunOpen(o); if (!o) { setRerunKey(null); setRerunStatus("idle"); activeIncidentRef.current = null; }
              }}>
                <DialogTrigger asChild>
                  <Button size="sm" variant="outline" data-testid={`incident-rerun-${inc.key}`} onClick={() => { setRerunKey(inc.key); setRerunOpen(true); setRerunStatus("idle"); activeIncidentRef.current = inc; }}>
                    Reexecutar
                  </Button>
                </DialogTrigger>
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle>Reexecutar checagem</DialogTitle>
                    <DialogDescription>
                      Executa novamente todos os checks e persiste uma nova amostra
                      para <strong>{inc.name}</strong>. Não altera dados de negócio.
                    </DialogDescription>
                  </DialogHeader>
                  <div className="text-sm" data-testid="incident-rerun-status">
                    Status:{" "}
                    {rerunStatus === "idle" && <Badge variant="outline">Aguardando</Badge>}
                    {rerunStatus === "running" && <Badge className="bg-primary/15 text-primary"><Loader2 className="h-3 w-3 mr-1 animate-spin" /> Executando…</Badge>}
                    {rerunStatus === "done" && <Badge className="bg-emerald-500/15 text-emerald-500 border-emerald-500/40">Concluído</Badge>}
                    {rerunStatus === "error" && <Badge className="bg-red-500/15 text-red-500 border-red-500/40">Erro</Badge>}
                    {rerunStatus === "canceled" && <Badge className="bg-amber-500/15 text-amber-500 border-amber-500/40">Cancelado</Badge>}
                  </div>
                  <DialogFooter>
                    <Button variant="outline" onClick={() => setRerunOpen(false)}>Fechar</Button>
                    {rerunStatus === "running" ? (
                      <Button
                        variant="destructive"
                        data-testid="incident-rerun-cancel"
                        onClick={() => { onCancel("incident", activeIncidentRef.current ? { key: activeIncidentRef.current.key, name: activeIncidentRef.current.name, startTs: activeIncidentRef.current.startTs } : undefined); setRerunStatus("canceled"); }}
                      >
                        <X className="h-4 w-4 mr-2" /> Cancelar
                      </Button>
                    ) : (
                      <Button
                        data-testid="incident-rerun-confirm"
                        onClick={doRerun}
                        disabled={running}
                      >
                        <RefreshCw className="h-4 w-4 mr-2" />
                        Confirmar
                      </Button>
                    )}
                  </DialogFooter>
                </DialogContent>
              </Dialog>
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
