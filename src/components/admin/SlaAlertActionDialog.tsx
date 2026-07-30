/**
 * MÓDULO INDEPENDENTE — Diálogo de reconhecimento e resolução de alerta de SLA.
 * Registra usuário, horário e a observação do motivo da correção.
 */
import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { validateAlertNote, type SlaAlertRow } from "@/lib/sla-alerts";
import { acknowledgeSlaAlert, resolveSlaAlert } from "@/lib/sla-alerts.functions";

export function SlaAlertActionDialog({
  alert,
  action,
  onClose,
  onDone,
}: {
  alert: SlaAlertRow | null;
  action: "ack" | "resolve";
  onClose: () => void;
  onDone: () => void | Promise<void>;
}) {
  const ack = useServerFn(acknowledgeSlaAlert);
  const resolve = useServerFn(resolveSlaAlert);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const invalid = validateAlertNote(note, action);
  const isResolve = action === "resolve";

  const submit = async () => {
    setBusy(true);
    try {
      const res = isResolve
        ? await resolve({ data: { id: alert!.id, note } })
        : await ack({ data: { id: alert!.id, note } });
      if (!res.ok) {
        toast.error(res.error ?? "Não foi possível concluir a ação.");
        return;
      }
      toast.success(isResolve ? "Alerta resolvido." : "Alerta reconhecido.");
      setNote("");
      onClose();
      await onDone();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={!!alert} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{isResolve ? "Resolver alerta" : "Reconhecer alerta"}</DialogTitle>
          <DialogDescription>
            {alert?.profile_name} — {alert?.condition}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <Label htmlFor="sla-note">
            {isResolve ? "Motivo da correção (obrigatório)" : "Observação (opcional)"}
          </Label>
          <Textarea
            id="sla-note"
            data-testid="sla-alert-note"
            rows={4}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={isResolve ? "O que foi feito para corrigir?" : "Contexto do reconhecimento"}
          />
          {note.length > 0 && invalid && <p className="text-xs text-destructive">{invalid}</p>}
          <p className="text-xs text-muted-foreground">
            Seu usuário e o horário são registrados automaticamente junto com a observação.
          </p>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancelar
          </Button>
          <Button data-testid="sla-alert-confirm" onClick={() => void submit()} disabled={busy || !!invalid}>
            {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {isResolve ? "Registrar resolução" : "Reconhecer"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
