/**
 * Progresso e retomada de exports assinados grandes.
 *
 * Mostra a capacidade do perfil (linhas máximas, lote permitido), a
 * estimativa de tamanho antes do download e o estado dos checkpoints
 * (em andamento, parcial, concluído) com botão de retomar.
 */
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Ban, Gauge, Loader2, PlayCircle, RefreshCw, Trash2 } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import {
  createSignedTrailExport,
  deleteExportCheckpoint,
  estimateTrailExport,
  getMyExportCapability,
  listExportCheckpoints,
} from "@/lib/trail-export-signed.functions";
import { cancelSignedExport } from "@/lib/export-controls.functions";

type Checkpoint = {
  id: string;
  export_key: string;
  format: string;
  correlation_ids: string[];
  rows_emitted: number;
  bytes_emitted: number;
  estimated_rows: number | null;
  status: string;
  last_error: string | null;
  updated_at: string;
};

type Capability = Awaited<ReturnType<typeof getMyExportCapability>>;
type Estimate = Awaited<ReturnType<typeof estimateTrailExport>>;

const fmtBytes = (n: number) =>
  n > 1_048_576 ? `${(n / 1_048_576).toFixed(1)} MB` : `${Math.max(0, Math.round(n / 1024))} KB`;

const STATUS_LABEL: Record<string, string> = {
  running: "Em andamento",
  partial: "Truncado / interrompido",
  completed: "Concluído",
  failed: "Falhou",
  canceled: "Cancelado",
};

export function ExportProgressCard({
  selected,
  format,
  includeArchive,
}: {
  selected: string[];
  format: "csv" | "json";
  includeArchive: boolean;
}) {
  const [cap, setCap] = useState<Capability | null>(null);
  const [checkpoints, setCheckpoints] = useState<Checkpoint[]>([]);
  const [estimate, setEstimate] = useState<Estimate | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const [c, list] = await Promise.all([
        getMyExportCapability(),
        listExportCheckpoints(),
      ]);
      setCap(c);
      setCheckpoints(list as unknown as Checkpoint[]);
    } catch {
      /* silencioso: card auxiliar */
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function runEstimate() {
    if (selected.length === 0) {
      toast.error("Selecione ao menos uma correlação.");
      return;
    }
    setBusy(true);
    try {
      const res = await estimateTrailExport({
        data: { correlationIds: selected, format, includeArchive, from: null, to: null },
      });
      setEstimate(res);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao estimar export");
    } finally {
      setBusy(false);
    }
  }

  async function resume(cp: Checkpoint) {
    setBusy(true);
    try {
      const res = await createSignedTrailExport({
        data: {
          correlationIds: cp.correlation_ids,
          offset: 0,
          limit: 50_000,
          format: cp.format === "json" ? "json" : "csv",
          includeArchive,
          from: null,
          to: null,
          sources: [],
          errorTypes: [],
          search: null,
          ttlSeconds: 900,
          resume: true,
        },
      });
      window.location.href = `${window.location.origin}${res.path}`;
      toast.success("Retomando o download a partir do último checkpoint.");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao retomar export");
    } finally {
      setBusy(false);
    }
  }

  async function discard(id: string) {
    try {
      await deleteExportCheckpoint({ data: { id } });
      setCheckpoints((s) => s.filter((c) => c.id !== id));
      toast.success("Checkpoint descartado.");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao descartar");
    }
  }

  /** Cancela um download em andamento; o streaming encerra no próximo checkpoint. */
  async function cancel(id: string) {
    const reason =
      window.prompt("Motivo do cancelamento (registrado na auditoria):", "Cancelado pelo administrador") ??
      null;
    if (reason === null) return;
    try {
      await cancelSignedExport({ data: { checkpointId: id, reason: reason || "Cancelado pelo administrador" } });
      toast.success("Cancelamento solicitado e registrado na auditoria.");
      await refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao cancelar export");
    }
  }


  return (
    <Card data-testid="export-progress-card">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Gauge className="h-4 w-4" /> Progresso e retomada de exports
          {cap && (
            <Badge variant={cap.canExport ? "secondary" : "destructive"}>
              {cap.source === "admin"
                ? "admin"
                : cap.canExport
                  ? `privilégio · até ${cap.maxRows.toLocaleString()} linhas`
                  : "sem permissão"}
            </Badge>
          )}
          {cap && !cap.canBatch && <Badge variant="outline">lote bloqueado</Badge>}
          <Button size="sm" variant="ghost" className="ml-auto" onClick={() => void refresh()}>
            <RefreshCw className="h-4 w-4" />
          </Button>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => void runEstimate()} disabled={busy}>
            {busy ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : null}
            Estimar tamanho ({selected.length})
          </Button>
          {estimate && (
            <p className="text-xs text-muted-foreground" data-testid="export-estimate">
              ~{estimate.rows.toLocaleString()} linhas · {fmtBytes(estimate.estimatedBytes)}
              {estimate.willTruncate
                ? ` · será truncado em ${estimate.maxRows.toLocaleString()} linhas`
                : ""}
            </p>
          )}
        </div>

        {checkpoints.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nenhum download em andamento.</p>
        ) : (
          <div className="space-y-3">
            {checkpoints.map((cp) => {
              const total = cp.estimated_rows ?? 0;
              const pct = total > 0 ? Math.min(100, Math.round((cp.rows_emitted / total) * 100)) : null;
              return (
                <div key={cp.id} className="rounded border p-3 space-y-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant={cp.status === "completed" ? "secondary" : cp.status === "failed" || cp.status === "canceled" ? "destructive" : "outline"}>
                      {STATUS_LABEL[cp.status] ?? cp.status}
                    </Badge>
                    <span className="font-mono">{cp.format.toUpperCase()}</span>
                    <span className="text-muted-foreground">
                      {cp.correlation_ids.length} correlação(ões) · {cp.rows_emitted.toLocaleString()} linhas ·{" "}
                      {fmtBytes(cp.bytes_emitted)}
                    </span>
                    <span className="ml-auto text-muted-foreground">
                      {new Date(cp.updated_at).toLocaleString()}
                    </span>
                  </div>
                  {pct !== null && <Progress value={pct} className="h-2" />}
                  {cp.last_error && <p className="text-destructive break-all">{cp.last_error}</p>}
                  <div className="flex gap-2">
                    {cp.status !== "completed" && cp.status !== "canceled" && (
                      <Button size="sm" onClick={() => void resume(cp)} disabled={busy}>
                        <PlayCircle className="h-4 w-4 mr-1" /> Retomar
                      </Button>
                    )}
                    {(cp.status === "running" || cp.status === "partial") && (
                      <Button size="sm" variant="destructive" onClick={() => void cancel(cp.id)}>
                        <Ban className="h-4 w-4 mr-1" /> Cancelar
                      </Button>
                    )}
                    <Button size="sm" variant="ghost" onClick={() => void discard(cp.id)}>
                      <Trash2 className="h-4 w-4 mr-1" /> Descartar
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
