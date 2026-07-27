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
} from "@/lib/notification-queue.functions";
import { RefreshCw, Play, Loader2 } from "lucide-react";
import { toast } from "sonner";

export const Route = createFileRoute("/_authenticated/notificacoes-historico")({
  head: () => ({
    meta: [
      { title: "Histórico de notificações — NerTracker" },
      {
        name: "description",
        content:
          "Acompanhe as notificações internas por correlation_id: status, tentativas e mensagens de erro.",
      },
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

function HistoricoPage() {
  const list = useServerFn(listMyNotificationQueue);
  const process = useServerFn(processMyNotificationQueue);
  const [filter, setFilter] = useState("");
  const [processing, setProcessing] = useState(false);

  const q = useQuery({
    queryKey: ["notification-queue"],
    queryFn: () => list(),
  });

  const rows = useMemo(() => {
    const items = q.data ?? [];
    const needle = filter.trim().toLowerCase();
    if (!needle) return items;
    return items.filter(
      (i) =>
        i.correlationId?.toLowerCase().includes(needle) ||
        i.kind?.toLowerCase().includes(needle) ||
        i.subject?.toLowerCase().includes(needle),
    );
  }, [q.data, filter]);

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

  return (
    <div>
      <PageHeader
        title="Histórico de notificações"
        description="Notificações internas disparadas pela aplicação, por correlation_id. Nenhum e-mail é enviado."
      />

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
          <CardTitle className="text-base">Fila interna</CardTitle>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Filtrar por correlation_id, tipo ou assunto"
              className="h-9 w-[280px]"
            />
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
        </CardHeader>
        <CardContent>
          {q.isLoading ? (
            <p className="text-sm text-muted-foreground">Carregando…</p>
          ) : rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nenhuma notificação registrada ainda.</p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Correlation ID</TableHead>
                    <TableHead>Tipo</TableHead>
                    <TableHead>Assunto</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Tentativas</TableHead>
                    <TableHead>Próxima tentativa</TableHead>
                    <TableHead>Erro</TableHead>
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
                        {r.status === "pending" && r.nextAttemptAt
                          ? new Date(r.nextAttemptAt).toLocaleString("pt-BR")
                          : "—"}
                      </TableCell>
                      <TableCell className="max-w-[240px] truncate text-xs text-destructive">
                        {r.lastError ?? "—"}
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
