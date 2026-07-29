import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  listMyNotificationQueue,
  processMyNotificationQueue,
  reprocessNotificationsByCorrelation,
} from "@/lib/notification-queue.functions";
import { RefreshCw, Play, Loader2, ArrowUp, ArrowDown, RotateCcw } from "lucide-react";
import { toast } from "sonner";

export const Route = createFileRoute("/_authenticated/notificacoes-historico")({
  head: () => ({
    meta: [
      { title: "Histórico de notificações — NerTracker" },
      {
        name: "description",
        content:
          "Auditoria das notificações internas por correlation_id: busca, período, ordenação, status, tentativas e erros.",
      },
      { property: "og:title", content: "Histórico de notificações — NerTracker" },
      {
        property: "og:description",
        content: "Busque, ordene e reprocesse notificações internas por correlation_id.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: HistoricoPage,
});

const STATUS_VARIANT: Record<string, "default" | "secondary" | "destructive" | "outline"> = {
  pending: "secondary",
  delivered: "default",
  failed: "destructive",
};

const STATUS_LABEL: Record<string, string> = {
  pending: "Enfileirado",
  delivered: "Processado",
  failed: "Erro",
};

type SortBy = "created_at" | "attempts" | "status" | "correlation_id";

const SORT_LABEL: Record<SortBy, string> = {
  created_at: "Data",
  attempts: "Tentativas",
  status: "Status",
  correlation_id: "Correlation ID",
};

/** Converte `datetime-local` para ISO (UTC) aceito pelo backend. */
function toIso(value: string): string | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function HistoricoPage() {
  const list = useServerFn(listMyNotificationQueue);
  const process = useServerFn(processMyNotificationQueue);
  const reprocess = useServerFn(reprocessNotificationsByCorrelation);

  const [search, setSearch] = useState("");
  const [applied, setApplied] = useState("");
  const [status, setStatus] = useState<"all" | "pending" | "delivered" | "failed">("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [sortBy, setSortBy] = useState<SortBy>("created_at");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [processing, setProcessing] = useState(false);
  const [retrying, setRetrying] = useState<string | null>(null);

  const params = useMemo(
    () => ({
      page,
      pageSize,
      search: applied,
      status,
      from: toIso(from),
      to: toIso(to),
      sortBy,
      sortDir,
    }),
    [page, pageSize, applied, status, from, to, sortBy, sortDir],
  );

  const q = useQuery({
    queryKey: ["notification-queue", params],
    queryFn: () => list({ data: params }),
  });

  const rows = q.data?.items ?? [];
  const total = q.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  function toggleSort(key: SortBy) {
    if (sortBy === key) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSortBy(key);
      setSortDir("desc");
    }
    setPage(1);
  }

  function SortHead({ column, className }: { column: SortBy; className?: string }) {
    const active = sortBy === column;
    return (
      <TableHead className={className}>
        <button
          type="button"
          className="inline-flex items-center gap-1 hover:text-foreground"
          onClick={() => toggleSort(column)}
          aria-label={`Ordenar por ${SORT_LABEL[column]}`}
        >
          {SORT_LABEL[column]}
          {active ? (
            sortDir === "asc" ? (
              <ArrowUp className="h-3 w-3" />
            ) : (
              <ArrowDown className="h-3 w-3" />
            )
          ) : null}
        </button>
      </TableHead>
    );
  }

  function applyFilters() {
    setApplied(search);
    setPage(1);
  }

  function clearFilters() {
    setSearch("");
    setApplied("");
    setStatus("all");
    setFrom("");
    setTo("");
    setPage(1);
  }

  async function runQueue() {
    setProcessing(true);
    try {
      const res = await process({});
      toast.success(
        `Fila processada: ${res.delivered} entregue(s), ${res.retried} reagendada(s), ${res.failed} com erro.`,
      );
      await q.refetch();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao processar a fila.");
    } finally {
      setProcessing(false);
    }
  }

  async function retryCorrelation(correlationId: string) {
    setRetrying(correlationId);
    try {
      // Chave de idempotência estável por minuto: cliques repetidos (ou
      // duplo-clique/retry de rede) não disparam reprocessos concorrentes.
      const idempotencyKey = `retry-${correlationId}-${Math.floor(Date.now() / 60_000)}`;
      const res = await reprocess({ data: { correlationId, idempotencyKey } });
      if (res.rateLimited) {
        toast.warning(res.message);
      } else if (res.replayed) {
        toast.info(`${res.message} (${res.requeued} reenfileirado(s) na execução original).`);
      } else if (res.requeued === 0) {
        toast.warning(
          `Nada reenfileirado (${res.exhausted} item(ns) já atingiram o limite de tentativas).`,
        );
      } else {
        toast.success(`${res.requeued} item(ns) reenfileirado(s) para ${correlationId}.`);
      }
      await q.refetch();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao reprocessar.");
    } finally {
      setRetrying(null);
    }
  }


  return (
    <div>
      <PageHeader
        title="Histórico de notificações"
        description="Notificações internas disparadas pela aplicação, por correlation_id. Nenhum e-mail é enviado."
      />

      <Card>
        <CardHeader className="gap-3">
          <div className="flex flex-row flex-wrap items-center justify-between gap-3">
            <CardTitle className="text-base">Fila interna</CardTitle>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" size="sm" onClick={() => q.refetch()} disabled={q.isFetching}>
                <RefreshCw className={`mr-2 h-4 w-4 ${q.isFetching ? "animate-spin" : ""}`} />
                Atualizar
              </Button>
              <Button size="sm" onClick={runQueue} disabled={processing}>
                {processing ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <Play className="mr-2 h-4 w-4" />
                )}
                Processar fila
              </Button>
            </div>
          </div>

          <div className="flex flex-wrap items-end gap-2">
            <div className="flex flex-col gap-1">
              <label className="text-xs text-muted-foreground" htmlFor="nq-search">
                Busca
              </label>
              <Input
                id="nq-search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") applyFilters();
                }}
                placeholder="correlation_id, tipo ou assunto"
                className="h-9 w-[260px]"
              />
            </div>
            <div className="flex flex-col gap-1">
              <label className="text-xs text-muted-foreground">Status</label>
              <Select
                value={status}
                onValueChange={(v) => {
                  setStatus(v as typeof status);
                  setPage(1);
                }}
              >
                <SelectTrigger className="h-9 w-[160px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todos</SelectItem>
                  <SelectItem value="pending">Enfileirado</SelectItem>
                  <SelectItem value="delivered">Processado</SelectItem>
                  <SelectItem value="failed">Erro</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1">
              <label className="text-xs text-muted-foreground" htmlFor="nq-from">
                De
              </label>
              <Input
                id="nq-from"
                type="datetime-local"
                value={from}
                onChange={(e) => {
                  setFrom(e.target.value);
                  setPage(1);
                }}
                className="h-9 w-[200px]"
              />
            </div>
            <div className="flex flex-col gap-1">
              <label className="text-xs text-muted-foreground" htmlFor="nq-to">
                Até
              </label>
              <Input
                id="nq-to"
                type="datetime-local"
                value={to}
                onChange={(e) => {
                  setTo(e.target.value);
                  setPage(1);
                }}
                className="h-9 w-[200px]"
              />
            </div>
            <Button size="sm" variant="secondary" onClick={applyFilters}>
              Aplicar
            </Button>
            <Button size="sm" variant="ghost" onClick={clearFilters}>
              Limpar
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {q.isLoading ? (
            <p className="text-sm text-muted-foreground">Carregando…</p>
          ) : rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Nenhuma notificação encontrada para os filtros aplicados.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <SortHead column="correlation_id" />
                    <TableHead>Tipo</TableHead>
                    <TableHead>Assunto</TableHead>
                    <SortHead column="status" />
                    <SortHead column="attempts" className="text-right" />
                    <SortHead column="created_at" />
                    <TableHead>Erro</TableHead>
                    <TableHead className="text-right">Ações</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell className="font-mono text-xs">{r.correlationId}</TableCell>
                      <TableCell className="text-xs">{r.kind}</TableCell>
                      <TableCell className="max-w-[280px] truncate text-xs">{r.subject}</TableCell>
                      <TableCell>
                        <Badge variant={STATUS_VARIANT[r.status] ?? "outline"}>
                          {STATUS_LABEL[r.status] ?? r.status}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right text-xs">
                        {r.attempts}/{r.maxAttempts}
                      </TableCell>
                      <TableCell className="text-xs">
                        {r.nextAttemptAt ? new Date(r.nextAttemptAt).toLocaleString("pt-BR") : "—"}
                      </TableCell>
                      <TableCell className="max-w-[240px] truncate text-xs text-destructive">
                        {r.lastError ?? "—"}
                      </TableCell>
                      <TableCell className="text-right">
                        {r.status === "failed" && r.attempts < r.maxAttempts ? (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => retryCorrelation(r.correlationId)}
                            disabled={retrying === r.correlationId}
                          >
                            {retrying === r.correlationId ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <RotateCcw className="h-3 w-3" />
                            )}
                            <span className="ml-1 text-xs">Reprocessar</span>
                          </Button>
                        ) : (
                          <span className="text-xs text-muted-foreground">—</span>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-muted-foreground">
              {total} registro(s) • página {page} de {totalPages}
            </p>
            <div className="flex items-center gap-2">
              <Select
                value={String(pageSize)}
                onValueChange={(v) => {
                  setPageSize(Number(v));
                  setPage(1);
                }}
              >
                <SelectTrigger className="h-8 w-[110px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {[10, 20, 50, 100].map((n) => (
                    <SelectItem key={n} value={String(n)}>
                      {n} / página
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={page <= 1 || q.isFetching}
              >
                Anterior
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={page >= totalPages || q.isFetching}
              >
                Próxima
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
