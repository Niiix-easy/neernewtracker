/**
 * Modal com diff completo (antes/depois) de uma linha do audit log.
 * Renderiza JSON key-a-key, marcando added/removed/changed.
 */
import { useMemo } from "react";
import { Badge } from "@/components/ui/badge";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription,
} from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";

type Json = unknown;
type Row = {
  id: string;
  action: "create" | "update" | "delete";
  entity: string;
  kind: string | null;
  provider: string | null;
  target_ip: string | null;
  severity: string | null;
  actor_email: string | null;
  actor_user_id: string | null;
  actor_ip: string | null;
  actor_user_agent: string | null;
  operation_id?: string | null;
  created_at: string;
  before_json: Json | null;
  after_json: Json | null;
};

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
function fmt(v: unknown): string {
  if (v === null || v === undefined) return "—";
  if (typeof v === "string") return v;
  try { return JSON.stringify(v); } catch { return String(v); }
}
function eq(a: unknown, b: unknown): boolean {
  return fmt(a) === fmt(b);
}

type DiffRow = { key: string; before: unknown; after: unknown; state: "added" | "removed" | "changed" | "unchanged" };

function computeDiff(before: Json | null, after: Json | null): DiffRow[] {
  const b = isPlainObject(before) ? before : {};
  const a = isPlainObject(after) ? after : {};
  const keys = Array.from(new Set([...Object.keys(b), ...Object.keys(a)])).sort();
  return keys.map((k) => {
    const hasB = k in b;
    const hasA = k in a;
    if (hasB && !hasA) return { key: k, before: b[k], after: undefined, state: "removed" };
    if (!hasB && hasA) return { key: k, before: undefined, after: a[k], state: "added" };
    if (!eq(b[k], a[k])) return { key: k, before: b[k], after: a[k], state: "changed" };
    return { key: k, before: b[k], after: a[k], state: "unchanged" };
  });
}

const STATE_STYLES: Record<DiffRow["state"], string> = {
  added: "bg-emerald-500/10 border-l-emerald-500",
  removed: "bg-destructive/10 border-l-destructive",
  changed: "bg-amber-500/10 border-l-amber-500",
  unchanged: "border-l-transparent",
};

export function AuditDiffDialog({ row, open, onOpenChange }: {
  row: Row | null;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const diff = useMemo(() => (row ? computeDiff(row.before_json, row.after_json) : []), [row]);
  const changed = diff.filter((d) => d.state !== "unchanged");
  const shown = changed.length > 0 ? changed : diff;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            Diff da alteração
            {row && <Badge variant="outline">{row.action}</Badge>}
            {row?.severity && <Badge>{row.severity}</Badge>}
          </DialogTitle>
          <DialogDescription>
            {row ? (
              <>
                {row.entity} · {row.kind ?? "—"}
                {row.provider && <> · provider={row.provider}</>}
                {row.target_ip && <> · ip={row.target_ip}</>}
                <br />
                <span className="text-xs">
                  {new Date(row.created_at).toLocaleString("pt-BR")} · por{" "}
                  {row.actor_email ?? row.actor_user_id?.slice(0, 8) ?? "?"}
                  {row.actor_ip && <> · {row.actor_ip}</>}
                  {row.operation_id && <> · op=<span className="font-mono">{row.operation_id.slice(0, 8)}</span></>}
                </span>
              </>
            ) : null}
          </DialogDescription>
        </DialogHeader>

        <ScrollArea className="max-h-[60vh] pr-3">
          <div className="space-y-1">
            <div className="grid grid-cols-[160px_1fr_1fr] gap-2 text-xs font-medium text-muted-foreground pb-1 border-b">
              <div>Campo</div><div>Antes</div><div>Depois</div>
            </div>
            {shown.length === 0 ? (
              <p className="text-sm text-muted-foreground py-6 text-center">Sem alterações detectadas.</p>
            ) : shown.map((d) => (
              <div
                key={d.key}
                className={`grid grid-cols-[160px_1fr_1fr] gap-2 border-l-4 pl-2 py-1 text-xs ${STATE_STYLES[d.state]}`}
              >
                <div className="font-mono truncate" title={d.key}>{d.key}</div>
                <div className="font-mono break-all whitespace-pre-wrap">{fmt(d.before)}</div>
                <div className="font-mono break-all whitespace-pre-wrap">{fmt(d.after)}</div>
              </div>
            ))}
          </div>
        </ScrollArea>
      </DialogContent>
    </Dialog>
  );
}
