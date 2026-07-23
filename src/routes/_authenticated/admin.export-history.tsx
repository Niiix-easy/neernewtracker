/**
 * /admin/export-history — Histórico completo e pesquisável da trilha de
 * auditoria de exports (`export_audit_log`).
 *
 * Recursos:
 *   - Paginação server-side + busca assíncrona debounced (não trava UI em
 *     grandes volumes).
 *   - Botão para copiar correlation_id e auto-abertura/destaque do drawer
 *     de detalhes correspondente.
 *   - Download da trilha filtrada em CSV completo e JSON para auditoria
 *     offline (o download busca todas as páginas do filtro atual).
 *   - Modo dry-run nos alertas Slack: valida thresholds e monta a mensagem
 *     que seria enviada, sem publicá-la de fato.
 */
import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { RefreshCw, FileDown, Bell, Copy, FileJson, ChevronLeft, ChevronRight, Info, X } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Progress } from "@/components/ui/progress";
import { useRequireRole } from "@/lib/require-role";
import { listExportAudit, EXPORT_AUDIT_JSON_SCHEMA } from "@/lib/export-audit.functions";
import { checkExportHealthAndAlert } from "@/lib/export-alerts.functions";

type Row = {
  id: string;
  user_id: string;
  actor_email: string | null;
  route: string;
  format: string;
  scope: string | null;
  filters: unknown;
  correlation_id: string | null;
  status: string;
  attempt_count: number;
  bytes: number | null;
  row_count: number | null;
  latency_ms: number | null;
  error_message: string | null;
  started_at: string;
  finished_at: string | null;
};

const PAGE_SIZE = 50;
/** Limite de segurança para não puxar milhões de linhas em uma exportação offline. */
const OFFLINE_EXPORT_HARD_CAP = 20_000;

export const Route = createFileRoute("/_authenticated/admin/export-history")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Histórico de exportações — Admin" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: Page,
});

type ListFilters = {
  format?: "csv" | "json" | "pdf" | "zip" | "other";
  status?: "pending" | "success" | "error" | "canceled" | "rate_limited" | "partial";
  from?: string;
  to?: string;
  q?: string;
};

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

