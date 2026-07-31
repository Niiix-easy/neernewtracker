/**
 * Painel de dead-letter das notificações de segurança.
 *
 * Lista as mensagens que esgotaram o limite de tentativas, agrupadas por
 * correlation id, e permite: reprocessá-las manualmente, disparar o
 * `processAutoRetries`, exportar os dead-letters filtrados (CSV/JSON
 * paginado) e reprocessar em lote por faixa de datas ou status.
 */
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Download, Inbox, Layers, RefreshCw, RotateCcw, Zap } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  describeDeadLetter,
  filterDeadLetters,
  summarizeDeadLetters,
  type DeadLetterGroup,
} from "@/lib/security-dead-letters";
import type { DeadLetterFilter } from "@/lib/security-dead-letter-export";
import {
  exportDeadLettersPage,
  listDeadLetterDeliveries,
  previewBulkReplay,
  processAutoRetries,
  replayDeadLetterDeliveries,
  replayDeadLettersBulk,
} from "@/lib/security-extras.functions";

function downloadText(fileName: string, content: string, mime: string) {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
}

export function SecurityDeadLettersCard({ enabled }: { enabled: boolean }) {
  const listFn = useServerFn(listDeadLetterDeliveries);
  const replayFn = useServerFn(replayDeadLetterDeliveries);
  const autoRetryFn = useServerFn(processAutoRetries);
  const exportFn = useServerFn(exportDeadLettersPage);
  const previewBulkFn = useServerFn(previewBulkReplay);
  const bulkFn = useServerFn(replayDeadLettersBulk);

  const [query, setQuery] = useState("");
  const [internalId, setInternalId] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [onlyOpen, setOnlyOpen] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [bulkPreview, setBulkPreview] = useState<string | null>(null);

  const q = useQuery({
    queryKey: ["admin", "security-dead-letters"],
    queryFn: () => listFn({ data: { limit: 300 } }),
    enabled,
    refetchInterval: 60_000,
  });

  const filter: DeadLetterFilter = useMemo(
    () => ({
      correlationId: query || null,
      internalId: internalId || null,
      from: from ? new Date(from).toISOString() : null,
      to: to ? new Date(`${to}T23:59:59`).toISOString() : null,
      status: onlyOpen ? "open" : "all",
    }),
    [query, internalId, from, to, onlyOpen],
  );

  const groups = useMemo(
    () => filterDeadLetters((q.data?.groups ?? []) as DeadLetterGroup[], { correlationId: query, onlyOpen }),
    [q.data, query, onlyOpen],
  );
  const summary = useMemo(() => summarizeDeadLetters((q.data?.groups ?? []) as DeadLetterGroup[]), [q.data]);

  async function replay(correlationId: string) {
    setBusy(correlationId);
    try {
      const res = await replayFn({ data: { correlationId } });
      if (res.ok) toast.success(`Reprocessado: ${res.sent} entrega(s) enviada(s).`);
      else toast.error(`Reprocessamento parcial: ${res.sent} ok, ${res.failed} falha(s).`);
      await q.refetch();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao reprocessar.");
    } finally {
      setBusy(null);
    }
  }

  async function autoRetry(correlationId: string) {
    setBusy(`auto-${correlationId}`);
    try {
      const res = await autoRetryFn({ data: { limit: 200, maxSends: 10, correlationId } });
      toast.success(
        `Auto-retry (${correlationId}): ${res.sent} enviada(s), ${res.failed} falha(s), ${res.deadLettered} em dead-letter.`,
      );
      await q.refetch();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha no auto-retry.");
    } finally {
      setBusy(null);
    }
  }

  async function exportPage(format: "csv" | "json", page = 1) {
    setBusy(`export-${format}`);
    try {
      const res = await exportFn({ data: { filter, format, page, pageSize: 500 } });
      downloadText(res.fileName, res.content, format === "csv" ? "text/csv;charset=utf-8" : "application/json");
      toast.success(
        `Página ${res.page}/${res.totalPages} exportada (${res.rows} linha(s) de ${res.total}).` +
          (res.hasMore ? " Há mais páginas disponíveis." : ""),
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao exportar.");
    } finally {
      setBusy(null);
    }
  }

  async function previewBulk() {
    setBusy("bulk-preview");
    try {
      const res = await previewBulkFn({ data: { filter, max: 25 } });
      setBulkPreview(res.summary);
      toast.info(res.summary);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha na prévia.");
    } finally {
      setBusy(null);
    }
  }

  async function runBulk() {
    setBusy("bulk-run");
    try {
      const res = await bulkFn({ data: { filter, max: 25 } });
      setBulkPreview(res.summary);
      toast[res.ok ? "success" : "warning"](res.summary);
      await q.refetch();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha no reprocessamento em lote.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card data-testid="security-dead-letters-card">
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          <Inbox className="h-4 w-4" /> Dead-letter de notificações
          <Badge variant={summary.open > 0 ? "destructive" : "secondary"}>{summary.open} em aberto</Badge>
        </CardTitle>
        <CardDescription>
          Mensagens que esgotaram o limite de tentativas. Reprocesse individualmente, em lote por faixa de
          datas/status, ou exporte os dead-letters filtrados em CSV/JSON paginado.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1">
            <Label htmlFor="dl-corr">Correlation id</Label>
            <Input
              id="dl-corr"
              className="h-9"
              placeholder="Buscar correlation id…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              data-testid="security-dl-search"
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="dl-internal">Internal id</Label>
            <Input
              id="dl-internal"
              className="h-9"
              placeholder="ex.: accounts_no_insert…"
              value={internalId}
              onChange={(e) => setInternalId(e.target.value)}
              data-testid="security-dl-internal"
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="dl-from">De</Label>
            <Input id="dl-from" className="h-9" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="dl-to">Até</Label>
            <Input id="dl-to" className="h-9" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant={onlyOpen ? "default" : "outline"} onClick={() => setOnlyOpen((v) => !v)}>
            {onlyOpen ? "Somente em aberto" : "Todas"}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => void q.refetch()}>
            <RefreshCw className="mr-1 h-4 w-4" /> Atualizar
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={!enabled || busy === "export-csv"}
            onClick={() => void exportPage("csv")}
            data-testid="security-dl-export-csv"
          >
            <Download className="mr-1 h-4 w-4" /> CSV
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={!enabled || busy === "export-json"}
            onClick={() => void exportPage("json")}
            data-testid="security-dl-export-json"
          >
            <Download className="mr-1 h-4 w-4" /> JSON
          </Button>
          <Button size="sm" variant="secondary" disabled={!enabled || busy === "bulk-preview"} onClick={() => void previewBulk()}>
            <Layers className="mr-1 h-4 w-4" /> Prévia do lote
          </Button>
          <Button
            size="sm"
            variant="destructive"
            disabled={!enabled || busy === "bulk-run"}
            onClick={() => void runBulk()}
            data-testid="security-dl-bulk-replay"
          >
            Reprocessar lote
          </Button>
        </div>

        {bulkPreview && (
          <p className="rounded-md bg-muted/40 p-2 text-xs text-muted-foreground" data-testid="security-dl-bulk-preview">
            {bulkPreview}
          </p>
        )}

        <ScrollArea className="h-72 rounded-md border">
          <div className="divide-y">
            {q.isLoading && <p className="p-4 text-sm text-muted-foreground">Carregando…</p>}
            {!q.isLoading && groups.length === 0 && (
              <p className="p-4 text-sm text-muted-foreground">Nenhuma mensagem em dead-letter.</p>
            )}
            {groups.map((g) => (
              <div key={g.correlation_id} className="space-y-1 p-3" data-testid={`security-dl-${g.correlation_id}`}>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={g.recovered ? "secondary" : "destructive"}>
                    {g.recovered ? "recuperada" : "em aberto"}
                  </Badge>
                  <code className="text-xs font-medium">{g.correlation_id}</code>
                  <span className="text-xs text-muted-foreground">{g.kind}</span>
                  {g.channels.map((c) => (
                    <Badge key={c} variant="outline">
                      {c}
                    </Badge>
                  ))}
                  <span className="text-xs text-muted-foreground">
                    {new Date(g.last_at).toLocaleString("pt-BR")}
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!enabled || busy === g.correlation_id}
                    onClick={() => void replay(g.correlation_id)}
                    data-testid="security-dl-replay"
                  >
                    <RotateCcw className="mr-1 h-3 w-3" />
                    {busy === g.correlation_id ? "Reprocessando…" : "Reprocessar"}
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={!enabled || busy === `auto-${g.correlation_id}`}
                    onClick={() => void autoRetry(g.correlation_id)}
                    data-testid="security-dl-auto-retry"
                  >
                    <Zap className="mr-1 h-3 w-3" />
                    {busy === `auto-${g.correlation_id}` ? "Processando…" : "Auto-retry"}
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">{describeDeadLetter(g)}</p>
              </div>
            ))}
          </div>
        </ScrollArea>
      </CardContent>
    </Card>
  );
}
