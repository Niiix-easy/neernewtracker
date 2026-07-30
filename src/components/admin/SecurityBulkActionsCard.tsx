import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  buildBulkPlan,
  describeBulkSummary,
  summarizeBulk,
  type BulkItemInput,
} from "@/lib/security-bulk-actions";
import { resolveNotes, describeNotes } from "@/lib/security-decision-notes";
import { bulkUpdateFindings } from "@/lib/security-scan-ops.functions";
import { listScanFindings } from "@/lib/security-rescan.functions";

export type BulkCandidate = {
  scanner_name: string;
  internal_id: string;
  finding_name?: string | null;
  severity: string;
  accepted: boolean;
};

export function SecurityBulkActionsCard({ enabled }: { enabled: boolean }) {
  const run = useServerFn(bulkUpdateFindings);
  const listFn = useServerFn(listScanFindings);
  const findingsQuery = useQuery({
    queryKey: ["admin", "security-scan-findings"],
    queryFn: () => listFn(),
    enabled,
  });
  const findings = ((findingsQuery.data?.findings ?? []) as any[]).map((f) => ({
    scanner_name: f.scanner_name,
    internal_id: f.internal_id,
    finding_name: f.finding_name,
    severity: f.severity,
    accepted: !!f.accepted,
  })) as BulkCandidate[];
  const onDone = () => void findingsQuery.refetch();
  const [mode, setMode] = useState<"accept" | "revoke">("accept");
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [shared, setShared] = useState("");
  const [perItem, setPerItem] = useState<Record<string, string>>({});
  const [sharedNote, setSharedNote] = useState("");
  const [perItemNote, setPerItemNote] = useState<Record<string, string>>({});
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return findings
      .filter((f) => (mode === "accept" ? !f.accepted : f.accepted))
      .filter((f) => !q || f.internal_id.toLowerCase().includes(q) || (f.finding_name ?? "").toLowerCase().includes(q));
  }, [findings, mode, query]);

  const chosen = visible.filter((f) => selected[f.internal_id]);

  const plan = useMemo(() => {
    const items: BulkItemInput[] = chosen.map((f) => ({
      scanner_name: f.scanner_name,
      internal_id: f.internal_id,
      finding_name: f.finding_name ?? null,
      severity: f.severity,
      rationale: perItem[f.internal_id],
    }));
    return buildBulkPlan({ mode, items, sharedRationale: shared });
  }, [chosen, mode, perItem, shared]);

  const notes = useMemo(
    () =>
      resolveNotes({
        internalIds: plan.items.map((i) => i.internal_id),
        perItem: perItemNote,
        shared: sharedNote,
      }),
    [plan.items, perItemNote, sharedNote],
  );
  const noteFor = (id: string) => notes.find((n) => n.internal_id === id)?.note ?? null;

  async function submit() {
    if (!plan.items.length) {
      toast.error("Nenhum item válido — informe uma justificativa por item ou para a seleção.");
      return;
    }
    setBusy(true);
    try {
      const res = await run({
        data: {
          mode,
          items: plan.items.map((i) => ({
            scanner_name: i.scanner_name,
            internal_id: i.internal_id,
            finding_name: i.finding_name ?? null,
            severity: i.severity ?? null,
            rationale: i.rationale,
            note: noteFor(i.internal_id),
          })),
          appUrl: typeof window !== "undefined" ? window.location.origin : undefined,
        },
      });
      const summary = summarizeBulk(plan, res.outcomes);
      toast.success(`${describeBulkSummary(summary)} · ${describeNotes(notes)}`, {
        description: `Correlation: ${res.correlationId}${res.notify?.sent?.length ? ` · Notificado: ${res.notify.sent.join(", ")}` : ""}`,
      });
      setSelected({});
      setPerItem({});
      setShared("");
      setPerItemNote({});
      setSharedNote("");
      onDone?.();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha na ação em lote");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Ações em lote</CardTitle>
        <CardDescription>
          Aceite ou revogue vários internal_ids de uma vez. A justificativa pode ser única para a seleção
          ou individual por item (o individual prevalece).
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant={mode === "accept" ? "default" : "outline"} onClick={() => setMode("accept")}>
            Aceitar como intencional
          </Button>
          <Button size="sm" variant={mode === "revoke" ? "default" : "outline"} onClick={() => setMode("revoke")}>
            Revogar aceite
          </Button>
          <Input
            className="h-9 w-56"
            placeholder="Buscar internal_id…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              setSelected(Object.fromEntries(visible.map((f) => [f.internal_id, true])))
            }
          >
            Selecionar todos ({visible.length})
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setSelected({})}>
            Limpar
          </Button>
        </div>

        <div className="space-y-1">
          <Label htmlFor="shared-rationale">
            Justificativa da seleção {mode === "accept" ? "(mín. 20 caracteres)" : "(mín. 10 caracteres)"}
          </Label>
          <Textarea
            id="shared-rationale"
            rows={2}
            value={shared}
            onChange={(e) => setShared(e.target.value)}
            placeholder="Ex.: tabelas de telemetria são fail-closed por desenho; leitura anônima já revogada."
          />
        </div>

        <div className="space-y-1">
          <Label htmlFor="shared-note">Notas adicionais da seleção (opcional)</Label>
          <Textarea
            id="shared-note"
            rows={2}
            value={sharedNote}
            onChange={(e) => setSharedNote(e.target.value)}
            placeholder="Contexto extra, prazo de revisão, ticket relacionado… Aparece nos exports e no diff do histórico."
          />
        </div>

        <ScrollArea className="h-72 rounded-md border">
          <div className="divide-y">
            {visible.length === 0 && (
              <p className="p-4 text-sm text-muted-foreground">Nenhum achado nessa condição.</p>
            )}
            {visible.map((f) => (
              <div key={f.internal_id} className="flex items-start gap-3 p-3">
                <Checkbox
                  className="mt-1"
                  checked={!!selected[f.internal_id]}
                  onCheckedChange={(v) =>
                    setSelected((s) => ({ ...s, [f.internal_id]: v === true }))
                  }
                  aria-label={`Selecionar ${f.internal_id}`}
                />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <code className="text-xs font-medium">{f.internal_id}</code>
                    <Badge variant={f.severity === "error" ? "destructive" : "secondary"}>{f.severity}</Badge>
                  </div>
                  {f.finding_name && (
                    <p className="truncate text-xs text-muted-foreground">{f.finding_name}</p>
                  )}
                  {selected[f.internal_id] && (
                    <Textarea
                      rows={2}
                      className="text-xs"
                      placeholder="Justificativa específica (opcional)"
                      value={perItem[f.internal_id] ?? ""}
                      onChange={(e) => setPerItem((p) => ({ ...p, [f.internal_id]: e.target.value }))}
                    />
                  )}
                  {selected[f.internal_id] && (
                    <Textarea
                      rows={2}
                      className="text-xs"
                      placeholder="Notas adicionais deste internal_id (opcional)"
                      value={perItemNote[f.internal_id] ?? ""}
                      onChange={(e) => setPerItemNote((p) => ({ ...p, [f.internal_id]: e.target.value }))}
                    />
                  )}
                </div>
              </div>
            ))}
          </div>
        </ScrollArea>

        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span className="text-muted-foreground">
            {plan.items.length} pronto(s) · {plan.invalid.length} sem justificativa válida · {notes.length} com nota
          </span>
          <Button disabled={busy || plan.items.length === 0} onClick={submit}>
            {busy ? "Processando…" : mode === "accept" ? "Aceitar selecionados" : "Revogar selecionados"}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
