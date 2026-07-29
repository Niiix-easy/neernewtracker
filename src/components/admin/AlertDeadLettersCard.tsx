/**
 * Painel Admin para a fila de dead-letter de alertas.
 *
 * Permite buscar por canal/motivo, reprocessar manualmente (seleção ou lote),
 * disparar o reprocessamento automático dos pendentes e marcar como resolvido.
 */
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Inbox, Loader2, RefreshCw, RotateCcw, Zap, CheckCheck } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  autoReplayAlertDeadLetters,
  listAlertDeadLetters,
  replayAlertDeadLetters,
  resolveAlertDeadLetters,
} from "@/lib/alert-dead-letters.functions";

type Row = {
  id: string;
  integration_key: string | null;
  channel: string;
  metric: string | null;
  correlation_id: string | null;
  attempts: number | null;
  last_error: string | null;
  status: string;
  created_at: string;
  resolved_at: string | null;
};

export function AlertDeadLettersCard() {
  const [rows, setRows] = useState<Row[]>([]);
  const [counts, setCounts] = useState<{ pending: number; resolved: number }>({
    pending: 0,
    resolved: 0,
  });
  const [channel, setChannel] = useState<string>("all");
  const [status, setStatus] = useState<"pending" | "resolved" | "all">("pending");
  const [search, setSearch] = useState("");
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    setBusy(true);
    try {
      const res = await listAlertDeadLetters({
        data: {
          channel: channel === "all" ? null : channel,
          status,
          search: search.trim() || null,
          limit: 100,
        },
      });
      setRows(res.rows as Row[]);
      setCounts({ pending: res.counts.pending, resolved: res.counts.resolved });
      setSel(new Set());
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao carregar dead-letters");
    } finally {
      setBusy(false);
    }
  }, [channel, status, search]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const toggle = (id: string) =>
    setSel((s) => {
      const n = new Set(s);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });

  async function replaySelected() {
    if (sel.size === 0) return;
    setBusy(true);
    try {
      const res = await replayAlertDeadLetters({ data: { ids: [...sel] } });
      toast.success(`${res.delivered}/${res.processed} alerta(s) reenviado(s) com sucesso.`);
      await refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao reprocessar");
    } finally {
      setBusy(false);
    }
  }

  async function autoReplay() {
    setBusy(true);
    try {
      const res = await autoReplayAlertDeadLetters({
        data: {
          channel: channel === "all" ? null : channel,
          reason: search.trim() || null,
          max: 20,
        },
      });
      toast.success(
        `Reprocessamento automático: ${res.delivered} entregues, ${res.failed} ainda pendentes` +
          (res.skipped ? `, ${res.skipped} já resolvidos ignorados.` : "."),
      );
      await refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha no reprocessamento automático");
    } finally {
      setBusy(false);
    }
  }

  async function resolveSelected() {
    if (sel.size === 0) return;
    try {
      await resolveAlertDeadLetters({ data: { ids: [...sel] } });
      toast.success("Itens marcados como resolvidos.");
      await refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao resolver");
    }
  }

  return (
    <Card data-testid="alert-dead-letters-card">
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2 text-base">
          <Inbox className="h-4 w-4" /> Dead-letter de alertas
          <Badge variant={counts.pending > 0 ? "destructive" : "secondary"}>
            {counts.pending} pendente(s)
          </Badge>
          <Button size="sm" variant="ghost" className="ml-auto" onClick={() => void refresh()}>
            <RefreshCw className="h-4 w-4" />
          </Button>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap gap-2">
          <Select value={channel} onValueChange={setChannel}>
            <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Todos os canais</SelectItem>
              <SelectItem value="slack">Slack</SelectItem>
              <SelectItem value="webhook">Webhook</SelectItem>
              <SelectItem value="email">Interno</SelectItem>
            </SelectContent>
          </Select>
          <Select value={status} onValueChange={(v) => setStatus(v as typeof status)}>
            <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="pending">Pendentes</SelectItem>
              <SelectItem value="resolved">Resolvidos</SelectItem>
              <SelectItem value="all">Todos</SelectItem>
            </SelectContent>
          </Select>
          <Input
            className="w-64"
            placeholder="Buscar por motivo, métrica ou correlation_id"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <Button size="sm" onClick={() => void replaySelected()} disabled={busy || sel.size === 0}>
            {busy ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <RotateCcw className="h-4 w-4 mr-1" />}
            Reprocessar ({sel.size})
          </Button>
          <Button size="sm" variant="outline" onClick={() => void autoReplay()} disabled={busy}>
            <Zap className="h-4 w-4 mr-1" /> Automático
          </Button>
          <Button size="sm" variant="ghost" onClick={() => void resolveSelected()} disabled={sel.size === 0}>
            <CheckCheck className="h-4 w-4 mr-1" /> Resolver
          </Button>
        </div>

        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nenhuma mensagem na dead-letter.</p>
        ) : (
          <div className="space-y-2">
            {rows.map((r) => (
              <div key={r.id} className="rounded border p-3 text-xs space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Checkbox checked={sel.has(r.id)} onCheckedChange={() => toggle(r.id)} />
                  <Badge variant={r.status === "resolved" ? "secondary" : "destructive"}>
                    {r.status === "resolved" ? "resolvido" : "pendente"}
                  </Badge>
                  <Badge variant="outline">{r.channel}</Badge>
                  {r.metric && <span className="font-mono">{r.metric}</span>}
                  <span className="text-muted-foreground">{r.attempts ?? 0} tentativa(s)</span>
                  <span className="ml-auto text-muted-foreground">
                    {new Date(r.created_at).toLocaleString()}
                  </span>
                </div>
                {r.correlation_id && (
                  <p className="font-mono text-muted-foreground break-all">{r.correlation_id}</p>
                )}
                {r.last_error && <p className="text-destructive break-all">{r.last_error}</p>}
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
