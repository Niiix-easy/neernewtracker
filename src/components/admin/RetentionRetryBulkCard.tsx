/**
 * MÓDULO INDEPENDENTE — Ações em lote sobre as retentativas de alerta
 * (reenviar agora / cancelar) com confirmação e auditoria, exibido em
 * /admin/retention-runs.
 */
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Ban, ListChecks, RefreshCw, Send } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { retryStatusLabel, type RetryQueueItem } from "@/lib/retention-alert-retry";
import {
  cancelRetentionAlertRetry,
  listRetentionAlertRetries,
  retryRetentionAlertNow,
} from "@/lib/retention-alert-retry.functions";
import { recordRetentionAlertAudit } from "@/lib/retention-alert-audit.functions";
import { useRealtimeTable } from "@/hooks/use-realtime-table";
import { RealtimeBadge } from "@/components/admin/RealtimeBadge";

type PendingAction = "now" | "cancel" | null;

export function RetentionRetryBulkCard() {
  const [rows, setRows] = useState<RetryQueueItem[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<PendingAction>(null);

  const reload = async () => {
    try {
      const res = await listRetentionAlertRetries({ data: { limit: 200 } });
      const list = res.rows ?? [];
      setRows(list);
      setSelected((prev) => prev.filter((id) => list.some((r) => r.id === id)));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao carregar retentativas.");
    }
  };

  useEffect(() => {
    void reload();
  }, []);

  const { status: liveStatus } = useRealtimeTable(["retention_alert_retry_queue"], () => void reload());

  const actionable = useMemo(
    () => rows.filter((r) => r.status === "pending" || r.status === "failed"),
    [rows],
  );
  const allSelected = actionable.length > 0 && selected.length === actionable.length;

  const toggleAll = () => setSelected(allSelected ? [] : actionable.map((r) => r.id));
  const toggle = (id: string) =>
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  const run = async (kind: Exclude<PendingAction, null>) => {
    setBusy(true);
    try {
      const ids = selected.slice(0, 100);
      if (kind === "now") await retryRetentionAlertNow({ data: { ids } });
      else await cancelRetentionAlertRetry({ data: { ids } });

      const correlations = [
        ...new Set(rows.filter((r) => ids.includes(r.id)).map((r) => r.correlation_id)),
      ];
      void recordRetentionAlertAudit({
        data: {
          action: kind === "now" ? "retry_now" : "retry_cancel",
          correlationId: correlations[0] ?? null,
          targetIds: ids,
          details:
            kind === "now"
              ? `reenvio em lote de ${ids.length} retentativa(s)`
              : `cancelamento em lote de ${ids.length} retentativa(s)`,
          payload: { bulk: true, count: ids.length, correlations },
        },
      });

      toast.success(
        kind === "now"
          ? `${ids.length} retentativa(s) reagendada(s) para envio imediato.`
          : `${ids.length} retentativa(s) cancelada(s).`,
      );
      setSelected([]);
      await reload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Ação em lote falhou.");
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  };

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-base">
          <span className="flex items-center gap-2">
            <ListChecks className="h-4 w-4" /> Ações em lote nas retentativas
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <RealtimeBadge status={liveStatus} />
            <Button variant="outline" size="sm" onClick={() => void reload()} disabled={busy}>
              <RefreshCw className="mr-1 h-3.5 w-3.5" /> Atualizar
            </Button>
            <Button size="sm" disabled={!selected.length || busy} onClick={() => setConfirm("now")}>
              <Send className="mr-1 h-3.5 w-3.5" /> Reenviar ({selected.length})
            </Button>
            <Button
              size="sm"
              variant="destructive"
              disabled={!selected.length || busy}
              onClick={() => setConfirm("cancel")}
            >
              <Ban className="mr-1 h-3.5 w-3.5" /> Cancelar ({selected.length})
            </Button>
          </div>
        </CardTitle>
        <CardDescription>
          Selecione retentativas pendentes ou com falha para reenviar ou cancelar em lote. Toda ação é
          registrada na trilha de auditoria com correlation id e alvos.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-10">
                  <Checkbox
                    aria-label="Selecionar todas"
                    checked={allSelected}
                    onCheckedChange={toggleAll}
                    disabled={!actionable.length}
                  />
                </TableHead>
                <TableHead>Correlation ID</TableHead>
                <TableHead>Canal</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Tentativa</TableHead>
                <TableHead>Próxima</TableHead>
                <TableHead>Erro</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {actionable.map((r) => (
                <TableRow key={r.id}>
                  <TableCell>
                    <Checkbox
                      aria-label={`Selecionar ${r.correlation_id}`}
                      checked={selected.includes(r.id)}
                      onCheckedChange={() => toggle(r.id)}
                    />
                  </TableCell>
                  <TableCell className="font-mono text-[11px]">{r.correlation_id}</TableCell>
                  <TableCell className="text-xs">{r.channel}</TableCell>
                  <TableCell>
                    <Badge variant={r.status === "failed" ? "destructive" : "secondary"}>
                      {retryStatusLabel(r.status)}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-right text-xs">
                    {r.attempt_no}/{r.max_attempts}
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-xs">
                    {r.next_attempt_at ? new Date(r.next_attempt_at).toLocaleString("pt-BR") : "—"}
                  </TableCell>
                  <TableCell className="max-w-[220px] truncate text-xs text-muted-foreground">
                    {r.last_error ?? "—"}
                  </TableCell>
                </TableRow>
              ))}
              {!actionable.length && (
                <TableRow>
                  <TableCell colSpan={7} className="py-8 text-center text-sm text-muted-foreground">
                    Nenhuma retentativa pendente ou com falha.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </div>
      </CardContent>

      <AlertDialog open={confirm !== null} onOpenChange={(o) => !o && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirm === "now" ? "Reenviar retentativas?" : "Cancelar retentativas?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {selected.length} item(ns) selecionado(s).{" "}
              {confirm === "now"
                ? "A espera progressiva será zerada e o envio ocorrerá na próxima execução da fila."
                : "As retentativas serão marcadas como canceladas e não serão mais enviadas."}{" "}
              A ação ficará registrada na auditoria.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Voltar</AlertDialogCancel>
            <AlertDialogAction disabled={busy} onClick={() => confirm && void run(confirm)}>
              Confirmar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
