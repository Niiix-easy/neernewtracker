/**
 * Dialog com a trilha completa de operações de um ator (agrupada por
 * operation_id): quais alterações foram feitas, em que ordem, com
 * timestamps. Também aceita abrir por operationId específico.
 */
import { useEffect, useState } from "react";
import { toast } from "sonner";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription,
} from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { listActorTrailFn } from "@/lib/webhook-alerts.functions";

type Trail = Awaited<ReturnType<typeof listActorTrailFn>>;

export function ActorTrailDialog({
  open, onOpenChange, actor, operationId,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  actor?: string | null;
  operationId?: string | null;
}) {
  const [trails, setTrails] = useState<Trail>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    listActorTrailFn({ data: {
      actor: actor ?? undefined,
      operationId: operationId ?? undefined,
      limit: 200,
    } })
      .then(setTrails)
      .catch((e) => toast.error("Falha ao carregar trilha", { description: (e as Error).message }))
      .finally(() => setLoading(false));
  }, [open, actor, operationId]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>Trilha por ator/operação</DialogTitle>
          <DialogDescription>
            {actor && <>ator: <span className="font-mono">{actor}</span></>}
            {operationId && <> · op=<span className="font-mono">{operationId.slice(0, 8)}</span></>}
          </DialogDescription>
        </DialogHeader>

        <ScrollArea className="max-h-[65vh] pr-3">
          {loading ? (
            <p className="text-sm text-muted-foreground py-6 text-center">Carregando…</p>
          ) : trails.length === 0 ? (
            <p className="text-sm text-muted-foreground py-6 text-center">Sem operações registradas.</p>
          ) : (
            <ol className="space-y-4">
              {trails.map((t) => (
                <li key={t.operation_id} className="border rounded-md p-3">
                  <div className="flex items-center gap-2 text-xs flex-wrap">
                    <Badge>op <span className="font-mono ml-1">{t.operation_id.slice(0, 8)}</span></Badge>
                    <span className="text-muted-foreground">
                      {new Date(t.started_at).toLocaleString("pt-BR")} → {new Date(t.finished_at).toLocaleTimeString("pt-BR")}
                    </span>
                    <Badge variant="outline">{t.count} evento(s)</Badge>
                    {t.actions.map((a) => <Badge key={a} variant="outline">{a}</Badge>)}
                    {t.entities.map((e) => <Badge key={e} variant="outline">{e}</Badge>)}
                  </div>
                  <div className="text-xs text-muted-foreground mt-1">
                    por {t.actor_email ?? t.actor_user_id?.slice(0, 8) ?? "?"}
                  </div>
                  <ul className="mt-2 space-y-1 text-xs">
                    {t.items.map((i) => (
                      <li key={i.id} className="flex items-center gap-2 border-l-2 pl-2">
                        <span className="text-muted-foreground w-40">{new Date(i.created_at).toLocaleTimeString("pt-BR")}</span>
                        <Badge variant="outline" className="uppercase">{i.action}</Badge>
                        <span className="font-mono">{i.entity}</span>
                        {i.kind && <>· {i.kind}</>}
                        {i.provider && <>· {i.provider}</>}
                        {i.target_ip && <>· <span className="font-mono">{i.target_ip}</span></>}
                        {i.severity && <Badge>{i.severity}</Badge>}
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ol>
          )}
        </ScrollArea>
      </DialogContent>
    </Dialog>
  );
}
