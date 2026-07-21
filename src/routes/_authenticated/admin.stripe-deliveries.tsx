import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { useOfflineSnapshot } from "@/hooks/use-offline-snapshot";
import { WifiOff } from "lucide-react";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Loader2,
  Search,
  Webhook,
  Download,
  FileJson,
  ArrowUp,
  ArrowDown,
  Copy,
  Eye,
  RotateCcw,
} from "lucide-react";
import { useRequireRole } from "@/lib/require-role";
import {
  listStripeDeliveries,
  getStripeDeliveryDetails,
  reprocessStripeDelivery,
  createBatchReprocessJob,
  processBatchJobItem,
  getBatchReprocessJob,
  listActiveBatchReprocessJobs,
  cancelBatchReprocessJob,
  listReprocessedDeliveryIds,
  autoRetryFailedDeliveries,
  getReprocessedDeliveriesDetailed,
} from "@/lib/monitor-admin.functions";

import { downloadCsv, toCsv, type CsvColumn } from "@/lib/csv";

export const Route = createFileRoute("/_authenticated/admin/stripe-deliveries")({
  head: () => ({ meta: [{ title: "Stripe deliveries — NerTracker" }, { name: "robots", content: "noindex" }] }),
  component: StripeDeliveriesPage,
});

type SortBy = "created_at" | "outcome" | "env" | "source" | "event_type";
type SortDir = "asc" | "desc";

type Filters = {
  outcome: "all" | "processed" | "duplicate" | "failed";
  env: "all" | "sandbox" | "live";
  source: "all" | "real" | "mock";
  duplicateOnly: boolean;
  reprocessedFilter: "all" | "reprocessed" | "not_reprocessed";
  correlationIdPrefix: string;
  eventIdPrefix: string;
  limit: number;
  rangePreset: "7d" | "30d" | "90d" | "custom" | "all";
  from: string; // datetime-local
  to: string;   // datetime-local
  sortBy: SortBy;
  sortDir: SortDir;
};

function toIsoOrUndef(local: string): string | undefined {
  if (!local) return undefined;
  const d = new Date(local);
  if (isNaN(d.getTime())) return undefined;
  return d.toISOString();
}

function resolveRange(f: Filters): { from?: string; to?: string } {
  if (f.rangePreset === "all") return {};
  if (f.rangePreset === "custom") {
    return { from: toIsoOrUndef(f.from), to: toIsoOrUndef(f.to) };
  }
  const days = f.rangePreset === "7d" ? 7 : f.rangePreset === "30d" ? 30 : 90;
  const from = new Date(Date.now() - days * 86400_000).toISOString();
  return { from };
}

