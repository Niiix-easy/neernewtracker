import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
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
import { RefreshCw } from "lucide-react";
import { useRequireRole } from "@/lib/require-role";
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
  component: NotificationQueueMetricsPage;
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

  if (loading) return <p className="p-6 text-sm text-muted-foreground">Carregando…</p>;
  if (!allowed) return null;

  const m = q.data;

  return (
    <div>
      <PageHeader
        title="Fila de notificações — métricas"
        description="Pendentes, erros, itens por faixa de tentativas e última execução do job automático."
      />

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
                      <TableCell className="font-mono text-xs">{c.correlationId}</TableCell>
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
    </div>
  );
}
