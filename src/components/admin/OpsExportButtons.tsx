/**
 * MÓDULO INDEPENDENTE — Botões de exportação assíncrona (CSV/JSON) com
 * progresso e cancelamento, reutilizáveis nos painéis operacionais.
 */
import { useCallback, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Download, Loader2, X } from "lucide-react";
import { toast } from "sonner";
import { runOpsExport, type OpsExportFormat, type OpsExportProgress } from "@/lib/ops-export";

export type OpsExportColumn<T> = { key: string; label: string; value: (row: T) => unknown };

export function OpsExportButtons<T>({
  rows,
  name,
  columns,
  disabled,
}: {
  rows: T[];
  name: string;
  columns: OpsExportColumn<T>[];
  disabled?: boolean;
}) {
  const [progress, setProgress] = useState<OpsExportProgress | null>(null);
  const signalRef = useRef<{ aborted: boolean }>({ aborted: false });

  const run = useCallback(
    async (format: OpsExportFormat) => {
      if (rows.length === 0) {
        toast.info("Não há linhas para exportar com os filtros atuais.");
        return;
      }
      signalRef.current = { aborted: false };
      setProgress({ processed: 0, total: rows.length, pct: 0, phase: "preparando" });

      const result = await runOpsExport<T>({
        rows,
        format,
        name,
        columns,
        chunkSize: 100,
        onProgress: setProgress,
        signal: signalRef.current,
        yieldFn: () => new Promise((r) => setTimeout(r, 0)),
      });

      setProgress(null);

      if (result.canceled) {
        toast.info("Exportação cancelada.");
        return;
      }

      const blob = new Blob([result.content], { type: result.mime });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = result.filename;
      a.click();
      URL.revokeObjectURL(url);
      toast.success(`${result.rows} linha(s) exportada(s) em ${result.durationMs} ms.`);
    },
    [rows, name, columns],
  );

  const busy = progress !== null;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" onClick={() => run("csv")} disabled={disabled || busy}>
          {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Download className="mr-2 h-4 w-4" />}
          Exportar CSV
        </Button>
        <Button variant="outline" size="sm" onClick={() => run("json")} disabled={disabled || busy}>
          <Download className="mr-2 h-4 w-4" />
          Exportar JSON
        </Button>
        {busy && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              signalRef.current.aborted = true;
            }}
          >
            <X className="mr-2 h-4 w-4" />
            Cancelar
          </Button>
        )}
      </div>
      {busy && (
        <div className="w-full max-w-sm space-y-1">
          <Progress value={progress!.pct} />
          <p className="text-xs text-muted-foreground">
            {progress!.phase} — {progress!.processed}/{progress!.total} ({progress!.pct}%)
          </p>
        </div>
      )}
    </div>
  );
}
