import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { toast } from "sonner";
import { Ban, RefreshCw, Repeat } from "lucide-react";
import {
  retryStatusLabel,
  summarizeRetryQueue,
  type RetryQueueItem,
} from "@/lib/retention-alert-retry";
import { recordRetentionAlertAudit } from "@/lib/retention-alert-audit.functions";
import {

  cancelRetentionAlertRetry,
  listRetentionAlertRetries,
  processRetentionAlertRetries,
  retryRetentionAlertNow,
} from "@/lib/retention-alert-retry.functions";

/**
 * MÓDULO INDEPENDENTE (UI) — Fila de retentativas dos alertas (Slack/interno)
 * com espera progressiva, resultado por correlation id e ações do admin.
 */
export function RetentionAlertRetryCard() {
  const [rows, setRows] = useState<RetryQueueItem[]>([]);
  const [busy, setBusy] = useState(false);
  const stats = summarizeRetryQueue(rows);

  const reload = async () => {
    try {
      const res = await listRetentionAlertRetries({ data: { limit: 100 } });
      setRows(res.rows ?? []);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao carregar a fila de retentativas.");
    }
  };

  useEffect(() => {
    void reload();
  }, []);

  const process = async () => {
    setBusy(true);
    try {
      const res = await processRetentionAlertRetries({ data: { max: 10 } });
      void recordRetentionAlertAudit({
        data: { action: "retry_process", details: "fila de retentativas processada (até 10)", payload: {} },
      });
      toast.success(
        `Processadas ${res.processed} · entregues ${res.sent} · reagendadas ${res.requeued} · esgotadas ${res.exhausted}`,
      );
      await reload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao processar a fila.");
    } finally {
      setBusy(false);
    }
  };

  const act = async (id: string, kind: "now" | "cancel") => {
    try {
      if (kind === "now") await retryRetentionAlertNow({ data: { ids: [id] } });
      else await cancelRetentionAlertRetry({ data: { ids: [id] } });
      void recordRetentionAlertAudit({
        data: {
          action: kind === "now" ? "retry_now" : "retry_cancel",
          correlationId: rows.find((r) => r.id === id)?.correlation_id ?? null,
          targetIds: [id],
          details: kind === "now" ? "reenvio imediato solicitado" : "retentativa cancelada",
          payload: {},
        },
      });
      await reload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Ação falhou.");
    }
  };

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <Repeat className="h-4 w-4" /> Retentativas de alerta (backoff)
        </CardTitle>
        <CardDescription>
          Reenvio automático de Slack/e-mail interno quando o disparo falha, com resultado por
          correlation id.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="secondary">{stats.pending} pendente(s)</Badge>
          <Badge variant="outline">{stats.due} madura(s)</Badge>
          <Badge variant="outline">{stats.sent} entregue(s)</Badge>
          <Badge variant={stats.exhausted ? "destructive" : "outline"}>
            {stats.exhausted} esgotada(s)
          </Badge>
          <Badge variant="outline">{stats.successPct}% sucesso</Badge>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void process()}>
            <RefreshCw className="mr-2 h-4 w-4" /> Processar agora
          </Button>
        </div>

        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nenhuma retentativa registrada.</p>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Correlation id</TableHead>
                  <TableHead>Canal</TableHead>
                  <TableHead>Tentativa</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Próxima</TableHead>
                  <TableHead>Último erro</TableHead>
                  <TableHead className="text-right">Ações</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="font-mono text-xs">{r.correlation_id}</TableCell>
                    <TableCell className="text-xs">
                      {r.channel}
                      {r.simulated && (
                        <Badge variant="secondary" className="ml-1 text-[10px]">
                          simulado
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-xs">
                      {r.attempt_no}/{r.max_attempts}
                      {r.backoff_ms ? ` · ${Math.round(r.backoff_ms / 1000)}s` : ""}
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={
                          r.status === "sent"
                            ? "default"
                            : r.status === "exhausted"
                              ? "destructive"
                              : "secondary"
                        }
                        className="text-[10px]"
                      >
                        {retryStatusLabel(r.status)}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs">
                      {r.status === "pending" ? new Date(r.next_attempt_at).toLocaleString("pt-BR") : "—"}
                    </TableCell>
                    <TableCell className="max-w-[220px] truncate text-xs text-muted-foreground">
                      {r.last_error ?? "—"}
                    </TableCell>
                    <TableCell className="space-x-1 text-right">
                      <Button size="sm" variant="ghost" onClick={() => void act(r.id, "now")}>
                        Reenviar
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => void act(r.id, "cancel")}>
                        <Ban className="h-3 w-3" />
                      </Button>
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

export default RetentionAlertRetryCard;
