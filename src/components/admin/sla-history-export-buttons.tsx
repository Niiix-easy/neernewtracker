/**
 * MÓDULO INDEPENDENTE — Botões de exportação completa do histórico de SLA.
 *
 * Exporta CSV/JSON respeitando os filtros atuais da tela, buscando página por
 * página no servidor (streaming) com barra de progresso, tamanho estimado e
 * cancelamento — sem travar a interface em períodos longos.
 */
import { useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Download, Loader2, X } from "lucide-react";
import { toast } from "sonner";
import { listSlaAlertHistoryPage } from "@/lib/sla-history.functions";
import {
  EXPORT_PAGE_SIZE,
  exportFilename,
  humanBytes,
  mimeFor,
  streamSlaHistoryExport,
  type ExportFormat,
  type ExportProgress,
} from "@/lib/sla-history-export";

type Props = {
  /** Filtros atuais da tela (mesmo objeto usado na listagem paginada). */
  query: Record<string, unknown>;
  disabled?: boolean;
};

export function SlaHistoryExportButtons({ query, disabled }: Props) {
  const fetchPage = useServerFn(listSlaAlertHistoryPage);
  const [format, setFormat] = useState<ExportFormat | null>(null);
  const [progress, setProgress] = useState<ExportProgress | null>(null);
  const canceled = useRef(false);

  async function run(fmt: ExportFormat) {
    canceled.current = false;
    setFormat(fmt);
    setProgress(null);
    const correlationId = crypto.randomUUID().slice(0, 8);
    try {
      const res = await streamSlaHistoryExport({
        format: fmt,
        pageSize: EXPORT_PAGE_SIZE,
        isCanceled: () => canceled.current,
        onProgress: setProgress,
        fetchPage: async (page, pageSize) => {
          const r = await fetchPage({ data: { ...query, page, pageSize } as never });
          return { rows: r.rows, total: r.total, error: r.error };
        },
      });
      if (res.error) {
        toast.error(res.error);
        return;
      }
      const blob = new Blob([res.content], { type: mimeFor(fmt) });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = exportFilename(fmt, correlationId);
      a.click();
      URL.revokeObjectURL(url);
      toast.success(
        `Exportação concluída: ${res.progress.fetched} registro(s) · ${humanBytes(res.progress.bytes)} · id ${correlationId}`,
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha na exportação.");
    } finally {
      setFormat(null);
      setProgress(null);
    }
  }

  const busy = format !== null;

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button variant="outline" size="sm" disabled={disabled || busy} onClick={() => void run("csv")}>
        {busy && format === "csv" ? (
          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
        ) : (
          <Download className="mr-2 h-4 w-4" />
        )}
        Exportar filtro (CSV)
      </Button>
      <Button variant="outline" size="sm" disabled={disabled || busy} onClick={() => void run("json")}>
        {busy && format === "json" ? (
          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
        ) : (
          <Download className="mr-2 h-4 w-4" />
        )}
        Exportar filtro (JSON)
      </Button>
      {busy && (
        <>
          <div className="min-w-[220px] space-y-1">
            <Progress value={progress?.percent ?? 0} className="h-2" />
            <p className="text-[11px] text-muted-foreground">
              {progress
                ? `${progress.fetched}/${progress.total} registros · página ${progress.page}/${progress.pages} · ${humanBytes(progress.bytes)} de ~${humanBytes(progress.estimatedBytes)}`
                : "Preparando exportação…"}
            </p>
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              canceled.current = true;
            }}
          >
            <X className="mr-1 h-4 w-4" /> Cancelar
          </Button>
        </>
      )}
    </div>
  );
}
