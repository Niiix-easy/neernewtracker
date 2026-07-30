import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Crosshair, RefreshCw } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { getBaselineRef, saveBaselineRef, recomputeAgainstBaseline } from "@/lib/security-extras.functions";
import type { BaselineMode } from "@/lib/security-baseline-ref";

const MODE_LABEL: Record<BaselineMode, string> = {
  latest: "Execução anterior",
  run: "Execução escolhida",
  manual_list: "Lista manual",
};

const REASON_LABEL: Record<string, string> = {
  not_in_baseline: "não existia na referência",
  severity_increased: "severidade aumentou",
  reopened: "reaberto",
};

export function SecurityBaselineRefCard({ enabled }: { enabled: boolean }) {
  const getFn = useServerFn(getBaselineRef);
  const saveFn = useServerFn(saveBaselineRef);
  const recomputeFn = useServerFn(recomputeAgainstBaseline);

  const [mode, setMode] = useState<BaselineMode | null>(null);
  const [runId, setRunId] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Awaited<ReturnType<typeof recomputeAgainstBaseline>> | null>(null);

  const q = useQuery({
    queryKey: ["admin", "security-baseline-ref"],
    queryFn: async () => {
      const res = await getFn({ data: {} });
      setMode((m) => m ?? (res.ref.mode as BaselineMode));
      setRunId((r) => r ?? res.ref.run_id ?? null);
      setNote((n) => n || (res.ref.note ?? ""));
      return res;
    },
    enabled,
  });

  const runs = q.data?.runs ?? [];
  const currentMode = mode ?? "latest";

  async function save() {
    setBusy(true);
    try {
      const chosen = runs.find((r) => r.id === runId) ?? null;
      await saveFn({
        data: {
          mode: currentMode,
          run_id: currentMode === "run" ? runId : null,
          correlation_id: currentMode === "run" ? (chosen?.correlation_id ?? null) : null,
          note: note.trim() || null,
        },
      });
      toast.success("Linha de base atualizada.");
      await q.refetch();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao salvar linha de base.");
    } finally {
      setBusy(false);
    }
  }

  async function recompute() {
    setBusy(true);
    try {
      const res = await recomputeFn({ data: {} });
      setResult(res);
      toast.success(
        res.newFindings.length
          ? `${res.newFindings.length} achado(s) novo(s) em relação à referência.`
          : "Nenhum achado novo em relação à referência.",
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao recalcular.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Linha de base do scan</CardTitle>
        <CardDescription>
          Escolha qual execução anterior serve de referência e recalcule quais achados são “novos”.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">{q.data?.description ?? "Carregando…"}</p>

        <div className="flex flex-wrap gap-2">
          {(Object.keys(MODE_LABEL) as BaselineMode[]).map((m) => (
            <Button key={m} size="sm" variant={currentMode === m ? "default" : "outline"} onClick={() => setMode(m)}>
              {MODE_LABEL[m]}
            </Button>
          ))}
        </div>

        {currentMode === "run" && (
          <ScrollArea className="h-44 rounded-md border">
            <div className="divide-y">
              {runs.length === 0 && (
                <p className="p-3 text-sm text-muted-foreground">Nenhuma execução registrada.</p>
              )}
              {runs.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setRunId(r.id)}
                  className={`flex w-full flex-wrap items-center gap-2 p-2 text-left text-xs hover:bg-muted/50 ${
                    runId === r.id ? "bg-muted" : ""
                  }`}
                >
                  <Badge variant={runId === r.id ? "default" : "outline"}>{r.source}</Badge>
                  <code>{r.correlation_id}</code>
                  <span className="text-muted-foreground">{new Date(r.started_at).toLocaleString("pt-BR")}</span>
                  <span className="text-muted-foreground">{r.remaining_findings} restante(s)</span>
                </button>
              ))}
            </div>
          </ScrollArea>
        )}

        <div className="space-y-1">
          <Label htmlFor="baseline-note">Nota da referência (opcional)</Label>
          <Input
            id="baseline-note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Ex.: congelado após a auditoria de julho."
          />
        </div>

        <div className="flex flex-wrap gap-2">
          <Button disabled={busy} onClick={() => void save()}>
            Salvar linha de base
          </Button>
          <Button variant="outline" disabled={busy} onClick={() => void recompute()}>
            <Crosshair className="mr-1 h-4 w-4" /> Recalcular novos
          </Button>
          <Button variant="ghost" disabled={busy} onClick={() => void q.refetch()}>
            <RefreshCw className="mr-1 h-4 w-4" /> Atualizar
          </Button>
        </div>

        {result && (
          <div className="rounded-md border p-3 text-sm">
            <p className="mb-2 text-muted-foreground">
              Comparando {result.current?.correlation_id ?? "—"} com {result.baseline?.correlation_id ?? "—"} ·{" "}
              {result.newFindings.length} novo(s) de {result.currentCount} achado(s).
            </p>
            <div className="space-y-1">
              {result.newFindings.map((f) => (
                <div key={f.internal_id} className="flex flex-wrap items-center gap-2 text-xs">
                  <Badge variant={f.severity === "error" || f.severity === "critical" ? "destructive" : "secondary"}>
                    {f.severity}
                  </Badge>
                  <code>{f.internal_id}</code>
                  <span className="text-muted-foreground">{REASON_LABEL[f.reason] ?? f.reason}</span>
                </div>
              ))}
              {result.newFindings.length === 0 && (
                <p className="text-xs text-muted-foreground">Nada novo em relação à referência escolhida.</p>
              )}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
