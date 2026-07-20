/**
 * /admin/webhook-events — lista eventos de webhook (com foco em erros) e
 * permite reprocessamento manual quando o payload original ainda está
 * disponível no buffer de falhas. Cada tentativa é registrada em
 * `webhook_event_reprocess_attempts`.
 */
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { RefreshCw, Play, AlertCircle } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useRequireRole } from "@/lib/require-role";
import {
  listWebhookEvents, reprocessWebhookEvent, listWebhookEventReprocessAttempts,
} from "@/lib/webhook-events-admin.functions";

export const Route = createFileRoute("/_authenticated/admin/webhook-events")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Webhook Events · Admin · NerTracker" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: Page,
});

type EventRow = {
  id: string; provider: string; kind: string; correlation_id: string | null;
  message: string | null; occurred_at: string; ip: string | null;
};

type AttemptRow = {
  id: string; event_id: string | null; provider: string; correlation_id: string | null;
  status: string; http_status: number | null; error: string | null;
  duration_ms: number | null; actor_email: string | null; created_at: string;
};

function Page() {
  const { allowed, loading } = useRequireRole("admin");
  const [events, setEvents] = useState<EventRow[]>([]);
  const [total, setTotal] = useState(0);
  const [attempts, setAttempts] = useState<AttemptRow[]>([]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [provider, setProvider] = useState("");
  const [onlyErrors, setOnlyErrors] = useState(true);
  const [busy, setBusy] = useState(false);
  const [reprocessingId, setReprocessingId] = useState<string | null>(null);

  const reload = useMemo(() => async () => {
    setBusy(true);
    try {
      const [e, a] = await Promise.all([
        listWebhookEvents({
          data: { provider: provider || undefined, onlyErrors, page, pageSize },
        }),
        listWebhookEventReprocessAttempts({ data: { pageSize: 50, page: 1 } }),
      ]);
      setEvents(e.rows as EventRow[]);
      setTotal(e.total);
      setAttempts(a.rows as AttemptRow[]);
    } catch (err) {
      toast.error(`Falha: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
    }
  }, [provider, onlyErrors, page, pageSize]);

  useEffect(() => { if (allowed) void reload(); }, [allowed, reload]);

  const doReprocess = async (id: string) => {
    setReprocessingId(id);
    try {
      const res = await reprocessWebhookEvent({ data: { eventId: id } });
      if (res.status === "success") toast.success(`Reprocessado (${res.durationMs}ms).`);
      else if (res.status === "duplicated") toast.info("Evento já processado (duplicado).");
      else if (res.status === "not_found") toast.warning(`Payload indisponível: ${res.error ?? ""}`);
      else toast.error(`Falha: ${res.error ?? "erro"}`);
      await reload();
    } catch (e) {
      toast.error(`Erro: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setReprocessingId(null);
    }
  };

  if (loading || !allowed) return null;

  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const lastAttemptByEvent = new Map<string, AttemptRow>();
  for (const a of attempts) {
    if (a.event_id && !lastAttemptByEvent.has(a.event_id)) lastAttemptByEvent.set(a.event_id, a);
  }

  const statusBadge = (s: string) => {
    if (s === "success") return <Badge className="bg-emerald-600">success</Badge>;
    if (s === "duplicated") return <Badge>duplicated</Badge>;
    if (s === "not_found") return <Badge variant="secondary">not_found</Badge>;
    return <Badge variant="destructive">{s}</Badge>;
  };

  return (
    <div>
      <PageHeader
        title="Webhook Events"
        description="Log estruturado de ingestões. Reprocesse falhas quando o payload original ainda estiver no buffer."
        actions={
          <Button variant="outline" size="sm" onClick={() => void reload()} disabled={busy}>
            <RefreshCw className={`h-4 w-4 mr-2 ${busy ? "animate-spin" : ""}`} /> Atualizar
          </Button>
        }
      />

      <Card className="mb-4">
        <CardContent className="grid gap-3 p-4 md:grid-cols-4">
          <div>
            <Label className="text-xs">Provider</Label>
            <Input value={provider} onChange={(e) => { setPage(1); setProvider(e.target.value); }} placeholder="stripe, hotmart…" />
          </div>
          <div className="flex items-end gap-2">
            <Checkbox id="only-err" checked={onlyErrors} onCheckedChange={(v) => { setPage(1); setOnlyErrors(!!v); }} />
            <Label htmlFor="only-err" className="text-xs">Somente erros</Label>
          </div>
          <div>
            <Label className="text-xs">Por página</Label>
            <Input type="number" min={5} max={200} value={pageSize} onChange={(e) => { setPage(1); setPageSize(Math.max(5, Math.min(200, Number(e.target.value) || 25))); }} />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Quando</TableHead>
                <TableHead>Provider</TableHead>
                <TableHead>Kind</TableHead>
                <TableHead>Correlation</TableHead>
                <TableHead>Mensagem</TableHead>
                <TableHead>Última tentativa</TableHead>
                <TableHead className="text-right">Ação</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {events.length === 0 ? (
                <TableRow><TableCell colSpan={7} className="text-center py-6 text-sm text-muted-foreground">Nenhum evento.</TableCell></TableRow>
              ) : events.map((e) => {
                const last = lastAttemptByEvent.get(e.id);
                return (
                  <TableRow key={e.id} data-testid="webhook-event-row">
                    <TableCell className="text-xs whitespace-nowrap">{new Date(e.occurred_at).toLocaleString("pt-BR")}</TableCell>
                    <TableCell className="text-xs">{e.provider}</TableCell>
                    <TableCell>
                      {e.kind === "error"
                        ? <Badge variant="destructive"><AlertCircle className="h-3 w-3 mr-1" />{e.kind}</Badge>
                        : <Badge variant="outline">{e.kind}</Badge>}
                    </TableCell>
                    <TableCell className="text-xs font-mono max-w-[180px] truncate" title={e.correlation_id ?? ""}>{e.correlation_id ?? "—"}</TableCell>
                    <TableCell className="text-xs max-w-[280px] truncate" title={e.message ?? ""}>{e.message ?? "—"}</TableCell>
                    <TableCell className="text-xs">
                      {last ? (
                        <div className="flex flex-col">
                          {statusBadge(last.status)}
                          <span className="opacity-60 text-[10px] mt-1">
                            {new Date(last.created_at).toLocaleString("pt-BR")}
                          </span>
                          {last.error && <span className="text-red-500 text-[10px] truncate max-w-[200px]" title={last.error}>{last.error}</span>}
                        </div>
                      ) : "—"}
                    </TableCell>
                    <TableCell className="text-right">
                      {e.kind === "error" ? (
                        <Button
                          size="sm" variant="outline"
                          disabled={reprocessingId === e.id}
                          onClick={() => void doReprocess(e.id)}
                          data-testid="reprocess-btn"
                        >
                          <Play className={`h-3 w-3 mr-1 ${reprocessingId === e.id ? "animate-pulse" : ""}`} />
                          Reprocessar
                        </Button>
                      ) : null}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <div className="mt-3 flex items-center justify-end gap-2">
        <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Anterior</Button>
        <span className="text-xs text-muted-foreground">{page} / {totalPages}</span>
        <Button size="sm" variant="outline" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>Próxima</Button>
      </div>
    </div>
  );
}
