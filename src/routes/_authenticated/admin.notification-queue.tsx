import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { RefreshCw, Search, Play, Save, Download } from "lucide-react";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import {
  batchReprocessCorrelations,
  getCorrelationTrail,
  getQueueThresholds,
  updateQueueThresholds,
  type CorrelationTrail,
} from "@/lib/notification-admin.functions";
import { summarizeTrail, type BatchOutcome } from "@/lib/notification-thresholds";
import {
  ERROR_TYPES,
  TRAIL_SOURCES,
  type ErrorType,
  type TrailSource,
} from "@/lib/notification-trail-filters";
import { useRequireRole } from "@/lib/require-role";
import {
  POLLING_INTERVAL_MS,
  describeRealtimeStatus,
  mapRealtimeStatus,
  shouldPoll,
  type RealtimeStatus,
} from "@/lib/realtime-status";
import { getNotificationQueueMetrics } from "@/lib/notification-queue-metrics.functions";

export const Route = createFileRoute("/_authenticated/admin/notification-queue")({
  head: () => ({
    meta: [
      { title: "Métricas da fila de notificações — NerTracker" },
      {
        name: "description",
        content:
          "Painel admin com pendentes, erros, última execução do job e distribuição por faixa de tentativas da fila interna.",
      },
      { property: "og:title", content: "Métricas da fila de notificações — NerTracker" },
      {
        property: "og:description",
        content: "Monitoramento da fila interna de notificações por período e correlation_id.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: NotificationQueueMetricsPage,
});

function dt(v: string | null | undefined) {
  if (!v) return "—";
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleString("pt-BR");
}

function NotificationQueueMetricsPage() {
  const { allowed, loading } = useRequireRole("admin", { mode: "deny" });
  const fetchMetrics = useServerFn(getNotificationQueueMetrics);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [correlationId, setCorrelationId] = useState("");
  const [applied, setApplied] = useState({ from: "", to: "", correlationId: "" });
  const [trailId, setTrailId] = useState("");

  const q = useQuery({
    queryKey: ["notification-queue-metrics", applied],
    enabled: allowed,
    queryFn: () =>
      fetchMetrics({
        data: {
          from: applied.from || null,
          to: applied.to || null,
          correlationId: applied.correlationId || null,
        },
      }),
  });

  useEffect(() => {
    if (q.error) toast.error(q.error instanceof Error ? q.error.message : "Falha ao carregar.");
  }, [q.error]);

  // Tempo real: novas tentativas e mudanças de status atualizam o painel
  // sem recarregar a página. Se o canal falhar/cair, o painel reverte
  // automaticamente para polling e sinaliza o estado da conexão.
  const queryClient = useQueryClient();
  const [live, setLive] = useState(true);
  const [rtStatus, setRtStatus] = useState<RealtimeStatus>("connecting");
  const [lastEventAt, setLastEventAt] = useState<string | null>(null);

  useEffect(() => {
    if (!allowed || !live) {
      setRtStatus("paused");
      return;
    }
    setRtStatus("connecting");
    let channel: unknown = null;
    let cancelled = false;
    let fallbackTimer: ReturnType<typeof setTimeout> | null = null;

    const bump = (trail = false) => {
      setLastEventAt(new Date().toISOString());
      queryClient.invalidateQueries({ queryKey: ["notification-queue-metrics"] });
      if (trail) queryClient.invalidateQueries({ queryKey: ["correlation-trail"] });
    };

    (async () => {
      const { supabase } = await import("@/integrations/supabase/client");
      const ch = supabase
        .channel("notification-queue-live")
        .on("postgres_changes", { event: "*", schema: "public", table: "app_notification_queue" }, () =>
          bump(false),
        )
        .on("postgres_changes", { event: "*", schema: "public", table: "notification_attempt_log" }, () =>
          bump(true),
        )
        .subscribe((status: string) => {
          setRtStatus(mapRealtimeStatus(status));
        });
      // Se não confirmar a inscrição em 8s, assume degradação e usa polling.
      fallbackTimer = setTimeout(
        () => setRtStatus((prev) => (prev === "connected" ? prev : "polling")),
        8000,
      );
      if (cancelled) supabase.removeChannel(ch as never);
      else channel = ch;
    })();

    return () => {
      cancelled = true;
      if (fallbackTimer) clearTimeout(fallbackTimer);
      if (channel) {
        void import("@/integrations/supabase/client").then(({ supabase }) =>
          supabase.removeChannel(channel as never),
        );
      }
    };
  }, [allowed, live, queryClient]);

  // Polling de contingência enquanto o realtime não estiver conectado.
  useEffect(() => {
    if (!allowed || !live || !shouldPoll(rtStatus)) return;
    const id = setInterval(() => {
      queryClient.invalidateQueries({ queryKey: ["notification-queue-metrics"] });
      queryClient.invalidateQueries({ queryKey: ["correlation-trail"] });
    }, POLLING_INTERVAL_MS);
    return () => clearInterval(id);
  }, [allowed, live, rtStatus, queryClient]);

  if (loading) return <p className="p-6 text-sm text-muted-foreground">Carregando…</p>;
  if (!allowed) return null;

  const m = q.data;

  return (
    <div>
      <PageHeader
        title="Fila de notificações — métricas"
        description="Pendentes, erros, itens por faixa de tentativas e última execução do job automático."
      />

      <div className="mb-3 flex flex-wrap items-center gap-2" data-testid="realtime-indicator">
        <Badge variant={rtStatus === "connected" ? "default" : rtStatus === "error" ? "destructive" : "secondary"}>
          <span
            className={`mr-2 inline-block h-2 w-2 rounded-full ${
              rtStatus === "connected"
                ? "bg-emerald-400"
                : rtStatus === "error"
                  ? "bg-destructive-foreground"
                  : "bg-amber-400"
            }`}
            aria-hidden
          />
          {describeRealtimeStatus(rtStatus)}
        </Badge>
        {lastEventAt && (
          <span className="text-xs text-muted-foreground">Último evento: {dt(lastEventAt)}</span>
        )}
        <Switch id="live" checked={live} onCheckedChange={setLive} />
        <Label htmlFor="live" className="text-xs">
          Atualização em tempo real {live ? "(ativa)" : "(pausada)"}
        </Label>
      </div>

      <Card className="mb-4">
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Filtros</CardTitle>
          <CardDescription>Período de criação dos itens e busca por correlation_id.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-end gap-3">
          <div>
            <Label htmlFor="from" className="text-xs">De</Label>
            <Input id="from" type="datetime-local" value={from} onChange={(e) => setFrom(e.target.value)} className="h-9" />
          </div>
          <div>
            <Label htmlFor="to" className="text-xs">Até</Label>
            <Input id="to" type="datetime-local" value={to} onChange={(e) => setTo(e.target.value)} className="h-9" />
          </div>
          <div>
            <Label htmlFor="corr" className="text-xs">Correlation ID</Label>
            <Input
              id="corr"
              value={correlationId}
              onChange={(e) => setCorrelationId(e.target.value)}
              placeholder="contém…"
              className="h-9 w-[260px]"
            />
          </div>
          <Button size="sm" onClick={() => setApplied({ from, to, correlationId })}>
            Aplicar
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setFrom("");
              setTo("");
              setCorrelationId("");
              setApplied({ from: "", to: "", correlationId: "" });
            }}
          >
            Limpar
          </Button>
          <Button size="sm" variant="outline" onClick={() => q.refetch()} disabled={q.isFetching}>
            <RefreshCw className={`mr-2 h-4 w-4 ${q.isFetching ? "animate-spin" : ""}`} />
            Atualizar
          </Button>
        </CardContent>
      </Card>

      <div className="mb-4 grid gap-4 md:grid-cols-5">
        {[
          { label: "Total", value: m?.total ?? 0 },
          { label: "Pendentes", value: m?.pending ?? 0 },
          { label: "Vencidos (due)", value: m?.due ?? 0 },
          { label: "Processados", value: m?.delivered ?? 0 },
          { label: "Erro", value: m?.failed ?? 0 },
        ].map((c) => (
          <Card key={c.label}>
            <CardHeader className="pb-2">
              <CardDescription>{c.label}</CardDescription>
              <CardTitle className="text-3xl">{c.value}</CardTitle>
            </CardHeader>
          </Card>
        ))}
      </div>

      <div className="mb-4 grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Itens por faixa de tentativas</CardTitle>
          </CardHeader>
          <CardContent>
            {(m?.attemptBuckets.length ?? 0) === 0 ? (
              <p className="text-sm text-muted-foreground">Sem dados no período.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Faixa</TableHead>
                    <TableHead className="text-right">Itens</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {m!.attemptBuckets.map((b) => (
                    <TableRow key={b.label}>
                      <TableCell className="text-xs">{b.label}</TableCell>
                      <TableCell className="text-right text-xs">{b.count}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Última execução do job</CardTitle>
            <CardDescription>Rotina automática de reprocessamento (a cada 10 min).</CardDescription>
          </CardHeader>
          <CardContent className="space-y-1 text-sm">
            {!m?.lastRun ? (
              <p className="text-muted-foreground">Nenhuma execução registrada ainda.</p>
            ) : (
              <>
                <p>Início: {dt(m.lastRun.startedAt)}</p>
                <p>Fim: {dt(m.lastRun.finishedAt)}</p>
                <p>
                  Reenfileirados: {m.lastRun.requeued} · Esgotados: {m.lastRun.exhausted} ·
                  Notificações criadas: {m.lastRun.notified}
                </p>
                {m.lastRun.error ? (
                  <p className="text-destructive">Erro: {m.lastRun.error}</p>
                ) : (
                  <Badge variant="default">Sem erros</Badge>
                )}
                {m.lastRun.correlations.length > 0 && (
                  <p className="break-all font-mono text-xs text-muted-foreground">
                    {m.lastRun.correlations.slice(0, 8).join(", ")}
                  </p>
                )}
              </>
            )}
          </CardContent>
        </Card>
      </div>

      <Card className="mb-4">
        <CardHeader>
          <CardTitle className="text-base">Correlation IDs com mais falhas</CardTitle>
        </CardHeader>
        <CardContent>
          {(m?.topCorrelations.length ?? 0) === 0 ? (
            <p className="text-sm text-muted-foreground">Sem dados no período.</p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Correlation ID</TableHead>
                    <TableHead className="text-right">Total</TableHead>
                    <TableHead className="text-right">Pendentes</TableHead>
                    <TableHead className="text-right">Erro</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {m!.topCorrelations.map((c) => (
                    <TableRow key={c.correlationId}>
                      <TableCell className="font-mono text-xs">
                        <button
                          type="button"
                          className="underline underline-offset-2 hover:text-primary"
                          onClick={() => setTrailId(c.correlationId)}
                        >
                          {c.correlationId}
                        </button>
                      </TableCell>
                      <TableCell className="text-right text-xs">{c.total}</TableCell>
                      <TableCell className="text-right text-xs">{c.pending}</TableCell>
                      <TableCell className="text-right text-xs">{c.failed}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Execuções recentes</CardTitle>
        </CardHeader>
        <CardContent>
          {(m?.recentRuns.length ?? 0) === 0 ? (
            <p className="text-sm text-muted-foreground">Nenhuma execução no período.</p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Início</TableHead>
                    <TableHead>Fim</TableHead>
                    <TableHead className="text-right">Reenfileirados</TableHead>
                    <TableHead className="text-right">Esgotados</TableHead>
                    <TableHead className="text-right">Notificados</TableHead>
                    <TableHead>Erro</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {m!.recentRuns.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell className="text-xs">{dt(r.startedAt)}</TableCell>
                      <TableCell className="text-xs">{dt(r.finishedAt)}</TableCell>
                      <TableCell className="text-right text-xs">{r.requeued}</TableCell>
                      <TableCell className="text-right text-xs">{r.exhausted}</TableCell>
                      <TableCell className="text-right text-xs">{r.notified}</TableCell>
                      <TableCell className="max-w-[240px] truncate text-xs text-destructive">
                        {r.error ?? "—"}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
      <TrailSection correlationId={trailId} onChange={setTrailId} />
      <BatchReprocessSection onDone={() => q.refetch()} />
      <ThresholdsSection />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Trilha de execução por correlation_id                               */
/* ------------------------------------------------------------------ */

function TrailSection({
  correlationId,
  onChange,
}: {
  correlationId: string;
  onChange: (v: string) => void;
}) {
  const fetchTrail = useServerFn(getCorrelationTrail);
  const [input, setInput] = useState(correlationId);
  useEffect(() => setInput(correlationId), [correlationId]);

  // Filtros avançados da trilha
  const [tFrom, setTFrom] = useState("");
  const [tTo, setTTo] = useState("");
  const [sources, setSources] = useState<TrailSource[]>([]);
  const [errorTypes, setErrorTypes] = useState<ErrorType[]>([]);
  const [search, setSearch] = useState("");
  const [includeArchive, setIncludeArchive] = useState(false);
  const [pages, setPages] = useState<CorrelationTrail[]>([]);
  const [cursor, setCursor] = useState<{ createdAt: string; id: string } | null>(null);

  // Paginação server-side do export (baixa apenas um intervalo, sem truncar).
  const [expOffset, setExpOffset] = useState(0);
  const [expLimit, setExpLimit] = useState(1000);
  const [exporting, setExporting] = useState<"json" | "csv" | null>(null);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [exportNotice, setExportNotice] = useState<{
    tone: "success" | "warning" | "error";
    title: string;
    detail: string;
  } | null>(null);


  const filters = { tFrom, tTo, sources, errorTypes, search, includeArchive };
  // Nova combinação de filtros reinicia a paginação keyset.
  useEffect(() => {
    setPages([]);
    setCursor(null);
  }, [correlationId, tFrom, tTo, sources, errorTypes, search, includeArchive]);

  const trail = useQuery<CorrelationTrail>({
    queryKey: ["correlation-trail", correlationId, filters, cursor],
    enabled: correlationId.trim().length > 0,
    queryFn: () =>
      fetchTrail({
        data: {
          correlationId: correlationId.trim(),
          from: tFrom || null,
          to: tTo || null,
          sources: sources.length ? sources : null,
          errorTypes: errorTypes.length ? errorTypes : null,
          search: search.trim() || null,
          limit: 100,
          cursor,
          includeArchive,
        },
      }),
  });

  useEffect(() => {
    if (!trail.data) return;
    setPages((prev) => {
      if (prev.some((p) => p.attempts[0]?.id === trail.data!.attempts[0]?.id && prev.length > 0 && !cursor))
        return prev;
      return cursor ? [...prev, trail.data!] : [trail.data!];
    });
  }, [trail.data, cursor]);

  const attempts = pages.flatMap((p) => p.attempts);
  const summary = attempts.length ? summarizeTrail(attempts) : null;
  const head = trail.data;

  function toggle<T>(list: T[], value: T, set: (v: T[]) => void) {
    set(list.includes(value) ? list.filter((v) => v !== value) : [...list, value]);
  }

  async function runExport(format: "json" | "csv") {
    const { supabase } = await import("@/integrations/supabase/client");
    const { data: sess } = await supabase.auth.getSession();
    const token = sess.session?.access_token;
    if (!token) {
      toast.error("Sessão expirada. Entre novamente.");
      return;
    }
    const params = new URLSearchParams({
      format,
      includeArchive: includeArchive ? "1" : "0",
      offset: String(Math.max(0, Number(expOffset) || 0)),
      limit: String(Math.max(1, Number(expLimit) || 1000)),
    });
    if (tFrom) params.set("from", new Date(`${tFrom}:00`).toISOString());
    if (tTo) params.set("to", new Date(`${tTo}:00`).toISOString());
    if (sources.length) params.set("sources", sources.join(","));
    if (errorTypes.length) params.set("errorTypes", errorTypes.join(","));
    if (search.trim()) params.set("search", search.trim());

    setExporting(format);
    try {
      const res = await fetch(
        `/api/admin/notification-trail/${encodeURIComponent(correlationId.trim())}?${params}`,
        { headers: { authorization: `Bearer ${token}` } },
      );

      if (res.status === 429) {
        const info = (await res.json().catch(() => ({}))) as Record<string, unknown>;
        const secs = Number(info.retryAfterSeconds ?? res.headers.get("retry-after") ?? 0);
        const scope = res.headers.get("x-export-rate-scope") === "correlation_id"
          ? "para este correlation_id"
          : "para o seu usuário";
        setExportNotice({
          tone: "error",
          title: `Exportação bloqueada por rate limit ${scope}`,
          detail:
            `Motivo: limite de ${info.limit ?? "?"} downloads a cada ` +
            `${Math.round(Number(info.windowSeconds ?? 300) / 60)} min. ` +
            `Tente novamente em ${secs}s (${new Date(Date.now() + secs * 1000).toLocaleTimeString("pt-BR")}).`,
        });
        toast.error(`Rate limit — tente novamente em ${secs}s.`);
        return;
      }
      if (!res.ok) {
        setExportNotice({
          tone: "error",
          title: `Falha na exportação (HTTP ${res.status})`,
          detail: "Verifique o correlation_id e os filtros aplicados.",
        });
        toast.error(`Falha na exportação (${res.status}).`);
        return;
      }

      const truncated = res.headers.get("x-export-truncated") === "1";
      const rows = Number(res.headers.get("x-export-rows") ?? 0);
      const total = Number(res.headers.get("x-export-total") ?? 0);
      const nextOffsetHeader = res.headers.get("x-export-next-offset") ?? "";
      const nextOffset = nextOffsetHeader ? Number(nextOffsetHeader) : null;
      setNextOffset(nextOffset);

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `trilha-${correlationId.trim()}-${expOffset}-${expLimit}.${format}`;
      a.click();
      URL.revokeObjectURL(url);

      setExportNotice({
        tone: truncated ? "warning" : "success",
        title: truncated
          ? "Export gerado, porém truncado pelo limite de tamanho"
          : `Export ${format.toUpperCase()} concluído`,
        detail:
          `${rows} linha(s) de ${total} no total · intervalo ${Number(expOffset) + 1}–${Number(expOffset) + Number(expLimit)}` +
          (truncated
            ? " · Motivo: payload acima do teto de bytes. Reduza o intervalo (limit) ou refine os filtros."
            : nextOffset !== null
              ? ` · Ainda restam registros: use offset ${nextOffset} para baixar o próximo intervalo.`
              : " · Todos os registros do filtro foram baixados."),
      });
      if (truncated) toast.warning("Export truncado — reduza o intervalo.");
      else toast.success(`Trilha exportada em ${format.toUpperCase()}.`);
    } catch (e) {
      setExportNotice({
        tone: "error",
        title: "Erro de rede na exportação",
        detail: e instanceof Error ? e.message : "Tente novamente.",
      });
    } finally {
      setExporting(null);
    }
  }


  return (
    <Card className="mt-4">
      <CardHeader>
        <CardTitle className="text-base">Trilha de execução por correlation_id</CardTitle>
        <CardDescription>
          Timestamps de cada tentativa, backoff aplicado e mensagem de erro completa.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-end gap-2">
          <Input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="correlation_id exato"
            className="h-9 w-[320px] font-mono text-xs"
          />
          <Button size="sm" onClick={() => onChange(input.trim())}>
            <Search className="mr-2 h-4 w-4" /> Carregar trilha
          </Button>
          {correlationId && (
            <>
              <Button size="sm" variant="outline" onClick={() => trail.refetch()} disabled={trail.isFetching}>
                <RefreshCw className={`mr-2 h-4 w-4 ${trail.isFetching ? "animate-spin" : ""}`} />
                Atualizar
              </Button>
            </>
          )}
        </div>

        {correlationId && (
          <div className="flex flex-wrap items-end gap-2 rounded-md border p-3">
            <div>
              <Label className="text-xs">Início (offset)</Label>
              <Input
                type="number"
                min={0}
                value={expOffset}
                onChange={(e) => setExpOffset(Math.max(0, Number(e.target.value) || 0))}
                className="h-9 w-28"
              />
            </div>
            <div>
              <Label className="text-xs">Tentativas por arquivo</Label>
              <Input
                type="number"
                min={1}
                max={5000}
                value={expLimit}
                onChange={(e) => setExpLimit(Math.max(1, Number(e.target.value) || 1))}
                className="h-9 w-36"
              />
            </div>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void runExport("json")}
              disabled={exporting !== null}
            >
              <Download className="mr-2 h-4 w-4" />
              {exporting === "json" ? "Exportando…" : "Exportar JSON"}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void runExport("csv")}
              disabled={exporting !== null}
            >
              <Download className="mr-2 h-4 w-4" />
              {exporting === "csv" ? "Exportando…" : "Exportar CSV (Excel)"}
            </Button>
            {nextOffset !== null && (
              <Button size="sm" variant="ghost" onClick={() => setExpOffset(nextOffset)}>
                Próximo intervalo (offset {nextOffset})
              </Button>
            )}
            <p className="w-full text-xs text-muted-foreground">
              O export usa exatamente os filtros avançados abaixo e baixa apenas o intervalo
              escolhido — sem truncar o restante.
            </p>
          </div>
        )}

        {exportNotice && (
          <div
            role="status"
            aria-live="polite"
            data-testid="export-notice"
            className={`rounded-md border p-3 text-sm ${
              exportNotice.tone === "error"
                ? "border-destructive/50 text-destructive"
                : exportNotice.tone === "warning"
                  ? "border-amber-500/50 text-amber-600 dark:text-amber-400"
                  : "border-emerald-500/50 text-emerald-600 dark:text-emerald-400"
            }`}
          >
            <p className="font-medium">{exportNotice.title}</p>
            <p className="text-muted-foreground">{exportNotice.detail}</p>
          </div>
        )}


        <div className="grid gap-3 rounded-md border p-3 md:grid-cols-2">
          <div className="flex flex-wrap items-end gap-2">
            <div>
              <Label className="text-xs">De</Label>
              <Input type="datetime-local" value={tFrom} onChange={(e) => setTFrom(e.target.value)} className="h-9" />
            </div>
            <div>
              <Label className="text-xs">Até</Label>
              <Input type="datetime-local" value={tTo} onChange={(e) => setTTo(e.target.value)} className="h-9" />
            </div>
            <div>
              <Label className="text-xs">Busca no erro</Label>
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="texto do erro / kind"
                className="h-9 w-[220px]"
              />
            </div>
          </div>
          <div className="space-y-2">
            <div>
              <Label className="text-xs">Origem</Label>
              <div className="mt-1 flex flex-wrap gap-1">
                {TRAIL_SOURCES.map((s) => (
                  <Badge
                    key={s}
                    role="button"
                    tabIndex={0}
                    onClick={() => toggle(sources, s, setSources)}
                    onKeyDown={(e) => e.key === "Enter" && toggle(sources, s, setSources)}
                    variant={sources.includes(s) ? "default" : "outline"}
                    className="cursor-pointer"
                  >
                    {s}
                  </Badge>
                ))}
              </div>
            </div>
            <div>
              <Label className="text-xs">Tipo de erro</Label>
              <div className="mt-1 flex flex-wrap gap-1">
                {ERROR_TYPES.map((t) => (
                  <Badge
                    key={t}
                    role="button"
                    tabIndex={0}
                    onClick={() => toggle(errorTypes, t, setErrorTypes)}
                    onKeyDown={(e) => e.key === "Enter" && toggle(errorTypes, t, setErrorTypes)}
                    variant={errorTypes.includes(t) ? "default" : "outline"}
                    className="cursor-pointer"
                  >
                    {t}
                    {head?.errorTypeCounts?.[t] ? ` (${head.errorTypeCounts[t]})` : ""}
                  </Badge>
                ))}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Switch id="arch" checked={includeArchive} onCheckedChange={setIncludeArchive} />
              <Label htmlFor="arch" className="text-xs">
                Consultar registros arquivados (retenção)
              </Label>
            </div>
          </div>
        </div>

        {trail.error && (
          <p className="text-sm text-destructive">
            {trail.error instanceof Error ? trail.error.message : "Falha ao carregar trilha."}
          </p>
        )}

        {head && (
          <>
            <div className="grid gap-2 text-sm md:grid-cols-4">
              <div>Itens: <strong>{head.items.length}</strong></div>
              <div>Tentativas: <strong>{summary?.attempts ?? 0}</strong></div>
              <div>Falhas: <strong>{summary?.failures ?? 0}</strong></div>
              <div>
                Backoff total:{" "}
                <strong>{Math.round((summary?.totalBackoffMs ?? 0) / 1000)}s</strong>
              </div>
            </div>

            <div className="rounded-md border p-3 text-sm">
              <p className="mb-1 font-medium">Idempotência</p>
              <p className="text-muted-foreground">{head.idempotency.reason}</p>
              <p className="text-xs text-muted-foreground">
                Chave: {head.idempotency.idempotencyKey ?? "—"} · Tentativas na janela:{" "}
                {head.idempotency.attemptsInWindow} · Última execução:{" "}
                {dt(head.idempotency.lastRunAt)}
              </p>
              <Badge
                className="mt-2"
                variant={head.idempotency.canRetryNow ? "default" : "secondary"}
              >
                {head.idempotency.canRetryNow
                  ? "Novo retry liberado"
                  : "Retry bloqueado (rate limit)"}
              </Badge>
            </div>

            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Quando</TableHead>
                    <TableHead>Tentativa</TableHead>
                    <TableHead>Resultado</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Backoff</TableHead>
                    <TableHead>Próxima</TableHead>
                    <TableHead>Origem</TableHead>
                    <TableHead>Erro</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {attempts.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={8} className="text-xs text-muted-foreground">
                        Nenhuma tentativa registrada para estes filtros.
                      </TableCell>
                    </TableRow>
                  ) : (
                    attempts.map((a) => (
                      <TableRow key={a.id}>
                        <TableCell className="text-xs">{dt(a.createdAt)}</TableCell>
                        <TableCell className="text-xs">#{a.attemptNo}</TableCell>
                        <TableCell className="text-xs">{a.outcome}</TableCell>
                        <TableCell className="text-xs">{a.statusAfter}</TableCell>
                        <TableCell className="text-xs">
                          {a.backoffMs == null ? "—" : `${Math.round(a.backoffMs / 1000)}s`}
                        </TableCell>
                        <TableCell className="text-xs">{dt(a.nextAttemptAt)}</TableCell>
                        <TableCell className="text-xs">{a.source}</TableCell>
                        <TableCell className="max-w-[380px] whitespace-pre-wrap break-words text-xs text-destructive">
                          {a.error ?? "—"}
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>

            {head.nextCursor && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setCursor(head.nextCursor)}
                disabled={trail.isFetching}
              >
                Carregar mais tentativas
              </Button>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}


/* ------------------------------------------------------------------ */
/* Reprocessamento em lote                                             */
/* ------------------------------------------------------------------ */

function BatchReprocessSection({ onDone }: { onDone: () => void }) {
  const run = useServerFn(batchReprocessCorrelations);
  const [raw, setRaw] = useState("");
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<BatchOutcome[]>([]);

  const ids = raw
    .split(/[\s,;]+/)
    .map((v) => v.trim())
    .filter(Boolean);

  async function execute() {
    if (ids.length === 0) return;
    setBusy(true);
    try {
      const key = `batch-${Math.floor(Date.now() / 60_000)}`;
      const res = await run({ data: { correlationIds: ids.slice(0, 50), idempotencyKey: key } });
      setResults(res.results);
      toast.success(
        `${res.totals.correlations} correlação(ões) · ${res.totals.requeued} reenfileirado(s) · ` +
          `${res.totals.rateLimited} bloqueado(s) por rate limit`,
      );
      onDone();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha no reprocessamento em lote.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="mt-4">
      <CardHeader>
        <CardTitle className="text-base">Reprocessar em lote</CardTitle>
        <CardDescription>
          Cole vários correlation_ids (um por linha, vírgula ou espaço). Máximo de 50 por execução.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <Textarea
          value={raw}
          onChange={(e) => setRaw(e.target.value)}
          rows={4}
          placeholder="corr-1&#10;corr-2"
          className="font-mono text-xs"
        />
        <div className="flex items-center gap-2">
          <Button size="sm" onClick={() => void execute()} disabled={busy || ids.length === 0}>
            <Play className="mr-2 h-4 w-4" /> Reprocessar {ids.length || ""}
          </Button>
          <span className="text-xs text-muted-foreground">
            {ids.length > 50 ? "Apenas os 50 primeiros serão processados." : ""}
          </span>
        </div>

        {results.length > 0 && (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Correlation ID</TableHead>
                  <TableHead className="text-right">Reenfileirados</TableHead>
                  <TableHead className="text-right">Esgotados</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                  <TableHead>Situação</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {results.map((r) => (
                  <TableRow key={r.correlationId}>
                    <TableCell className="font-mono text-xs">{r.correlationId}</TableCell>
                    <TableCell className="text-right text-xs">{r.requeued}</TableCell>
                    <TableCell className="text-right text-xs">{r.exhausted}</TableCell>
                    <TableCell className="text-right text-xs">{r.total}</TableCell>
                    <TableCell className="text-xs">
                      <Badge
                        variant={
                          r.rateLimited ? "destructive" : r.replayed ? "secondary" : "default"
                        }
                      >
                        {r.rateLimited ? "rate limit" : r.replayed ? "replay" : "ok"}
                      </Badge>{" "}
                      {r.message}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/* ------------------------------------------------------------------ */
/* Limites (thresholds) e alertas internos                             */
/* ------------------------------------------------------------------ */

function ThresholdsSection() {
  const load = useServerFn(getQueueThresholds);
  const save = useServerFn(updateQueueThresholds);
  const q = useQuery({ queryKey: ["queue-thresholds"], queryFn: () => load({ data: {} as never }) });
  const [form, setForm] = useState<{
    pendingThreshold: number;
    failedThreshold: number;
    cooldownMinutes: number;
    enabled: boolean;
    errorTypeThreshold: number;
    errorWindowMinutes: number;
  } | null>(null);

  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (q.data && !form) setForm({ ...q.data.thresholds });
  }, [q.data, form]);

  async function submit() {
    if (!form) return;
    setBusy(true);
    try {
      await save({ data: form });
      toast.success("Limites atualizados.");
      await q.refetch();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao salvar limites.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="mt-4">
      <CardHeader>
        <CardTitle className="text-base">Alertas por limite da fila</CardTitle>
        <CardDescription>
          Quando pendentes ou erros ultrapassam o limite, uma notificação interna é criada para os
          admins com link direto para os filtros deste painel.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {form && (
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <Label className="text-xs">Limite de pendentes</Label>
              <Input
                type="number"
                className="h-9 w-32"
                value={form.pendingThreshold}
                onChange={(e) => setForm({ ...form, pendingThreshold: Number(e.target.value) })}
              />
            </div>
            <div>
              <Label className="text-xs">Limite de erros</Label>
              <Input
                type="number"
                className="h-9 w-32"
                value={form.failedThreshold}
                onChange={(e) => setForm({ ...form, failedThreshold: Number(e.target.value) })}
              />
            </div>
            <div>
              <Label className="text-xs">Cooldown (min)</Label>
              <Input
                type="number"
                className="h-9 w-32"
                value={form.cooldownMinutes}
                onChange={(e) => setForm({ ...form, cooldownMinutes: Number(e.target.value) })}
              />
            </div>
            <div>
              <Label className="text-xs">Falhas por tipo de erro</Label>
              <Input
                type="number"
                className="h-9 w-36"
                value={form.errorTypeThreshold}
                onChange={(e) => setForm({ ...form, errorTypeThreshold: Number(e.target.value) })}
              />
            </div>
            <div>
              <Label className="text-xs">Janela do tipo de erro (min)</Label>
              <Input
                type="number"
                className="h-9 w-40"
                value={form.errorWindowMinutes}
                onChange={(e) => setForm({ ...form, errorWindowMinutes: Number(e.target.value) })}
              />
            </div>

            <div className="flex items-center gap-2 pb-2">
              <Switch
                checked={form.enabled}
                onCheckedChange={(v) => setForm({ ...form, enabled: v })}
                id="thr-enabled"
              />
              <Label htmlFor="thr-enabled" className="text-xs">Ativo</Label>
            </div>
            <Button size="sm" onClick={() => void submit()} disabled={busy}>
              <Save className="mr-2 h-4 w-4" /> Salvar
            </Button>
          </div>
        )}

        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Quando</TableHead>
                <TableHead>Métrica</TableHead>
                <TableHead>Tipo de erro</TableHead>
                <TableHead>Correlação</TableHead>
                <TableHead className="text-right">Observado</TableHead>
                <TableHead className="text-right">Limite</TableHead>
                <TableHead className="text-right">Admins notificados</TableHead>
                <TableHead>Link</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(q.data?.alerts.length ?? 0) === 0 ? (
                <TableRow>
                  <TableCell colSpan={8} className="text-xs text-muted-foreground">
                    Nenhum alerta disparado.
                  </TableCell>
                </TableRow>
              ) : (
                q.data!.alerts.map((a) => (
                  <TableRow key={a.id}>
                    <TableCell className="text-xs">{dt(a.createdAt)}</TableCell>
                    <TableCell className="text-xs">{a.metric}</TableCell>
                    <TableCell className="text-xs">{a.errorType ?? "—"}</TableCell>
                    <TableCell className="max-w-[220px] truncate font-mono text-xs">
                      {a.targetCorrelationId ?? a.correlationId}
                    </TableCell>
                    <TableCell className="text-right text-xs">{a.observed}</TableCell>
                    <TableCell className="text-right text-xs">{a.threshold}</TableCell>
                    <TableCell className="text-right text-xs">{a.recipients}</TableCell>
                    <TableCell className="text-xs">
                      <a className="underline underline-offset-2" href={a.deepLink ?? "#"}>
                        abrir filtros
                      </a>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>

        </div>
      </CardContent>
    </Card>
  );
}
