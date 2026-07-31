/**
 * Reconhecimento (ack) dos alertas operacionais de health 503.
 *
 * Enquanto o ack estiver ativo e a condição não mudar, o dispatcher não
 * envia novas notificações de `health_down`.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { BellOff, BellRing } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { ackHealthAlert, clearHealthAck, getHealthAck } from "@/lib/security-extras.functions";

const PRESETS = [15, 60, 240, 720];

export function SecurityHealthAckCard({ enabled }: { enabled: boolean }) {
  const getFn = useServerFn(getHealthAck);
  const ackFn = useServerFn(ackHealthAlert);
  const clearFn = useServerFn(clearHealthAck);
  const [minutes, setMinutes] = useState(60);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const q = useQuery({
    queryKey: ["admin", "security-health-ack"],
    queryFn: () => getFn({ data: {} }),
    enabled,
    refetchInterval: 120_000,
  });

  const active = Boolean(q.data?.ack && Date.parse(q.data.ack.until) > Date.now());

  async function ack(mins: number) {
    setBusy(true);
    try {
      const res = await ackFn({ data: { minutes: mins, note: note || undefined } });
      toast.success(res.description);
      await q.refetch();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao reconhecer o alerta.");
    } finally {
      setBusy(false);
    }
  }

  async function clear() {
    setBusy(true);
    try {
      await clearFn({ data: {} });
      toast.success("Ack removido — alertas voltam a ser enviados.");
      await q.refetch();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao remover o ack.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card data-testid="security-health-ack-card">
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          {active ? <BellOff className="h-4 w-4" /> : <BellRing className="h-4 w-4" />} Ack de alertas de health
          <Badge variant={active ? "secondary" : "outline"}>{active ? "silenciado" : "ativo"}</Badge>
        </CardTitle>
        <CardDescription>
          Reconheça o alerta de health 503 por uma janela de tempo para evitar notificações repetidas. O
          silêncio é cancelado automaticamente se a condição dos módulos mudar.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="rounded-md bg-muted/40 p-2 text-xs text-muted-foreground" data-testid="security-health-ack-state">
          {q.data?.description ?? "Carregando…"}
        </p>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor="ack-minutes">Janela (minutos)</Label>
            <Input
              id="ack-minutes"
              type="number"
              min={5}
              max={1440}
              value={minutes}
              onChange={(e) => setMinutes(Number(e.target.value))}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="ack-note">Observação (opcional)</Label>
            <Input
              id="ack-note"
              placeholder="ex.: manutenção programada do banco"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {PRESETS.map((m) => (
            <Button key={m} size="sm" variant="outline" disabled={!enabled || busy} onClick={() => void ack(m)}>
              {m >= 60 ? `${m / 60}h` : `${m}min`}
            </Button>
          ))}
          <Button size="sm" disabled={!enabled || busy} onClick={() => void ack(minutes)} data-testid="security-health-ack">
            Reconhecer
          </Button>
          <Button size="sm" variant="ghost" disabled={!enabled || busy || !active} onClick={() => void clear()}>
            Remover ack
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
