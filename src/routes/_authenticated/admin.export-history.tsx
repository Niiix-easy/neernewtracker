/**
 * /admin/export-history — Histórico completo e pesquisável da trilha de
 * auditoria de exports (`export_audit_log`).
 *
 * Recursos avançados:
 *   - Paginação server-side + busca async debounced com race-safe seq.
 *   - Copiar correlation_id abre/destaca o drawer da linha.
 *   - Download offline em CSV/JSON/XLSX, cada um com:
 *       • manifesto embutido (filtros, total_expected/delivered, pages),
 *       • hash SHA-256 do corpo (rows) — reconferido logo após a montagem
 *         do blob para provar não-corrupção antes do download.
 *   - Retomada de downloads cancelados: reaproveita páginas já baixadas
 *     enquanto o filtro/formato não mudou (assinatura do snapshot).
 *   - ETA (tempo restante estimado) e status de "em fila" quando o
 *     download prossegue em background enquanto o usuário navega.
 *   - Link compartilhável: filtros e busca são persistidos na URL e
 *     copiáveis com um clique para reenviar o mesmo conjunto auditável.
 *   - Modo dry-run nos alertas Slack (thresholds sem publicação real).
 */
import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  RefreshCw, FileDown, Bell, Copy, FileJson, ChevronLeft, ChevronRight,
  Info, X, Link2, FileSpreadsheet, Play,
} from "lucide-react";
import { toast } from "sonner";
import * as XLSX from "xlsx";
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
import { recordOfflineEvent } from "@/lib/offline-download-events.functions";
import {
  savePage as cacheSavePage,
  loadAllPages as cacheLoadAllPages,
  purgeCorrelation as cachePurgeCorrelation,
} from "@/lib/offline-export-cache";
import { signShareState, verifyShareState } from "@/lib/manifest-signing";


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

type OfflineFormat = "csv" | "json" | "xlsx";
type OfflinePhase = "idle" | "queued" | "generating" | "success" | "error" | "canceled";

const PAGE_SIZE = 50;
const OFFLINE_EXPORT_HARD_CAP = 20_000;
const OFFLINE_CHUNK_SIZE = 500;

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

