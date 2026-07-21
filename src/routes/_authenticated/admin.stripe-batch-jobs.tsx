/**
 * Histórico completo de jobs de reprocessamento em lote de Stripe deliveries.
 * Filtros: status, período (presets ou custom from/to), busca por
 * correlation_id (casa contra qualquer result.correlationId do lote).
 * Cada linha mostra progresso (barra + taxa de sucesso/erro) e botões pra
 * baixar CSV/JSON do próprio job.
 */
import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Loader2, Search, History, Eye, ChevronLeft, ChevronRight, Download, FileJson, WifiOff } from "lucide-react";
import { useRequireRole } from "@/lib/require-role";
import { listBatchReprocessJobsHistory, getBatchJobConsolidated } from "@/lib/monitor-admin.functions";
import { toast } from "sonner";
import { downloadCsv, toCsv, type CsvColumn } from "@/lib/csv";
import { useOfflineSnapshot } from "@/hooks/use-offline-snapshot";

export const Route = createFileRoute("/_authenticated/admin/stripe-batch-jobs")({
  head: () => ({ meta: [{ title: "Batch jobs — Stripe reprocess" }, { name: "robots", content: "noindex" }] }),
  component: BatchJobsPage,
});

type Filters = {
  status: "all" | "running" | "done" | "canceled";
  rangePreset: "7d" | "30d" | "90d" | "custom" | "all";
  from: string; // datetime-local (custom)
  to: string;   // datetime-local (custom)
  correlationSearch: string;
  eventIdPrefix: string;
  limit: number;
  offset: number;
  pollMs: 0 | 5000 | 15000 | 30000 | 60000;
};

function toIsoOrUndef(local: string): string | undefined {
  if (!local) return undefined;
  const d = new Date(local);
  return isNaN(d.getTime()) ? undefined : d.toISOString();
}

const FILTERS_KEY = "nertracker.batch-jobs.filters.v1";

function loadFilters(): Filters | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(FILTERS_KEY);
    return raw ? (JSON.parse(raw) as Filters) : null;
  } catch { return null; }
}

