/**
 * MÓDULO INDEPENDENTE — Admin: recálculo incremental por janela de datas.
 * Recalcula apenas o intervalo escolhido, fatiado em blocos.
 */
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Loader2, Play } from "lucide-react";
import { toast } from "sonner";
import { useRequireRole } from "@/lib/require-role";
import { chunkRange, daysInRange, lastNDays, normalizeRange } from "@/lib/campaign-range";
import { rollupCampaignRange, type IncrementalChunkResult } from "@/lib/campaign-incremental.functions";

export const Route = createFileRoute("/_authenticated/admin/campaign-incremental")({
  head: () => ({
    meta: [
      { title: "Recálculo incremental — Admin NerTracker" },
      { name: "description", content: "Recalcula campaign_metrics apenas para a janela de datas selecionada." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: IncrementalPage,
});

function IncrementalPage() {
  const { allowed, loading } = useRequireRole("admin");
  const run = useServerFn(rollupCampaignRange);

  const initial = lastNDays(7);
  const [from, setFrom] = useState(initial.from);
  const [to, setTo] = useState(initial.to);
  const [chunkDays, setChunkDays] = useState(7);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<IncrementalChunkResult[]>([]);
  const [total, setTotal] = useState<number | null>(null);

  let preview: { blocks: number; days: number } | null = null;
  let previewError: string | null = null;
  try {
    const r = normalizeRange(from, to);
    preview = { blocks: chunkRange(r, chunkDays).length, days: daysInRange(r) };
  } catch (e) {
    previewError = e instanceof Error ? e.message : "janela inválida";
  }

  const execute = async () => {
    setBusy(true);
    try {
      const res = await run({ data: { from, to, chunkDays } });
      setResults(res.chunks);
      setTotal(res.rowsUpserted);
      if (res.error) toast.error(res.error);
      else toast.success(`Recálculo concluído: ${res.rowsUpserted} linha(s) em ${res.chunks.length} bloco(s).`);
    } finally {
      setBusy(false);
    }
  };

  if (loading) return <Loader2 className="h-5 w-5 animate-spin" />;
  if (!allowed) return null;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Recálculo incremental"
        description="Reprocessa os agregados de campanha somente no intervalo informado, em blocos, evitando recomputar períodos inteiros."
      />

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Janela</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <Label htmlFor="from">De</Label>
            <Input id="from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-44" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="to">Até</Label>
            <Input id="to" type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-44" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="chunk">Bloco (dias)</Label>
            <Input
              id="chunk"
              type="number"
              min={1}
              max={60}
              className="w-24"
              value={chunkDays}
              onChange={(e) => setChunkDays(Math.max(1, Math.min(60, Number(e.target.value) || 1)))}
            />
          </div>
          <Button onClick={() => void execute()} disabled={busy || !!previewError}>
            {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Play className="mr-2 h-4 w-4" />}
            Recalcular janela
          </Button>
          <div className="pb-2 text-sm text-muted-foreground">
            {previewError ? (
              <span className="text-destructive">{previewError}</span>
            ) : (
              `${preview?.days} dia(s) em ${preview?.blocks} bloco(s)`
            )}
          </div>
        </CardContent>
      </Card>

      {results.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              Resultado {total !== null && <Badge variant="secondary">{total} linha(s)</Badge>}
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Bloco</TableHead>
                  <TableHead className="text-right">Linhas</TableHead>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {results.map((c) => (
                  <TableRow key={`${c.from}-${c.to}`}>
                    <TableCell className="font-mono text-xs">
                      {c.from} → {c.to}
                    </TableCell>
                    <TableCell className="text-right">{c.rowsUpserted}</TableCell>
                    <TableCell>
                      {c.error ? (
                        <span className="text-xs text-destructive">{c.error}</span>
                      ) : (
                        <Badge variant="secondary">ok</Badge>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
