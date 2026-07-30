import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { Download } from "lucide-react";
import type { RetentionRunRow } from "@/lib/retention-metrics";
import {
  aggregateByTable,
  buildTraceExport,
  traceRowsForRuns,
  type TraceExportFormat,
} from "@/lib/retention-trace-export";

/**
 * MÓDULO INDEPENDENTE (UI) — Exportação CSV/JSON do tracing por tabela
 * (tempo/linhas/status) junto das métricas por execução, para auditar gargalos
 * fora do dashboard.
 */
export function TraceExportButtons({
  runs,
  correlationId,
}: {
  runs: RetentionRunRow[];
  correlationId?: string;
}) {
  const [last, setLast] = useState<{ rows: number; filename: string } | null>(null);
  const rows = traceRowsForRuns(runs ?? []);
  const aggregates = aggregateByTable(rows).slice(0, 3);

  const download = (format: TraceExportFormat) => {
    if (!rows.length) {
      toast.info("Nenhum tracing por tabela nas execuções filtradas.");
      return;
    }
    const out = buildTraceExport(runs, format, {
      correlationId: correlationId || `traces-${Date.now().toString(36)}`,
    });
    const blob = new Blob([out.content], { type: out.mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = out.filename;
    a.click();
    URL.revokeObjectURL(url);
    setLast({ rows: out.rows, filename: out.filename });
    toast.success(`Tracing exportado: ${out.rows} linha(s).`);
  };

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">Exportar tracing por tabela</CardTitle>
        <CardDescription>
          Tempo, linhas removidas, status e participação no tempo total por tabela, nas execuções
          filtradas.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => download("csv")}>
            <Download className="mr-2 h-4 w-4" /> CSV
          </Button>
          <Button size="sm" variant="outline" onClick={() => download("json")}>
            <Download className="mr-2 h-4 w-4" /> JSON
          </Button>
          <Badge variant="secondary">{rows.length} linha(s) de tracing</Badge>
          {last && <Badge variant="outline">último: {last.filename}</Badge>}
        </div>
        {aggregates.length > 0 && (
          <div className="flex flex-wrap gap-2 text-xs text-muted-foreground">
            {aggregates.map((a) => (
              <span key={a.table} className="rounded bg-muted/50 px-2 py-1">
                {a.table}: {a.totalDurationMs} ms · {a.totalRows} linhas
                {a.bottleneckRuns ? ` · gargalo em ${a.bottleneckRuns} run(s)` : ""}
              </span>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export default TraceExportButtons;