function BatchJobsPage() {
  useRequireRole("admin");
  const [f, setF] = useState<Filters>(() => loadFilters() ?? {
    status: "all", rangePreset: "30d", from: "", to: "",
    correlationSearch: "", eventIdPrefix: "", limit: 25, offset: 0,
    pollMs: 15000,
  });
  // Persiste filtros em sessionStorage pra sobreviver a reload / navegação.
  useEffect(() => {
    if (typeof window === "undefined") return;
    try { window.sessionStorage.setItem(FILTERS_KEY, JSON.stringify(f)); } catch { /* quota */ }
  }, [f]);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [consolidatingJobId, setConsolidatingJobId] = useState<string | null>(null);

  const call = useServerFn(listBatchReprocessJobsHistory);
  const consolidated = useServerFn(getBatchJobConsolidated);
  const range = useMemo(() => {
    if (f.rangePreset === "all") return {};
    if (f.rangePreset === "custom") {
      return { from: toIsoOrUndef(f.from), to: toIsoOrUndef(f.to) };
    }
    const days = f.rangePreset === "7d" ? 7 : f.rangePreset === "30d" ? 30 : 90;
    return { from: new Date(Date.now() - days * 86400_000).toISOString() };
  }, [f.rangePreset, f.from, f.to]);

  const q = useQuery({
    queryKey: ["batch-jobs-history", f.status, range, f.limit, f.offset, f.eventIdPrefix],
    queryFn: () => call({ data: { status: f.status, from: range.from, to: range.to, limit: f.limit, offset: f.offset, eventIdPrefix: f.eventIdPrefix || undefined } }),
    refetchInterval: f.pollMs || false,
  });

  const offline = useOfflineSnapshot("batch-jobs-history", q.data, q.isError);
  const allRows = (offline.snapshot as any)?.rows ?? [];
  // Filtro client-side por correlation_id: qualquer result do job cujo
  // correlationId (ou priorCorrelationId) contenha a substring digitada.
  const rows = useMemo(() => {
    const needle = f.correlationSearch.trim();
    if (!needle) return allRows;
    return allRows.filter((j: any) =>
      (j.results ?? []).some((r: any) =>
        String(r.correlationId ?? "").includes(needle) ||
        String(r.priorCorrelationId ?? "").includes(needle),
      ),
    );
  }, [allRows, f.correlationSearch]);
  const total = (offline.snapshot as any)?.total ?? 0;
  const page = Math.floor(f.offset / f.limit) + 1;
  const totalPages = Math.max(1, Math.ceil(total / f.limit));

  function statusBadge(s: string) {
    if (s === "running") return <Badge variant="secondary"><Loader2 className="h-3 w-3 animate-spin mr-1" />running</Badge>;
    if (s === "done") return <Badge>✔ done</Badge>;
    if (s === "canceled") return <Badge variant="outline">cancelado</Badge>;
    return <Badge variant="outline">{s}</Badge>;
  }

  function exportJobCsv(j: any) {
    const cols: CsvColumn<any>[] = [
      { key: "delivery_id", header: "delivery_id", value: (r) => r.id },
      { key: "ok", header: "ok", value: (r) => (r.ok ? "true" : "false") },
      { key: "skipped", header: "skipped", value: (r) => (r.skipped ? "true" : "false") },
      { key: "outcome", header: "outcome", value: (r) => r.outcome ?? "" },
      { key: "correlation_id", header: "correlation_id", value: (r) => r.correlationId ?? "" },
      { key: "prior_correlation_id", header: "prior_correlation_id", value: (r) => r.priorCorrelationId ?? "" },
      { key: "prior_at", header: "prior_reprocessed_at", value: (r) => r.priorAt ?? "" },
      { key: "error", header: "error", value: (r) => r.error ?? "" },
      { key: "admin_link", header: "admin_link", value: (r) => `/admin/stripe-deliveries?q=${r.correlationId ?? r.id}` },
    ];
    const s = j.summary ?? {};
    const meta = `# job_id=${j.id} status=${j.status} total=${j.total_count} processed=${s.processed ?? ""} failed=${s.failed ?? ""} skipped=${s.skipped ?? ""} force=${j.force} created_at=${j.created_at}\n`;
    downloadCsv(`stripe-batch-${String(j.id).slice(0, 8)}.csv`, meta + toCsv(j.results ?? [], cols));
  }
  function exportJobJson(j: any) {
    const blob = new Blob([JSON.stringify(j, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `stripe-batch-${String(j.id).slice(0, 8)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function exportConsolidated(jobId: string, format: "csv" | "json") {
    setConsolidatingJobId(jobId);
    const toastId = toast.loading("Buscando dados consolidados…");
    try {
      const { job, items } = await consolidated({ data: { jobId } });
      // Validação: contabiliza deliveries faltantes/erros para exibir no feedback.
      const missing = items.filter((r: any) => !r.delivery).length;
      const failed = items.filter((r: any) => r.delivery?.outcome === "failed").length;
      const withAudit = items.filter((r: any) => (r.audit ?? []).length > 0).length;
      if (items.length === 0) {
        toast.error("Job sem itens consolidados.", { id: toastId });
        return;
      }
      if (format === "json") {
        const blob = new Blob([JSON.stringify({ job, items }, null, 2)], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `stripe-batch-${String(jobId).slice(0, 8)}-consolidated.json`;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        toast.success(
          `JSON consolidado: ${items.length} itens • ${withAudit} c/ auditoria • ${failed} falha(s)` +
            (missing ? ` • ⚠ ${missing} sem delivery` : ""),
          { id: toastId, duration: 6000 },
        );
        return;
      }
      const cols: CsvColumn<any>[] = [
        { key: "delivery_id", header: "delivery_id", value: (r) => r.delivery_id },
        { key: "stripe_event_id", header: "stripe_event_id", value: (r) => r.delivery?.stripe_event_id ?? "" },
        { key: "event_type", header: "event_type", value: (r) => r.delivery?.event_type ?? "" },
        { key: "env", header: "env", value: (r) => r.delivery?.env ?? "" },
        { key: "source", header: "source", value: (r) => r.delivery?.source ?? "" },
        { key: "outcome", header: "outcome", value: (r) => r.delivery?.outcome ?? "" },
        { key: "duplicate", header: "duplicate", value: (r) => (r.delivery?.duplicate ? "true" : "false") },
        { key: "created_at", header: "created_at", value: (r) => r.delivery?.created_at ?? "" },
        { key: "correlation_id", header: "correlation_id", value: (r) => r.delivery?.correlation_id ?? "" },
        { key: "request_headers", header: "request_headers_json", value: (r) => r.delivery?.headers ? JSON.stringify(r.delivery.headers) : "" },
        { key: "stripe_signature", header: "stripe_signature", value: (r) => r.delivery?.headers?.["stripe-signature"] ?? "" },
        { key: "response_metadata", header: "response_metadata_json", value: (r) => r.delivery?.metadata ? JSON.stringify(r.delivery.metadata) : "" },
        { key: "error", header: "delivery_error", value: (r) => r.delivery?.error ?? "" },
        { key: "batch_ok", header: "batch_ok", value: (r) => (r.result?.ok ? "true" : "false") },
        { key: "batch_skipped", header: "batch_skipped", value: (r) => (r.result?.skipped ? "true" : "false") },
        { key: "batch_correlation", header: "batch_correlation", value: (r) => r.result?.correlationId ?? "" },
        { key: "batch_error", header: "batch_error", value: (r) => r.result?.error ?? "" },
        { key: "audit_attempts", header: "audit_attempts", value: (r) => (r.audit ?? []).length },
        { key: "audit_last_at", header: "audit_last_at", value: (r) => r.audit?.[0]?.created_at ?? "" },
        { key: "audit_last_actor", header: "audit_last_actor", value: (r) => r.audit?.[0]?.actor_id ?? "" },
        { key: "audit_last_reason", header: "audit_last_reason", value: (r) => (r.audit?.[0]?.payload as any)?.reason ?? "" },
        { key: "audit_json", header: "audit_json", value: (r) => JSON.stringify(r.audit ?? []) },
      ];
      const meta = `# job_id=${job.id} status=${job.status} total=${job.total_count} processed=${job.processed_count} force=${job.force} created_at=${job.created_at} missing_delivery=${missing} failed=${failed}\n`;
      downloadCsv(`stripe-batch-${String(jobId).slice(0, 8)}-consolidated.csv`, meta + toCsv(items, cols));
      toast.success(
        `CSV consolidado: ${items.length} entregas • ${withAudit} c/ auditoria • ${failed} falha(s)` +
          (missing ? ` • ⚠ ${missing} sem delivery` : ""),
        { id: toastId, duration: 6000 },
      );
    } catch (e: any) {
      toast.error(`Falha ao exportar consolidado: ${String(e?.message ?? e)}`, { id: toastId });
    } finally {
      setConsolidatingJobId(null);
    }
  }

  return (
    <div className="container max-w-6xl py-8 space-y-6">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <History className="h-6 w-6 text-primary" /> Histórico de lotes (Stripe)
        </h1>
        <p className="text-muted-foreground mt-1">
          Cada job persiste ids, força, resultado e sumário. Filtre por período, status
          ou correlation id, exporte o lote em CSV/JSON e abra as entregas diretamente.
        </p>
      </div>

      {offline.isFromCache && (
        <div className="flex items-center gap-2 rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-xs">
          <WifiOff className="h-4 w-4 text-warning" />
          <span>Sem conexão — mostrando snapshot local salvo {offline.savedAt ? new Date(offline.savedAt).toLocaleString() : "recentemente"}.</span>
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Filtros</CardTitle>
          <CardDescription>{total} job(s) no período • {rows.length} visível(is) após busca</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 md:grid-cols-4">
          <div>
            <Label>Status</Label>
            <Select value={f.status} onValueChange={(v) => setF({ ...f, status: v as any, offset: 0 })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos</SelectItem>
                <SelectItem value="running">running</SelectItem>
                <SelectItem value="done">done</SelectItem>
                <SelectItem value="canceled">canceled</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label>Intervalo</Label>
            <Select value={f.rangePreset} onValueChange={(v) => setF({ ...f, rangePreset: v as any, offset: 0 })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="7d">7 dias</SelectItem>
                <SelectItem value="30d">30 dias</SelectItem>
                <SelectItem value="90d">90 dias</SelectItem>
                <SelectItem value="custom">Personalizado</SelectItem>
                <SelectItem value="all">Todos</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label>De</Label>
            <Input
              type="datetime-local"
              disabled={f.rangePreset !== "custom"}
              value={f.from}
              onChange={(e) => setF({ ...f, from: e.target.value, offset: 0 })}
            />
          </div>
          <div>
            <Label>Até</Label>
            <Input
              type="datetime-local"
              disabled={f.rangePreset !== "custom"}
              value={f.to}
              onChange={(e) => setF({ ...f, to: e.target.value, offset: 0 })}
            />
          </div>
          <div className="md:col-span-2">
            <Label>Correlation id (busca em resultados do lote)</Label>
            <Input
              placeholder="swh_replay_..."
              value={f.correlationSearch}
              onChange={(e) => setF({ ...f, correlationSearch: e.target.value })}
            />
          </div>
          <div className="md:col-span-2">
            <Label>Stripe event id (prefixo — filtra no servidor)</Label>
            <Input
              placeholder="evt_..."
              value={f.eventIdPrefix}
              onChange={(e) => setF({ ...f, eventIdPrefix: e.target.value.trim(), offset: 0 })}
            />
          </div>
          <div>
            <Label>Por página</Label>
            <Input
              type="number"
              min={10}
              max={200}
              value={f.limit}
              onChange={(e) => setF({ ...f, limit: Number(e.target.value) || 25, offset: 0 })}
            />
          </div>
          <div>
            <Label>Auto-atualizar</Label>
            <Select value={String(f.pollMs)} onValueChange={(v) => setF({ ...f, pollMs: Number(v) as Filters["pollMs"] })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="0">Desligado</SelectItem>
                <SelectItem value="5000">5s</SelectItem>
                <SelectItem value="15000">15s</SelectItem>
                <SelectItem value="30000">30s</SelectItem>
                <SelectItem value="60000">60s</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-end">
            <Button variant="outline" onClick={() => q.refetch()} className="w-full">
              {q.isFetching ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Search className="h-4 w-4 mr-2" />}
              Atualizar
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Jobs</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Job</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="min-w-[180px]">Progresso</TableHead>
                  <TableHead>Taxa</TableHead>
                  <TableHead>Resumo</TableHead>
                  <TableHead>Force</TableHead>
                  <TableHead>Criado</TableHead>
                  <TableHead>Ações</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={8} className="text-center text-muted-foreground py-6">
                      {q.isLoading ? "Carregando…" : "Nenhum job para esses filtros."}
                    </TableCell>
                  </TableRow>
                )}
                {rows.map((j: any) => {
                  const s = j.summary ?? {};
                  const isOpen = expanded === j.id;
                  const pct = j.total_count > 0 ? Math.round((j.processed_count / j.total_count) * 100) : 0;
                  const doneCount = (s.processed ?? 0) + (s.skipped ?? 0);
                  const successRate = j.processed_count > 0
                    ? Math.round(((s.processed ?? 0) / j.processed_count) * 100)
                    : null;
                  return (
                    <>
                      <TableRow key={j.id}>
                        <TableCell className="font-mono text-[10px]">{String(j.id).slice(0, 8)}</TableCell>
                        <TableCell>{statusBadge(j.status)}</TableCell>
                        <TableCell className="text-xs">
                          <div className="space-y-1">
                            <div className="flex justify-between">
                              <span>{j.processed_count}/{j.total_count}</span>
                              <span className="text-muted-foreground">{pct}%</span>
                            </div>
                            <Progress value={pct} className="h-1.5" />
                          </div>
                        </TableCell>
                        <TableCell className="text-xs">
                          {successRate == null ? (
                            "—"
                          ) : (
                            <span className={successRate >= 80 ? "text-primary" : successRate >= 50 ? "" : "text-destructive"}>
                              {successRate}% ok
                              {s.failed > 0 && <span className="text-destructive"> • {Math.round((s.failed / j.processed_count) * 100)}% erro</span>}
                            </span>
                          )}
                        </TableCell>
                        <TableCell className="text-xs">
                          {s.processed != null ? (
                            <span className="flex flex-wrap gap-1">
                              <Badge>✔ {s.processed}</Badge>
                              <Badge variant="secondary">⏭ {s.skipped}</Badge>
                              <Badge variant="destructive">✖ {s.failed}</Badge>
                            </span>
                          ) : (
                            "—"
                          )}
                        </TableCell>
                        <TableCell className="text-xs">{j.force ? "sim" : "não"}</TableCell>
                        <TableCell className="text-xs whitespace-nowrap">
                          {new Date(j.created_at).toLocaleString()}
                        </TableCell>
                        <TableCell>
                          <div className="flex gap-1 flex-wrap">
                            <Button size="sm" variant="ghost" onClick={() => setExpanded(isOpen ? null : j.id)}>
                              <Eye className="h-3 w-3 mr-1" /> {isOpen ? "Fechar" : "Itens"}
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={!(j.results ?? []).length}
                              onClick={() => exportJobCsv(j)}
                              title="CSV com resultados e links por delivery"
                            >
                              <Download className="h-3 w-3" />
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={!(j.results ?? []).length}
                              onClick={() => exportJobJson(j)}
                              title="JSON do lote (apenas resultados)"
                            >
                              <FileJson className="h-3 w-3" />
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={consolidatingJobId === j.id}
                              onClick={() => exportConsolidated(j.id, "csv")}
                              title="CSV CONSOLIDADO: request/response, headers, auditoria por delivery"
                            >
                              {consolidatingJobId === j.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <><Download className="h-3 w-3 mr-1" />CSV+</>}
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={consolidatingJobId === j.id}
                              onClick={() => exportConsolidated(j.id, "json")}
                              title="JSON CONSOLIDADO: request/response, headers, auditoria por delivery"
                            >
                              {consolidatingJobId === j.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <><FileJson className="h-3 w-3 mr-1" />JSON+</>}
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                      {isOpen && (
                        <TableRow key={j.id + ":items"}>
                          <TableCell colSpan={8} className="bg-muted/40">
                            <div className="text-xs mb-2 text-muted-foreground flex items-center gap-2 flex-wrap">
                              <span>{(j.ids ?? []).length} entrega(s) no lote • {doneCount} concluídas</span>
                            </div>
                            <div className="max-h-64 overflow-y-auto border rounded bg-background">
                              <Table>
                                <TableHeader>
                                  <TableRow>
                                    <TableHead className="text-xs">Delivery</TableHead>
                                    <TableHead className="text-xs">Status</TableHead>
                                    <TableHead className="text-xs">Correlation</TableHead>
                                    <TableHead className="text-xs">Link</TableHead>
                                  </TableRow>
                                </TableHeader>
                                <TableBody>
                                  {(j.ids ?? []).map((id: string) => {
                                    const r = (j.results ?? []).find((x: any) => x.id === id);
                                    const badge = !r
                                      ? <Badge variant="outline">pendente</Badge>
                                      : r.skipped
                                        ? <Badge variant="secondary">⏭ pulado</Badge>
                                        : r.ok
                                          ? <Badge>✔ ok</Badge>
                                          : <Badge variant="destructive">✖ erro</Badge>;
                                    const cid = r?.correlationId ?? r?.priorCorrelationId ?? "";
                                    return (
                                      <TableRow key={id}>
                                        <TableCell className="font-mono text-[10px] max-w-[180px] truncate" title={id}>{id}</TableCell>
                                        <TableCell>{badge}</TableCell>
                                        <TableCell className="font-mono text-[10px] max-w-[180px] truncate" title={cid}>{cid || "—"}</TableCell>
                                        <TableCell>
                                          {cid && (
                                            <Link
                                              to="/admin/stripe-deliveries"
                                              search={{ q: cid } as never}
                                              className="text-xs underline text-primary"
                                            >
                                              Abrir
                                            </Link>
                                          )}
                                        </TableCell>
                                      </TableRow>
                                    );
                                  })}
                                </TableBody>
                              </Table>
                            </div>
                          </TableCell>
                        </TableRow>
                      )}
                    </>
                  );
                })}
              </TableBody>
            </Table>
          </div>

          <div className="flex items-center justify-between mt-4">
            <div className="text-xs text-muted-foreground">
              Página {page} de {totalPages} • {total} total
            </div>
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={f.offset === 0}
                onClick={() => setF({ ...f, offset: Math.max(0, f.offset - f.limit) })}
              >
                <ChevronLeft className="h-3 w-3 mr-1" /> Anterior
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={f.offset + f.limit >= total}
                onClick={() => setF({ ...f, offset: f.offset + f.limit })}
              >
                Próxima <ChevronRight className="h-3 w-3 ml-1" />
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