function StripeDeliveriesPage() {
  useRequireRole("admin");
  const [f, setF] = useState<Filters>({
    outcome: "all", env: "all", source: "all",
    duplicateOnly: false, reprocessedFilter: "all",
    correlationIdPrefix: "", eventIdPrefix: "", limit: 100,
    rangePreset: "7d", from: "", to: "",
    sortBy: "created_at", sortDir: "desc",
  });
  const [detailId, setDetailId] = useState<string | null>(null);

  const call = useServerFn(listStripeDeliveries);
  const details = useServerFn(getStripeDeliveryDetails);
  const reprocess = useServerFn(reprocessStripeDelivery);
  const [reprocessingId, setReprocessingId] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [batchRunning, setBatchRunning] = useState(false);
  const [batchResult, setBatchResult] = useState<any | null>(null);
  const [currentJobId, setCurrentJobId] = useState<string | null>(null);
  type ItemState = {
    status: "queued" | "processing" | "done" | "error" | "skipped";
    correlationId?: string;
    error?: string;
    priorAt?: string | null;
  };
  const [itemStates, setItemStates] = useState<Record<string, ItemState>>({});

  const createJob = useServerFn(createBatchReprocessJob);
  const processItem = useServerFn(processBatchJobItem);
  const getJob = useServerFn(getBatchReprocessJob);
  const listActive = useServerFn(listActiveBatchReprocessJobs);
  const cancelJob = useServerFn(cancelBatchReprocessJob);
  const listReprocessed = useServerFn(listReprocessedDeliveryIds);
  const autoRetry = useServerFn(autoRetryFailedDeliveries);
  const [autoRetrying, setAutoRetrying] = useState(false);

  // Ao montar, verifica se há um job em execução deste admin nas últimas 24h
  // para retomar automaticamente (sobrevive a F5 / abertura em outra aba).
  const activeJobsQ = useQuery({
    queryKey: ["batch-reprocess-active"],
    queryFn: () => listActive(),
    refetchOnWindowFocus: true,
  });

  const range = resolveRange(f);
  const q = useQuery({
    queryKey: ["stripe-deliveries", f, range],
    queryFn: () => call({
      data: {
        limit: f.limit,
        outcome: f.outcome,
        env: f.env,
        source: f.source,
        duplicateOnly: f.duplicateOnly,
        correlationIdPrefix: f.correlationIdPrefix || undefined,
        eventIdPrefix: f.eventIdPrefix || undefined,
        from: range.from,
        to: range.to,
        sortBy: f.sortBy,
        sortDir: f.sortDir,
      },
    }),
    refetchInterval: 15_000,
  });

  const detailQuery = useQuery({
    queryKey: ["stripe-delivery-details", detailId],
    queryFn: () => details({ data: { id: detailId! } }),
    enabled: !!detailId,
  });

  const offline = useOfflineSnapshot("stripe-deliveries", q.data, q.isError);
  const rawRows = (offline.snapshot as any)?.rows ?? [];



  // Consulta quais entregas visíveis já têm auditoria de reprocesso — usado
  // pelo filtro "reprocessadas / não reprocessadas" e por um badge sutil na linha.
  const rawIds = rawRows.map((r: any) => r.id);
  const reprocessedQ = useQuery({
    queryKey: ["stripe-deliveries-reprocessed", rawIds],
    queryFn: () => listReprocessed({ data: { ids: rawIds } }),
    enabled: rawIds.length > 0,
    staleTime: 30_000,
  });
  const reprocessedSet = useMemo(
    () => new Set(reprocessedQ.data?.reprocessedIds ?? []),
    [reprocessedQ.data],
  );

  const rows = useMemo(() => {
    if (f.reprocessedFilter === "all") return rawRows;
    if (f.reprocessedFilter === "reprocessed") return rawRows.filter((r: any) => reprocessedSet.has(r.id));
    return rawRows.filter((r: any) => !reprocessedSet.has(r.id));
  }, [rawRows, f.reprocessedFilter, reprocessedSet]);

  const summary = useMemo(() => {
    const dupes = rows.filter((r: any) => r.duplicate).length;
    const failed = rows.filter((r: any) => r.outcome === "failed").length;
    const reproc = rows.filter((r: any) => reprocessedSet.has(r.id)).length;
    return { total: rows.length, dupes, failed, reproc };
  }, [rows, reprocessedSet]);

  function outcomeBadge(o: string) {
    if (o === "duplicate") return <Badge variant="secondary">♻️ duplicate</Badge>;
    if (o === "failed") return <Badge variant="destructive">✖ failed</Badge>;
    return <Badge>✔ processed</Badge>;
  }

  function toggleSort(col: SortBy) {
    setF((s) => s.sortBy === col
      ? { ...s, sortDir: s.sortDir === "asc" ? "desc" : "asc" }
      : { ...s, sortBy: col, sortDir: "desc" });
  }

  function SortHead({ col, label }: { col: SortBy; label: string }) {
    const active = f.sortBy === col;
    return (
      <button
        type="button"
        onClick={() => toggleSort(col)}
        className="inline-flex items-center gap-1 hover:text-foreground"
      >
        {label}
        {active && (f.sortDir === "asc" ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />)}
      </button>
    );
  }

  const csvColumns: CsvColumn<any>[] = [
    { key: "created_at", header: "created_at", value: (r) => r.created_at },
    { key: "outcome", header: "outcome", value: (r) => r.outcome },
    { key: "duplicate", header: "duplicate", value: (r) => (r.duplicate ? "true" : "false") },
    { key: "env", header: "env", value: (r) => r.env },
    { key: "source", header: "source", value: (r) => r.source },
    { key: "event_type", header: "event_type", value: (r) => r.event_type ?? "" },
    { key: "stripe_event_id", header: "stripe_event_id", value: (r) => r.stripe_event_id ?? "" },
    { key: "correlation_id", header: "correlation_id", value: (r) => r.correlation_id ?? "" },
    { key: "error", header: "error", value: (r) => r.error ?? "" },
    { key: "reason", header: "reason", value: (r) => r.metadata?.reason ?? "" },
    { key: "duplicate_of_event_id", header: "duplicate_of_event_id", value: (r) => r.metadata?.duplicateOfEventId ?? "" },
    { key: "stripe_signature", header: "stripe_signature", value: (r) => r.headers?.["stripe-signature"] ?? "" },
    { key: "stripe_version", header: "stripe_version", value: (r) => r.headers?.["stripe-version"] ?? "" },
    { key: "user_agent", header: "user_agent", value: (r) => r.headers?.["user-agent"] ?? "" },
    { key: "content_type", header: "content_type", value: (r) => r.headers?.["content-type"] ?? "" },
  ];

  function onExportCsv() {
    if (!rows.length) return toast.error("Nada para exportar com os filtros atuais.");
    downloadCsv(`stripe-deliveries-${Date.now()}.csv`, toCsv(rows, csvColumns));
    toast.success(`Exportadas ${rows.length} linhas em CSV`);
  }

  function onExportJson() {
    if (!rows.length) return toast.error("Nada para exportar com os filtros atuais.");
    const blob = new Blob([JSON.stringify(rows, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `stripe-deliveries-${Date.now()}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast.success(`Exportadas ${rows.length} linhas em JSON`);
  }

  const getDetailed = useServerFn(getReprocessedDeliveriesDetailed);
  const [exportingDetailed, setExportingDetailed] = useState(false);
  async function onExportDetailedReprocessed() {
    // Exporta CSV enriquecido apenas para as entregas VISÍVEIS que já foram
    // reprocessadas — respeita todos os filtros atuais (status, env, source,
    // datas, correlation, reprocessadas/não). Inclui request headers,
    // response metadata e cada tentativa de auto-retry como coluna.
    const targetIds = rows.filter((r: any) => reprocessedSet.has(r.id)).map((r: any) => r.id);
    if (targetIds.length === 0) return toast.error("Nenhuma entrega reprocessada nos filtros atuais.");
    setExportingDetailed(true);
    try {
      const { rows: detailed } = await getDetailed({ data: { ids: targetIds } });
      const cols: CsvColumn<any>[] = [
        { key: "delivery_id", header: "delivery_id", value: (r) => r.id },
        { key: "created_at", header: "created_at", value: (r) => r.created_at },
        { key: "outcome", header: "outcome", value: (r) => r.outcome },
        { key: "env", header: "env", value: (r) => r.env },
        { key: "source", header: "source", value: (r) => r.source },
        { key: "event_type", header: "event_type", value: (r) => r.event_type ?? "" },
        { key: "stripe_event_id", header: "stripe_event_id", value: (r) => r.stripe_event_id ?? "" },
        { key: "correlation_id", header: "correlation_id", value: (r) => r.correlation_id ?? "" },
        { key: "duplicate", header: "duplicate", value: (r) => (r.duplicate ? "true" : "false") },
        { key: "error", header: "error", value: (r) => r.error ?? "" },
        { key: "request_headers", header: "request_headers_json", value: (r) => r.headers ? JSON.stringify(r.headers) : "" },
        { key: "stripe_signature", header: "stripe_signature", value: (r) => r.headers?.["stripe-signature"] ?? "" },
        { key: "response_metadata", header: "response_metadata_json", value: (r) => r.metadata ? JSON.stringify(r.metadata) : "" },
        { key: "reprocess_attempts", header: "reprocess_attempts", value: (r) => (r.audit ?? []).length },
        { key: "reprocess_last_at", header: "reprocess_last_at", value: (r) => r.audit?.[0]?.created_at ?? "" },
        { key: "reprocess_last_actor", header: "reprocess_last_actor", value: (r) => r.audit?.[0]?.actor_id ?? "" },
        { key: "reprocess_last_correlation", header: "reprocess_last_correlation", value: (r) => (r.audit?.[0]?.payload as any)?.newCorrelationId ?? (r.audit?.[0]?.payload as any)?.correlationId ?? "" },
        { key: "reprocess_last_error", header: "reprocess_last_error", value: (r) => (r.audit?.[0]?.payload as any)?.finalError ?? (r.audit?.[0]?.payload as any)?.error ?? "" },
        { key: "auto_retry_history", header: "auto_retry_history_json", value: (r) => {
          const summary = (r.audit ?? []).find((a: any) => a.payload?.autoRetrySummary);
          return summary ? JSON.stringify(summary.payload.history ?? []) : "";
        } },
      ];
      downloadCsv(`stripe-deliveries-detailed-${Date.now()}.csv`, toCsv(detailed, cols));
      toast.success(`Exportadas ${detailed.length} entregas reprocessadas (CSV detalhado)`);
    } catch (e: any) {
      toast.error(String(e?.message ?? e));
    } finally {
      setExportingDetailed(false);
    }
  }


  async function copy(text: string, label: string) {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      toast.success(`${label} copiado`);
    } catch {
      toast.error("Falha ao copiar");
    }
  }

  async function onReprocess(id: string) {
    const reasonRaw = window.prompt(
      "Motivo do reprocesso desta entrega (ex.: correção, reativação, teste manual). Deixe vazio para cancelar.",
      "",
    );
    if (reasonRaw === null) return;
    const reason = reasonRaw.trim();
    if (!reason) {
      toast.error("Informe um motivo para o reprocesso (será registrado na auditoria).");
      return;
    }
    setReprocessingId(id);
    try {
      // Primeira tentativa sem `force`: o backend verifica se já houve
      // reprocesso desta delivery (auditoria) e retorna alreadyReprocessed
      // para evitar disparo duplicado por double-click / aba aberta.
      let r = await reprocess({ data: { id, force: false, reason } });
      if ("alreadyReprocessed" in r && r.alreadyReprocessed) {
        const when = r.priorAt ? new Date(r.priorAt).toLocaleString() : "antes";
        const prior = r.priorCorrelationId ? `\nCorrelation anterior: ${r.priorCorrelationId}` : "";
        if (!confirm(`Esta entrega já foi reprocessada em ${when}.${prior}\n\nMotivo informado: "${reason}"\n\nReprocessar mesmo assim?`)) {
          return;
        }
        r = await reprocess({ data: { id, force: true, reason } });
      }
      if ("ok" in r && r.ok) toast.success(`Reprocessado (${r.correlationId}) — motivo registrado`);
      else if ("ok" in r && !r.ok && "correlationId" in r) toast.error(`Falhou: ${r.error ?? "erro"} — ${r.correlationId}`);
      q.refetch();
    } catch (e: any) {
      toast.error(String(e?.message ?? e));
    } finally {
      setReprocessingId(null);
    }
  }
  function toggleRow(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }
  function toggleAll() {
    setSelected((prev) => {
      const visibleIds = rows.map((r: any) => r.id);
      const allSelected = visibleIds.every((id: string) => prev.has(id));
      if (allSelected) return new Set();
      return new Set(visibleIds);
    });
  }
  function applyJobToState(job: any) {
    if (!job) return;
    setCurrentJobId(job.id);
    const results = job.results ?? [];
    const nextStates: Record<string, ItemState> = {};
    for (const id of job.ids ?? []) nextStates[id] = { status: "queued" };
    for (const r of results) {
      if (r.skipped) nextStates[r.id] = { status: "skipped", priorAt: r.priorAt ?? null, correlationId: r.priorCorrelationId };
      else if (r.ok) nextStates[r.id] = { status: "done", correlationId: r.correlationId };
      else nextStates[r.id] = { status: "error", error: r.error, correlationId: r.correlationId };
    }
    setItemStates(nextStates);
    if (job.status !== "running") {
      const summary = job.summary ?? {
        total: results.length,
        processed: results.filter((r: any) => r.ok).length,
        failed: results.filter((r: any) => !r.ok && !r.skipped).length,
        skipped: results.filter((r: any) => r.skipped).length,
      };
      setBatchResult({ results, summary, jobId: job.id, force: job.force });
    } else {
      setBatchResult({ results, summary: null, jobId: job.id, force: job.force, running: true });
    }
  }

  // Retoma automaticamente o job em execução (running) do usuário ao abrir a página.
  useEffect(() => {
    if (currentJobId || batchRunning) return;
    const running = activeJobsQ.data?.jobs?.find((j: any) => j.status === "running");
    if (!running) return;
    getJob({ data: { jobId: running.id } })
      .then((r: any) => {
        applyJobToState(r.job);
        return resumeJob(r.job);
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeJobsQ.data]);

  async function resumeJob(job: any) {
    if (!job || job.status !== "running") return;
    setBatchRunning(true);
    try {
      const done = new Set((job.results ?? []).map((r: any) => r.id));
      const pending = (job.ids ?? []).filter((id: string) => !done.has(id));
      let latestJob = job;
      for (const id of pending) {
        setItemStates((prev) => ({ ...prev, [id]: { status: "processing" } }));
        try {
          const r: any = await processItem({ data: { jobId: job.id, deliveryId: id } });
          const result = r.result ?? null;
          if (result) {
            if (result.skipped) setItemStates((prev) => ({ ...prev, [id]: { status: "skipped", priorAt: result.priorAt ?? null, correlationId: result.priorCorrelationId } }));
            else if (result.ok) setItemStates((prev) => ({ ...prev, [id]: { status: "done", correlationId: result.correlationId } }));
            else setItemStates((prev) => ({ ...prev, [id]: { status: "error", error: result.error, correlationId: result.correlationId } }));
          }
        } catch (e: any) {
          setItemStates((prev) => ({ ...prev, [id]: { status: "error", error: String(e?.message ?? e) } }));
        }
      }
      // Puxa job final para sincronizar summary
      const fresh: any = await getJob({ data: { jobId: job.id } });
      applyJobToState(fresh.job);
      if (fresh.job?.summary) {
        const s = fresh.job.summary;
        toast.success(`Lote: ${s.processed} ok • ${s.failed} falhas • ${s.skipped} puladas`);
      }
    } finally {
      setBatchRunning(false);
      q.refetch();
      activeJobsQ.refetch();
    }
  }

  async function startNewBatch(ids: string[], force: boolean) {
    if (ids.length === 0) return;
    if (ids.length > 50) return toast.error("Máximo 50 por lote");
    setBatchResult(null);
    setItemStates(Object.fromEntries(ids.map((id) => [id, { status: "queued" as const }])));
    setBatchRunning(true);
    try {
      const { job } = await createJob({ data: { ids, force } });
      setCurrentJobId(job.id);
      await resumeJob(job);
    } catch (e: any) {
      toast.error(String(e?.message ?? e));
      setBatchRunning(false);
    }
  }

  async function onBatchReprocess() {
    const ids = Array.from(selected);
    if (!confirm(`Reprocessar ${ids.length} entrega(s) selecionada(s)?\n\nProgresso é salvo no backend — você pode recarregar a página sem perder.\n\nEntregas já reprocessadas serão puladas (idempotência por entrega).`)) return;
    await startNewBatch(ids, false);
    setSelected(new Set());
  }
  async function onBatchReprocessForce() {
    const skippedIds = (batchResult?.results ?? []).filter((r: any) => r.alreadyReprocessed).map((r: any) => r.id);
    if (skippedIds.length === 0) return;
    if (!confirm(`Forçar reprocessamento de ${skippedIds.length} entrega(s) já reprocessada(s) antes?`)) return;
    await startNewBatch(skippedIds, true);
  }
  async function onBatchReprocessErrorsOnly() {
    const errorIds = (batchResult?.results ?? [])
      .filter((r: any) => !r.ok && !r.skipped)
      .map((r: any) => r.id);
    if (errorIds.length === 0) return toast.info("Nenhum item com erro no lote atual.");
    if (!confirm(`Reprocessar somente os ${errorIds.length} item(ns) que falharam?\n\nSerá usado force=true para evitar puladas por idempotência (a auditoria de cada tentativa é preservada).`)) return;
    await startNewBatch(errorIds, true);
  }
  async function onAutoRetryErrors() {
    const errorIds = (batchResult?.results ?? [])
      .filter((r: any) => !r.ok && !r.skipped)
      .map((r: any) => r.id)
      .slice(0, 10);
    if (errorIds.length === 0) return toast.info("Nenhum item com erro no lote atual.");
    if (!confirm(`Retry automático com backoff exponencial (500ms → 1s → 2s) em ${errorIds.length} item(ns), até 3 tentativas cada.\n\nA auditoria registra cada tentativa. OK?`)) return;
    setAutoRetrying(true);
    try {
      const r: any = await autoRetry({ data: { ids: errorIds, maxAttempts: 3, baseDelayMs: 500 } });
      const s = r.summary;
      toast.success(`Auto-retry: ${s.recovered}/${s.total} recuperadas em ${s.totalAttempts} tentativas`);
      // Atualiza estado local dos itens no batchResult pra refletir o novo status
      setBatchResult((prev: any) => {
        if (!prev) return prev;
        const nextResults = prev.results.map((row: any) => {
          const rr = r.results.find((x: any) => x.id === row.id);
          if (!rr) return row;
          return rr.finalOk
            ? { ...row, ok: true, outcome: "processed", correlationId: rr.finalCorrelationId, error: undefined }
            : { ...row, ok: false, outcome: "failed", correlationId: rr.finalCorrelationId, error: rr.finalError };
        });
        const summary = {
          total: nextResults.length,
          processed: nextResults.filter((x: any) => x.ok).length,
          failed: nextResults.filter((x: any) => !x.ok && !x.skipped).length,
          skipped: nextResults.filter((x: any) => x.skipped).length,
        };
        return { ...prev, results: nextResults, summary };
      });
      q.refetch();
    } catch (e: any) {
      toast.error(String(e?.message ?? e));
    } finally {
      setAutoRetrying(false);
    }
  }
  async function onCancelBatch() {
    if (!currentJobId) return;
    if (!confirm("Cancelar este lote? Itens já processados permanecem persistidos.")) return;
    try {
      await cancelJob({ data: { jobId: currentJobId } });
      toast.success("Lote cancelado");
      activeJobsQ.refetch();
    } catch (e: any) {
      toast.error(String(e?.message ?? e));
    }
  }

  function onExportBatchCsv() {
    if (!batchResult?.results?.length) return;
    const cols: CsvColumn<any>[] = [
      { key: "id", header: "delivery_id", value: (r) => r.id },
      { key: "ok", header: "ok", value: (r) => (r.ok ? "true" : "false") },
      { key: "status", header: "status", value: (r) => r.skipped ? "skipped" : r.ok ? "processed" : "failed" },
      { key: "outcome", header: "outcome", value: (r) => r.outcome ?? "" },
      { key: "correlation_id", header: "correlation_id", value: (r) => r.correlationId ?? "" },
      { key: "prior_correlation_id", header: "prior_correlation_id", value: (r) => r.priorCorrelationId ?? "" },
      { key: "prior_at", header: "prior_reprocessed_at", value: (r) => r.priorAt ?? "" },
      { key: "error", header: "error", value: (r) => r.error ?? "" },
      { key: "link", header: "admin_link", value: (r) => `/admin/stripe-deliveries?id=${r.id}` },
    ];
    // Prepend summary as first informational row via a header comment isn't standard CSV — so we
    // instead include a summary CSV inline before the results.
    const summary = batchResult.summary ?? {};
    const meta = `# batch_id=${batchResult.jobId ?? ""} total=${summary.total ?? ""} processed=${summary.processed ?? ""} failed=${summary.failed ?? ""} skipped=${summary.skipped ?? ""}\n`;
    const csv = meta + toCsv(batchResult.results, cols);
    downloadCsv(`stripe-batch-${batchResult.jobId ?? Date.now()}.csv`, csv);
  }
  function onExportBatchJson() {
    if (!batchResult) return;
    const blob = new Blob([JSON.stringify(batchResult, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `stripe-batch-${batchResult.jobId ?? Date.now()}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }




  return (
    <div className="container max-w-6xl py-8 space-y-6">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <Webhook className="h-6 w-6 text-primary" /> Stripe webhook deliveries
        </h1>
        <p className="text-muted-foreground mt-1">
          Últimas entregas processadas. Use os filtros abaixo para localizar o event id ou correlation id
          citado num alerta do Slack.
        </p>
      </div>

      {offline.isFromCache && (
        <div className="flex items-center gap-2 rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-warning-foreground">
          <WifiOff className="h-4 w-4 text-warning" />
          <span>Sem conexão — mostrando snapshot local salvo {offline.savedAt ? new Date(offline.savedAt).toLocaleString() : "recentemente"}.</span>
        </div>
      )}



      <Card>
        <CardHeader>
          <CardTitle className="text-base">Filtros</CardTitle>
          <CardDescription>
            Total: <b>{summary.total}</b> • Duplicatas: <b>{summary.dupes}</b> • Falhas: <b>{summary.failed}</b> • Reprocessadas: <b>{summary.reproc}</b>
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 md:grid-cols-4">
          <div>
            <Label>Outcome</Label>
            <Select value={f.outcome} onValueChange={(v) => setF({ ...f, outcome: v as any })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos</SelectItem>
                <SelectItem value="processed">processed</SelectItem>
                <SelectItem value="duplicate">duplicate</SelectItem>
                <SelectItem value="failed">failed</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label>Env</Label>
            <Select value={f.env} onValueChange={(v) => setF({ ...f, env: v as any })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos</SelectItem>
                <SelectItem value="sandbox">sandbox</SelectItem>
                <SelectItem value="live">live</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label>Source</Label>
            <Select value={f.source} onValueChange={(v) => setF({ ...f, source: v as any })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos</SelectItem>
                <SelectItem value="real">real</SelectItem>
                <SelectItem value="mock">mock</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label>Limit</Label>
            <Input type="number" min={10} max={1000} value={f.limit}
              onChange={(e) => setF({ ...f, limit: Number(e.target.value) || 100 })} />
          </div>

          <div>
            <Label>Intervalo</Label>
            <Select value={f.rangePreset} onValueChange={(v) => setF({ ...f, rangePreset: v as any })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="7d">Últimos 7 dias</SelectItem>
                <SelectItem value="30d">Últimos 30 dias</SelectItem>
                <SelectItem value="90d">Últimos 90 dias</SelectItem>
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
              onChange={(e) => setF({ ...f, from: e.target.value })}
            />
          </div>
          <div>
            <Label>Até</Label>
            <Input
              type="datetime-local"
              disabled={f.rangePreset !== "custom"}
              value={f.to}
              onChange={(e) => setF({ ...f, to: e.target.value })}
            />
          </div>
          <div className="flex items-end">
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={f.duplicateOnly}
                onCheckedChange={(v) => setF({ ...f, duplicateOnly: !!v })} />
              Somente duplicatas
            </label>
          </div>
          <div>
            <Label>Reprocessadas</Label>
            <Select
              value={f.reprocessedFilter}
              onValueChange={(v) => setF({ ...f, reprocessedFilter: v as Filters["reprocessedFilter"] })}
            >
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todas</SelectItem>
                <SelectItem value="reprocessed">Já reprocessadas</SelectItem>
                <SelectItem value="not_reprocessed">Nunca reprocessadas</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="md:col-span-2">
            <Label>Correlation id (prefixo)</Label>
            <Input placeholder="swh_real_..." value={f.correlationIdPrefix}
              onChange={(e) => setF({ ...f, correlationIdPrefix: e.target.value })} />
          </div>
          <div className="md:col-span-2">
            <Label>Event id (prefixo)</Label>
            <Input placeholder="evt_..." value={f.eventIdPrefix}
              onChange={(e) => setF({ ...f, eventIdPrefix: e.target.value })} />
          </div>

          <div className="flex items-center gap-2 md:col-span-4 flex-wrap">
            <Button variant="outline" onClick={onExportCsv} disabled={!rows.length}>
              <Download className="h-4 w-4 mr-2" /> Exportar CSV
            </Button>
            <Button variant="outline" onClick={onExportJson} disabled={!rows.length}>
              <FileJson className="h-4 w-4 mr-2" /> Exportar JSON
            </Button>
            <Button
              variant="outline"
              onClick={onExportDetailedReprocessed}
              disabled={exportingDetailed || summary.reproc === 0}
              title="CSV com request headers, response metadata e histórico de auto-retry (só entregas reprocessadas dentro dos filtros atuais)."
            >
              {exportingDetailed ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Download className="h-4 w-4 mr-2" />}
              CSV detalhado ({summary.reproc} reprocessadas)
            </Button>
            <Button variant="outline" onClick={() => q.refetch()} className="ml-auto">
              {q.isFetching ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Search className="h-4 w-4 mr-2" />}
              Atualizar
            </Button>
          </div>

        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">Resultados</CardTitle></CardHeader>
        <CardContent>
          <div className="mb-3 flex items-center gap-2">
            <Search className="h-4 w-4 text-muted-foreground" />
            <Input
              className="max-w-md"
              placeholder="Busca rápida por correlation_id ou stripe_event_id (prefixo evt_ vira event id)…"
              value={f.eventIdPrefix || f.correlationIdPrefix}
              onChange={(e) => {
                const v = e.target.value.trim();
                if (!v) return setF({ ...f, correlationIdPrefix: "", eventIdPrefix: "" });
                if (v.startsWith("evt_")) setF({ ...f, eventIdPrefix: v, correlationIdPrefix: "" });
                else setF({ ...f, correlationIdPrefix: v, eventIdPrefix: "" });
              }}
            />
            {(f.eventIdPrefix || f.correlationIdPrefix) && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setF({ ...f, correlationIdPrefix: "", eventIdPrefix: "" })}
              >
                Limpar
              </Button>
            )}
          </div>
          {selected.size > 0 && (
            <div className="flex items-center gap-3 flex-wrap bg-muted/50 border rounded-md p-3 mb-3">
              <span className="text-sm font-medium">{selected.size} selecionada(s)</span>
              <Button size="sm" onClick={onBatchReprocess} disabled={batchRunning}>
                {batchRunning ? <Loader2 className="h-3 w-3 animate-spin mr-1" /> : <RotateCcw className="h-3 w-3 mr-1" />}
                Reprocessar selecionadas (max 50)
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>Limpar seleção</Button>
            </div>
          )}
          {batchResult && (
            <div className="mb-3 rounded-md border bg-card p-4 space-y-3">
              <div className="flex items-center gap-4 flex-wrap">
                <div className="text-sm font-semibold">
                  {batchResult.running ? "Lote em execução" : "Resumo do lote"}
                  {batchResult.jobId && (
                    <span className="ml-2 font-mono text-[10px] text-muted-foreground">#{String(batchResult.jobId).slice(0, 8)}</span>
                  )}
                </div>
                {batchResult.running && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
                {batchResult.summary ? (
                  <>
                    <Badge variant="default">✔ {batchResult.summary.processed} reprocessadas</Badge>
                    <Badge variant="secondary">⏭ {batchResult.summary.skipped} puladas (idempotência)</Badge>
                    <Badge variant="destructive">✖ {batchResult.summary.failed} falhas</Badge>
                    <span className="text-xs text-muted-foreground">Total: {batchResult.summary.total}</span>
                  </>
                ) : (
                  <span className="text-xs text-muted-foreground">
                    {batchResult.results.length} / {itemStates ? Object.keys(itemStates).length : "?"} processados
                  </span>
                )}
                <div className="ml-auto flex gap-2 flex-wrap">
                  {!batchResult.running && (
                    <>
                      <Button size="sm" variant="outline" onClick={onExportBatchCsv}>
                        <Download className="h-3 w-3 mr-1" /> CSV do lote
                      </Button>
                      <Button size="sm" variant="outline" onClick={onExportBatchJson}>
                        <FileJson className="h-3 w-3 mr-1" /> JSON do lote
                      </Button>
                    </>
                  )}
                  {batchResult.running && currentJobId && (
                    <Button size="sm" variant="destructive" onClick={onCancelBatch}>
                      Cancelar
                    </Button>
                  )}
                  {!batchResult.running && (
                    <Button size="sm" variant="ghost" onClick={() => { setBatchResult(null); setItemStates({}); setCurrentJobId(null); }}>
                      Fechar
                    </Button>
                  )}
                </div>
              </div>
              {!batchResult.running && (
                <div className="flex gap-2 flex-wrap">
                  {batchResult.results.some((r: any) => !r.ok && !r.skipped) && (
                    <>
                      <Button size="sm" variant="outline" onClick={onBatchReprocessErrorsOnly}>
                        <RotateCcw className="h-3 w-3 mr-1" />
                        Reprocessar apenas erros ({batchResult.results.filter((r: any) => !r.ok && !r.skipped).length})
                      </Button>
                      <Button size="sm" variant="secondary" onClick={onAutoRetryErrors} disabled={autoRetrying}>
                        {autoRetrying ? <Loader2 className="h-3 w-3 animate-spin mr-1" /> : <RotateCcw className="h-3 w-3 mr-1" />}
                        Retry automático (backoff)
                      </Button>
                    </>
                  )}
                  {batchResult.results.some((r: any) => r.alreadyReprocessed) && (
                    <Button size="sm" variant="outline" onClick={onBatchReprocessForce}>
                      Forçar reprocesso das {batchResult.results.filter((r: any) => r.alreadyReprocessed).length} puladas
                    </Button>
                  )}
                </div>
              )}
              <div className="max-h-56 overflow-y-auto border rounded">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="text-xs">Delivery</TableHead>
                      <TableHead className="text-xs">Status</TableHead>
                      <TableHead className="text-xs">Correlation</TableHead>
                      <TableHead className="text-xs">Detalhe</TableHead>
                      <TableHead className="text-xs">Ver</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {batchResult.results.map((r: any) => {
                      const st = itemStates[r.id];
                      const badge = r.ok
                        ? <Badge variant="default">✔ concluído</Badge>
                        : r.alreadyReprocessed
                          ? <Badge variant="secondary">⏭ pulado</Badge>
                          : <Badge variant="destructive">✖ erro</Badge>;
                      return (
                        <TableRow key={r.id}>
                          <TableCell className="font-mono text-[10px] max-w-[160px] truncate" title={r.id}>{r.id}</TableCell>
                          <TableCell>{badge}</TableCell>
                          <TableCell className="font-mono text-[10px] max-w-[160px] truncate" title={r.correlationId ?? st?.correlationId ?? ""}>
                            {r.correlationId ?? st?.correlationId ?? "—"}
                          </TableCell>
                          <TableCell className="text-xs max-w-[240px] truncate" title={r.error ?? (r.priorAt ? `Reprocessado antes em ${new Date(r.priorAt).toLocaleString()}` : "")}>
                            {r.error ?? (r.priorAt ? `antes em ${new Date(r.priorAt).toLocaleString()}` : "—")}
                          </TableCell>
                          <TableCell>
                            <Button size="sm" variant="ghost" onClick={() => setDetailId(r.id)}>
                              <Eye className="h-3 w-3" />
                            </Button>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            </div>
          )}
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-8">
                    <Checkbox
                      checked={rows.length > 0 && rows.every((r: any) => selected.has(r.id))}
                      onCheckedChange={() => toggleAll()}
                      aria-label="Selecionar todos"
                    />
                  </TableHead>
                  <TableHead><SortHead col="created_at" label="Quando" /></TableHead>
                  <TableHead><SortHead col="outcome" label="Outcome" /></TableHead>
                  <TableHead><SortHead col="env" label="Env" /></TableHead>
                  <TableHead><SortHead col="source" label="Source" /></TableHead>
                  <TableHead>Event id</TableHead>
                  <TableHead>Correlation id</TableHead>
                  <TableHead><SortHead col="event_type" label="Tipo" /></TableHead>
                  <TableHead>Erro</TableHead>
                  <TableHead>Ações</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.length === 0 && (
                  <TableRow><TableCell colSpan={10} className="text-center text-muted-foreground py-6">
                    {q.isLoading ? "Carregando…" : "Nenhum registro para esses filtros."}
                  </TableCell></TableRow>
                )}
                {rows.map((r: any) => {
                  const live = itemStates[r.id];
                  return (
                  <TableRow key={r.id} className={r.duplicate ? "bg-muted/40" : undefined}>
                    <TableCell>
                      <div className="flex items-center gap-1">
                        <Checkbox
                          checked={selected.has(r.id)}
                          onCheckedChange={() => toggleRow(r.id)}
                          aria-label={`Selecionar ${r.stripe_event_id ?? r.id}`}
                        />
                        {live && (
                          <span className="text-[10px] whitespace-nowrap" title={live.error ?? live.correlationId ?? ""}>
                            {live.status === "queued" && <Badge variant="outline">enfileirado</Badge>}
                            {live.status === "processing" && <Badge variant="secondary"><Loader2 className="h-2 w-2 animate-spin mr-1" />processando</Badge>}
                            {live.status === "done" && <Badge>✔ ok</Badge>}
                            {live.status === "skipped" && <Badge variant="secondary">⏭ pulado</Badge>}
                            {live.status === "error" && <Badge variant="destructive">✖ erro</Badge>}
                          </span>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-xs">
                      {new Date(r.created_at).toLocaleString()}
                    </TableCell>
                    <TableCell>{outcomeBadge(r.outcome)}</TableCell>
                    <TableCell><Badge variant="outline">{r.env}</Badge></TableCell>
                    <TableCell><Badge variant="outline">{r.source}</Badge></TableCell>
                    <TableCell className="font-mono text-xs">{r.stripe_event_id ?? "—"}</TableCell>
                    <TableCell className="font-mono text-xs">{r.correlation_id}</TableCell>
                    <TableCell className="text-xs">{r.event_type ?? "—"}</TableCell>
                    <TableCell className="text-xs text-destructive max-w-[240px] truncate" title={r.error ?? ""}>
                      {r.error ?? "—"}
                    </TableCell>
                    <TableCell>
                      <div className="flex gap-1">
                        <Button size="sm" variant="ghost" onClick={() => setDetailId(r.id)}>
                          <Eye className="h-4 w-4 mr-1" /> Detalhes
                        </Button>
                        {r.outcome === "failed" && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={reprocessingId === r.id}
                            onClick={() => onReprocess(r.id)}
                            title="Reprocessa este evento chamando novamente o handler; gera nova linha em stripe_webhook_deliveries."
                          >
                            {reprocessingId === r.id
                              ? <Loader2 className="h-4 w-4 animate-spin mr-1" />
                              : <RotateCcw className="h-4 w-4 mr-1" />}
                            Reprocessar
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      <Dialog open={!!detailId} onOpenChange={(o) => !o && setDetailId(null)}>
        <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Detalhes do webhook</DialogTitle>
            <DialogDescription>
              Payload e eventos relacionados. Use os botões para copiar os IDs.
            </DialogDescription>
          </DialogHeader>
          {detailQuery.isLoading && (
            <div className="py-8 text-center"><Loader2 className="h-5 w-5 animate-spin inline" /></div>
          )}
          {detailQuery.data && (() => {
            const d = detailQuery.data.delivery;
            const se = detailQuery.data.subscriptionEvent;
            const rel = detailQuery.data.relatedEvents;
            const audit = (detailQuery.data as any).reprocessAudit ?? [];

            return (
              <div className="space-y-4 text-sm">
                <div className="flex items-center gap-2 flex-wrap">
                  {outcomeBadge(d.outcome)}
                  <Badge variant="outline">{d.env}</Badge>
                  <Badge variant="outline">{d.source}</Badge>
                  {d.duplicate && <Badge variant="secondary">♻️ duplicate</Badge>}
                  <span className="text-xs text-muted-foreground ml-auto">
                    {new Date(d.created_at).toLocaleString()}
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      const payload = {
                        delivery: d,
                        subscriptionEvent: se,
                        relatedEvents: rel,
                        reprocessAudit: audit,
                      };
                      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement("a");
                      a.href = url;
                      a.download = `stripe-delivery-${d.id}.json`;
                      document.body.appendChild(a);
                      a.click();
                      a.remove();
                      setTimeout(() => URL.revokeObjectURL(url), 1000);
                      toast.success("JSON consolidado exportado (delivery + auditoria)");
                    }}
                  >
                    <FileJson className="h-3 w-3 mr-1" /> JSON consolidado
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      // CSV consolidado: 1 linha por tentativa de reprocesso + 1 linha "delivery"
                      const cols: CsvColumn<any>[] = [
                        { key: "kind", header: "kind", value: (r) => r.kind },
                        { key: "at", header: "created_at", value: (r) => r.created_at ?? "" },
                        { key: "actor", header: "actor_id", value: (r) => r.actor_id ?? "" },
                        { key: "action", header: "action", value: (r) => r.action ?? "" },
                        { key: "correlation_id", header: "correlation_id", value: (r) => r.correlation_id ?? "" },
                        { key: "stripe_event_id", header: "stripe_event_id", value: (r) => r.stripe_event_id ?? "" },
                        { key: "delivery_id", header: "delivery_id", value: () => d.id },
                        { key: "outcome", header: "outcome", value: (r) => r.outcome ?? "" },
                        { key: "reason", header: "reason", value: (r) => r.reason ?? "" },
                        { key: "error", header: "error", value: (r) => r.error ?? "" },
                        { key: "headers", header: "headers_json", value: (r) => r.headers ? JSON.stringify(r.headers) : "" },
                        { key: "metadata", header: "metadata_json", value: (r) => r.metadata ? JSON.stringify(r.metadata) : "" },
                        { key: "payload", header: "payload_json", value: (r) => r.payload ? JSON.stringify(r.payload) : "" },
                      ];
                      const rows = [
                        {
                          kind: "delivery",
                          created_at: d.created_at,
                          actor_id: "",
                          action: "received",
                          correlation_id: d.correlation_id,
                          stripe_event_id: d.stripe_event_id,
                          outcome: d.outcome,
                          reason: d.metadata?.reason ?? "",
                          error: d.error ?? "",
                          headers: d.headers,
                          metadata: d.metadata,
                        },
                        ...(audit ?? []).map((a: any) => ({
                          kind: "reprocess_attempt",
                          created_at: a.created_at,
                          actor_id: a.actor_id,
                          action: a.action,
                          correlation_id: (a.payload as any)?.newCorrelationId ?? (a.payload as any)?.correlationId ?? "",
                          stripe_event_id: d.stripe_event_id,
                          outcome: (a.payload as any)?.outcome ?? "",
                          reason: (a.payload as any)?.reason ?? "",
                          error: (a.payload as any)?.finalError ?? (a.payload as any)?.error ?? "",
                          payload: a.payload,
                        })),
                      ];
                      downloadCsv(`stripe-delivery-${d.id}-consolidated.csv`, toCsv(rows, cols));
                      toast.success(`CSV consolidado exportado (${rows.length} linhas: delivery + ${audit.length} tentativa(s))`);
                    }}
                  >
                    <Download className="h-3 w-3 mr-1" /> CSV consolidado
                  </Button>
                </div>

                <div className="grid gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-muted-foreground w-32">correlation_id</span>
                    <code className="font-mono text-xs bg-muted rounded px-2 py-1 flex-1 break-all">
                      {d.correlation_id}
                    </code>
                    <Button size="sm" variant="outline" onClick={() => copy(d.correlation_id, "correlation_id")}>
                      <Copy className="h-3 w-3" />
                    </Button>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-muted-foreground w-32">stripe_event_id</span>
                    <code className="font-mono text-xs bg-muted rounded px-2 py-1 flex-1 break-all">
                      {d.stripe_event_id ?? "—"}
                    </code>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!d.stripe_event_id}
                      onClick={() => copy(d.stripe_event_id ?? "", "event id")}
                    >
                      <Copy className="h-3 w-3" />
                    </Button>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-muted-foreground w-32">event_type</span>
                    <code className="font-mono text-xs bg-muted rounded px-2 py-1 flex-1 break-all">
                      {d.event_type ?? "—"}
                    </code>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-muted-foreground w-32">delivery_id</span>
                    <code className="font-mono text-xs bg-muted rounded px-2 py-1 flex-1 break-all">
                      {d.id}
                    </code>
                    <Button size="sm" variant="outline" onClick={() => copy(d.id, "delivery_id")}>
                      <Copy className="h-3 w-3" />
                    </Button>
                  </div>
                  {d.error && (
                    <div>
                      <div className="text-muted-foreground mb-1">Erro</div>
                      <pre className="text-xs bg-destructive/10 text-destructive rounded p-3 whitespace-pre-wrap break-all">
                        {d.error}
                      </pre>
                    </div>
                  )}
                </div>

                <div>
                  <div className="font-medium mb-2 flex items-center justify-between">
                    <span>Request — headers do webhook</span>
                    {d.headers && (
                      <Button size="sm" variant="ghost" onClick={() => copy(JSON.stringify(d.headers, null, 2), "headers")}>
                        <Copy className="h-3 w-3 mr-1" /> copiar
                      </Button>
                    )}
                  </div>
                  {d.headers && Object.keys(d.headers).length > 0 ? (
                    <div className="rounded border divide-y bg-muted/30">
                      {Object.entries(d.headers).map(([k, v]) => (
                        <div key={k} className="flex text-xs px-2 py-1 gap-2">
                          <span className="text-muted-foreground w-40 shrink-0 font-mono">{k}</span>
                          <code className="font-mono break-all flex-1">{String(v)}</code>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-muted-foreground">Nenhum header persistido.</p>
                  )}
                </div>

                {d.metadata && Object.keys(d.metadata).length > 0 && (
                  <div>
                    <div className="font-medium mb-2 flex items-center justify-between">
                      <span>Response / metadata do handler</span>
                      <Button size="sm" variant="ghost" onClick={() => copy(JSON.stringify(d.metadata, null, 2), "metadata")}>
                        <Copy className="h-3 w-3 mr-1" /> copiar
                      </Button>
                    </div>
                    <pre className="text-xs bg-muted rounded p-3 overflow-x-auto max-h-56">
                      {JSON.stringify(d.metadata, null, 2)}
                    </pre>
                  </div>
                )}

                {audit.length > 0 && (
                  <div>
                    <div className="font-medium mb-2 flex items-center justify-between">
                      <span>Histórico de reprocessamento ({audit.length})</span>
                      <Badge variant="outline" className="text-[10px]">
                        idempotência por delivery_id
                      </Badge>
                    </div>
                    <div className="space-y-1 max-h-64 overflow-y-auto">
                      {audit.map((a: any) => {
                        const p = a.payload ?? {};
                        const isAttempt = !!p.autoRetry && !p.autoRetrySummary;
                        const isSummary = !!p.autoRetrySummary;
                        return (
                          <div key={a.id} className="text-xs border rounded p-2 bg-muted/20">
                            <div className="flex justify-between gap-2">
                              <span className="flex items-center gap-2 flex-wrap">
                                {isSummary && <Badge variant="secondary">auto-retry summary</Badge>}
                                {isAttempt && <Badge variant="outline">tentativa #{p.attempt}</Badge>}
                                {!isAttempt && !isSummary && <Badge variant="outline">manual</Badge>}
                                {p.force && <Badge variant="destructive" className="text-[10px]">force</Badge>}
                                {p.batch && <Badge variant="outline" className="text-[10px]">batch</Badge>}
                                {p.skipped && <Badge variant="secondary" className="text-[10px]">⏭ pulado (idempotência)</Badge>}
                                {p.ok === true && <Badge className="text-[10px]">✔ ok</Badge>}
                                {p.ok === false && p.skipped !== true && <Badge variant="destructive" className="text-[10px]">✖ fail</Badge>}
                              </span>
                              <span className="text-muted-foreground whitespace-nowrap">
                                {new Date(a.created_at).toLocaleString()}
                              </span>
                            </div>
                            {a.details && (
                              <div className="mt-1 text-muted-foreground font-mono text-[10px]">{a.details}</div>
                            )}
                            {p.error && (
                              <div className="mt-1 text-destructive break-all">{p.error}</div>
                            )}
                            {(p.correlationId || p.newCorrelationId) && (
                              <div className="mt-1 font-mono text-[10px] break-all">
                                cid: {p.correlationId ?? p.newCorrelationId}
                                {typeof p.delayMs === "number" && <> • delay: {p.delayMs}ms</>}
                              </div>
                            )}
                            {isSummary && Array.isArray(p.history) && (
                              <details className="mt-1">
                                <summary className="cursor-pointer text-[10px] text-muted-foreground">Ver histórico ({p.history.length} tentativas)</summary>
                                <pre className="mt-1 text-[10px] bg-background rounded p-1 overflow-x-auto max-h-40">
                                  {JSON.stringify(p.history, null, 2)}
                                </pre>
                              </details>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}


                <div>
                  <div className="font-medium mb-2">
                    Evento de assinatura {se ? "vinculado" : "(não encontrado)"}
                  </div>
                  {se ? (
                    <pre className="text-xs bg-muted rounded p-3 overflow-x-auto max-h-64">
                      {JSON.stringify(
                        {
                          event_type: se.event_type,
                          status: se.status,
                          plan_slug: se.plan_slug,
                          amount_cents: se.amount_cents,
                          currency: se.currency,
                          reason: se.reason,
                          duplicate: se.duplicate,
                          stripe_customer_id: se.stripe_customer_id,
                          stripe_subscription_id: se.stripe_subscription_id,
                          raw: se.raw,
                        },
                        null,
                        2,
                      )}
                    </pre>
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      Nenhum <code>subscription_events</code> encontrado para este event id.
                    </p>
                  )}
                </div>

                <div>
                  <div className="font-medium mb-2">
                    Eventos relacionados por correlation_id ({rel.length})
                  </div>
                  {rel.length === 0 ? (
                    <p className="text-xs text-muted-foreground">Nenhum evento em <code>webhook_events</code>.</p>
                  ) : (
                    <div className="space-y-1 max-h-56 overflow-y-auto">
                      {rel.map((e: any) => (
                        <div key={e.id} className="text-xs border rounded p-2">
                          <div className="flex justify-between">
                            <span>
                              <Badge variant="outline" className="mr-2">{e.provider}</Badge>
                              <Badge variant="secondary">{e.kind}</Badge>
                            </span>
                            <span className="text-muted-foreground">
                              {new Date(e.occurred_at).toLocaleString()}
                            </span>
                          </div>
                          {e.message && <div className="mt-1 text-muted-foreground">{e.message}</div>}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            );
          })()}
        </DialogContent>
      </Dialog>
    </div>
  );
}