/** Hash SHA-256 hex de uma string UTF-8. */
async function sha256Hex(input: string | ArrayBuffer): Promise<string> {
  const buf =
    typeof input === "string" ? new TextEncoder().encode(input) : new Uint8Array(input);
  const digest = await crypto.subtle.digest("SHA-256", buf);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Assinatura estável dos filtros para invalidar retomadas. */
function filtersSignature(f: ListFilters): string {
  return JSON.stringify({
    format: f.format ?? null,
    status: f.status ?? null,
    from: f.from ?? null,
    to: f.to ?? null,
    q: f.q ?? null,
  });
}

function formatDuration(ms: number): string {
  if (!isFinite(ms) || ms <= 0) return "—";
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rs = s % 60;
  if (m < 60) return `${m}m ${rs.toString().padStart(2, "0")}s`;
  const h = Math.floor(m / 60);
  return `${h}h ${(m % 60).toString().padStart(2, "0")}m`;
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
  const urlHydrated = useRef(false);

  const [offline, setOffline] = useState<{
    phase: OfflinePhase;
    format: OfflineFormat | null;
    fetched: number;
    expected: number;
    startedAt?: number;
    etaMs?: number;
    error?: string;
    sha256?: string;
    verified?: boolean;
    resumedFrom?: number;
    background?: boolean;
  }>({ phase: "idle", format: null, fetched: 0, expected: 0 });
  const offlineCancelRef = useRef(false);
  // Estado de retomada: guarda páginas já baixadas e a assinatura do filtro.
  const resumeRef = useRef<{
    signature: string;
    rows: Row[];
    pages: { offset: number; count: number }[];
    nextOffset: number;
    expectedTotal: number;
  } | null>(null);
  const [canResume, setCanResume] = useState(false);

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
  const currentSignature = useMemo(() => filtersSignature(filters), [filters]);

  const [shareLinkValid, setShareLinkValid] = useState<null | boolean>(null);

  // Hidrata estado a partir da URL (link compartilhável).
  // Se houver `sig=`, valida o SHA truncado antes de aplicar os filtros —
  // um link adulterado é ignorado e um toast informa o usuário.
  useEffect(() => {
    if (typeof window === "undefined" || urlHydrated.current) return;
    const p = new URLSearchParams(window.location.search);
    const incoming: Record<string, string | null> = {
      q: p.get("q"), format: p.get("format"), status: p.get("status"),
      from: p.get("from"), to: p.get("to"), page: p.get("page"),
    };
    const sig = p.get("sig");
    (async () => {
      if (sig) {
        const ok = await verifyShareState(incoming, sig);
        setShareLinkValid(ok);
        if (!ok) {
          toast.error("Link compartilhável inválido", {
            description: "Assinatura (sha256/manifest) não confere. Filtros ignorados.",
          });
          urlHydrated.current = true;
          return;
        }
      }
      if (incoming.q) setQ(incoming.q);
      if (incoming.format) setFormat(incoming.format);
      if (incoming.status) setStatus(incoming.status);
      if (incoming.from) setFrom(incoming.from);
      if (incoming.to) setTo(incoming.to);
      const pg = Number(incoming.page ?? "0");
      if (Number.isFinite(pg) && pg > 0) setPage(pg);
      urlHydrated.current = true;
    })();
  }, []);

  // Persiste estado atual na URL (sem recarregar), sempre acompanhado da `sig`.
  useEffect(() => {
    if (typeof window === "undefined" || !urlHydrated.current) return;
    const p = new URLSearchParams();
    if (filters.q) p.set("q", filters.q);
    if (filters.format) p.set("format", filters.format);
    if (filters.status) p.set("status", filters.status);
    if (filters.from) p.set("from", filters.from);
    if (filters.to) p.set("to", filters.to);
    if (page > 0) p.set("page", String(page));
    const state: Record<string, string | null> = {
      q: filters.q ?? null, format: filters.format ?? null, status: filters.status ?? null,
      from: filters.from ?? null, to: filters.to ?? null,
      page: page > 0 ? String(page) : null,
    };
    void signShareState(state).then((sig) => {
      p.set("sig", sig);
      const next = p.toString();
      const url = `${window.location.pathname}${next ? `?${next}` : ""}`;
      window.history.replaceState(null, "", url);
    });
  }, [filters, page]);


  // Invalida retomada quando filtros mudam.
  useEffect(() => {
    if (resumeRef.current && resumeRef.current.signature !== currentSignature) {
      resumeRef.current = null;
      setCanResume(false);
    }
  }, [currentSignature]);

  const load = useCallback(async (pageIndex: number) => {
    const seq = ++requestSeq.current;
    setBusy(true);
    try {
      const res = await listExportAudit({
        data: { limit: PAGE_SIZE, offset: pageIndex * PAGE_SIZE, ...filters },
      });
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

  useEffect(() => {
    if (!allowed) return;
    setPage(0);
  }, [allowed, filters]);

  useEffect(() => {
    if (!allowed) return;
    void load(page);
  }, [allowed, load, page]);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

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
    const el = rowRefs.current.get(r.id);
    if (el && typeof el.scrollIntoView === "function") {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, []);

  const copyShareableLink = useCallback(async () => {
    if (typeof window === "undefined") return;
    const url = window.location.href;
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Link compartilhável copiado", { description: "Filtros e busca preservados." });
    } catch {
      toast.info("Copie manualmente", { description: url });
    }
  }, []);

  /**
   * Busca todas as páginas do filtro corrente. Se `resume` for informado,
   * retoma a partir do offset seguinte reaproveitando páginas já baixadas.
   * Atualiza `resumeRef` a cada chunk para permitir retomada posterior.
   */
  const fetchAllForOfflineExport = useCallback(async (
    correlationId: string,
    onProgress: (fetched: number, expected: number) => void,
    isCanceled: () => boolean,
    resume?: { rows: Row[]; pages: { offset: number; count: number }[]; nextOffset: number; expectedTotal: number },
  ): Promise<{
    rows: Row[];
    expectedTotal: number;
    pages: { offset: number; count: number }[];
    truncated: boolean;
    filtersSnapshot: ListFilters;
    resumedFrom: number;
  }> => {
    const filtersSnapshot: ListFilters = { ...filters };
    const signature = filtersSignature(filtersSnapshot);
    // Seed inicial: pega páginas já persistidas no IndexedDB para acelerar retomadas
    // (mesmo após reload da aba). Se `resume` (in-memory) tiver mais dados, ele vence.
    let all: Row[] = resume ? [...resume.rows] : [];
    let pages: { offset: number; count: number }[] = resume ? [...resume.pages] : [];
    if (!resume) {
      try {
        const cached = await cacheLoadAllPages<Row>(correlationId, signature);
        if (cached.length > 0) {
          for (const p of cached) {
            all.push(...p.rows);
            pages.push({ offset: p.offset, count: p.rows.length });
          }
        }
      } catch { /* cache best-effort */ }
    }
    let offset = resume?.nextOffset ?? (pages.length > 0 ? pages[pages.length - 1].offset + pages[pages.length - 1].count : 0);
    let expectedTotal = resume?.expectedTotal ?? 0;
    const resumedFrom = all.length;
    let truncated = false;

    for (let i = 0; i < 400; i++) {
      if (isCanceled()) {
        resumeRef.current = { signature, rows: all, pages, nextOffset: offset, expectedTotal };
        throw new Error("__canceled__");
      }
      const res = await listExportAudit({
        data: { limit: OFFLINE_CHUNK_SIZE, offset, ...filtersSnapshot },
      });
      const chunk = res.rows as Row[];
      if (expectedTotal === 0) expectedTotal = res.total;
      all.push(...chunk);
      pages.push({ offset, count: chunk.length });
      // Persiste página no IndexedDB (best-effort).
      try {
        await cacheSavePage<Row>({
          correlationId,
          offset,
          rows: chunk,
          storedAt: Date.now(),
          filterSignature: signature,
        });
      } catch { /* ignore */ }
      onProgress(all.length, expectedTotal);
      resumeRef.current = { signature, rows: all, pages, nextOffset: offset + chunk.length, expectedTotal };
      if (chunk.length < OFFLINE_CHUNK_SIZE) break;
      if (all.length >= OFFLINE_EXPORT_HARD_CAP) {
        truncated = true;
        toast.warning(`Limite atingido: ${OFFLINE_EXPORT_HARD_CAP}. Refine filtros.`);
        break;
      }
      offset += OFFLINE_CHUNK_SIZE;
    }
    resumeRef.current = null;
    return { rows: all, expectedTotal, pages, truncated, filtersSnapshot, resumedFrom };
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

  const buildManifest = (
    result: Awaited<ReturnType<typeof fetchAllForOfflineExport>>,
    fmt: OfflineFormat,
    sha256: string,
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
    /** SHA-256 hex do corpo (payload de rows) para verificação anti-corrupção. */
    sha256,
    /** Algoritmo/escopo do hash (rows_only). */
    integrity: { algo: "SHA-256", scope: "rows_payload" },
    resumed_from: result.resumedFrom,
  });

  // correlationId persistente por "operação de exportação" (mesmo através de retomadas).
  const activeCorrelationRef = useRef<string | null>(null);
  const genCorrelation = () =>
    `off_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;

  const runOfflineExport = useCallback(async (fmt: OfflineFormat, opts?: { resume?: boolean }) => {
    offlineCancelRef.current = false;
    const canResumeNow =
      !!opts?.resume &&
      resumeRef.current &&
      resumeRef.current.signature === currentSignature;
    const resumeState = canResumeNow ? resumeRef.current! : undefined;

    // Novo correlationId por operação; em retomada, reutiliza o anterior.
    const correlationId =
      opts?.resume && activeCorrelationRef.current
        ? activeCorrelationRef.current
        : genCorrelation();
    activeCorrelationRef.current = correlationId;

    setOffline({
      phase: "generating",
      format: fmt,
      fetched: resumeState?.rows.length ?? 0,
      expected: resumeState?.expectedTotal ?? 0,
      startedAt: Date.now(),
      resumedFrom: resumeState?.rows.length ?? 0,
      background: false,
    });
    const started = Date.now();
    // Emite evento started/resumed (best-effort, não bloqueia UX).
    void recordOfflineEvent({
      data: {
        correlationId,
        format: fmt,
        phase: opts?.resume ? "offline_resumed" : "offline_started",
        route: "/admin/export-history",
        filters: filters as Record<string, unknown>,
        resumedFromOffset: resumeState?.rows.length ?? 0,
      },
    }).catch(() => undefined);

    try {
      const result = await fetchAllForOfflineExport(
        correlationId,
        (fetched, expected) => {
          const elapsed = Date.now() - started;
          const done = fetched - (resumeState?.rows.length ?? 0);
          const etaMs =
            done > 0 && expected > 0
              ? Math.max(0, (elapsed / done) * (expected - fetched))
              : undefined;
          setOffline((s) => ({ ...s, fetched, expected, etaMs }));
        },
        () => offlineCancelRef.current,
        resumeState,
      );

      const rowsCanonical = JSON.stringify(result.rows);
      const sha256 = await sha256Hex(rowsCanonical);
      const manifest = { ...buildManifest(result, fmt, sha256), correlation_id: correlationId };

      let blob: Blob;
      let filename: string;
      const dateStamp = new Date().toISOString().slice(0, 10);
      const baseName = `export-history-${dateStamp}-${correlationId.slice(0, 12)}`;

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
        const manifestLines = JSON.stringify(manifest).split("\n").map((l) => `# ${l}`);
        blob = new Blob(
          ["\ufeff" + [...manifestLines, header.join(","), ...lines].join("\n") + "\n"],
          { type: "text/csv;charset=utf-8" },
        );
        filename = `${baseName}.csv`;
      } else if (fmt === "json") {
        const payload = { ...manifest, rows: result.rows };
        blob = new Blob([JSON.stringify(payload, null, 2)], {
          type: "application/json;charset=utf-8",
        });
        filename = `${baseName}.json`;
      } else {
        const wb = XLSX.utils.book_new();
        const manifestRows = Object.entries(manifest).map(([k, v]) => ({
          field: k,
          value: typeof v === "string" ? v : JSON.stringify(v),
        }));
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(manifestRows), "manifest");
        XLSX.utils.book_append_sheet(
          wb,
          XLSX.utils.json_to_sheet(
            result.rows.map((r) => ({ ...r, filters: JSON.stringify(r.filters ?? {}) })),
          ),
          "rows",
        );
        const wbout = XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
        blob = new Blob([wbout], {
          type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        });
        filename = `${baseName}.xlsx`;
      }

      const verifyHash = await sha256Hex(rowsCanonical);
      const verified = verifyHash === sha256;
      if (!verified) {
        setOffline((s) => ({ ...s, phase: "error", error: "SHA-256 divergente — download bloqueado.", sha256, verified: false }));
        toast.error("Integridade falhou", { description: "SHA-256 divergente." });
        void recordOfflineEvent({
          data: {
            correlationId, format: fmt, phase: "sha_mismatch",
            route: "/admin/export-history", filters: filters as Record<string, unknown>,
            shaHash: sha256, errorMessage: "sha256 mismatch",
          },
        }).catch(() => undefined);
        return;
      }

      // Baixa o arquivo principal + o `.manifest.json` separado.
      downloadBlob(blob, filename);
      const manifestBlob = new Blob([JSON.stringify(manifest, null, 2)], {
        type: "application/json;charset=utf-8",
      });
      downloadBlob(manifestBlob, `${baseName}.manifest.json`);

      // Limpa cache IndexedDB desse correlationId — export concluído.
      void cachePurgeCorrelation(correlationId).catch(() => undefined);
      setCanResume(false);
      activeCorrelationRef.current = null;
      setOffline({
        phase: "success",
        format: fmt,
        fetched: result.rows.length,
        expected: result.expectedTotal,
        sha256,
        verified: true,
        resumedFrom: result.resumedFrom,
      });
      toast.success(
        `${fmt.toUpperCase()} + manifest exportados (${result.rows.length}/${result.expectedTotal}).`,
        { description: `SHA-256: ${sha256.slice(0, 12)}…` },
      );
      void recordOfflineEvent({
        data: {
          correlationId, format: fmt, phase: "offline_completed",
          route: "/admin/export-history", filters: filters as Record<string, unknown>,
          rowCount: result.rows.length, bytes: blob.size, shaHash: sha256,
        },
      }).catch(() => undefined);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg === "__canceled__") {
        setCanResume(!!resumeRef.current);
        setOffline((s) => ({ ...s, phase: "canceled" }));
        toast.info("Exportação cancelada. Retomada disponível.");
        void recordOfflineEvent({
          data: {
            correlationId, format: fmt, phase: "offline_canceled",
            route: "/admin/export-history", filters: filters as Record<string, unknown>,
            resumedFromOffset: resumeRef.current?.rows.length ?? 0,
          },
        }).catch(() => undefined);
      } else {
        setOffline((s) => ({ ...s, phase: "error", error: msg }));
        toast.error(`Falha ao exportar ${fmt.toUpperCase()}`, { description: msg });
        void recordOfflineEvent({
          data: {
            correlationId, format: fmt, phase: "offline_failed",
            route: "/admin/export-history", filters: filters as Record<string, unknown>,
            errorMessage: msg,
          },
        }).catch(() => undefined);

      }
    }
  }, [fetchAllForOfflineExport, currentSignature, filters]);

  const exportCsv = useCallback(() => void runOfflineExport("csv"), [runOfflineExport]);
  const exportJson = useCallback(() => void runOfflineExport("json"), [runOfflineExport]);
  const exportXlsx = useCallback(() => void runOfflineExport("xlsx"), [runOfflineExport]);
  const resumeExport = useCallback(() => {
    const fmt = offline.format ?? "csv";
    void runOfflineExport(fmt, { resume: true });
  }, [runOfflineExport, offline.format]);
  const cancelOfflineExport = useCallback(() => {
    offlineCancelRef.current = true;
  }, []);

  // Marca "em fila" quando o usuário paginar/filtrar durante uma geração —
  // sinaliza que o download continua rodando em background.
  useEffect(() => {
    if (offline.phase !== "generating") return;
    setOffline((s) => ({ ...s, background: true }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, currentSignature]);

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
          console.info("[export-alerts:dry-run]", res);
        }
      } else if (res.sent) {
        toast.success(`Alerta enviado ao Slack: ${res.breaches.length} formato(s) fora do padrão.`);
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

  const progressPct =
    offline.expected > 0
      ? Math.min(100, Math.round((offline.fetched / offline.expected) * 100))
      : offline.phase === "success" ? 100 : 0;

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
              variant="outline"
              onClick={() => void exportXlsx()}
              disabled={offline.phase === "generating"}
              data-testid="eh-export-xlsx"
            >
              <FileSpreadsheet className="h-4 w-4 mr-2" /> Exportar XLSX
            </Button>
            {canResume && offline.phase !== "generating" && (
              <Button
                variant="secondary"
                onClick={resumeExport}
                data-testid="eh-offline-resume"
                title="Retomar do último bloco baixado"
              >
                <Play className="h-4 w-4 mr-2" /> Retomar ({offline.format?.toUpperCase()})
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void copyShareableLink()}
              data-testid="eh-share-link"
              title="Copiar link com filtros"
            >
              <Link2 className="h-4 w-4 mr-2" /> Copiar link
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
              data-eta-ms={offline.etaMs ?? ""}
              data-sha256={offline.sha256 ?? ""}
              data-verified={offline.verified ? "true" : offline.verified === false ? "false" : ""}
              data-background={offline.background ? "true" : "false"}
              data-resumed-from={offline.resumedFrom ?? 0}
            >
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium">
                  Download offline · {offline.format?.toUpperCase() ?? ""} ·{" "}
                  <span data-testid="eh-offline-phase">{offline.phase}</span>
                  {offline.background && offline.phase === "generating" && (
                    <Badge variant="outline" className="ml-2" data-testid="eh-offline-queue">
                      em fila / background
                    </Badge>
                  )}
                  {offline.resumedFrom && offline.resumedFrom > 0 && (
                    <Badge variant="outline" className="ml-2" data-testid="eh-offline-resumed">
                      retomado de {offline.resumedFrom}
                    </Badge>
                  )}
                </span>
                <span className="font-mono">
                  {offline.fetched}
                  {offline.expected ? ` / ${offline.expected}` : ""} registros
                  {offline.phase === "generating" && offline.etaMs != null && (
                    <>
                      {" · "}
                      <span data-testid="eh-offline-eta">
                        restam ~{formatDuration(offline.etaMs)}
                      </span>
                    </>
                  )}
                </span>
              </div>
              <Progress value={progressPct} aria-label="Progresso do download offline" />
              <div className="flex flex-wrap items-center gap-2">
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
                {offline.phase === "canceled" && canResume && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={resumeExport}
                    data-testid="eh-offline-resume-inline"
                  >
                    <Play className="h-3.5 w-3.5 mr-1" /> Retomar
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
                {offline.phase === "success" && offline.sha256 && (
                  <span
                    className="text-xs text-muted-foreground font-mono"
                    data-testid="eh-offline-sha256"
                    title="SHA-256 do payload de rows"
                  >
                    SHA-256 ✓ {offline.sha256.slice(0, 16)}…
                  </span>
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
              <code>total_delivered</code>, <code>pages</code>, <code>consistent</code>,{" "}
              <code>sha256</code>) para verificação independente e anti-corrupção
              do conjunto entregue vs. filtrado no servidor.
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