function Page() {
  const { allowed, loading } = useRequireRole("admin");
  const [rows, setRows] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [busy, setBusy] = useState(false);
  const [format, setFormat] = useState<string>("all");
  const [status, setStatus] = useState<string>("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [q, setQ] = useState("");
  const [detail, setDetail] = useState<Row | null>(null);
  const [alerting, setAlerting] = useState(false);
  const [dryRun, setDryRun] = useState(false);
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const highlightTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rowRefs = useRef<Map<string, HTMLTableRowElement>>(new Map());
  const requestSeq = useRef(0);
  const lastAppliedSeq = useRef(0);

  // Estado do download offline (CSV/JSON) — separado do busy da listagem para
  // não travar a UI durante consultas grandes.
  type OfflinePhase = "idle" | "generating" | "success" | "error" | "canceled";
  const [offline, setOffline] = useState<{
    phase: OfflinePhase;
    format: "csv" | "json" | null;
    fetched: number;
    expected: number;
    error?: string;
    startedAt?: number;
  }>({ phase: "idle", format: null, fetched: 0, expected: 0 });
  const offlineCancelRef = useRef(false);

  const [schemaOpen, setSchemaOpen] = useState(false);

  const debouncedQ = useDebounced(q, 300);

  const filters: ListFilters = useMemo(
    () => ({
      format: format === "all" ? undefined : (format as ListFilters["format"]),
      status: status === "all" ? undefined : (status as ListFilters["status"]),
      from: from || undefined,
      to: to || undefined,
      q: debouncedQ || undefined,
    }),
    [format, status, from, to, debouncedQ],
  );

  const load = useCallback(async (pageIndex: number) => {
    const seq = ++requestSeq.current;
    setBusy(true);
    try {
      const res = await listExportAudit({
        data: {
          limit: PAGE_SIZE,
          offset: pageIndex * PAGE_SIZE,
          ...filters,
        },
      });
      // Cancelamento lógico: só aplica se este é o request mais recente.
      // Requisições anteriores em voo (busca por termos antigos) são descartadas.
      if (seq < lastAppliedSeq.current) return;
      lastAppliedSeq.current = seq;
      setRows(res.rows as Row[]);
      setTotal(res.total);
    } catch (err) {
      if (seq < lastAppliedSeq.current) return;
      toast.error("Falha ao carregar histórico", {
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      if (seq === requestSeq.current) setBusy(false);
    }
  }, [filters]);

  // Reseta paginação quando filtros mudam.
  useEffect(() => {
    if (!allowed) return;
    setPage(0);
  }, [allowed, filters]);

  useEffect(() => {
    if (!allowed) return;
    void load(page);
  }, [allowed, load, page]);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  // Copia correlation_id, tenta abrir o detalhe correspondente (se estiver
  // na página atual) e realça a linha por ~2s. Se não estiver visível,
  // apenas confirma a cópia — o usuário pode colar na busca.
  const copyCorrelation = useCallback(async (r: Row) => {
    const cid = r.correlation_id ?? "";
    if (!cid) {
      toast.warning("Sem correlation_id nesta linha.");
      return;
    }
    try {
      await navigator.clipboard.writeText(cid);
      toast.success("Correlation ID copiado", { description: cid });
    } catch {
      toast.info("Copie manualmente", { description: cid });
    }
    setDetail(r);
    setHighlightId(r.id);
    if (highlightTimer.current) clearTimeout(highlightTimer.current);
    highlightTimer.current = setTimeout(() => setHighlightId(null), 2500);
    // Scroll até a linha se estiver renderizada.
    const el = rowRefs.current.get(r.id);
    if (el && typeof el.scrollIntoView === "function") {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, []);

  // Busca todas as páginas do filtro corrente (bounded) para exportação offline.
  // Reporta progresso via `onProgress(fetched, expected)`. Também retorna
  // `expectedTotal` do primeiro chunk e `pages` (contagem por página) para
  // permitir validação auditável: o consumidor deve garantir que o resultado
  // final tem exatamente `expectedTotal` linhas quando abaixo do hard cap.
  const fetchAllForOfflineExport = useCallback(async (
    onProgress: (fetched: number, expected: number) => void,
    isCanceled: () => boolean,
  ): Promise<{
    rows: Row[];
    expectedTotal: number;
    pages: { offset: number; count: number }[];
    truncated: boolean;
    filtersSnapshot: ListFilters;
  }> => {
    const filtersSnapshot: ListFilters = { ...filters };
    const all: Row[] = [];
    const pages: { offset: number; count: number }[] = [];
    const pageSize = 500;
    let offset = 0;
    let expectedTotal = 0;
    let truncated = false;
    for (let i = 0; i < 200; i++) {
      if (isCanceled()) throw new Error("__canceled__");
      const res = await listExportAudit({
        data: { limit: pageSize, offset, ...filtersSnapshot },
      });
      const chunk = res.rows as Row[];
      if (i === 0) expectedTotal = res.total;
      all.push(...chunk);
      pages.push({ offset, count: chunk.length });
      onProgress(all.length, expectedTotal);
      if (chunk.length < pageSize) break;
      if (all.length >= OFFLINE_EXPORT_HARD_CAP) {
        truncated = true;
        toast.warning(
          `Limite de exportação atingido: ${OFFLINE_EXPORT_HARD_CAP} registros. Refine os filtros para exportar o restante.`,
        );
        break;
      }
      offset += pageSize;
    }
    return { rows: all, expectedTotal, pages, truncated, filtersSnapshot };
  }, [filters]);

  const downloadBlob = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  // Manifesto embutido no dump — permite auditoria offline (total, por página,
  // filtros aplicados, schema referenciado, se foi truncado).
  const buildManifest = (
    result: Awaited<ReturnType<typeof fetchAllForOfflineExport>>,
    fmt: "csv" | "json",
  ) => ({
    generated_at: new Date().toISOString(),
    format: fmt,
    filters: result.filtersSnapshot,
    total_expected: result.expectedTotal,
    total_delivered: result.rows.length,
    truncated: result.truncated,
    hard_cap: OFFLINE_EXPORT_HARD_CAP,
    pages: result.pages,
    schema: "ExportAuditOfflineDump@1",
    consistent: !result.truncated && result.rows.length === result.expectedTotal,
  });

  const runOfflineExport = useCallback(async (fmt: "csv" | "json") => {
    offlineCancelRef.current = false;
    setOffline({ phase: "generating", format: fmt, fetched: 0, expected: 0, startedAt: Date.now() });
    try {
      const result = await fetchAllForOfflineExport(
        (fetched, expected) =>
          setOffline((s) => ({ ...s, fetched, expected })),
        () => offlineCancelRef.current,
      );
      const manifest = buildManifest(result, fmt);
      if (fmt === "csv") {
        const header = [
          "started_at","finished_at","user_id","actor_email","format","status","attempts",
          "latency_ms","bytes","row_count","route","scope","correlation_id","filters","error_message",
        ];
        const esc = (v: unknown) => {
          const s = v == null ? "" : String(v);
          return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
        };
        const lines = result.rows.map((r) => [
          r.started_at, r.finished_at, r.user_id, r.actor_email, r.format, r.status,
          r.attempt_count, r.latency_ms, r.bytes, r.row_count, r.route, r.scope,
          r.correlation_id, JSON.stringify(r.filters ?? {}), r.error_message,
        ].map(esc).join(","));
        // Manifesto vai como comentário no topo (linhas iniciadas por `#`) para
        // preservar CSV canônico ao mesmo tempo em que audita o arquivo.
        const manifestLines = JSON.stringify(manifest)
          .split("\n")
          .map((l) => `# ${l}`);
        const blob = new Blob(
          ["\ufeff" + [...manifestLines, header.join(","), ...lines].join("\n") + "\n"],
          { type: "text/csv;charset=utf-8" },
        );
        downloadBlob(blob, `export-history-${new Date().toISOString().slice(0, 10)}.csv`);
      } else {
        const payload = {
          ...manifest,
          rows: result.rows,
        };
        const blob = new Blob([JSON.stringify(payload, null, 2)], {
          type: "application/json;charset=utf-8",
        });
        downloadBlob(blob, `export-history-${new Date().toISOString().slice(0, 10)}.json`);
      }
      setOffline({
        phase: "success",
        format: fmt,
        fetched: result.rows.length,
        expected: result.expectedTotal,
      });
      toast.success(`${fmt.toUpperCase()} exportado (${result.rows.length}/${result.expectedTotal}).`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg === "__canceled__") {
        setOffline((s) => ({ ...s, phase: "canceled" }));
        toast.info("Exportação cancelada.");
      } else {
        setOffline((s) => ({ ...s, phase: "error", error: msg }));
        toast.error(`Falha ao exportar ${fmt.toUpperCase()}`, { description: msg });
      }
    }
  }, [fetchAllForOfflineExport]);

  const exportCsv = useCallback(() => void runOfflineExport("csv"), [runOfflineExport]);
  const exportJson = useCallback(() => void runOfflineExport("json"), [runOfflineExport]);
  const cancelOfflineExport = useCallback(() => {
    offlineCancelRef.current = true;
  }, []);


  const runAlertCheck = useCallback(async () => {
    setAlerting(true);
    try {
      const res = await checkExportHealthAndAlert({
        data: { windowMinutes: 15, dryRun },
      });
      if (dryRun) {
        if (res.breaches.length === 0) {
          toast.info("Dry-run: nenhum threshold ultrapassado — nada seria enviado.");
        } else {
          toast.info(
            `Dry-run: ${res.breaches.length} formato(s) fora do padrão. Nenhum alerta enviado.`,
            { description: "Confira o console para o preview do payload." },
          );
          // Log estruturado para inspeção do preview da mensagem.
          console.info("[export-alerts:dry-run]", res);
        }
      } else if (res.sent) {
        toast.success(
          `Alerta enviado ao Slack: ${res.breaches.length} formato(s) fora do padrão.`,
        );
      } else if (res.breaches.length === 0) {
        toast.success("Tudo OK — sem violações de threshold.");
      } else {
        toast.warning("Violações detectadas mas Slack não configurado.", {
          description: (res as { detail?: string }).detail,
        });
      }
    } catch (err) {
      toast.error("Falha ao checar saúde de exports", {
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setAlerting(false);
    }
  }, [dryRun]);

  if (loading || !allowed) return null;

  return (
    <div className="space-y-6 p-4 md:p-6" data-testid="export-history-page">
      <PageHeader
        title="Histórico de exportações"
        description="Trilha completa por usuário, formato, filtros e resultado."
      />

      <Card>
        <CardContent className="pt-6 grid gap-4 md:grid-cols-6">
          <div className="md:col-span-2">
            <Label htmlFor="eh-q">Buscar (email, rota, correlation, erro)</Label>
            <Input
              id="eh-q"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="ex.: ana@empresa.com ou exp_xxx"
              data-testid="eh-q"
            />
          </div>
          <div>
            <Label htmlFor="eh-from">De</Label>
            <Input id="eh-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div>
            <Label htmlFor="eh-to">Até</Label>
            <Input id="eh-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
          <div>
            <Label>Formato</Label>
            <Select value={format} onValueChange={setFormat}>
              <SelectTrigger data-testid="eh-format"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos</SelectItem>
                <SelectItem value="csv">CSV</SelectItem>
                <SelectItem value="json">JSON</SelectItem>
                <SelectItem value="pdf">PDF</SelectItem>
                <SelectItem value="zip">ZIP</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label>Resultado</Label>
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger data-testid="eh-status"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos</SelectItem>
                <SelectItem value="success">Sucesso</SelectItem>
                <SelectItem value="error">Erro</SelectItem>
                <SelectItem value="canceled">Cancelado</SelectItem>
                <SelectItem value="rate_limited">Rate limited</SelectItem>
                <SelectItem value="partial">Parcial</SelectItem>
                <SelectItem value="pending">Pending</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="md:col-span-6 flex flex-wrap items-end gap-2">
            <Button onClick={() => void load(page)} disabled={busy} data-testid="eh-refresh">
              <RefreshCw className={`h-4 w-4 mr-2 ${busy ? "animate-spin" : ""}`} /> Atualizar
            </Button>
            <Button
              variant="outline"
              onClick={() => void exportCsv()}
              disabled={offline.phase === "generating"}
              data-testid="eh-export-csv"
            >
              <FileDown className="h-4 w-4 mr-2" /> Exportar CSV
            </Button>
            <Button
              variant="outline"
              onClick={() => void exportJson()}
              disabled={offline.phase === "generating"}
              data-testid="eh-export-json"
            >
              <FileJson className="h-4 w-4 mr-2" /> Exportar JSON
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setSchemaOpen(true)}
              data-testid="eh-schema-open"
              title="Detalhes do arquivo / esquema JSON"
            >
              <Info className="h-4 w-4 mr-2" /> Detalhes do arquivo
            </Button>

            <div className="flex items-center gap-2 pl-3 ml-1 border-l">
              <Switch
                id="eh-dryrun"
                checked={dryRun}
                onCheckedChange={setDryRun}
                data-testid="eh-dryrun"
              />
              <Label htmlFor="eh-dryrun" className="text-xs cursor-pointer">
                Dry-run (não envia Slack)
              </Label>
            </div>
            <Button
              variant="secondary"
              onClick={() => void runAlertCheck()}
              disabled={alerting}
              data-testid="eh-run-alerts"
            >
              <Bell className={`h-4 w-4 mr-2 ${alerting ? "animate-pulse" : ""}`} />
              {dryRun ? "Simular alertas Slack" : "Verificar alertas Slack"}
            </Button>

            <span className="text-xs text-muted-foreground ml-auto" data-testid="eh-counts">
              Página {page + 1} de {totalPages} · {total} registros no filtro
            </span>
          </div>

          {offline.phase !== "idle" && (
            <div
              className="mt-4 rounded-md border p-3 space-y-2"
              role="status"
              aria-live="polite"
              data-testid="eh-offline-progress"
              data-phase={offline.phase}
              data-format={offline.format ?? ""}
              data-fetched={offline.fetched}
              data-expected={offline.expected}
            >
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium">
                  Download offline · {offline.format?.toUpperCase() ?? ""} ·{" "}
                  <span data-testid="eh-offline-phase">{offline.phase}</span>
                </span>
                <span className="font-mono">
                  {offline.fetched}
                  {offline.expected ? ` / ${offline.expected}` : ""} registros
                </span>
              </div>
              <Progress
                value={
                  offline.expected > 0
                    ? Math.min(100, Math.round((offline.fetched / offline.expected) * 100))
                    : offline.phase === "success"
                      ? 100
                      : 0
                }
                aria-label="Progresso do download offline"
              />
              <div className="flex items-center gap-2">
                {offline.phase === "generating" && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={cancelOfflineExport}
                    data-testid="eh-offline-cancel"
                  >
                    <X className="h-3.5 w-3.5 mr-1" /> Cancelar
                  </Button>
                )}
                {offline.phase !== "generating" && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      setOffline({ phase: "idle", format: null, fetched: 0, expected: 0 })
                    }
                    data-testid="eh-offline-dismiss"
                  >
                    Fechar
                  </Button>
                )}
                {offline.phase === "error" && offline.error && (
                  <span className="text-xs text-destructive" data-testid="eh-offline-error">
                    {offline.error}
                  </span>
                )}
                {offline.phase === "success" && offline.fetched !== offline.expected && (
                  <span className="text-xs text-amber-600" data-testid="eh-offline-truncated">
                    Truncado — entregues {offline.fetched} de {offline.expected}.
                  </span>
                )}
              </div>
            </div>
          )}
        </CardContent>
      </Card>


      <Card>
        <CardContent className="pt-6">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Quando</TableHead>
                  <TableHead>Usuário</TableHead>
                  <TableHead>Formato</TableHead>
                  <TableHead>Resultado</TableHead>
                  <TableHead>Escopo</TableHead>
                  <TableHead>Rota</TableHead>
                  <TableHead>Tentativas</TableHead>
                  <TableHead>Correlation</TableHead>
                  <TableHead></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody data-testid="eh-tbody">
                {rows.map((r) => {
                  const isHighlight = highlightId === r.id;
                  return (
                    <TableRow
                      key={r.id}
                      ref={(el) => {
                        if (el) rowRefs.current.set(r.id, el);
                        else rowRefs.current.delete(r.id);
                      }}
                      className={isHighlight ? "bg-primary/10 transition-colors" : "transition-colors"}
                      data-testid={`eh-row-${r.correlation_id ?? r.id}`}
                      data-highlight={isHighlight ? "true" : undefined}
                    >
                      <TableCell className="font-mono text-xs">
                        {new Date(r.started_at).toLocaleString("pt-BR")}
                      </TableCell>
                      <TableCell className="text-xs">{r.actor_email ?? r.user_id.slice(0, 8)}</TableCell>
                      <TableCell><Badge variant="outline">{r.format}</Badge></TableCell>
                      <TableCell>
                        <Badge
                          variant={
                            r.status === "success"
                              ? "secondary"
                              : r.status === "error" || r.status === "canceled"
                                ? "destructive"
                                : "outline"
                          }
                          data-testid={`eh-status-${r.id}`}
                        >
                          {r.status}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-xs">{r.scope ?? "—"}</TableCell>
                      <TableCell className="text-xs">{r.route}</TableCell>
                      <TableCell>{r.attempt_count}</TableCell>
                      <TableCell className="font-mono text-xs">
                        <div className="flex items-center gap-1">
                          <span className="truncate max-w-[180px]">{r.correlation_id ?? "—"}</span>
                          {r.correlation_id && (
                            <Button
                              size="icon"
                              variant="ghost"
                              className="h-6 w-6"
                              title="Copiar correlation_id"
                              aria-label="Copiar correlation_id"
                              onClick={() => void copyCorrelation(r)}
                              data-testid={`eh-copy-${r.id}`}
                            >
                              <Copy className="h-3.5 w-3.5" />
                            </Button>
                          )}
                        </div>
                      </TableCell>
                      <TableCell>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setDetail(r)}
                          data-testid={`eh-open-${r.id}`}
                        >
                          Ver
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
                {rows.length === 0 && !busy && (
                  <TableRow>
                    <TableCell colSpan={9} className="text-center text-sm text-muted-foreground py-6">
                      Sem eventos.
                    </TableCell>
                  </TableRow>
                )}
                {busy && rows.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={9} className="text-center text-sm text-muted-foreground py-6">
                      Carregando…
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>

          <div className="mt-4 flex items-center justify-between gap-2">
            <span className="text-xs text-muted-foreground">
              {rows.length > 0
                ? `${page * PAGE_SIZE + 1}–${page * PAGE_SIZE + rows.length} de ${total}`
                : "—"}
            </span>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setPage((p) => Math.max(0, p - 1))}
                disabled={page === 0 || busy}
                data-testid="eh-prev"
              >
                <ChevronLeft className="h-4 w-4 mr-1" /> Anterior
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setPage((p) => (p + 1 < totalPages ? p + 1 : p))}
                disabled={page + 1 >= totalPages || busy}
                data-testid="eh-next"
              >
                Próxima <ChevronRight className="h-4 w-4 ml-1" />
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      <Sheet open={!!detail} onOpenChange={(o) => !o && setDetail(null)}>
        <SheetContent className="w-full sm:max-w-lg overflow-y-auto">
          <SheetHeader>
            <SheetTitle>Detalhes da exportação</SheetTitle>
          </SheetHeader>
          {detail && (
            <div className="mt-4 space-y-3 text-sm" data-testid="eh-detail">
              <div className="flex items-center gap-2">
                <span className="text-muted-foreground">Correlation:</span>
                <code className="text-xs">{detail.correlation_id ?? "—"}</code>
                {detail.correlation_id && (
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-6 w-6"
                    title="Copiar correlation_id"
                    onClick={() => void copyCorrelation(detail)}
                    data-testid="eh-detail-copy"
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </Button>
                )}
              </div>
              <div><span className="text-muted-foreground">Formato:</span> {detail.format}</div>
              <div><span className="text-muted-foreground">Resultado:</span> {detail.status}</div>
              <div><span className="text-muted-foreground">Tentativas:</span> {detail.attempt_count}</div>
              <div><span className="text-muted-foreground">Latência:</span> {detail.latency_ms ?? "—"} ms</div>
              <div><span className="text-muted-foreground">Bytes:</span> {detail.bytes ?? "—"}</div>
              <div><span className="text-muted-foreground">Registros:</span> {detail.row_count ?? "—"}</div>
              <div><span className="text-muted-foreground">Rota:</span> {detail.route}</div>
              <div><span className="text-muted-foreground">Escopo:</span> {detail.scope ?? "—"}</div>
              <div>
                <div className="text-muted-foreground mb-1">Filtros:</div>
                <pre className="bg-muted p-2 rounded text-xs overflow-x-auto">
                  {JSON.stringify(detail.filters ?? {}, null, 2)}
                </pre>
              </div>
              {detail.error_message && (
                <div>
                  <div className="text-muted-foreground mb-1">Erro:</div>
                  <pre className="bg-destructive/10 text-destructive p-2 rounded text-xs overflow-x-auto">
                    {detail.error_message}
                  </pre>
                </div>
              )}
            </div>
          )}
        </SheetContent>
      </Sheet>

      <Dialog open={schemaOpen} onOpenChange={setSchemaOpen}>
        <DialogContent className="max-w-2xl" data-testid="eh-schema-dialog">
          <DialogHeader>
            <DialogTitle>Detalhes do arquivo — esquema JSON</DialogTitle>
            <DialogDescription>
              Formato canônico do dump offline para auditoria. Datas em ISO 8601 (UTC).
              Cada arquivo inclui manifesto (<code>total_expected</code>,{" "}
              <code>total_delivered</code>, <code>pages</code>, <code>consistent</code>)
              para verificação independente do conjunto entregue vs. filtrado no servidor.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-sm">
            <div className="rounded-md border p-3 bg-muted/50">
              <div className="text-xs text-muted-foreground mb-1">Versão do schema</div>
              <code className="text-xs">ExportAuditOfflineDump@1</code>
            </div>
            <pre
              className="bg-muted p-3 rounded text-xs overflow-auto max-h-[420px]"
              data-testid="eh-schema-json"
            >
              {JSON.stringify(EXPORT_AUDIT_JSON_SCHEMA, null, 2)}
            </pre>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

