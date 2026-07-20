/**
 * Modal com timeline de tentativas (1..N) de envio Slack/Email
 * associadas a uma falha de entrega. Mostra timestamps, status,
 * intervalo desde a primeira tentativa (backoff observado) e
 * marca a resolução quando presente.
 */
import { useEffect, useState } from "react";
import { toast } from "sonner";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription,
} from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { getDeliveryTimelineFn } from "@/lib/webhook-alerts.functions";

type Timeline = Awaited<ReturnType<typeof getDeliveryTimelineFn>>;

function fmtDelta(ms: number): string {
  if (ms < 1000) return `+${ms}ms`;
  const s = Math.floor(ms / 1000);
  if (s < 60) return `+${s}s`;
  const m = Math.floor(s / 60);
  return `+${m}m ${String(s % 60).padStart(2, "0")}s`;
}

function statusBadge(s: string) {
  if (s === "sent") return <Badge className="bg-emerald-600">sent</Badge>;
  if (s === "failed") return <Badge variant="destructive">failed</Badge>;
  if (s === "skipped_cooldown") return <Badge variant="outline">cooldown</Badge>;
  if (s === "skipped_disabled") return <Badge variant="outline">disabled</Badge>;
  return <Badge>{s}</Badge>;
}

export function DeliveryTimelineDialog({ failureId, open, onOpenChange }: {
  failureId: string | null;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const [data, setData] = useState<Timeline | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open || !failureId) return;
    setLoading(true);
    getDeliveryTimelineFn({ data: { failureId } })
      .then((d) => setData(d))
      .catch((e) => toast.error("Falha ao carregar timeline", { description: (e as Error).message }))
      .finally(() => setLoading(false));
  }, [open, failureId]);

  const f = data?.failure;
  const entries = data?.entries ?? [];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            Timeline de tentativas
            {f && <Badge variant="outline">{f.channel}</Badge>}
            {f?.resolved_at ? <Badge className="bg-emerald-600">resolvida</Badge> : f && <Badge variant="destructive">aberta</Badge>}
          </DialogTitle>
          <DialogDescription>
            {f ? (
              <>
                {f.kind}{f.provider && <> · provider={f.provider}</>}{f.ip && <> · ip={f.ip}</>}
                <br />
                <span className="text-xs">
                  Primeira falha: {new Date(f.first_failed_at).toLocaleString("pt-BR")} · tentativas acumuladas: {f.attempts}
                </span>
              </>
            ) : "Carregando…"}
          </DialogDescription>
        </DialogHeader>

        <ScrollArea className="max-h-[60vh] pr-3">
          {loading ? (
            <p className="text-sm text-muted-foreground py-6 text-center">Carregando…</p>
          ) : entries.length === 0 ? (
            <p className="text-sm text-muted-foreground py-6 text-center">Sem registros na janela desta falha.</p>
          ) : (
            <ol className="relative border-l ml-3 space-y-4">
              {entries.map((e) => (
                <li key={`${e.sent_at}-${e.attempt}`} className="ml-4">
                  <span className="absolute -left-1.5 h-3 w-3 rounded-full bg-primary" aria-hidden />
                  <div className="flex items-center gap-2 text-xs">
                    <span className="font-mono font-semibold">#{e.attempt}</span>
                    {statusBadge(e.status)}
                    <span className="text-muted-foreground">{new Date(e.sent_at).toLocaleString("pt-BR")}</span>
                    <span className="text-muted-foreground font-mono">{fmtDelta(e.delta_ms_from_first)}</span>
                    {e.attempts_in_msg && <Badge variant="outline">retries={e.attempts_in_msg}</Badge>}
                  </div>
                  {e.message && (
                    <pre className="mt-1 text-[11px] font-mono bg-muted p-2 rounded whitespace-pre-wrap break-all">{e.message}</pre>
                  )}
                </li>
              ))}
              {f?.resolved_at && (
                <li className="ml-4">
                  <span className="absolute -left-1.5 h-3 w-3 rounded-full bg-emerald-600" aria-hidden />
                  <div className="flex items-center gap-2 text-xs">
                    <Badge className="bg-emerald-600">resolvida</Badge>
                    <span className="text-muted-foreground">{new Date(f.resolved_at).toLocaleString("pt-BR")}</span>
                  </div>
                </li>
              )}
            </ol>
          )}
        </ScrollArea>
      </DialogContent>
    </Dialog>
  );
}
