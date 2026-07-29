/**
 * Saúde da entrega de alertas por canal (Slack/Webhook e e-mail interno):
 * taxa de sucesso, tentativas médias até entregar, latência e fila de
 * dead-letter com reenvio manual.
 */
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Inbox, Loader2, RefreshCw, Send } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  getAlertChannelMetrics,
  replayAlertDeadLetter,
  resolveAlertDeadLetter,
} from "@/lib/alert-delivery.functions";

type Data = Awaited<ReturnType<typeof getAlertChannelMetrics>>;

const CHANNEL_LABEL: Record<string, string> = {
  webhook: "Slack / Webhook",
  email: "E-mail interno",
};

export function AlertChannelMetricsCard({ windowHours = 24 }: { windowHours?: number }) {
  const [data, setData] = useState<Data | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    try {
      setData(await getAlertChannelMetrics({ data: { windowHours } }));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao carregar métricas de alertas");
    } finally {
      setBusy(false);
    }
  }, [windowHours]);

  useEffect(() => {
    void load();
  }, [load]);

  async function replay(id: string) {
    try {
      const res = await replayAlertDeadLetter({ data: { id } });
      toast[res.delivered ? "success" : "error"](
        res.delivered
          ? `Alerta reenviado em ${res.attempts} tentativa(s).`
          : "Reenvio falhou novamente — item mantido na dead-letter.",
      );
      void load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao reenviar");
    }
  }

  async function resolve(id: string) {
    try {
      await resolveAlertDeadLetter({ data: { id } });
      toast.success("Item marcado como resolvido.");
      void load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao resolver");
    }
  }

  return (
    <Card data-testid="alert-channel-metrics">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Send className="h-4 w-4" /> Entrega de alertas por canal ({windowHours}h)
          <Button size="sm" variant="ghost" className="ml-auto" onClick={() => void load()} disabled={busy}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
          </Button>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {(data?.channels.length ?? 0) === 0 ? (
          <p className="text-sm text-muted-foreground">Nenhuma entrega registrada no período.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-muted-foreground">
                <tr>
                  <th className="py-1 pr-3">Canal</th>
                  <th className="py-1 pr-3">Tentativas</th>
                  <th className="py-1 pr-3">Sucesso</th>
                  <th className="py-1 pr-3">Retries/entrega</th>
                  <th className="py-1 pr-3">Latência</th>
                  <th className="py-1 pr-3">Dead-letter</th>
                </tr>
              </thead>
              <tbody>
                {data!.channels.map((c) => (
                  <tr key={c.channel} className="border-t">
                    <td className="py-1 pr-3">{CHANNEL_LABEL[c.channel] ?? c.channel}</td>
                    <td className="py-1 pr-3">{c.attempts}</td>
                    <td className={`py-1 pr-3 ${c.successPct < 90 ? "text-destructive" : ""}`}>
                      {c.successPct}%
                    </td>
                    <td className="py-1 pr-3">{c.avgAttemptsToDeliver}</td>
                    <td className="py-1 pr-3">{c.avgLatencyMs} ms</td>
                    <td className="py-1 pr-3">{c.deadLettered}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div>
          <p className="mb-2 flex items-center gap-2 text-sm font-medium">
            <Inbox className="h-4 w-4" /> Dead-letter pendente
            <Badge variant="secondary">{data?.deadLetters.length ?? 0}</Badge>
          </p>
          {(data?.deadLetters.length ?? 0) === 0 ? (
            <p className="text-sm text-muted-foreground">Nada pendente — todos os alertas foram entregues.</p>
          ) : (
            <div className="space-y-2">
              {data!.deadLetters.map((d: any) => (
                <div key={d.id} className="rounded border p-2 text-xs space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="outline">{CHANNEL_LABEL[d.channel] ?? d.channel}</Badge>
                    <span className="font-mono break-all">{d.correlation_id}</span>
                    <span className="text-muted-foreground">· {d.metric} · {d.attempts} tentativas</span>
                    <span className="ml-auto text-muted-foreground">
                      {new Date(d.created_at).toLocaleString()}
                    </span>
                  </div>
                  {d.last_error && <p className="text-destructive break-all">{d.last_error}</p>}
                  <div className="flex gap-2">
                    <Button size="sm" onClick={() => void replay(d.id)}>Reenviar</Button>
                    <Button size="sm" variant="ghost" onClick={() => void resolve(d.id)}>
                      Marcar resolvido
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
