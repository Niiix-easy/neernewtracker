import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Checkbox } from "@/components/ui/checkbox";
import { downloadTextFile, parseInternalIds } from "@/lib/security-scan-view";
import { pagedFilename } from "@/lib/security-export-paging";

const SEVERITY_OPTIONS: string[] = ["critical", "error", "warn", "info"];
import { exportFindingsPage } from "@/lib/security-scan-ops.functions";

export function SecurityPagedExportCard({ enabled }: { enabled: boolean }) {
  const run = useServerFn(exportFindingsPage);
  const [ids, setIds] = useState("");
  const [severities, setSeverities] = useState<string[]>([]);
  const [pageSize, setPageSize] = useState(200);
  const [progress, setProgress] = useState<{ page: number; pageCount: number } | null>(null);
  const [busy, setBusy] = useState(false);

  async function download(format: "csv" | "json", perFile: boolean) {
    setBusy(true);
    setProgress(null);
    const parts: string[] = [];
    try {
      let page = 1;
      let pageCount = 1;
      let correlationId = "";
      do {
        const res: any = await run({
          data: {
            format,
            page,
            pageSize,
            internalIds: parseInternalIds(ids),
            severities,
          },
        });
        correlationId = res.correlationId;
        pageCount = res.pageCount;
        setProgress({ page, pageCount });
        if (res.total === 0) {
          toast.info("Nenhum achado para os filtros informados.");
          return;
        }
        if (perFile) {
          downloadTextFile(
            pagedFilename(format, page),
            res.content,
            format === "csv" ? "text/csv" : "application/json",
          );
        } else {
          parts.push(res.content);
        }
        page += 1;
      } while (page <= pageCount);

      if (!perFile) {
        const content =
          format === "csv" ? parts.join("\n") : `[${parts.join(",\n")}]`;
        downloadTextFile(
          pagedFilename(format, 0),
          content,
          format === "csv" ? "text/csv" : "application/json",
        );
      }
      toast.success(`Exportação concluída em ${pageCount} página(s)`, {
        description: `Correlation: ${correlationId}`,
      });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha na exportação");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Exportação paginada</CardTitle>
        <CardDescription>
          Baixe CSV/JSON em páginas por internal_id e severidade — evita timeout quando o volume é grande.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-1">
          <Label htmlFor="paged-ids">internal_ids (separados por vírgula, opcional)</Label>
          <Input
            id="paged-ids"
            value={ids}
            onChange={(e) => setIds(e.target.value)}
            placeholder="campaign_metrics_no_anon_read, visitors_admin_only_writes"
          />
        </div>

        <div className="flex flex-wrap items-center gap-4">
          {SEVERITY_OPTIONS.map((s) => (
            <label key={s} className="flex items-center gap-2 text-sm">
              <Checkbox
                checked={severities.includes(s)}
                onCheckedChange={(v) =>
                  setSeverities((cur) => (v === true ? [...cur, s] : cur.filter((x) => x !== s)))
                }
              />
              <Badge variant={s === "error" ? "destructive" : "secondary"}>{s}</Badge>
            </label>
          ))}
          <div className="flex items-center gap-2">
            <Label htmlFor="paged-size" className="text-sm font-normal">
              Itens por página
            </Label>
            <Input
              id="paged-size"
              type="number"
              min={1}
              max={1000}
              className="h-9 w-24"
              value={pageSize}
              onChange={(e) => setPageSize(Number(e.target.value) || 200)}
            />
          </div>
        </div>

        {progress && (
          <div className="space-y-1">
            <Progress value={(progress.page / Math.max(progress.pageCount, 1)) * 100} />
            <p className="text-xs text-muted-foreground">
              Página {progress.page} de {progress.pageCount}
            </p>
          </div>
        )}

        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={busy || !enabled} onClick={() => download("csv", false)}>
            CSV único
          </Button>
          <Button size="sm" variant="outline" disabled={busy || !enabled} onClick={() => download("csv", true)}>
            CSV por página
          </Button>
          <Button size="sm" variant="outline" disabled={busy || !enabled} onClick={() => download("json", false)}>
            JSON único
          </Button>
          <Button size="sm" variant="outline" disabled={busy || !enabled} onClick={() => download("json", true)}>
            JSON por página
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
