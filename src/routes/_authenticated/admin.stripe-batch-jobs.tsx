/**
 * Histórico completo de jobs de reprocessamento em lote de Stripe deliveries.
 * Complementa `/admin/stripe-deliveries` (que só mostra os últimos 24h do
 * próprio admin em execução). Aqui todos os jobs são visíveis, com filtros
 * de data/status e link pra abrir o `stripe-deliveries` filtrado por
 * correlation_id de cada resultado.
 */
import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Loader2, Search, History, Eye, ChevronLeft, ChevronRight } from "lucide-react";
import { useRequireRole } from "@/lib/require-role";
import { listBatchReprocessJobsHistory } from "@/lib/monitor-admin.functions";

export const Route = createFileRoute("/_authenticated/admin/stripe-batch-jobs")({
  head: () => ({ meta: [{ title: "Batch jobs — Stripe reprocess" }, { name: "robots", content: "noindex" }] }),
  component: BatchJobsPage,
});

type Filters = {
  status: "all" | "running" | "done" | "canceled";
  rangePreset: "7d" | "30d" | "90d" | "all";
  limit: number;
  offset: number;
};

function BatchJobsPage() {
  useRequireRole("admin");
  const [f, setF] = useState<Filters>({ status: "all", rangePreset: "30d", limit: 25, offset: 0 });
  const [expanded, setExpanded] = useState<string | null>(null);

  const call = useServerFn(listBatchReprocessJobsHistory);
  const range = useMemo(() => {
    if (f.rangePreset === "all") return {};
    const days = f.rangePreset === "7d" ? 7 : f.rangePreset === "30d" ? 30 : 90;
    return { from: new Date(Date.now() - days * 86400_000).toISOString() };
  }, [f.rangePreset]);

  const q = useQuery({
    queryKey: ["batch-jobs-history", f, range],
    queryFn: () => call({ data: { status: f.status, from: range.from, limit: f.limit, offset: f.offset } }),
    refetchInterval: 15_000,
  });

  const rows = q.data?.rows ?? [];
  const total = q.data?.total ?? 0;
  const page = Math.floor(f.offset / f.limit) + 1;
  const totalPages = Math.max(1, Math.ceil(total / f.limit));

  function statusBadge(s: string) {
    if (s === "running") return <Badge variant="secondary"><Loader2 className="h-3 w-3 animate-spin mr-1" />running</Badge>;
    if (s === "done") return <Badge>✔ done</Badge>;
    if (s === "canceled") return <Badge variant="outline">cancelado</Badge>;
    return <Badge variant="outline">{s}</Badge>;
  }

  return (
    <div className="container max-w-6xl py-8 space-y-6">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <History className="h-6 w-6 text-primary" /> Histórico de lotes (Stripe)
        </h1>
        <p className="text-muted-foreground mt-1">
          Cada job persiste ids, força, resultado e sumário. Use para auditar quem reprocessou
          o quê, quando, e retomar/inspecionar jobs antigos.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Filtros</CardTitle>
          <CardDescription>{total} job(s) no período</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 md:grid-cols-4">
          <div>
            <Label>Status</Label>
            <Select value={f.status} onValueChange={(v) => setF({ ...f, status: v as any, offset: 0 })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos</SelectItem>
                <SelectItem value="running">running</SelectItem>
                <SelectItem value="done">done</SelectItem>
                <SelectItem value="canceled">canceled</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label>Intervalo</Label>
            <Select value={f.rangePreset} onValueChange={(v) => setF({ ...f, rangePreset: v as any, offset: 0 })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="7d">7 dias</SelectItem>
                <SelectItem value="30d">30 dias</SelectItem>
                <SelectItem value="90d">90 dias</SelectItem>
                <SelectItem value="all">Todos</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label>Por página</Label>
            <Input
              type="number"
              min={10}
              max={200}
              value={f.limit}
              onChange={(e) => setF({ ...f, limit: Number(e.target.value) || 25, offset: 0 })}
            />
          </div>
          <div className="flex items-end">
            <Button variant="outline" onClick={() => q.refetch()} className="w-full">
              {q.isFetching ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Search className="h-4 w-4 mr-2" />}
              Atualizar
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Jobs</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Job</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Progresso</TableHead>
                  <TableHead>Resumo</TableHead>
                  <TableHead>Force</TableHead>
                  <TableHead>Criado</TableHead>
                  <TableHead>Ações</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={7} className="text-center text-muted-foreground py-6">
                      {q.isLoading ? "Carregando…" : "Nenhum job para esses filtros."}
                    </TableCell>
                  </TableRow>
                )}
                {rows.map((j: any) => {
                  const s = j.summary ?? {};
                  const isOpen = expanded === j.id;
                  return (
                    <>
                      <TableRow key={j.id}>
                        <TableCell className="font-mono text-[10px]">{String(j.id).slice(0, 8)}</TableCell>
                        <TableCell>{statusBadge(j.status)}</TableCell>
                        <TableCell className="text-xs">
                          {j.processed_count}/{j.total_count}
                        </TableCell>
                        <TableCell className="text-xs">
                          {s.processed != null ? (
                            <span className="flex flex-wrap gap-1">
                              <Badge>✔ {s.processed}</Badge>
                              <Badge variant="secondary">⏭ {s.skipped}</Badge>
                              <Badge variant="destructive">✖ {s.failed}</Badge>
                            </span>
                          ) : (
                            "—"
                          )}
                        </TableCell>
                        <TableCell className="text-xs">{j.force ? "sim" : "não"}</TableCell>
                        <TableCell className="text-xs whitespace-nowrap">
                          {new Date(j.created_at).toLocaleString()}
                        </TableCell>
                        <TableCell>
                          <Button size="sm" variant="ghost" onClick={() => setExpanded(isOpen ? null : j.id)}>
                            <Eye className="h-3 w-3 mr-1" /> {isOpen ? "Fechar" : "Itens"}
                          </Button>
                        </TableCell>
                      </TableRow>
                      {isOpen && (
                        <TableRow key={j.id + ":items"}>
                          <TableCell colSpan={7} className="bg-muted/40">
                            <div className="text-xs mb-2 text-muted-foreground">
                              {(j.ids ?? []).length} entrega(s) no lote.
                            </div>
                            <div className="max-h-64 overflow-y-auto border rounded bg-background">
                              <Table>
                                <TableHeader>
                                  <TableRow>
                                    <TableHead className="text-xs">Delivery</TableHead>
                                    <TableHead className="text-xs">Status</TableHead>
                                    <TableHead className="text-xs">Correlation</TableHead>
                                    <TableHead className="text-xs">Link</TableHead>
                                  </TableRow>
                                </TableHeader>
                                <TableBody>
                                  {(j.ids ?? []).map((id: string) => {
                                    const r = (j.results ?? []).find((x: any) => x.id === id);
                                    const badge = !r
                                      ? <Badge variant="outline">pendente</Badge>
                                      : r.skipped
                                        ? <Badge variant="secondary">⏭ pulado</Badge>
                                        : r.ok
                                          ? <Badge>✔ ok</Badge>
                                          : <Badge variant="destructive">✖ erro</Badge>;
                                    const cid = r?.correlationId ?? r?.priorCorrelationId ?? "";
                                    return (
                                      <TableRow key={id}>
                                        <TableCell className="font-mono text-[10px] max-w-[180px] truncate" title={id}>{id}</TableCell>
                                        <TableCell>{badge}</TableCell>
                                        <TableCell className="font-mono text-[10px] max-w-[180px] truncate" title={cid}>{cid || "—"}</TableCell>
                                        <TableCell>
                                          {cid && (
                                            <Link
                                              to="/admin/stripe-deliveries"
                                              search={{ q: cid } as never}
                                              className="text-xs underline text-primary"
                                            >
                                              Abrir
                                            </Link>
                                          )}
                                        </TableCell>
                                      </TableRow>
                                    );
                                  })}
                                </TableBody>
                              </Table>
                            </div>
                          </TableCell>
                        </TableRow>
                      )}
                    </>
                  );
                })}
              </TableBody>
            </Table>
          </div>

          <div className="flex items-center justify-between mt-4">
            <div className="text-xs text-muted-foreground">
              Página {page} de {totalPages} • {total} total
            </div>
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={f.offset === 0}
                onClick={() => setF({ ...f, offset: Math.max(0, f.offset - f.limit) })}
              >
                <ChevronLeft className="h-3 w-3 mr-1" /> Anterior
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={f.offset + f.limit >= total}
                onClick={() => setF({ ...f, offset: f.offset + f.limit })}
              >
                Próxima <ChevronRight className="h-3 w-3 ml-1" />
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
