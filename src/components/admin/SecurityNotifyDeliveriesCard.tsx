import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { RefreshCw, Send } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  filterGroups,
  describeGroup,
  type DeliveryGroup,
  type DeliveryStatus,
} from "@/lib/security-notify-deliveries";
import { listNotifyDeliveries, processAutoRetries, retryNotifyDelivery } from "@/lib/security-extras.functions";

const STATUS_LABEL: Record<DeliveryStatus, string> = {
  sent: "Entregue",
  failed: "Falhou",
  pending: "Pendente",
  skipped: "Ignorado",
};

function statusVariant(s: DeliveryStatus) {
  return s === "failed" ? "destructive" : s === "sent" ? "secondary" : "outline";
}

export function SecurityNotifyDeliveriesCard({ enabled }: { enabled: boolean }) {
  const listFn = useServerFn(listNotifyDeliveries);
  const retryFn = useServerFn(retryNotifyDelivery);
  const autoRetryFn = useServerFn(processAutoRetries);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<DeliveryStatus | "all">("all");
  const [busy, setBusy] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  const q = useQuery({
    queryKey: ["admin", "security-notify-deliveries"],
    queryFn: () => listFn({ data: { limit: 200 } }),
    enabled,
    refetchInterval: 30_000,
  });

  const groups = useMemo(
    () => filterGroups(((q.data?.groups ?? []) as DeliveryGroup[]), { correlationId: query, status }),
    [q.data, query, status],
  );

  async function retry(id: string) {
    setBusy(id);
    try {
      const res = await retryFn({ data: { id } });
      if (res.ok) toast.success(`Reenviada na tentativa ${res.attempt} · ${res.correlationId}`);
      else toast.error(`Falha no reenvio: ${res.error ?? "erro desconhecido"}`);
      await q.refetch();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha no reenvio.");
    } finally {
      setBusy(null);
    }
  }

  async function runAutoRetries() {
    setBusy("auto");
    try {
      const res = await autoRetryFn({ data: { limit: 200, maxSends: 10 } });
      toast.success(
        `Reenvio automático: ${res.sent} enviada(s), ${res.failed} falha(s), ${res.deadLettered} em dead-letter.`,
      );
      await q.refetch();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha no reenvio automático.");
    } finally {
      setBusy(null);
    }
  }


  return (
    <Card>
      <CardHeader>
        <CardTitle>Entregas de notificação</CardTitle>
        <CardDescription>
          Tentativas de envio (Slack, webhook e interno) agrupadas por correlation id, com reenvio
          manual quando alguma falhar.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <Input
            className="h-9 w-64"
            placeholder="Buscar correlation id…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {(["all", "failed", "pending", "sent", "skipped"] as const).map((s) => (
            <Button
              key={s}
              size="sm"
              variant={status === s ? "default" : "outline"}
              onClick={() => setStatus(s)}
            >
              {s === "all" ? "Todas" : STATUS_LABEL[s]}
            </Button>
          ))}
          <Button
            size="sm"
            variant="secondary"
            data-testid="security-auto-retry"
            disabled={!enabled || busy === "auto"}
            onClick={() => void runAutoRetries()}
          >
            {busy === "auto" ? "Processando…" : "Reenvio automático"}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => void q.refetch()}>
            <RefreshCw className="mr-1 h-4 w-4" /> Atualizar
          </Button>
        </div>


        <ScrollArea className="h-80 rounded-md border">
          <div className="divide-y">
            {q.isLoading && <p className="p-4 text-sm text-muted-foreground">Carregando…</p>}
            {!q.isLoading && groups.length === 0 && (
              <p className="p-4 text-sm text-muted-foreground">Nenhuma entrega registrada ainda.</p>
            )}
            {groups.map((g) => (
              <div key={g.correlation_id} className="space-y-2 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={statusVariant(g.status)}>{STATUS_LABEL[g.status]}</Badge>
                  <code className="text-xs font-medium">{g.correlation_id}</code>
                  <span className="text-xs text-muted-foreground">{g.kind}</span>
                  <span className="text-xs text-muted-foreground">{describeGroup(g)}</span>
                  <span className="text-xs text-muted-foreground">
                    {new Date(g.last_at).toLocaleString("pt-BR")}
                  </span>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setOpen(open === g.correlation_id ? null : g.correlation_id)}
                  >
                    {open === g.correlation_id ? "Ocultar" : "Detalhes"}
                  </Button>
                  {g.retryable.map((r) => (
                    <Button
                      key={r.id}
                      size="sm"
                      variant="outline"
                      disabled={busy === r.id}
                      onClick={() => void retry(r.id)}
                    >
                      <Send className="mr-1 h-3 w-3" />
                      {busy === r.id ? "Reenviando…" : `Reenviar ${r.channel}`}
                    </Button>
                  ))}
                </div>

                {open === g.correlation_id && (
                  <div className="space-y-1 rounded-md bg-muted/40 p-2">
                    {g.rows.map((r) => (
                      <div key={r.id} className="flex flex-wrap items-center gap-2 text-xs">
                        <Badge variant="outline">{r.channel}</Badge>
                        <span>tentativa {r.attempt}</span>
                        <span>{STATUS_LABEL[(r.status as DeliveryStatus) ?? "pending"] ?? r.status}</span>
                        {r.http_status ? <span>HTTP {r.http_status}</span> : null}
                        {r.error ? <span className="text-destructive">{r.error}</span> : null}
                        <span className="text-muted-foreground">
                          {new Date(r.created_at).toLocaleString("pt-BR")}
                        </span>
                        {r.replay_of ? <Badge variant="secondary">reenvio</Badge> : null}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </ScrollArea>
      </CardContent>
    </Card>
  );
}
