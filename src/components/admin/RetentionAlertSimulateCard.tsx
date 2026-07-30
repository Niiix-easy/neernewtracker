import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "sonner";
import { FlaskConical, Send } from "lucide-react";
import {
  previewRetentionAlert,
  runRetentionAlertSimulation,
} from "@/lib/retention-alert-simulate.functions";
import { recordRetentionAlertAudit } from "@/lib/retention-alert-audit.functions";

/**
 * MÓDULO INDEPENDENTE (UI) — Simulador de alerta do retention-cleanup.
 * Permite validar thresholds, severidade e canais sem esperar falha real:
 * "Prévia" não envia nada; "Simular envio" entrega marcado como simulação.
 */
type Preview = Awaited<ReturnType<typeof previewRetentionAlert>>;

export function RetentionAlertSimulateCard() {
  const [status, setStatus] = useState<"error" | "partial" | "success" | "skipped">("error");
  const [occurrences, setOccurrences] = useState(1);
  const [useCooldown, setUseCooldown] = useState(true);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);

  const payload = { status, occurrences, failedTables: [], durationMs: 1200, useCooldown };

  const doPreview = async () => {
    setBusy(true);
    try {
      const res = await previewRetentionAlert({ data: payload });
      setPreview(res);
      void recordRetentionAlertAudit({
        data: {
          action: "alert_simulation_preview",
          details: `prévia status=${status} ocorrências=${occurrences}`,
          payload,
        },
      });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha na prévia da simulação.");
    } finally {
      setBusy(false);
    }
  };

  const doSend = async () => {
    setBusy(true);
    try {
      const res = await runRetentionAlertSimulation({ data: payload });
      void recordRetentionAlertAudit({
        data: {
          action: "alert_simulation_send",
          correlationId: res.correlationId ?? null,
          channel: res.channels?.map((c) => c.channel).join(",") ?? null,
          details: res.wouldSend ? `enviada status=${status}` : `suprimida: ${res.reason ?? "sem motivo"}`,
          payload,
        },
      });
      if (res.wouldSend) {
        const okCount = res.channels.filter((c) => c.ok).length;
        toast.success(`Simulação enviada (${okCount}/${res.channels.length} canais) · ${res.correlationId}`);
      } else {
        toast.info(`Alerta suprimido: ${res.reason ?? "sem motivo"}`);
      }
      await doPreview();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao simular envio.");
    } finally {
      setBusy(false);
    }
  };

  const r = preview?.result;

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <FlaskConical className="h-4 w-4" /> Simular disparo de alerta
        </CardTitle>
        <CardDescription>
          Valide limiares, severidade e canais sem esperar uma falha real. A prévia não envia nada.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="space-y-1">
            <Label className="text-xs">Status simulado</Label>
            <Select value={status} onValueChange={(v) => setStatus(v as typeof status)}>
              <SelectTrigger className="h-9">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="error">error</SelectItem>
                <SelectItem value="partial">partial</SelectItem>
                <SelectItem value="success">success</SelectItem>
                <SelectItem value="skipped">skipped</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Falhas na janela</Label>
            <Input
              type="number"
              min={1}
              max={200}
              value={occurrences}
              onChange={(e) => setOccurrences(Math.max(1, Number(e.target.value) || 1))}
              className="h-9"
            />
          </div>
          <div className="flex items-end gap-2">
            <Switch id="sim-cooldown" checked={useCooldown} onCheckedChange={setUseCooldown} />
            <Label htmlFor="sim-cooldown" className="text-xs">
              Considerar cooldown
            </Label>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void doPreview()}>
            Ver prévia
          </Button>
          <Button size="sm" disabled={busy} onClick={() => void doSend()}>
            <Send className="mr-2 h-4 w-4" /> Simular envio
          </Button>
        </div>

        {r && (
          <div className="space-y-2 rounded-md border p-3 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={r.wouldSend ? "default" : "secondary"}>
                {r.wouldSend ? "Enviaria" : `Suprimido: ${r.reason}`}
              </Badge>
              <Badge variant="outline">severidade {r.severity}</Badge>
              <Badge variant="outline">{r.occurrences} falha(s)</Badge>
              {preview?.firstTriggering && (
                <Badge variant="outline">dispara a partir de {preview.firstTriggering} falha(s)</Badge>
              )}
            </div>
            <p className="text-muted-foreground">{r.explanation}</p>
            <div className="flex flex-wrap gap-1">
              {r.channels.length === 0 ? (
                <span className="text-xs text-muted-foreground">Nenhum canal configurado.</span>
              ) : (
                r.channels.map((c) => (
                  <Badge key={c.channel} variant="secondary" className="text-[10px]">
                    {c.channel}: {c.target}
                  </Badge>
                ))
              )}
            </div>
            <pre className="max-h-52 overflow-auto whitespace-pre-wrap rounded bg-muted/50 p-2 text-xs">
              {r.text}
            </pre>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export default RetentionAlertSimulateCard;
