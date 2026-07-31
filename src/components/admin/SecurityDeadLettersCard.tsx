/**
 * Painel de dead-letter das notificações de segurança.
 *
 * Lista as mensagens que esgotaram o limite de tentativas, agrupadas por
 * correlation id, e permite reprocessá-las manualmente ou disparar o
 * `processAutoRetries` para um correlation id específico.
 */
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Inbox, RefreshCw, RotateCcw, Zap } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  describeDeadLetter,
  filterDeadLetters,
  summarizeDeadLetters,
  type DeadLetterGroup,
} from "@/lib/security-dead-letters";
import {
  listDeadLetterDeliveries,
  processAutoRetries,
  replayDeadLetterDeliveries,
} from "@/lib/security-extras.functions";

export function SecurityDeadLettersCard({ enabled }: { enabled: boolean }) {
  const listFn = useServerFn(listDeadLetterDeliveries);
  const replayFn = useServerFn(replayDeadLetterDeliveries);
  const autoRetryFn = useServerFn(processAutoRetries);
  const [query, setQuery] = useState("");
  const [onlyOpen, setOnlyOpen] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);

  const q = useQuery({
    queryKey: ["admin", "security-dead-letters"],
    queryFn: () => listFn({ data: { limit: 300 } }),
    enabled,
    refetchInterval: 60_000,
  });

  const groups = useMemo(
    () => filterDeadLetters(((q.data?.groups ?? []) as DeadLetterGroup[]), { correlationId: query, onlyOpen }),
    [q.data, query, onlyOpen],
  );
  const summary = useMemo(() => summarizeDeadLetters((q.data?.groups ?? []) as DeadLetterGroup[]), [q.data]);

  async function replay(correlationId: string) {
    setBusy(correlationId);
    try {
      const res = await replayFn({ data: { correlationId } });
      if (res.ok) toast.success(`Reprocessado: ${res.sent} entrega(s) enviada(s).`);
      else toast.error(`Reprocessamento parcial: ${res.sent} ok, ${res.failed} falha(s).`);
      await q.refetch();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao reprocessar.");
    } finally {
      setBusy(null);
    }
  }

  async function autoRetry(correlationId: string) {
    setBusy(`auto-${correlationId}`);
    try {
      const res = await autoRetryFn({ data: { limit: 200, maxSends: 10, correlationId } });
      toast.success(
        `Auto-retry (${correlationId}): ${res.sent} enviada(s), ${res.failed} falha(s), ${res.deadLettered} em dead-letter.`,
      );
      await q.refetch();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha no auto-retry.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card data-testid="security-dead-letters-card">
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          <Inbox className="h-4 w-4" /> Dead-letter de notificações
          <Badge variant={summary.open > 0 ? "destructive" : "secondary"}>{summary.open} em aberto</Badge>
        </CardTitle>
        <CardDescription>
          Mensagens que esgotaram o limite de tentativas. Reprocesse manualmente ou dispare o reenvio
          automático para um correlation id específico.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <Input
            className="h-9 w-64"
            placeholder="Buscar correlation id…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            data-testid="security-dl-search"
          />
          <Button size="sm" variant={onlyOpen ? "default" : "outline"} onClick={() => setOnlyOpen((v) => !v)}>
            {onlyOpen ? "Somente em aberto" : "Todas"}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => void q.refetch()}>
            <RefreshCw className="mr-1 h-4 w-4" /> Atualizar
          </Button>
        </div>

        <ScrollArea className="h-72 rounded-md border">
          <div className="divide-y">
            {q.isLoading && <p className="p-4 text-sm text-muted-foreground">Carregando…</p>}
            {!q.isLoading && groups.length === 0 && (
              <p className="p-4 text-sm text-muted-foreground">Nenhuma mensagem em dead-letter.</p>
            )}
            {groups.map((g) => (
              <div key={g.correlation_id} className="space-y-1 p-3" data-testid={`security-dl-${g.correlation_id}`}>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={g.recovered ? "secondary" : "destructive"}>
                    {g.recovered ? "recuperada" : "em aberto"}
                  </Badge>
                  <code className="text-xs font-medium">{g.correlation_id}</code>
                  <span className="text-xs text-muted-foreground">{g.kind}</span>
                  {g.channels.map((c) => (
                    <Badge key={c} variant="outline">
                      {c}
                    </Badge>
                  ))}
                  <span className="text-xs text-muted-foreground">
                    {new Date(g.last_at).toLocaleString("pt-BR")}
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!enabled || busy === g.correlation_id}
                    onClick={() => void replay(g.correlation_id)}
                    data-testid="security-dl-replay"
                  >
                    <RotateCcw className="mr-1 h-3 w-3" />
                    {busy === g.correlation_id ? "Reprocessando…" : "Reprocessar"}
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={!enabled || busy === `auto-${g.correlation_id}`}
                    onClick={() => void autoRetry(g.correlation_id)}
                    data-testid="security-dl-auto-retry"
                  >
                    <Zap className="mr-1 h-3 w-3" />
                    {busy === `auto-${g.correlation_id}` ? "Processando…" : "Auto-retry"}
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">{describeDeadLetter(g)}</p>
              </div>
            ))}
          </div>
        </ScrollArea>
      </CardContent>
    </Card>
  );
}
