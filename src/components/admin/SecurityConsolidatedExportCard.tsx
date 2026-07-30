import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Download } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Progress } from "@/components/ui/progress";
import { exportConsolidatedPage } from "@/lib/security-extras.functions";

/** Baixa um único arquivo com todas as páginas concatenadas. */
export function SecurityConsolidatedExportCard({ enabled }: { enabled: boolean }) {
  const runFn = useServerFn(exportConsolidatedPage);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [pageSize, setPageSize] = useState(200);
  const [includeUnchanged, setIncludeUnchanged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [info, setInfo] = useState<string | null>(null);

  async function download(format: "csv" | "json") {
    setBusy(true);
    setProgress(0);
    setInfo(null);
    try {
      const parts: string[] = [];
      let page = 1;
      let totalPages = 1;
      let fileName = `security-consolidado.${format}`;
      let correlationId = "";

      // JSON pagina em objetos separados; CSV concatena com cabeçalho só na 1ª página.
      const jsonPages: unknown[] = [];

      do {
        const res = await runFn({
          data: {
            format,
            page,
            pageSize,
            from: from || null,
            to: to || null,
            includeUnchanged,
          },
        });
        totalPages = res.totalPages;
        fileName = res.fileName;
        correlationId = res.correlationId;
        if (format === "csv") parts.push(res.content);
        else jsonPages.push(JSON.parse(res.content));
        setProgress(Math.round((page / Math.max(1, totalPages)) * 100));
        setInfo(`Página ${page} de ${totalPages} · ${res.totalRows} linha(s) · base ${res.baseline ?? "—"}`);
        page += 1;
      } while (page <= totalPages);

      const content =
        format === "csv"
          ? parts.join("")
          : JSON.stringify(
              {
                generated_at: new Date().toISOString(),
                correlation_id: correlationId,
                pages: jsonPages,
              },
              null,
              2,
            );

      const blob = new Blob([content], {
        type: format === "csv" ? "text/csv;charset=utf-8" : "application/json",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = fileName;
      a.click();
      URL.revokeObjectURL(url);
      toast.success(`Export consolidado gerado (${totalPages} página(s)).`, {
        description: `Correlation: ${correlationId}`,
      });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha no export consolidado.");
    } finally {
      setBusy(false);
      setProgress(0);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Export consolidado por período</CardTitle>
        <CardDescription>
          Um único arquivo com diff, decisão (aceito/revogado), justificativa e notas por internal_id —
          baixado em páginas para não estourar o tempo limite.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="space-y-1">
            <Label htmlFor="cons-from">De</Label>
            <Input id="cons-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="cons-to">Até</Label>
            <Input id="cons-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="cons-size">Linhas por página</Label>
            <Input
              id="cons-size"
              type="number"
              min={1}
              max={1000}
              value={pageSize}
              onChange={(e) => setPageSize(Number(e.target.value) || 200)}
            />
          </div>
        </div>

        <label className="flex items-center gap-2 text-sm">
          <Checkbox
            checked={includeUnchanged}
            onCheckedChange={(v) => setIncludeUnchanged(v === true)}
            aria-label="Incluir itens sem alteração"
          />
          Incluir itens sem alteração no diff
        </label>

        {busy && <Progress value={progress} />}
        {info && <p className="text-xs text-muted-foreground">{info}</p>}

        <div className="flex flex-wrap gap-2">
          <Button disabled={busy || !enabled} onClick={() => void download("csv")}>
            <Download className="mr-1 h-4 w-4" /> Baixar CSV
          </Button>
          <Button variant="outline" disabled={busy || !enabled} onClick={() => void download("json")}>
            <Download className="mr-1 h-4 w-4" /> Baixar JSON
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
