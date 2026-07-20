/**
 * Banner de falhas de entrega recorrentes: mostra entregas abertas cujo
 * número de tentativas atinge o threshold configurado em webhook_settings.
 * Cada item leva ao timeline dessa falha (usa DeliveryTimelineDialog).
 */
import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Loader2, Send } from "lucide-react";
import { toast } from "sonner";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { listRecurringFailuresFn, resendRecurringFailureFn } from "@/lib/webhook-alerts.functions";

type Data = Awaited<ReturnType<typeof listRecurringFailuresFn>>;

export function RecurringFailuresBanner({ onOpenTimeline }: {
  onOpenTimeline: (failureId: string) => void;
}) {
  const [data, setData] = useState<Data | null>(null);
  const [resending, setResending] = useState<string | null>(null);

  const resend = useCallback(async (failureId: string) => {
    setResending(failureId);
    try {
      const r = await resendRecurringFailureFn({ data: { failureId } });
      if (r.ok) toast.success("Notificação reenviada", { description: `Falha ${failureId.slice(0, 8)} · registrada em subscription_events` });
      else toast.error("Falha ao reenviar", { description: r.slack?.error ?? r.email?.error ?? "erro desconhecido" });
      await load();
    } catch (e) {
      toast.error("Erro no reenvio", { description: (e as Error).message });
    } finally {
      setResending(null);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const load = useCallback(async () => {
    try {
      const d = await listRecurringFailuresFn({ data: { limit: 20 } });
      setData(d);
    } catch {
      // silencioso — banner é opcional
    }
  }, []);

  useEffect(() => {
    void load();
    const t = window.setInterval(() => void load(), 60_000);
    return () => window.clearInterval(t);
  }, [load]);

  if (!data || data.items.length === 0) return null;

  return (
    <Alert variant="destructive" className="border-destructive/40">
      <AlertTriangle className="h-4 w-4" />
      <AlertTitle className="flex items-center gap-2">
        Falhas de entrega recorrentes
        <Badge variant="outline">{data.items.length}</Badge>
        <span className="text-xs font-normal opacity-80">threshold ≥ {data.threshold} tentativas</span>
      </AlertTitle>
      <AlertDescription>
        <ul className="mt-2 space-y-1 text-xs">
          {data.items.slice(0, 6).map((f) => (
            <li key={f.id} className="flex items-center justify-between gap-2">
              <span>
                <Badge variant="outline" className="mr-1">{f.channel}</Badge>
                <span className="font-mono">{f.kind}</span>
                {f.provider && <> · {f.provider}</>}
                {f.ip && <> · <span className="font-mono">{f.ip}</span></>}
                {" "}· <strong>{f.attempts}</strong> tentativas
                {f.last_error && <> · <span className="opacity-80">{f.last_error.slice(0, 80)}</span></>}
              </span>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={resending === f.id}
                  onClick={() => void resend(f.id)}
                >
                  {resending === f.id ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <Send className="mr-1 h-3 w-3" />}
                  Reenviar
                </Button>
                <Button size="sm" variant="outline" onClick={() => onOpenTimeline(f.id)}>
                  Ver timeline
                </Button>
              </div>
            </li>
          ))}
          {data.items.length > 6 && (
            <li className="text-xs opacity-70">…e mais {data.items.length - 6} falhas.</li>
          )}
        </ul>
      </AlertDescription>
    </Alert>
  );
}
