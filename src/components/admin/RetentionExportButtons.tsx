import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { Download, X } from "lucide-react";
import {
  createRetentionExportJob,
  type RetentionExportFilters,
  type RetentionExportJob,
} from "@/lib/retention-export-job";

/**
 * MÓDULO INDEPENDENTE (UI) — Exportação assíncrona (CSV/JSON) do histórico de
 * retention-cleanup, com progresso, cancelamento e logs estruturados redigidos.
 */
export function RetentionExportButtons({ filters }: { filters: RetentionExportFilters }) {
  const [job, setJob] = useState<RetentionExportJob | null>(null);
  const running = job?.status === "running";

  const controller = useMemo(() => ({ current: null as null | { cancel: () => void } }), []);

  const start = async (format: "csv" | "json") => {
    if (running) return;
    const handle = createRetentionExportJob({
      format,
      filters,
      onUpdate: (j) => setJob({ ...j }),
    });
    controller.current = handle;
    try {
      const result = await handle.run();
      if (result.canceled) {
        toast.info("Exportação cancelada.");
        return;
      }
      toast.success(`Exportação concluída: ${result.rows} registros (${format.toUpperCase()}).`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha na exportação.");
    } finally {
      controller.current = null;
    }
  };

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">Exportação assíncrona</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" disabled={running} onClick={() => start("csv")}>
            <Download className="mr-2 h-4 w-4" /> CSV
          </Button>
          <Button size="sm" variant="outline" disabled={running} onClick={() => start("json")}>
            <Download className="mr-2 h-4 w-4" /> JSON
          </Button>
          {running && (
            <Button size="sm" variant="ghost" onClick={() => controller.current?.cancel()}>
              <X className="mr-2 h-4 w-4" /> Cancelar
            </Button>
          )}
          {job && (
            <Badge variant={job.status === "error" ? "destructive" : "secondary"}>
              {job.status} · {job.rows} linhas
            </Badge>
          )}
        </div>
        {job && running && <Progress value={job.progress} />}
        {job?.error && <p className="text-sm text-destructive">{job.error}</p>}
        <p className="text-xs text-muted-foreground">
          Os logs estruturados são redigidos automaticamente (sem e-mails, ids de usuário ou segredos).
        </p>
      </CardContent>
    </Card>
  );
}

export default RetentionExportButtons;
