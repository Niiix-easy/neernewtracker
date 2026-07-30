/**
 * MÓDULO INDEPENDENTE — Histórico de versões de um perfil de SLA com rollback.
 */
import { useCallback, useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Loader2, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { describeRollback, diffSnapshots, type SlaProfileVersion } from "@/lib/sla-profile-versions";
import { listSlaProfileVersions, rollbackSlaProfile } from "@/lib/sla-profile-versions.functions";
import type { SlaProfile } from "@/lib/sla-profiles";

export function SlaProfileVersionsDialog({
  profile,
  onClose,
  onRestored,
}: {
  profile: SlaProfile | null;
  onClose: () => void;
  onRestored: () => void | Promise<void>;
}) {
  const list = useServerFn(listSlaProfileVersions);
  const rollback = useServerFn(rollbackSlaProfile);
  const [rows, setRows] = useState<SlaProfileVersion[]>([]);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!profile) return;
    setBusy(true);
    try {
      const res = await list({ data: { profileId: profile.id } });
      if (res.error) toast.error(res.error);
      setRows(res.rows);
    } finally {
      setBusy(false);
    }
  }, [list, profile]);

  useEffect(() => {
    void load();
  }, [load]);

  const restore = async (v: SlaProfileVersion) => {
    setBusy(true);
    try {
      const res = await rollback({ data: { versionId: v.id } });
      if (!res.ok) {
        toast.error(res.error ?? "Não foi possível restaurar.");
        return;
      }
      toast.success(`Restaurado como v${res.version}.`);
      await load();
      await onRestored();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={!!profile} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Histórico de versões</DialogTitle>
          <DialogDescription>{profile?.name}</DialogDescription>
        </DialogHeader>
        {busy && <Loader2 className="h-4 w-4 animate-spin" />}
        <div className="max-h-[60vh] space-y-3 overflow-y-auto">
          {!busy && rows.length === 0 && (
            <p className="text-sm text-muted-foreground">Nenhuma versão registrada ainda.</p>
          )}
          {rows.map((v, i) => {
            const previous = rows[i + 1];
            const changes = previous ? diffSnapshots(previous.snapshot, v.snapshot) : [];
            const isCurrent = i === 0;
            return (
              <div key={v.id} className="rounded-md border p-3" data-testid={`sla-version-${v.version}`}>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <Badge variant={isCurrent ? "default" : "secondary"}>v{v.version}</Badge>
                      {isCurrent && <span className="text-xs text-muted-foreground">versão atual</span>}
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {new Date(v.created_at).toLocaleString("pt-BR")}
                      {v.actor_email ? ` — ${v.actor_email}` : ""}
                    </p>
                    {v.change_note && <p className="mt-1 text-sm">{v.change_note}</p>}
                    {changes.length > 0 && (
                      <ul className="mt-2 space-y-0.5 text-xs text-muted-foreground">
                        {changes.map((c) => (
                          <li key={c.field}>
                            {c.field}: {String(c.from ?? "—")} → {String(c.to ?? "—")}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                  {!isCurrent && (
                    <Button
                      size="sm"
                      variant="outline"
                      data-testid={`rollback-${v.version}`}
                      disabled={busy}
                      title={rows[0] ? describeRollback(rows[0].snapshot, v) : undefined}
                      onClick={() => void restore(v)}
                    >
                      <RotateCcw className="mr-1 h-3 w-3" />
                      Restaurar
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </DialogContent>
    </Dialog>
  );
}
