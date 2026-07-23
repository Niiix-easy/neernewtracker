/**
 * /admin/audit-sensitive — auditoria de ações sensíveis.
 *
 * Recursos:
 *  - Filtros por integração, incidente, usuário e intervalo de datas.
 *  - Ordenação por coluna (quando, ação, executor, alvo).
 *  - Paginação client-side com tamanho configurável.
 *  - Export CSV (anti-fórmula CWE-1236) com link de auditoria por linha.
 *  - Painel de detalhes com payload JSON completo, causa provável e ações.
 *  - Atualização em tempo real via SSE (/api/public/audit-stream) com
 *    fallback automático para polling e sincronização entre abas via
 *    evento `storage`.
 */
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { zodValidator, fallback } from "@tanstack/zod-adapter";
import { z } from "zod";
import { useEffect, useMemo, useState, useCallback, useRef } from "react";
import { Trash2, Search, X, FileDown, FileJson, FileText, Radio, WifiOff, RefreshCw, ArrowUpDown, ArrowUp, ArrowDown, ExternalLink, Copy, Zap, PlayCircle } from "lucide-react";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import { toast } from "sonner";
import { PageHeader } from "@/components/page-parts";
import { RateLimitBanner } from "@/components/admin/rate-limit-banner";
import { useExportBlock } from "@/lib/export-rate-limit-store";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { useRequireRole } from "@/lib/require-role";
import {
  loadSensitiveAuditPage, clearSensitiveAudit, backfillSensitiveAuditFromLocal,
  type SensitiveAuditEntry, type AuditCursor,
} from "@/lib/admin-audit";
import { downloadCsv } from "@/lib/csv";
import { emitTelemetry, getLastTelemetryEvent, subscribeTelemetry } from "@/lib/telemetry";
import { telemetryStatus } from "@/lib/telemetry.functions";
import { listBackfillHistory } from "@/lib/backfill-history.functions";
import {
  saveBgCsvJob, saveBgCsvRows, getBgCsvRows, saveBgCsvText,
  findResumableJob, fmtBytes, getBgCsvJob, requestCancelBgCsvJob,
  appendBgCsvStep, appendBgCsvNotification,
  type BgCsvJob, type BgCsvFilters,
} from "@/lib/bg-csv-history";
import { acquireSlot, releaseSlot, currentSlotStats } from "@/lib/bg-csv-concurrency";
import { shareBgCsv } from "@/lib/bg-csv-share.functions";
import { useServerFn } from "@tanstack/react-start";
import { BgCsvHistoryPanel } from "@/components/admin/bg-csv-history-panel";
import { Checkbox } from "@/components/ui/checkbox";
import { AuditPresetMenu } from "@/components/admin/audit-preset-menu";
import type { AuditPreset } from "@/lib/audit-sensitive-presets";
import { streamJsonExport } from "@/lib/export-streaming";


const searchSchema = z.object({
  integration: fallback(z.string(), "").default(""),
  incident: fallback(z.string(), "").default(""),
  user: fallback(z.string(), "").default(""),
  action: fallback(z.string(), "").default(""),
  q: fallback(z.string(), "").default(""),
  from: fallback(z.string(), "").default(""),
  to: fallback(z.string(), "").default(""),
  sort: fallback(z.string(), "createdAt").default("createdAt"),
  dir: fallback(z.string(), "desc").default("desc"),
  page: fallback(z.number().int(), 1).default(1),
  size: fallback(z.number().int(), 25).default(25),
  cursor: fallback(z.string(), "").default(""),
  scope: fallback(z.string(), "all").default("all"),        // "page" | "all"
  bgScope: fallback(z.string(), "all").default("all"),       // "filter" | "all"
  corr: fallback(z.string(), "").default(""),
  sha: fallback(z.string(), "").default(""),                 // "1" | ""
  autoResume: fallback(z.string(), "").default(""),          // "1" | ""
});


export const Route = createFileRoute("/_authenticated/admin/audit-sensitive")({
  ssr: false,
  validateSearch: zodValidator(searchSchema),
  head: () => ({
    meta: [
      { title: "Auditoria sensível — Admin" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: Page,
});

type SortKey = "createdAt" | "action" | "actorEmail" | "target";
type SortDir = "asc" | "desc";

const AUDIT_KEY = "neertracker.admin.sensitive.log";

function esc(v: unknown): string {
  let s = v === null || v === undefined ? "" : String(v);
  if (s.length > 0 && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  if (/[",\n;]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function auditLink(e: SensitiveAuditEntry): string {
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const params = new URLSearchParams();
  if (e.target) params.set("integration", e.target);
  if (e.actorEmail) params.set("user", e.actorEmail);
  const iso = e.createdAt.slice(0, 10);
  params.set("from", iso);
  params.set("to", iso);
  return `${origin}/admin/audit-sensitive?${params.toString()}`;
}

function Page() {
  const { allowed, loading } = useRequireRole("admin");
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const decodeCursor = (s: string): AuditCursor | null => {
    if (!s) return null;
    try { const o = JSON.parse(atob(s)); return o?.createdAt && o?.id ? o : null; } catch { return null; }
  };
  const encodeCursor = (c: AuditCursor | null) => (c ? btoa(JSON.stringify(c)) : "");
  const [entries, setEntries] = useState<SensitiveAuditEntry[]>([]);
  const [integration, setIntegration] = useState(search.integration);
  const [incident, setIncident] = useState(search.incident);
  const [userQ, setUserQ] = useState(search.user);
  const [actionQ, setActionQ] = useState(search.action);
  const [q, setQ] = useState(search.q);
  const [from, setFrom] = useState(search.from);
  const [to, setTo] = useState(search.to);
  const [sortKey, setSortKey] = useState<SortKey>((search.sort as SortKey) || "createdAt");
  const [sortDir, setSortDir] = useState<SortDir>((search.dir as SortDir) || "desc");
  const [page, setPage] = useState<number>(search.page || 1);
  const [pageSize, setPageSize] = useState<number>(search.size || 25);
  const [selected, setSelected] = useState<SensitiveAuditEntry | null>(null);
  const [nextCursor, setNextCursor] = useState<AuditCursor | null>(() => decodeCursor(search.cursor));
  const [loadingMore, setLoadingMore] = useState(false);
  const [correlationQ, setCorrelationQ] = useState(search.corr);
  const [shaOnly, setShaOnly] = useState(search.sha === "1");
  const [autoResume, setAutoResume] = useState(search.autoResume === "1");
  const csvBlock = useExportBlock("csv");
  const jsonBlock = useExportBlock("json");
  const pdfBlock = useExportBlock("pdf");
  const [jsonStreamProgress, setJsonStreamProgress] = useState<{ processed: number; total: number } | null>(null);
  const [jsonStreamError, setJsonStreamError] = useState<string | null>(null);
  const [jsonStreamErrorDuration, setJsonStreamErrorDuration] = useState<number | null>(null);
  const [jsonStreamCorrelation, setJsonStreamCorrelation] = useState<string | null>(null);
  const [jsonExportSuccess, setJsonExportSuccess] = useState<{ durationMs: number; rowCount: number; bytes: number; correlationId: string; kind: "success" | "fallback" } | null>(null);
  const jsonStreamAbortRef = useRef<AbortController | null>(null);
  const lastJsonExportRef = useRef<null | (() => void)>(null);
  // CSV streaming (all-filtered): cancel/retry + telemetria, espelhando JSON.
  const [csvStreamProgress, setCsvStreamProgress] = useState<{ processed: number; total: number } | null>(null);
  const [csvStreamError, setCsvStreamError] = useState<string | null>(null);
  const [csvStreamErrorDuration, setCsvStreamErrorDuration] = useState<number | null>(null);
  const [csvStreamCorrelation, setCsvStreamCorrelation] = useState<string | null>(null);
  const [csvExportSuccess, setCsvExportSuccess] = useState<{ durationMs: number; rowCount: number; bytes: number; correlationId: string } | null>(null);
  const csvStreamAbortRef = useRef<AbortController | null>(null);
  const lastCsvExportRef = useRef<null | (() => void)>(null);
  // Copy feedback (aria-live) para correlationId nos banners de erro.
  const [jsonCopyStatus, setJsonCopyStatus] = useState<string>("");
  const [csvCopyStatus, setCsvCopyStatus] = useState<string>("");
  const copyCorrelation = useCallback(async (value: string | null, kind: "json" | "csv") => {
    if (!value) return;
    const setter = kind === "json" ? setJsonCopyStatus : setCsvCopyStatus;
    const scopeLabel = "error-banner";
    emitTelemetry({
      event: `export_${kind}_copy_correlation_start`,
      level: "info",
      route: "/admin/audit-sensitive",
      message: `Copy correlationId start (${kind})`,
      context: { correlationId: value, scope: scopeLabel, kind },
    });
    const runFallback = (): boolean => {
      try {
        const ta = document.createElement("textarea");
        ta.value = value;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand("copy");
        document.body.removeChild(ta);
        return !!ok;
      } catch {
        return false;
      }
    };
    let primaryError: string | null = null;
    let usedFallback = false;
    let copied = false;
    try {
      if (navigator?.clipboard?.writeText) {
        await navigator.clipboard.writeText(value);
        copied = true;
      } else {
        usedFallback = true;
        copied = runFallback();
        if (!copied) primaryError = "execCommand copy retornou false";
      }
    } catch (err) {
      primaryError = err instanceof Error ? err.message : String(err);
      usedFallback = true;
      copied = runFallback();
    }
    if (copied) {
      setter(usedFallback
        ? `correlationId copiado (fallback): ${value}`
        : `correlationId copiado: ${value}`);
      emitTelemetry({
        event: `export_${kind}_copy_correlation_success`,
        level: "info",
        route: "/admin/audit-sensitive",
        message: `Copy correlationId success (${kind})${usedFallback ? " [fallback]" : ""}`,
        context: {
          correlationId: value, scope: scopeLabel, kind,
          fallback: usedFallback,
          primaryError: usedFallback ? primaryError : null,
        },
      });
    } else {
      setter("Falha ao copiar correlationId");
      emitTelemetry({
        event: `export_${kind}_copy_correlation_failure`,
        level: "error",
        route: "/admin/audit-sensitive",
        message: `Copy correlationId failure (${kind}): ${primaryError ?? "unknown"}`,
        context: {
          correlationId: value, scope: scopeLabel, kind,
          error: primaryError ?? "unknown",
          fallback: usedFallback,
        },
      });
    }
    window.setTimeout(() => setter(""), 3000);
  }, []);

  // Refs para propagar o correlationId original em eventos de retry.
  const retryJsonPrevRef = useRef<string | null>(null);
  const retryCsvPrevRef = useRef<string | null>(null);


  // Background CSV state
  const [bgCsv, setBgCsv] = useState<{ id: string; done: number; total: number | null } | null>(null);
  const bgCancelRef = useRef(false);
  const [bgHistoryKey, setBgHistoryKey] = useState(0);
  const [bgScopeCurrent, setBgScopeCurrent] = useState(search.bgScope === "filter"); // exportar somente registros já carregados (filtro atual)
  // Escopo do CSV síncrono: exportar apenas a página atual (respeita paginação).
  const [csvPageOnly, setCsvPageOnly] = useState(search.scope === "page");

  /**
   * Indica que estamos restaurando estado a partir de query params (reload
   * ou deep-link). Anuncia via aria-live e mostra banner por ~800ms.
   */
  const hasNonDefaultSearch = useMemo(() => {
    const s = search;
    return Boolean(
      s.integration || s.incident || s.user || s.action || s.q ||
      s.from || s.to || s.cursor || s.corr ||
      (s.sort && s.sort !== "createdAt") ||
      (s.dir && s.dir !== "desc") ||
      (s.page && s.page !== 1) ||
      (s.size && s.size !== 25) ||
      (s.scope && s.scope !== "all") ||
      (s.bgScope && s.bgScope !== "all") ||
      s.sha === "1" || s.autoResume === "1",
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []); // apenas snapshot do primeiro render
  const [restoring, setRestoring] = useState<boolean>(hasNonDefaultSearch);
  useEffect(() => {
    if (!restoring) return;
    const t = setTimeout(() => setRestoring(false), 800);
    return () => clearTimeout(t);
  }, [restoring]);

  const handleLoadPreset = useCallback((preset: AuditPreset) => {
    const s = preset.search;
    setIntegration(s.integration ?? "");
    setIncident(s.incident ?? "");
    setUserQ(s.user ?? "");
    setActionQ(s.action ?? "");
    setQ(s.q ?? "");
    setFrom(s.from ?? "");
    setTo(s.to ?? "");
    setSortKey((s.sort as SortKey) ?? "createdAt");
    setSortDir((s.dir as SortDir) ?? "desc");
    setPage(1);
    setPageSize(typeof s.size === "number" ? s.size : 25);
    setNextCursor(null);
    setCsvPageOnly(s.scope === "page");
    setBgScopeCurrent(s.bgScope === "filter");
    setCorrelationQ(s.corr ?? "");
    setShaOnly(s.sha === "1");
    setRestoring(true);
    toast.success(`Preset "${preset.name}" carregado`);
  }, []);


  // Sync state -> URL (debounced) — inclui escopo/scope, correlation, sha, autoResume
  useEffect(() => {
    const t = setTimeout(() => {
      navigate({
        search: () => ({
          integration, incident, user: userQ, action: actionQ, q, from, to,
          sort: sortKey, dir: sortDir, page, size: pageSize,
          cursor: encodeCursor(nextCursor),
          scope: csvPageOnly ? "page" : "all",
          bgScope: bgScopeCurrent ? "filter" : "all",
          corr: correlationQ,
          sha: shaOnly ? "1" : "",
          autoResume: autoResume ? "1" : "",
        }),
        replace: true,
      });
    }, 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [integration, incident, userQ, actionQ, q, from, to, sortKey, sortDir, page, pageSize, nextCursor, csvPageOnly, bgScopeCurrent, correlationQ, shaOnly, autoResume]);

  // Estado de exportação (JSON/PDF) para evitar cliques duplicados.
  const [exporting, setExporting] = useState<null | "json" | "pdf">(null);

  const [lastExportError, setLastExportError] = useState<string | null>(null);

  const [resumable, setResumable] = useState<BgCsvJob | null>(null);
  const [notifyOnDone, setNotifyOnDone] = useState<boolean>(() => {
    try { return localStorage.getItem("bg-csv-notify-email") === "1"; } catch { return false; }
  });
  useEffect(() => {
    try { localStorage.setItem("bg-csv-notify-email", notifyOnDone ? "1" : "0"); } catch { /* noop */ }
  }, [notifyOnDone]);
  const shareBgCsvFn = useServerFn(shareBgCsv);


  // Live update state
  type SseStatus = "connecting" | "connected" | "reconnecting" | "polling";
  const [sseStatus, setSseStatus] = useState<SseStatus>("connecting");
  const [sseAttempts, setSseAttempts] = useState(0);
  const [sseLastEventAt, setSseLastEventAt] = useState<number | null>(null);
  const [sseLastError, setSseLastError] = useState<string | null>(null);
  const [sseNonce, setSseNonce] = useState(0);
  const [providers, setProviders] = useState<{ sentry: boolean; logtail: boolean } | null>(null);
  const [lastTel, setLastTel] = useState(() => getLastTelemetryEvent());
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const reload = useCallback(async () => {
    try {
      // Primeira página via cursor (keyset) — filtros de coluna aplicados server-side.
      const { items, nextCursor: nc } = await loadSensitiveAuditPage({
        limit: 100,
        cursor: null,
        target: integration.trim() || undefined,
        actorEmail: userQ.trim() || undefined,
        action: (actionQ || undefined) as SensitiveAuditEntry["action"] | undefined,
        from: from || undefined,
        to: to || undefined,
      });
      setEntries((prev) => {
        if (prev.length > 0 && items.length > prev.length) {
          toast.info(`Novo registro de auditoria (${items.length - prev.length}).`);
        }
        return items;
      });
      setNextCursor(nc);
    } catch {
      /* silencioso: RLS ou offline */
    }
  }, [integration, userQ, actionQ, from, to]);

  const loadMore = useCallback(async () => {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const { items, nextCursor: nc } = await loadSensitiveAuditPage({
        limit: 100,
        cursor: nextCursor,
        target: integration.trim() || undefined,
        actorEmail: userQ.trim() || undefined,
        action: (actionQ || undefined) as SensitiveAuditEntry["action"] | undefined,
        from: from || undefined,
        to: to || undefined,
      });
      // Dedup por id — Realtime pode ter adicionado durante a navegação.
      setEntries((prev) => {
        const seen = new Set(prev.map((e) => e.id));
        const merged = [...prev];
        for (const it of items) if (!seen.has(it.id)) merged.push(it);
        return merged;
      });
      setNextCursor(nc);
      toast.success(`+${items.length} registro(s) carregado(s).`);
    } catch (e) {
      toast.error("Falha ao carregar mais", { description: (e as Error).message });
    } finally {
      setLoadingMore(false);
    }
  }, [nextCursor, loadingMore, integration, userQ, actionQ, from, to]);


  useEffect(() => {
    if (!allowed) return;
    // Backfill único do cache local -> Cloud, depois carrega do Cloud.
    void backfillSensitiveAuditFromLocal()
      .then((res) => {
        if (res && !res.skipped) {
          emitTelemetry({
            event: "audit_backfill_success",
            level: "info",
            route: "/admin/audit-sensitive",
            context: { inserted: res.inserted },
          });
        }
        reload();
      })
      .catch((err) => {
        emitTelemetry({
          event: "audit_backfill_failure",
          level: "error",
          route: "/admin/audit-sensitive",
          message: err instanceof Error ? err.message : String(err),
        });
      });
  }, [allowed, reload]);

  // Status dos providers de telemetria + assinatura do buffer.
  useEffect(() => {
    if (!allowed) return;
    void telemetryStatus().then(setProviders).catch(() => setProviders({ sentry: false, logtail: false }));
    const unsub = subscribeTelemetry((e) => setLastTel(e));
    return unsub;
  }, [allowed]);

  // Sincroniza entre abas via storage event.
  useEffect(() => {
    if (!allowed) return;
    const onStorage = (ev: StorageEvent) => {
      if (ev.key === AUDIT_KEY) reload();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [allowed, reload]);

  // SSE com fallback para polling.
  useEffect(() => {
    if (!allowed) return;
    let es: EventSource | null = null;
    const stopPoll = () => {
      if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null; }
    };
    const startPoll = () => {
      if (pollRef.current) return;
      pollRef.current = setInterval(reload, 5_000);
    };
    setSseStatus((s) => (s === "connected" ? "reconnecting" : s === "polling" ? "reconnecting" : "connecting"));
    try {
      es = new EventSource("/api/public/audit-stream");
      es.addEventListener("hello", () => {
        setSseStatus((prev) => {
          if (prev === "reconnecting" || prev === "polling") {
            emitTelemetry({
              event: "audit_sse_reconnected",
              level: "info",
              route: "/admin/audit-sensitive",
              context: { attempts: sseAttempts },
            });
          }
          return "connected";
        });
        setSseLastError(null);
        setSseLastEventAt(Date.now());
        stopPoll();
      });
      es.addEventListener("tick", () => { setSseLastEventAt(Date.now()); reload(); });
      es.addEventListener("heartbeat", () => setSseLastEventAt(Date.now()));
      es.onerror = () => {
        setSseStatus((prev) => {
          setSseAttempts((n) => {
            const next = n + 1;
            emitTelemetry({
              event: "audit_sse_reconnect",
              level: "warning",
              route: "/admin/audit-sensitive",
              message: "Conexão SSE interrompida",
              context: { attempt: next, previous: prev },
            });
            return next;
          });
          setSseLastError("Conexão SSE interrompida");
          if (prev === "connected") return "reconnecting";
          return "polling";
        });
        try { es?.close(); } catch { /* noop */ }
        startPoll();
      };
    } catch (err) {
      setSseStatus("polling");
      const msg = err instanceof Error ? err.message : "Falha ao iniciar SSE";
      setSseLastError(msg);
      emitTelemetry({
        event: "audit_sse_init_failure",
        level: "error",
        route: "/admin/audit-sensitive",
        message: msg,
      });
      startPoll();
    }
    return () => {
      try { es?.close(); } catch { /* noop */ }
      stopPoll();
    };
  }, [allowed, sseNonce, reload]);

  const filtered = useMemo(() => {
    const fromTs = from ? new Date(`${from}T00:00:00`).getTime() : null;
    const toTs = to ? new Date(`${to}T23:59:59.999`).getTime() : null;
    const iQ = integration.trim().toLowerCase();
    const incQ = incident.trim().toLowerCase();
    const uQ = userQ.trim().toLowerCase();
    const freeQ = q.trim().toLowerCase();
    const corrQ = correlationQ.trim().toLowerCase();
    return entries.filter((e) => {
      const t = new Date(e.createdAt).getTime();
      if (fromTs != null && t < fromTs) return false;
      if (toTs != null && t > toTs) return false;
      if (iQ && !(e.target ?? "").toLowerCase().includes(iQ)) return false;
      if (incQ && !(e.details ?? "").toLowerCase().includes(incQ)) return false;
      if (uQ) {
        const hay = `${e.actorEmail ?? ""} ${e.actorId ?? ""}`.toLowerCase();
        if (!hay.includes(uQ)) return false;
      }
      if (corrQ) {
        const hay = `${e.details ?? ""} ${e.target ?? ""}`.toLowerCase();
        if (!hay.includes(corrQ)) return false;
      }
      if (shaOnly) {
        const hay = `${e.details ?? ""} ${e.action} ${e.target ?? ""}`.toLowerCase();
        if (!hay.includes("sha_mismatch")) return false;
      }
      if (freeQ) {
        const hay = `${e.target ?? ""} ${e.details ?? ""} ${e.action} ${e.route} ${e.actorEmail ?? ""}`.toLowerCase();
        if (!hay.includes(freeQ)) return false;
      }
      return true;
    });
  }, [entries, integration, incident, userQ, q, from, to, correlationQ, shaOnly]);

  const sorted = useMemo(() => {
    const arr = [...filtered];
    arr.sort((a, b) => {
      let av: string | number = "";
      let bv: string | number = "";
      if (sortKey === "createdAt") {
        av = new Date(a.createdAt).getTime();
        bv = new Date(b.createdAt).getTime();
      } else {
        av = (a[sortKey] ?? "") as string;
        bv = (b[sortKey] ?? "") as string;
      }
      if (av < bv) return sortDir === "asc" ? -1 : 1;
      if (av > bv) return sortDir === "asc" ? 1 : -1;
      return 0;
    });
    return arr;
  }, [filtered, sortKey, sortDir]);

  const totalPages = Math.max(1, Math.ceil(sorted.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const paged = useMemo(
    () => sorted.slice((currentPage - 1) * pageSize, currentPage * pageSize),
    [sorted, currentPage, pageSize],
  );

  useEffect(() => { setPage(1); }, [integration, incident, userQ, actionQ, q, from, to, pageSize, correlationQ, shaOnly]);

  const integrations = useMemo(
    () => Array.from(new Set(entries.map((e) => e.target).filter(Boolean))) as string[],
    [entries],
  );

  function clearFilters() {
    setIntegration(""); setIncident(""); setUserQ(""); setActionQ(""); setQ(""); setFrom(""); setTo("");
    setCorrelationQ(""); setShaOnly(false);
  }

  function toggleSort(k: SortKey) {
    if (sortKey === k) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else { setSortKey(k); setSortDir("desc"); }
  }

  function sortIcon(k: SortKey) {
    if (sortKey !== k) return <ArrowUpDown className="h-3 w-3 inline ml-1 opacity-50" />;
    return sortDir === "asc"
      ? <ArrowUp className="h-3 w-3 inline ml-1" />
      : <ArrowDown className="h-3 w-3 inline ml-1" />;
  }

  /**
   * Constrói nome de arquivo determinístico refletindo paginação, ordenação,
   * escopo (só página vs todos) e filtros ativos no instante da exportação.
   * Sanitização e ordem canônica garantem estabilidade entre tentativas.
   */
  const buildExportFilename = useCallback((ext: "csv" | "json" | "pdf", correlationId?: string | null) => {
    const san = (s: string) => s.toString().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "").slice(0, 40);
    const parts: string[] = [
      "nertracker-audit-sensitive",
      `p${currentPage}-of-${totalPages}`,
      `size${pageSize}`,
      `sort-${san(sortKey)}-${sortDir}`,
      `scope-${csvPageOnly ? "page" : "all"}`,
    ];
    const filters: [string, string][] = [
      ["integ", integration], ["incid", incident], ["user", userQ],
      ["act", actionQ], ["q", q], ["from", from], ["to", to],
    ];
    for (const [k, v] of filters) {
      if (v && v.trim()) parts.push(`f-${k}-${san(v)}`);
    }
    if (correlationId) parts.push(`cid-${san(correlationId)}`);
    return `${parts.join("_")}.${ext}`;
  }, [currentPage, totalPages, pageSize, sortKey, sortDir, csvPageOnly, integration, incident, userQ, actionQ, q, from, to]);



  const handleExportCsv = useCallback(async (opts?: { isRetry?: boolean }) => {
    const rowsToExport = csvPageOnly ? paged : sorted;
    const scopeLabel = csvPageOnly ? "page" : "all-filtered";
    const scopeText = csvPageOnly
      ? `página atual ${currentPage}/${totalPages} (${rowsToExport.length} de ${sorted.length})`
      : `todos filtrados (${sorted.length})`;
    const filterSummary =
      [
        integration && `integração=${integration}`,
        incident && `incidente=${incident}`,
        userQ && `usuário=${userQ}`,
        actionQ && `ação=${actionQ}`,
        q && `busca=${q}`,
        from && `de=${from}`,
        to && `até=${to}`,
        correlationQ && `correlation=${correlationQ}`,
        shaOnly && `sha_mismatch=only`,
      ]
        .filter(Boolean)
        .join(" · ") || "nenhum";
    const filtersForAudit = { integration, incident, user: userQ, action: actionQ, q, from, to, correlationQ, shaOnly, sortKey, sortDir, page: currentPage, pageSize };
    const csvCorrelation = `csv-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const csvStartedAt = Date.now();
    const csvOriginalCorrelation = opts?.isRetry ? retryCsvPrevRef.current : null;
    if (opts?.isRetry) retryCsvPrevRef.current = null;
    setCsvStreamError(null);
    setCsvStreamErrorDuration(null);
    setCsvExportSuccess(null);
    setCsvStreamCorrelation(csvCorrelation);
    emitTelemetry({
      event: opts?.isRetry ? "export_csv_retry" : "export_csv_start",
      level: "info",
      route: "/admin/audit-sensitive",
      message: `CSV export ${opts?.isRetry ? "retry" : "start"} · scope=${scopeLabel} · rows=${rowsToExport.length}`,
      context: {
        correlationId: csvCorrelation, scope: scopeLabel, total: rowsToExport.length, rowCount: rowsToExport.length,
        retry: !!opts?.isRetry,
        originalCorrelationId: csvOriginalCorrelation,
      },
    });
    const { runAuditedExport } = await import("@/lib/export-audit-client");
    const res = await runAuditedExport({
      format: "csv",
      route: "/admin/audit-sensitive",
      scope: csvPageOnly ? "page" : "all-filtered",
      filters: filtersForAudit,
      isRetryable: (err) => {
        const msg = err instanceof Error ? err.message : String(err);
        return !/forbidden|401|403|limit exceeded|cancel/i.test(msg);
      },
      perform: async ({ correlationId }) => {
        const forced = (globalThis as { __forceExportFailure?: string }).__forceExportFailure;
        if (forced === "csv") throw new Error("Falha simulada ao gerar CSV");
        const preamble = [
          `# NerTracker — Auditoria sensível`,
          `# Gerado em: ${new Date().toISOString()}`,
          `# Correlation: ${correlationId}`,
          `# UI-Correlation: ${csvCorrelation}`,
          `# Filtros: ${filterSummary}`,
          `# Ordenação: ${sortKey} ${sortDir} · Página atual: ${currentPage}/${totalPages} (${pageSize}/pág) · Total filtrado: ${sorted.length}`,
          `# Escopo do export: ${scopeText}`,
        ]
          .map((l) => esc(l))
          .join("\n");
        const header = [
          "timestamp", "acao", "ator", "target", "motivo", "rota", "audit_link",
        ].map(esc).join(",");
        const buildLine = (e: SensitiveAuditEntry) => [
          esc(e.createdAt),
          esc(e.action),
          esc(e.actorEmail ?? e.actorId ?? ""),
          esc(e.target ?? ""),
          esc(e.details ?? ""),
          esc(e.route),
          esc(auditLink(e)),
        ].join(",");
        // Escopo "todos filtrados": chunked com AbortController para permitir
        // cancelamento e manter a UI responsiva em datasets grandes.
        if (!csvPageOnly && rowsToExport.length > 200) {
          const ac = new AbortController();
          csvStreamAbortRef.current = ac;
          setCsvStreamProgress({ processed: 0, total: rowsToExport.length });
          const CHUNK = 500;
          const lines: string[] = [];
          let lastEmittedPct = -1;
          try {
            for (let i = 0; i < rowsToExport.length; i += CHUNK) {
              if (ac.signal.aborted) {
                setCsvStreamProgress(null);
                csvStreamAbortRef.current = null;
                emitTelemetry({
                  event: "export_csv_cancel",
                  level: "warning",
                  route: "/admin/audit-sensitive",
                  message: `CSV export cancelled at ${i}/${rowsToExport.length}`,
                  context: { correlationId: csvCorrelation, streamCorrelationId: correlationId, scope: scopeLabel, processed: i, total: rowsToExport.length, durationMs: Date.now() - csvStartedAt },
                });
                queueMicrotask(() => {
                  document.querySelector<HTMLButtonElement>('[data-testid="audit-export-csv"]')?.focus();
                });
                throw new Error("Export CSV cancelado");
              }
              for (let j = i; j < Math.min(i + CHUNK, rowsToExport.length); j++) {
                lines.push(buildLine(rowsToExport[j]));
              }
              const processed = Math.min(i + CHUNK, rowsToExport.length);
              setCsvStreamProgress({ processed, total: rowsToExport.length });
              const pct = Math.floor((processed / rowsToExport.length) * 100);
              const bucket = Math.floor(pct / 25) * 25;
              if (bucket !== lastEmittedPct && bucket > 0) {
                lastEmittedPct = bucket;
                emitTelemetry({
                  event: "export_csv_progress",
                  level: "info",
                  route: "/admin/audit-sensitive",
                  message: `CSV progress ${pct}% (${processed}/${rowsToExport.length})`,
                  context: { correlationId: csvCorrelation, streamCorrelationId: correlationId, scope: scopeLabel, pct: bucket, processed, total: rowsToExport.length },
                });
              }
              // yield para UI.
              // eslint-disable-next-line no-await-in-loop
              await new Promise<void>((r) => setTimeout(r, 0));
            }
          } finally {
            csvStreamAbortRef.current = null;
            setCsvStreamProgress(null);
          }
          const csv = [preamble, header, ...lines].join("\n") + "\n";
          downloadCsv(buildExportFilename("csv", csvCorrelation), csv);
          const csvDurationA = Date.now() - csvStartedAt;
          setCsvExportSuccess({ durationMs: csvDurationA, rowCount: rowsToExport.length, bytes: csv.length, correlationId: csvCorrelation });
          emitTelemetry({
            event: "export_csv_success",
            level: "info",
            route: "/admin/audit-sensitive",
            message: `CSV export success (${csv.length} bytes, ${rowsToExport.length} rows)`,
            context: { correlationId: csvCorrelation, streamCorrelationId: correlationId, scope: scopeLabel, bytes: csv.length, rowCount: rowsToExport.length, durationMs: csvDurationA },
          });
          return { bytes: csv.length, rowCount: rowsToExport.length };
        }
        // Fluxo simples (page ou datasets pequenos).
        const lines = rowsToExport.map(buildLine);
        const csv = [preamble, header, ...lines].join("\n") + "\n";
        downloadCsv(buildExportFilename("csv", csvCorrelation), csv);
        const csvDurationB = Date.now() - csvStartedAt;
        setCsvExportSuccess({ durationMs: csvDurationB, rowCount: rowsToExport.length, bytes: csv.length, correlationId: csvCorrelation });
        emitTelemetry({
          event: "export_csv_success",
          level: "info",
          route: "/admin/audit-sensitive",
          message: `CSV export success (${csv.length} bytes, ${rowsToExport.length} rows)`,
          context: { correlationId: csvCorrelation, streamCorrelationId: correlationId, scope: scopeLabel, bytes: csv.length, rowCount: rowsToExport.length, durationMs: csvDurationB },
        });
        return { bytes: csv.length, rowCount: rowsToExport.length };
      },
      onRateLimited: (info) => {
        toast.error("Limite de exportações atingido", {
          description: `Aguarde ${info.retryAfterSeconds}s (${info.attempts}/${info.maxAttempts} em ${info.windowSeconds}s).`,
        });
        setLastExportError(`Rate limit: aguarde ${info.retryAfterSeconds}s antes de exportar CSV novamente.`);
      },
      onRetry: (info) => {
        toast.warning(`Tentativa ${info.attempt} falhou, reenviando em ${info.delayMs}ms`, { description: info.error });
      },
    });
    if (res.status === "success") toast.success(`CSV exportado (${rowsToExport.length} registro(s)).`);
    else if (res.status === "error") {
      const msg = res.error ?? "Erro desconhecido";
      const isCancel = /cancel/i.test(msg);
      if (!isCancel) {
        const csvFailDuration = Date.now() - csvStartedAt;
        setCsvStreamError(msg);
        setCsvStreamErrorDuration(csvFailDuration);
        setLastExportError(msg);
        toast.error("Falha ao exportar CSV", { description: msg });
        emitTelemetry({
          event: "export_csv_failure",
          level: "error",
          route: "/admin/audit-sensitive",
          message: `CSV export failure: ${msg}`,
          context: { correlationId: csvCorrelation, scope: scopeLabel, error: msg, rowCount: rowsToExport.length, durationMs: csvFailDuration },
        });
      }
    }
  }, [sorted, paged, csvPageOnly, integration, incident, userQ, actionQ, q, from, to, sortKey, sortDir, currentPage, totalPages, pageSize, correlationQ, shaOnly]);

  useEffect(() => {
    lastCsvExportRef.current = () => { void handleExportCsv({ isRetry: true }); };
  }, [handleExportCsv]);

  const cancelCsvStream = useCallback(() => {
    csvStreamAbortRef.current?.abort();
  }, []);

  const retryCsvStream = useCallback(() => {
    retryCsvPrevRef.current = csvStreamCorrelation;
    setCsvStreamError(null);
    lastCsvExportRef.current?.();
  }, [csvStreamCorrelation]);


  const handleExportJson = useCallback(async (opts?: { isRetry?: boolean }) => {
    if (exporting) return;
    setExporting("json");
    setLastExportError(null);
    setJsonStreamError(null);
    setJsonStreamErrorDuration(null);
    setJsonExportSuccess(null);
    const scopeLabel = csvPageOnly ? "page" : "all-filtered";
    const jsonCorrelation = `json-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const jsonStartedAt = Date.now();
    const jsonOriginalCorrelation = opts?.isRetry ? retryJsonPrevRef.current : null;
    if (opts?.isRetry) retryJsonPrevRef.current = null;
    setJsonStreamCorrelation(jsonCorrelation);
    try {
      const rowsToExport = csvPageOnly ? paged : sorted;
      const filtersForAudit = { integration, incident, user: userQ, action: actionQ, q, from, to, correlationQ, shaOnly, sortKey, sortDir, page: currentPage, pageSize };
      emitTelemetry({
        event: opts?.isRetry ? "export_json_retry" : "export_json_start",
        level: "info",
        route: "/admin/audit-sensitive",
        message: `JSON export ${opts?.isRetry ? "retry" : "start"} · scope=${scopeLabel} · rows=${rowsToExport.length}`,
        context: {
          correlationId: jsonCorrelation, scope: scopeLabel, total: rowsToExport.length, rowCount: rowsToExport.length,
          retry: !!opts?.isRetry,
          originalCorrelationId: jsonOriginalCorrelation,
        },
      });
      const { runAuditedExport } = await import("@/lib/export-audit-client");
      const res = await runAuditedExport({
        format: "json",
        route: "/admin/audit-sensitive",
        scope: csvPageOnly ? "page" : "all-filtered",
        filters: filtersForAudit,
        isRetryable: (err) => {
          const msg = err instanceof Error ? err.message : String(err);
          return !/forbidden|401|403|limit exceeded/i.test(msg);
        },
        perform: async ({ correlationId }) => {
          const forced = (globalThis as { __forceExportFailure?: string }).__forceExportFailure;
          if (forced === "json") throw new Error("Falha simulada ao gerar JSON");
          const header = {
            generatedAt: new Date().toISOString(),
            correlationId,
            filters: { integration, incident, user: userQ, action: actionQ, q, from, to },
            sort: { key: sortKey, dir: sortDir },
            pagination: { page: currentPage, pageSize, totalPages },
            scope: csvPageOnly ? "page" : "all-filtered",
            total: sorted.length,
            exported: rowsToExport.length,
          };
          const filename = buildExportFilename("json", jsonCorrelation);
          // Escopo "todos filtrados": usa streaming/chunking + fallback para BG-CSV.
          if (!csvPageOnly) {
            setJsonStreamProgress({ processed: 0, total: rowsToExport.length });
            setJsonStreamError(null);
            const ac = new AbortController();
            jsonStreamAbortRef.current = ac;
            let lastEmittedPct = -1;
            let stream: Awaited<ReturnType<typeof streamJsonExport>>;
            try {
              stream = await streamJsonExport({
                items: rowsToExport,
                header,
                buildEntry: (e) => ({ ...e, motivo: e.details ?? "", auditLink: auditLink(e) }),
                chunkSize: 500,
                filename,
                onProgress: (p) => {
                  setJsonStreamProgress(p);
                  const pct = p.total > 0 ? Math.floor((p.processed / p.total) * 100) : 0;
                  // Emite telemetria em degraus de 25% para evitar flood.
                  const bucket = Math.floor(pct / 25) * 25;
                  if (bucket !== lastEmittedPct && bucket > 0) {
                    lastEmittedPct = bucket;
                    emitTelemetry({
                      event: "export_json_progress",
                      level: "info",
                      route: "/admin/audit-sensitive",
                      message: `JSON progress ${pct}% (${p.processed}/${p.total})`,
                      context: { correlationId: jsonCorrelation, streamCorrelationId: correlationId, scope: scopeLabel, pct: bucket, processed: p.processed, total: p.total },
                    });
                  }
                },
                signal: ac.signal,
              });
            } catch (err) {
              const msg = err instanceof Error ? err.message : String(err);
              const jsonFailDur = Date.now() - jsonStartedAt;
              setJsonStreamError(msg);
              setJsonStreamErrorDuration(jsonFailDur);
              setJsonStreamProgress(null);
              jsonStreamAbortRef.current = null;
              emitTelemetry({
                event: "export_json_failure",
                level: "error",
                route: "/admin/audit-sensitive",
                message: `JSON export failure: ${msg}`,
                context: { correlationId: jsonCorrelation, streamCorrelationId: correlationId, scope: scopeLabel, error: msg, rowCount: rowsToExport.length, durationMs: jsonFailDur },
              });
              throw err;
            }
            setJsonStreamProgress(null);
            jsonStreamAbortRef.current = null;
            if (stream.status === "cancelled") {
              toast.warning("Export JSON cancelado.", {
                description: `${stream.processed}/${stream.total} processados antes do cancelamento.`,
              });
              emitTelemetry({
                event: "export_json_cancel",
                level: "warning",
                route: "/admin/audit-sensitive",
                message: `JSON export cancelled at ${stream.processed}/${stream.total}`,
                context: { correlationId: jsonCorrelation, streamCorrelationId: correlationId, scope: scopeLabel, processed: stream.processed, total: stream.total, durationMs: Date.now() - jsonStartedAt },
              });
              // Restaura foco ao botão de export para manter navegabilidade por teclado.
              queueMicrotask(() => {
                const btn = document.querySelector<HTMLButtonElement>('[data-testid="audit-export-json"]');
                btn?.focus();
              });
              return { bytes: 0, rowCount: 0, cancelled: true };
            }
            if (stream.status === "fallback") {
              // Fallback síncrono: gera CSV com EXATAMENTE as mesmas linhas
              // (sorted/filtered/all-filtered) e faz download imediato.
              const csvHeader = ["timestamp", "acao", "ator", "target", "motivo", "rota", "audit_link"]
                .map(esc).join(",");
              const csvLines = rowsToExport.map((e) => [
                esc(e.createdAt), esc(e.action),
                esc(e.actorEmail ?? e.actorId ?? ""),
                esc(e.target ?? ""), esc(e.details ?? ""),
                esc(e.route), esc(auditLink(e)),
              ].join(","));
              const preamble = [
                `# NerTracker — Auditoria sensível (fallback JSON→CSV)`,
                `# Gerado em: ${new Date().toISOString()}`,
                `# Correlation: ${correlationId}`,
                `# Escopo: todos filtrados (${rowsToExport.length}) — payload estimado ${Math.round(stream.estimatedBytes / 1024 / 1024)}MB`,
              ].map((l) => esc(l)).join("\n");
              const csvText = [preamble, csvHeader, ...csvLines].join("\n") + "\n";
              const fallbackName = filename.replace(/\.json$/, ".fallback.csv");
              downloadCsv(fallbackName, csvText);
              toast.warning("Payload muito grande — export migrado para CSV síncrono.", {
                description: `Estimativa: ${Math.round(stream.estimatedBytes / 1024 / 1024)}MB · ${rowsToExport.length} linhas.`,
              });
              const jsonFbDur = Date.now() - jsonStartedAt;
              setJsonExportSuccess({ durationMs: jsonFbDur, rowCount: rowsToExport.length, bytes: csvText.length, correlationId: jsonCorrelation, kind: "fallback" });
              emitTelemetry({
                event: "export_json_fallback",
                level: "warning",
                route: "/admin/audit-sensitive",
                message: `JSON fallback → CSV (~${Math.round(stream.estimatedBytes / 1024 / 1024)}MB)`,
                context: { correlationId: jsonCorrelation, streamCorrelationId: correlationId, scope: scopeLabel, estimatedBytes: stream.estimatedBytes, rowCount: rowsToExport.length, durationMs: jsonFbDur },
              });
              return { bytes: csvText.length, rowCount: rowsToExport.length };
            }
            const jsonOkDur = Date.now() - jsonStartedAt;
            setJsonExportSuccess({ durationMs: jsonOkDur, rowCount: rowsToExport.length, bytes: stream.bytes, correlationId: jsonCorrelation, kind: "success" });
            emitTelemetry({
              event: "export_json_success",
              level: "info",
              route: "/admin/audit-sensitive",
              message: `JSON export success (${stream.bytes} bytes, ${rowsToExport.length} rows)`,
              context: { correlationId: jsonCorrelation, streamCorrelationId: correlationId, scope: scopeLabel, bytes: stream.bytes, rowCount: rowsToExport.length, durationMs: jsonOkDur },
            });
            return { bytes: stream.bytes, rowCount: rowsToExport.length };
          }
          // Escopo "página atual": mantém fluxo simples e rápido.
          await new Promise((r) => setTimeout(r, 50));
          const text = JSON.stringify({ ...header, entries: rowsToExport.map((e) => ({ ...e, motivo: e.details ?? "", auditLink: auditLink(e) })) }, null, 2);
          const blob = new Blob([text], { type: "application/json" });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = filename;
          document.body.appendChild(a); a.click(); a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
          const jsonPageDur = Date.now() - jsonStartedAt;
          setJsonExportSuccess({ durationMs: jsonPageDur, rowCount: rowsToExport.length, bytes: text.length, correlationId: jsonCorrelation, kind: "success" });
          emitTelemetry({
            event: "export_json_success",
            level: "info",
            route: "/admin/audit-sensitive",
            message: `JSON export success (page scope, ${rowsToExport.length} rows)`,
            context: { correlationId: jsonCorrelation, streamCorrelationId: correlationId, scope: scopeLabel, bytes: text.length, rowCount: rowsToExport.length, durationMs: jsonPageDur },
          });
          return { bytes: text.length, rowCount: rowsToExport.length };
        },

        onRateLimited: (info) => {
          setLastExportError(`Rate limit: aguarde ${info.retryAfterSeconds}s antes de exportar JSON novamente.`);
          toast.error("Limite de exportações atingido", { description: `Aguarde ${info.retryAfterSeconds}s.` });
        },
        onRetry: (info) => toast.warning(`Retry ${info.attempt} em ${info.delayMs}ms`, { description: info.error }),
      });
      if (res.status === "success") toast.success(`JSON exportado (${rowsToExport.length} registro(s)).`);
      else if (res.status === "error") { setLastExportError(res.error ?? ""); toast.error("Falha ao exportar JSON", { description: res.error ?? "" }); }
    } finally {
      setExporting(null);
      setJsonStreamProgress(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exporting, csvPageOnly, paged, sorted, integration, incident, userQ, actionQ, q, from, to, sortKey, sortDir, currentPage, pageSize, totalPages, bgScopeCurrent]);

  // Mantém o retry handler sempre apontando para a última versão do exportador JSON.
  useEffect(() => {
    lastJsonExportRef.current = () => { void handleExportJson({ isRetry: true }); };
  }, [handleExportJson]);

  const cancelJsonStream = useCallback(() => {
    jsonStreamAbortRef.current?.abort();
  }, []);

  const retryJsonStream = useCallback(() => {
    retryJsonPrevRef.current = jsonStreamCorrelation;
    setJsonStreamError(null);
    lastJsonExportRef.current?.();
  }, [jsonStreamCorrelation]);


  const buildCsv = useCallback((all: SensitiveAuditEntry[]) => {
    const header = ["timestamp","integracao","incidente","usuario","alvo","detalhes","acao","rota","audit_link"].map(esc).join(",");
    const lines = all.map((e) => [
      esc(e.createdAt), esc(e.target ?? ""), esc(e.details ?? ""),
      esc(e.actorEmail ?? e.actorId ?? ""), esc(e.target ?? ""),
      esc(e.details ?? ""), esc(e.action), esc(e.route), esc(auditLink(e)),
    ].join(","));
    const preamble = [
      `# NerTracker — Auditoria sensível (BG)`,
      `# Gerado em: ${new Date().toISOString()}`,
      `# Total: ${all.length}`,
    ].map((l) => esc(l)).join("\n");
    return [preamble, header, ...lines].join("\n") + "\n";
  }, []);

  const finalizeBgCsv = useCallback(async (
    job: BgCsvJob,
    all: SensitiveAuditEntry[],
  ) => {
    await appendBgCsvStep(job.id, {
      at: Date.now(), code: "finalizing",
      label: `Finalizando arquivo (${all.length.toLocaleString("pt-BR")} linhas)`,
      rows: all.length,
    }, 90);
    const csv = buildCsv(all);
    const sizeBytes = new Blob([csv]).size;
    const finished: BgCsvJob = {
      ...job,
      status: "completed",
      finishedAt: Date.now(),
      rows: all.length,
      sizeBytes,
      cursor: null,
      progressPct: notifyOnDone ? 95 : 100,
      progressStep: notifyOnDone ? "signing" : "finalizing",
      progressLabel: notifyOnDone ? "Assinando link e notificando…" : "Concluído",
    };
    await saveBgCsvJob(finished);
    await saveBgCsvText(job.id, csv);
    // Toast persistente com copy link + download imediato.
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const doDownload = () => {
      const a = document.createElement("a");
      a.href = url; a.download = job.filename;
      document.body.appendChild(a); a.click(); a.remove();
    };
    const doCopy = () => {
      navigator.clipboard.writeText(`bg-csv-job:${job.id}`).then(
        () => toast.success("ID do export copiado"),
        () => toast.error("Falha ao copiar"),
      );
    };
    toast.success(`CSV em background pronto (${all.length} linhas · ${fmtBytes(sizeBytes)})`, {
      duration: Infinity,
      action: { label: "Baixar", onClick: doDownload },
      cancel: { label: "Copiar link", onClick: doCopy },
      onDismiss: () => setTimeout(() => URL.revokeObjectURL(url), 500),
      onAutoClose: () => setTimeout(() => URL.revokeObjectURL(url), 500),
    });
    setBgHistoryKey((k) => k + 1);

    // Upload + notificação por e-mail (opt-in). Best-effort — não bloqueia o toast/local.
    if (notifyOnDone) {
      await appendBgCsvStep(job.id, {
        at: Date.now(), code: "signing",
        label: "Enviando ao storage seguro e assinando link…",
        rows: all.length,
      }, 95);
      try {
        const b64 = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => {
            const r = String(reader.result || "");
            const idx = r.indexOf(",");
            resolve(idx >= 0 ? r.slice(idx + 1) : r);
          };
          reader.onerror = () => reject(reader.error ?? new Error("read error"));
          reader.readAsDataURL(blob);
        });
        const res = await shareBgCsvFn({
          data: {
            jobId: job.id, filename: job.filename, csvBase64: b64,
            notifyEmail: true, rows: all.length, sizeBytes,
          },
        });
        const j2 = await getBgCsvJob(job.id);
        if (j2) {
          await saveBgCsvJob({
            ...j2,
            sharedUrl: res.signedUrl,
            sharedUrlExpiresAt: new Date(res.expiresAt).getTime(),
            notifiedAt: res.emailed ? Date.now() : j2.notifiedAt ?? null,
            progressStep: "notifying",
            progressPct: 100,
            progressLabel: res.emailed ? "Notificação enviada" : "Link gerado (e-mail falhou)",
          });
        }
        await appendBgCsvNotification(job.id, {
          at: Date.now(),
          recipient: res.recipient ?? null,
          ok: res.emailed,
          error: res.emailed ? null : (res.emailReason ?? null),
        });
        setBgHistoryKey((k) => k + 1);
        if (res.emailed) toast.success("Notificação enviada por e-mail.");
        else if (res.emailReason) toast.warning("Link seguro gerado, mas e-mail falhou.", { description: res.emailReason });
      } catch (e) {
        const msg = (e as Error).message;
        await appendBgCsvNotification(job.id, {
          at: Date.now(), recipient: null, ok: false, error: msg,
        });
        toast.error("Falha ao gerar link/enviar e-mail", { description: msg });
      }
    } else {
      // Sem notificação: marca 100% concluído.
      const j2 = await getBgCsvJob(job.id);
      if (j2) await saveBgCsvJob({ ...j2, progressPct: 100, progressLabel: "Concluído" });
    }
  }, [buildCsv, notifyOnDone, shareBgCsvFn]);


  const runBgCsv = useCallback(async (opts: {
    resumeFrom?: BgCsvJob | null;
    scope?: "all" | "filter";
  }) => {
    const scope = opts.scope ?? (bgScopeCurrent ? "filter" : "all");
    const resume = opts.resumeFrom ?? null;
    const jobId = resume?.id ?? crypto.randomUUID();
    const filename = resume?.filename
      ?? (scope === "filter"
        ? `nertracker-audit-bg-filter-${Date.now()}.csv`
        : `nertracker-audit-bg-${Date.now()}.csv`);
    const filters: BgCsvFilters = resume?.filters ?? {
      integration, incident, user: userQ, q, from, to,
      scope: scope === "filter" ? "filter" : "all",
    };

    // 1) Persiste o job como "queued" ANTES de tentar adquirir slot, para
    //    ele aparecer na fila do painel imediatamente e sobreviver a reload.
    const queuedJob: BgCsvJob = {
      id: jobId,
      startedAt: resume?.startedAt ?? Date.now(),
      finishedAt: null,
      status: "queued",
      filters,
      cursor: (resume?.cursor as unknown) ?? null,
      rows: resume?.rows ?? 0,
      sizeBytes: 0,
      filename,
      stepsLog: resume?.stepsLog ?? [],
      notifications: resume?.notifications ?? [],
      queuedAt: Date.now(),
      queuePosition: null,
    };
    await saveBgCsvJob(queuedJob);
    setBgHistoryKey((k) => k + 1);

    // 2) Avisa se vai enfileirar (slot indisponível).
    const preStats = currentSlotStats();
    const willQueue = preStats.running >= preStats.max;
    if (willQueue) {
      await appendBgCsvStep(jobId, {
        at: Date.now(), code: "custom",
        label: `Na fila (${preStats.waiting + 1}ª posição) · limite ${preStats.max} simultâneo(s)`,
      }, null);
      toast.info(`Export enfileirado (${preStats.waiting + 1}ª posição)`, {
        description: `Limite atual: ${preStats.max} export(s) simultâneo(s). Ajuste no painel.`,
      });
      const j = await getBgCsvJob(jobId);
      if (j) await saveBgCsvJob({ ...j, queuePosition: preStats.waiting + 1 });
      setBgHistoryKey((k) => k + 1);
    }

    // 3) Adquire o slot (aguarda se necessário).
    const slot = await acquireSlot();
    if (slot.waited) {
      await appendBgCsvStep(jobId, {
        at: Date.now(), code: "custom",
        label: `Slot liberado após ${(slot.waitedMs / 1000).toFixed(1)}s de espera na fila`,
      }, 5);
    }

    try {
      // Escopo "filter": não faz fetch adicional — usa `sorted` (já em memória).
      if (scope === "filter" && !resume) {
        const job: BgCsvJob = {
          ...queuedJob,
          status: "running",
          rows: sorted.length,
          queueWaitedMs: slot.waitedMs || null,
        };
        await saveBgCsvJob(job);
        setBgCsv({ id: jobId, done: sorted.length, total: sorted.length });
        await appendBgCsvStep(jobId, {
          at: Date.now(), code: "assembling",
          label: `Montando CSV a partir de ${sorted.length.toLocaleString("pt-BR")} registros já filtrados`,
          rows: sorted.length,
        }, 60);
        await finalizeBgCsv(job, sorted);
        setBgCsv(null);
        return;
      }

      // Escopo "all": itera todas as páginas via cursor, com persistência para retomada.
      bgCancelRef.current = false;
      let all: SensitiveAuditEntry[] = resume
        ? ((await getBgCsvRows(jobId)) as SensitiveAuditEntry[])
        : [];
      let cursor: AuditCursor | null = (resume?.cursor as AuditCursor | null) ?? null;
      const job: BgCsvJob = {
        ...queuedJob,
        status: "running",
        cursor,
        rows: all.length,
        queueWaitedMs: slot.waitedMs || null,
      };
      await saveBgCsvJob(job);
      setBgCsv({ id: jobId, done: all.length, total: null });
      await appendBgCsvStep(jobId, {
        at: Date.now(), code: "scanning",
        label: resume
          ? `Retomando varredura na página ${(resume.failedAtPage ?? 0) + 1}`
          : "Iniciando varredura por cursor",
        page: resume?.failedAtPage ?? 0,
        rows: all.length,
      }, resume ? 20 : 5);

      const PAGE = 500;
      const MAX_PAGES = 200;
      let pageIndex = 0;
      try {
        for (let i = 0; i < MAX_PAGES; i++) {
          pageIndex = i;
          // Cancelamento cooperativo: ref local (mesma sessão) OU flag persistida (via painel).
          const persisted = await getBgCsvJob(jobId);
          if (bgCancelRef.current || persisted?.cancelRequested) {
            const canceled: BgCsvJob = {
              ...job, status: "canceled", finishedAt: Date.now(),
              rows: all.length, cursor, cancelRequested: false, failedAtPage: i,
            };
            await saveBgCsvJob(canceled);
            await appendBgCsvStep(jobId, {
              at: Date.now(), code: "custom",
              label: `Cancelado pelo usuário na página ${i + 1}`,
              page: i, rows: all.length,
            }, null);
            toast.warning("Exportação em background cancelada.");
            setBgCsv(null);
            setBgHistoryKey((k) => k + 1);
            return;
          }
          const { items, nextCursor: nc } = await loadSensitiveAuditPage({
            limit: PAGE,
            cursor,
            target: (filters.integration || "").trim() || undefined,
            actorEmail: (filters.user || "").trim() || undefined,
            from: filters.from || undefined,
            to: filters.to || undefined,
          });
          all = all.concat(items);
          cursor = nc;
          // Checkpoint a cada página — permite retomar exatamente daqui.
          await saveBgCsvRows(jobId, all);
          await saveBgCsvJob({ ...job, rows: all.length, cursor, failedAtPage: null });
          const scanPct = Math.min(60, 5 + Math.round((i + 1) * 2));
          await appendBgCsvStep(jobId, {
            at: Date.now(), code: "scanning",
            label: `Varredura: página ${i + 1} · ${all.length.toLocaleString("pt-BR")} linhas`,
            page: i + 1, rows: all.length,
          }, scanPct);
          setBgCsv({ id: jobId, done: all.length, total: nc ? null : all.length });
          if (!nc) break;
          await new Promise((r) => setTimeout(r, 0));
        }
        await appendBgCsvStep(jobId, {
          at: Date.now(), code: "assembling",
          label: `Montando CSV (${all.length.toLocaleString("pt-BR")} linhas)`,
          rows: all.length,
        }, 75);
        await finalizeBgCsv(job, all);
      } catch (e) {
        const err = e as Error;
        const failed: BgCsvJob = {
          ...job, status: "failed", finishedAt: Date.now(),
          rows: all.length, cursor, errorMessage: err.message, failedAtPage: pageIndex,
        };
        await saveBgCsvJob(failed);
        toast.error(`Falha no export (página ${pageIndex + 1}). Use "Retomar" para continuar.`, {
          description: err.message,
        });
        setBgHistoryKey((k) => k + 1);
      } finally {
        setBgCsv(null);
      }
    } finally {
      releaseSlot();
    }
  }, [bgScopeCurrent, integration, incident, userQ, q, from, to, sorted, finalizeBgCsv]);

  const handleExportCsvBackground = useCallback(async () => {
    if (bgCsv) {
      bgCancelRef.current = true;
      if (bgCsv.id) await requestCancelBgCsvJob(bgCsv.id);
      toast.info("Cancelando exportação em segundo plano…");
      return;
    }
    await runBgCsv({});
  }, [bgCsv, runBgCsv]);

  // Detecta job retomável ao montar.
  useEffect(() => {
    if (!allowed) return;
    void findResumableJob().then((j) => { if (j) setResumable(j); });
  }, [allowed]);


  const handleExportPdf = useCallback(async () => {
    if (exporting) return;
    setExporting("pdf");
    setLastExportError(null);
    try {
      const rowsToExport = csvPageOnly ? paged : sorted;
      const scopeLabel = csvPageOnly
        ? `página ${currentPage}/${totalPages} (${rowsToExport.length} de ${sorted.length})`
        : `todos filtrados (${sorted.length})`;
      const filtersForAudit = { integration, incident, user: userQ, action: actionQ, q, from, to, correlationQ, shaOnly, sortKey, sortDir, page: currentPage, pageSize };
      const { runAuditedExport } = await import("@/lib/export-audit-client");
      const res = await runAuditedExport({
        format: "pdf",
        route: "/admin/audit-sensitive",
        scope: csvPageOnly ? "page" : "all-filtered",
        filters: filtersForAudit,
        isRetryable: (err) => {
          const msg = err instanceof Error ? err.message : String(err);
          return !/forbidden|401|403|limit exceeded/i.test(msg);
        },
        perform: async ({ correlationId }) => {
          const forced = (globalThis as { __forceExportFailure?: string }).__forceExportFailure;
          if (forced === "pdf") throw new Error("Falha simulada ao gerar PDF");
          await new Promise((r) => setTimeout(r, 50));
          const doc = new jsPDF({ unit: "pt", format: "a4" });
          const now = new Date();
          doc.setFontSize(14);
          doc.text("NerTracker — Auditoria sensível", 40, 40);
          doc.setFontSize(9);
          doc.setTextColor(120);
          doc.text(
            `Gerado em ${now.toLocaleString("pt-BR")} · Correlation: ${correlationId} · Filtros: ${[
              integration && `integração=${integration}`,
              incident && `incidente=${incident}`,
              userQ && `usuário=${userQ}`,
              actionQ && `ação=${actionQ}`,
              q && `busca="${q}"`,
              from && `de=${from}`,
              to && `até=${to}`,
            ].filter(Boolean).join(" · ") || "nenhum"} · Ordenação: ${sortKey} ${sortDir} · Escopo: ${scopeLabel}`,
            40,
            58,
          );
          autoTable(doc, {
            startY: 74,
            head: [["Quando", "Ação", "Executor", "Alvo", "Motivo"]],
            body: rowsToExport.map((e) => [
              new Date(e.createdAt).toLocaleString("pt-BR"),
              e.action,
              e.actorEmail ?? e.actorId ?? "—",
              e.target ?? "—",
              (e.details ?? "").slice(0, 140),
            ]),
            styles: { fontSize: 8, cellPadding: 4, overflow: "linebreak" },
            headStyles: { fillColor: [30, 41, 59] },
            columnStyles: { 4: { cellWidth: 180 } },
            margin: { left: 40, right: 40 },
          });
          doc.save(buildExportFilename("pdf"));
          return { rowCount: rowsToExport.length };
        },
        onRateLimited: (info) => {
          setLastExportError(`Rate limit: aguarde ${info.retryAfterSeconds}s antes de exportar PDF novamente.`);
          toast.error("Limite de exportações atingido", { description: `Aguarde ${info.retryAfterSeconds}s.` });
        },
        onRetry: (info) => toast.warning(`Retry ${info.attempt} em ${info.delayMs}ms`, { description: info.error }),
      });
      if (res.status === "success") toast.success(`PDF exportado (${rowsToExport.length} registro(s)).`);
      else if (res.status === "error") { setLastExportError(res.error ?? ""); toast.error("Falha ao exportar PDF", { description: res.error ?? "" }); }
    } finally {
      setExporting(null);
    }
  }, [exporting, csvPageOnly, paged, sorted, integration, incident, userQ, actionQ, q, from, to, sortKey, sortDir, currentPage, totalPages, pageSize]);

  // Auto-resume export após cooldown do rate-limit.
  const pendingResumeRef = useRef<Set<"csv" | "json" | "pdf">>(new Set());
  const handlersRef = useRef<Record<"csv" | "json" | "pdf", () => void | Promise<void>>>({
    csv: () => {}, json: () => {}, pdf: () => {},
  });
  useEffect(() => {
    handlersRef.current = { csv: handleExportCsv, json: handleExportJson, pdf: handleExportPdf };
  }, [handleExportCsv, handleExportJson, handleExportPdf]);
  const prevBlocksRef = useRef<Record<"csv" | "json" | "pdf", boolean>>({ csv: false, json: false, pdf: false });
  useEffect(() => {
    const cur = { csv: !!csvBlock, json: !!jsonBlock, pdf: !!pdfBlock };
    (["csv", "json", "pdf"] as const).forEach((fmt) => {
      // cooldown iniciou → registra intenção se autoResume está ligado
      if (!prevBlocksRef.current[fmt] && cur[fmt] && autoResume) {
        pendingResumeRef.current.add(fmt);
      }
      // cooldown terminou → dispara retomada uma única vez
      if (prevBlocksRef.current[fmt] && !cur[fmt] && pendingResumeRef.current.has(fmt) && autoResume) {
        pendingResumeRef.current.delete(fmt);
        toast.info(`Retomando export ${fmt.toUpperCase()} após cooldown do rate-limit`);
        try { void Promise.resolve(handlersRef.current[fmt]()); } catch { /* noop */ }
      }
      // autoResume desligado → limpa intenção
      if (!autoResume) pendingResumeRef.current.delete(fmt);
    });
    prevBlocksRef.current = cur;
  }, [csvBlock, jsonBlock, pdfBlock, autoResume]);

  if (loading || !allowed) return null;


  const sseBadgeClass =
    sseStatus === "connected" ? "border-emerald-500/40 text-emerald-500"
    : sseStatus === "reconnecting" ? "border-amber-500/40 text-amber-500"
    : sseStatus === "polling" ? "border-amber-500/40 text-amber-500"
    : "border-muted-foreground/40 text-muted-foreground";
  const sseLabel =
    sseStatus === "connected" ? "Tempo real (SSE)"
    : sseStatus === "reconnecting" ? `Reconectando SSE (tentativa ${sseAttempts})`
    : sseStatus === "polling" ? "Fallback: polling 5s"
    : "Conectando…";

  return (
    <div>
      <PageHeader
        title="Auditoria de ações sensíveis"
        description="Cancelamentos, reenvios, exports (CSV/JSON) e acessos cross-user. Filtre, ordene e exporte."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Badge
              variant="outline"
              className={sseBadgeClass}
              data-testid="audit-sse-badge"
              data-sse-status={sseStatus}
              title={sseLastEventAt ? `Último evento: ${new Date(sseLastEventAt).toLocaleTimeString("pt-BR")}` : "Aguardando eventos"}
            >
              {sseStatus === "connected"
                ? <Radio className="h-3 w-3 mr-1 animate-pulse" />
                : sseStatus === "reconnecting"
                  ? <RefreshCw className="h-3 w-3 mr-1 animate-spin" />
                  : <WifiOff className="h-3 w-3 mr-1" />}
              {sseLabel}
            </Badge>
            <Badge
              variant="outline"
              data-testid="telemetry-status-badge"
              data-sentry={providers?.sentry ? "on" : "off"}
              data-logtail={providers?.logtail ? "on" : "off"}
              className={
                providers && (providers.sentry || providers.logtail)
                  ? "border-sky-500/40 text-sky-500"
                  : "border-muted-foreground/40 text-muted-foreground"
              }
              title={
                lastTel
                  ? `Último evento: ${lastTel.event} @ ${new Date(lastTel.at).toLocaleTimeString("pt-BR")}`
                  : "Nenhum evento emitido nesta sessão"
              }
            >
              <Radio className="h-3 w-3 mr-1" />
              Telemetria:{" "}
              <span data-testid="telemetry-sentry" className="ml-1">
                Sentry {providers?.sentry ? "on" : "off"}
              </span>
              <span className="mx-1 opacity-40">·</span>
              <span data-testid="telemetry-logtail">
                Logtail {providers?.logtail ? "on" : "off"}
              </span>
              {lastTel ? (
                <span
                  data-testid="telemetry-last-event"
                  data-event={lastTel.event}
                  data-at={lastTel.at}
                  className="ml-2 opacity-80"
                >
                  · {lastTel.event} {new Date(lastTel.at).toLocaleTimeString("pt-BR")}
                </span>
              ) : null}
            </Badge>
            <Button
              variant="outline" size="sm"
              onClick={() => { void handleExportCsv(); }}
              disabled={!!csvBlock}
              data-testid="audit-export-csv"
              data-blocked={csvBlock ? "1" : "0"}
            >
              <FileDown className="h-4 w-4 mr-2" /> {csvBlock ? `CSV (aguarde ${csvBlock.remainingSeconds}s)` : "CSV"}
            </Button>
            <label className="flex items-center gap-1 text-xs text-muted-foreground" title="Exporta apenas a página atual (respeita paginação); desmarcado exporta todos os filtrados">
              <Checkbox
                checked={csvPageOnly}
                onCheckedChange={(v) => setCsvPageOnly(!!v)}
                data-testid="audit-csv-page-only"
              />
              <span>Só página atual</span>
            </label>

            <label className="flex items-center gap-1 text-xs text-muted-foreground" title="Exporta apenas os registros já carregados (respeita filtros atuais, sem buscar mais páginas)">
              <Checkbox
                checked={bgScopeCurrent}
                onCheckedChange={(v) => setBgScopeCurrent(!!v)}
                data-testid="audit-bg-scope-current"
                disabled={!!bgCsv}
              />
              <span>Só filtro atual</span>
            </label>
            <label className="flex items-center gap-1 text-xs text-muted-foreground" title="Ao concluir, faz upload do CSV para storage seguro, gera link com validade de 24h e envia por e-mail para você.">
              <Checkbox
                checked={notifyOnDone}
                onCheckedChange={(v) => setNotifyOnDone(!!v)}
                data-testid="audit-bg-notify-email"
              />
              <span>Notificar por e-mail ao terminar</span>
            </label>
            <Button
              variant={bgCsv ? "destructive" : "outline"} size="sm"
              onClick={() => void handleExportCsvBackground()}
              data-testid="audit-export-csv-bg"
              title={bgScopeCurrent
                ? "Gera CSV apenas com os registros filtrados atualmente (sem paginação adicional)"
                : "Gera CSV completo em segundo plano (todas as páginas via cursor)"}
            >
              <Zap className="h-4 w-4 mr-2" />
              {bgCsv ? `Cancelar (${bgCsv.done})` : (bgScopeCurrent ? "CSV BG (atual)" : "CSV em background")}
            </Button>
            <Button
              variant="outline" size="sm"
              onClick={() => void handleExportJson()}
              disabled={exporting !== null || !!jsonBlock}
              data-testid="audit-export-json"
              data-exporting={exporting === "json" ? "1" : "0"}
              data-blocked={jsonBlock ? "1" : "0"}
            >
              <FileJson className="h-4 w-4 mr-2" /> {jsonBlock ? `JSON (aguarde ${jsonBlock.remainingSeconds}s)` : (exporting === "json" ? "Exportando…" : "JSON")}
            </Button>
            <Button
              variant="outline" size="sm"
              onClick={() => void handleExportPdf()}
              disabled={exporting !== null || !!pdfBlock}
              data-testid="audit-export-pdf"
              data-exporting={exporting === "pdf" ? "1" : "0"}
              data-blocked={pdfBlock ? "1" : "0"}
            >
              <FileText className="h-4 w-4 mr-2" /> {pdfBlock ? `PDF (aguarde ${pdfBlock.remainingSeconds}s)` : (exporting === "pdf" ? "Exportando…" : "PDF")}
            </Button>
            {lastExportError ? (
              <span
                data-testid="audit-export-error"
                className="text-xs text-destructive"
                role="alert"
              >
                {lastExportError}
              </span>
            ) : null}
            <label

              className="flex items-center gap-1 text-xs text-muted-foreground"
              title="Ao terminar o cooldown do rate-limit, o export é retomado automaticamente sem precisar recarregar."
            >
              <Checkbox
                checked={autoResume}
                onCheckedChange={(v) => setAutoResume(!!v)}
                data-testid="audit-auto-resume"
                aria-label="Retomar automaticamente após o cooldown do rate-limit"
              />
              <span>Retomar após cooldown</span>
            </label>

            <Button
              variant="outline" size="sm"
              onClick={async () => {
                await clearSensitiveAudit();
                setEntries([]);
                toast.success("Auditoria sensível limpa.");
              }}
            >
              <Trash2 className="h-4 w-4 mr-2" /> Limpar tudo
            </Button>
            <AuditPresetMenu
              currentSearch={{
                integration, incident, user: userQ, action: actionQ, q, from, to,
                sort: sortKey, dir: sortDir, size: pageSize,
                scope: csvPageOnly ? "page" : "all",
                bgScope: bgScopeCurrent ? "filter" : "all",
                corr: correlationQ,
                sha: shaOnly ? "1" : "",
              }}
              onLoad={handleLoadPreset}
            />
          </div>
        }
      />

      {restoring ? (
        <div
          data-testid="audit-restoring-banner"
          id="audit-restoring-banner"
          role="status"
          aria-live="polite"
          aria-atomic="true"
          className="mb-3 rounded-md border border-primary/30 bg-primary/5 px-3 py-2 text-xs text-primary flex items-center gap-2"
        >
          <RefreshCw className="h-3 w-3 animate-spin" aria-hidden="true" />
          <span id="audit-restoring-banner-desc">
            Restaurando filtros, ordenação e paginação da URL…
          </span>
        </div>
      ) : null}

      {jsonStreamProgress ? (() => {
        const { processed, total } = jsonStreamProgress;
        const pct = total > 0 ? Math.min(100, Math.round((processed / total) * 100)) : 0;
        return (
          <div
            data-testid="audit-json-stream-progress"
            data-processed={processed}
            data-total={total}
            data-pct={pct}
            role="progressbar"
            aria-live="polite"
            aria-atomic="true"
            aria-valuemin={0}
            aria-valuemax={total}
            aria-valuenow={processed}
            aria-valuetext={`${processed} de ${total} (${pct}%)`}
            aria-label="Progresso do export JSON em streaming"
            aria-describedby="audit-json-stream-progress-desc"
            className="mb-3 rounded-md border border-primary/30 bg-primary/5 px-3 py-2 text-xs text-primary"
          >
            <div className="flex items-center gap-2 mb-1">
              <RefreshCw className="h-3 w-3 animate-spin" aria-hidden="true" />
              <span id="audit-json-stream-progress-desc">
                Exportando JSON em streaming — {processed}/{total} ({pct}%). A navegação continua disponível.
              </span>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="ml-auto h-6 px-2"
                data-testid="audit-json-stream-cancel"
                aria-label="Cancelar streaming do export JSON"
                onClick={cancelJsonStream}
              >
                Cancelar
              </Button>
            </div>
            <div className="h-1.5 w-full rounded bg-primary/10 overflow-hidden">
              <div
                data-testid="audit-json-stream-progress-bar"
                className="h-full bg-primary transition-all"
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>
        );
      })() : null}

      {jsonExportSuccess ? (
        <div
          data-testid="audit-json-stream-success"
          role="status"
          aria-live="polite"
          aria-atomic="true"
          aria-describedby="audit-json-stream-success-desc"
          className="mb-3 rounded-md border border-emerald-500/40 bg-emerald-500/5 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-400 flex items-center gap-2"
        >
          <span id="audit-json-stream-success-desc" className="flex-1">
            {jsonExportSuccess.kind === "fallback"
              ? "Export JSON migrado para CSV (fallback)"
              : "Export JSON concluído"}
            {" · "}
            <span data-testid="audit-json-stream-success-rows" className="font-mono opacity-80">
              rowCount={jsonExportSuccess.rowCount}
            </span>
            {" · "}
            <span data-testid="audit-json-stream-success-duration" className="font-mono opacity-80">
              durationMs={jsonExportSuccess.durationMs}
            </span>
            {" · "}
            <span data-testid="audit-json-stream-success-correlation" className="font-mono opacity-80">
              correlationId={jsonExportSuccess.correlationId}
            </span>
          </span>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            data-testid="audit-json-stream-success-dismiss"
            aria-label="Fechar mensagem de sucesso"
            onClick={() => setJsonExportSuccess(null)}
          >
            Fechar
          </Button>
        </div>
      ) : null}

      {csvExportSuccess ? (
        <div
          data-testid="audit-csv-stream-success"
          role="status"
          aria-live="polite"
          aria-atomic="true"
          aria-describedby="audit-csv-stream-success-desc"
          className="mb-3 rounded-md border border-emerald-500/40 bg-emerald-500/5 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-400 flex items-center gap-2"
        >
          <span id="audit-csv-stream-success-desc" className="flex-1">
            Export CSV concluído
            {" · "}
            <span data-testid="audit-csv-stream-success-rows" className="font-mono opacity-80">
              rowCount={csvExportSuccess.rowCount}
            </span>
            {" · "}
            <span data-testid="audit-csv-stream-success-duration" className="font-mono opacity-80">
              durationMs={csvExportSuccess.durationMs}
            </span>
            {" · "}
            <span data-testid="audit-csv-stream-success-correlation" className="font-mono opacity-80">
              correlationId={csvExportSuccess.correlationId}
            </span>
          </span>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            data-testid="audit-csv-stream-success-dismiss"
            aria-label="Fechar mensagem de sucesso"
            onClick={() => setCsvExportSuccess(null)}
          >
            Fechar
          </Button>
        </div>
      ) : null}

      {jsonStreamError ? (
        <div
          data-testid="audit-json-stream-error"
          role="alert"
          aria-live="assertive"
          aria-atomic="true"
          aria-describedby="audit-json-stream-error-desc"
          className="mb-3 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive flex items-center gap-2"
        >
          <span id="audit-json-stream-error-desc" className="flex-1">
            Falha ao gerar o JSON antes do download: {jsonStreamError}
            {jsonStreamCorrelation ? (
              <>
                {" · "}
                <span data-testid="audit-json-stream-error-correlation" className="font-mono opacity-80">
                  correlationId={jsonStreamCorrelation}
                </span>
              </>
            ) : null}
            {jsonStreamErrorDuration != null ? (
              <>
                {" · "}
                <span data-testid="audit-json-stream-error-duration" className="font-mono opacity-80">
                  durationMs={jsonStreamErrorDuration}
                </span>
              </>
            ) : null}
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            data-testid="audit-json-stream-retry"
            aria-label="Tentar novamente export JSON em streaming"
            aria-describedby="audit-json-stream-error-desc"
            ref={(el) => {
              if (el && !el.dataset.autofocused) {
                el.dataset.autofocused = "1";
                queueMicrotask(() => el.focus());
              }
            }}
            onClick={retryJsonStream}
          >
            Tentar novamente
          </Button>
          {jsonStreamCorrelation ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              data-testid="audit-json-stream-error-copy"
              aria-label="Copiar correlationId do erro JSON"
              onClick={() => void copyCorrelation(jsonStreamCorrelation, "json")}
            >
              Copiar ID
            </Button>
          ) : null}
          <Button
            type="button"
            size="sm"
            variant="ghost"
            data-testid="audit-json-stream-error-dismiss"
            aria-label="Fechar mensagem de erro"
            onClick={() => setJsonStreamError(null)}
          >
            Fechar
          </Button>
          <span
            data-testid="audit-json-stream-copy-status"
            role="status"
            aria-live="polite"
            aria-atomic="true"
            className="sr-only"
          >
            {jsonCopyStatus}
          </span>
        </div>
      ) : null}

      {csvStreamProgress ? (() => {
        const { processed, total } = csvStreamProgress;
        const pct = total > 0 ? Math.min(100, Math.round((processed / total) * 100)) : 0;
        return (
          <div
            data-testid="audit-csv-stream-progress"
            data-processed={processed}
            data-total={total}
            data-pct={pct}
            role="progressbar"
            aria-live="polite"
            aria-atomic="true"
            aria-valuemin={0}
            aria-valuemax={total}
            aria-valuenow={processed}
            aria-valuetext={`${processed} de ${total} (${pct}%)`}
            aria-label="Progresso do export CSV em streaming"
            aria-describedby="audit-csv-stream-progress-desc"
            className="mb-3 rounded-md border border-primary/30 bg-primary/5 px-3 py-2 text-xs text-primary"
          >
            <div className="flex items-center gap-2 mb-1">
              <RefreshCw className="h-3 w-3 animate-spin" aria-hidden="true" />
              <span id="audit-csv-stream-progress-desc">
                Exportando CSV em streaming — {processed}/{total} ({pct}%). A navegação continua disponível.
              </span>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="ml-auto h-6 px-2"
                data-testid="audit-csv-stream-cancel"
                aria-label="Cancelar streaming do export CSV"
                onClick={cancelCsvStream}
              >
                Cancelar
              </Button>
            </div>
            <div className="h-1.5 w-full rounded bg-primary/10 overflow-hidden">
              <div
                data-testid="audit-csv-stream-progress-bar"
                className="h-full bg-primary transition-all"
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>
        );
      })() : null}

      {csvStreamError ? (
        <div
          data-testid="audit-csv-stream-error"
          role="alert"
          aria-live="assertive"
          aria-atomic="true"
          aria-describedby="audit-csv-stream-error-desc"
          className="mb-3 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive flex items-center gap-2"
        >
          <span id="audit-csv-stream-error-desc" className="flex-1">
            Falha ao gerar o CSV: {csvStreamError}
            {csvStreamCorrelation ? (
              <>
                {" · "}
                <span data-testid="audit-csv-stream-error-correlation" className="font-mono opacity-80">
                  correlationId={csvStreamCorrelation}
                </span>
              </>
            ) : null}
            {csvStreamErrorDuration != null ? (
              <>
                {" · "}
                <span data-testid="audit-csv-stream-error-duration" className="font-mono opacity-80">
                  durationMs={csvStreamErrorDuration}
                </span>
              </>
            ) : null}
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            data-testid="audit-csv-stream-retry"
            aria-label="Tentar novamente export CSV em streaming"
            aria-describedby="audit-csv-stream-error-desc"
            ref={(el) => {
              if (el && !el.dataset.autofocused) {
                el.dataset.autofocused = "1";
                queueMicrotask(() => el.focus());
              }
            }}
            onClick={retryCsvStream}
          >
            Tentar novamente
          </Button>
          {csvStreamCorrelation ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              data-testid="audit-csv-stream-error-copy"
              aria-label="Copiar correlationId do erro CSV"
              onClick={() => void copyCorrelation(csvStreamCorrelation, "csv")}
            >
              Copiar ID
            </Button>
          ) : null}
          <Button
            type="button"
            size="sm"
            variant="ghost"
            data-testid="audit-csv-stream-error-dismiss"
            aria-label="Fechar mensagem de erro"
            onClick={() => setCsvStreamError(null)}
          >
            Fechar
          </Button>
          <span
            data-testid="audit-csv-stream-copy-status"
            role="status"
            aria-live="polite"
            aria-atomic="true"
            className="sr-only"
          >
            {csvCopyStatus}
          </span>
        </div>
      ) : null}


      <RateLimitBanner format="csv" />
      <RateLimitBanner format="json" />
      <RateLimitBanner format="pdf" />





      {(sseStatus === "polling" || sseStatus === "reconnecting") && (
        <div
          data-testid="audit-sse-fallback-banner"
          data-sse-status={sseStatus}
          className="mb-4 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 flex flex-wrap items-center gap-3"
        >
          <WifiOff className="h-4 w-4 text-amber-500" />
          <div className="text-sm text-amber-600 dark:text-amber-400 flex-1 min-w-0">
            {sseStatus === "reconnecting"
              ? `Tentando reconectar ao SSE (tentativa ${sseAttempts})…`
              : "Conexão SSE indisponível. Atualizando via polling a cada 5s."}
            {sseLastError ? <span className="ml-2 opacity-70">· {sseLastError}</span> : null}
          </div>
          <Button
            size="sm" variant="outline"
            onClick={() => { setSseAttempts(0); setSseNonce((n) => n + 1); }}
            data-testid="audit-sse-reconnect"
          >
            <RefreshCw className="h-3 w-3 mr-1" /> Forçar reconexão
          </Button>
        </div>
      )}

      <Card className="mb-4">
        <CardContent className="grid gap-3 p-4 md:grid-cols-6">
          <div className="md:col-span-6">
            <Label className="text-xs">Busca livre (integração, incidente, alvo, detalhes, executor)</Label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Ex.: stripe_webhook cancel timeout"
                className="pl-7"
                data-testid="audit-filter-q"
              />
            </div>
          </div>
          <div>
            <Label className="text-xs">Integração / alvo</Label>
            <Input
              value={integration}
              onChange={(e) => setIntegration(e.target.value)}
              placeholder="stripe_webhook, all, …"
              list="audit-integrations"
              data-testid="audit-filter-integration"
            />
            <datalist id="audit-integrations">
              {integrations.map((i) => <option key={i} value={i} />)}
            </datalist>
          </div>
          <div>
            <Label className="text-xs">Incidente (detalhes)</Label>
            <Input
              value={incident}
              onChange={(e) => setIncident(e.target.value)}
              placeholder="Stripe Webhook, início …"
              data-testid="audit-filter-incident"
            />
          </div>
          <div>
            <Label className="text-xs">Usuário (email / id)</Label>
            <Input
              value={userQ}
              onChange={(e) => setUserQ(e.target.value)}
              placeholder="neersoftwarebr@…"
              data-testid="audit-filter-user"
            />
          </div>
          <div>
            <Label className="text-xs">Ação</Label>
            <Select value={actionQ || "__all"} onValueChange={(v) => setActionQ(v === "__all" ? "" : v)}>
              <SelectTrigger data-testid="audit-filter-action"><SelectValue placeholder="Todas" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="__all">Todas</SelectItem>
                <SelectItem value="resend_notification">resend_notification</SelectItem>
                <SelectItem value="export_csv">export_csv</SelectItem>
                <SelectItem value="export_json">export_json</SelectItem>
                <SelectItem value="cross_user_access">cross_user_access</SelectItem>
                <SelectItem value="manual_replay">manual_replay</SelectItem>
                <SelectItem value="plan_change">plan_change</SelectItem>
                <SelectItem value="deep_link_rejected">deep_link_rejected</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label className="text-xs">De</Label>
            <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} data-testid="audit-filter-from" />
          </div>
          <div>
            <Label className="text-xs">Até</Label>
            <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} data-testid="audit-filter-to" />
          </div>
          <div>
            <Label className="text-xs">Correlation ID</Label>
            <Input
              value={correlationQ}
              onChange={(e) => setCorrelationQ(e.target.value)}
              placeholder="exp_..."
              data-testid="audit-filter-correlation"
            />
          </div>
          <div className="flex items-end">
            <label className="flex items-center gap-2 text-xs">
              <Checkbox
                checked={shaOnly}
                onCheckedChange={(v) => setShaOnly(v === true)}
                data-testid="audit-filter-sha-only"
              />
              Somente <code>sha_mismatch</code>
            </label>
          </div>
          <div>
            <Label className="text-xs">Por página</Label>
            <Select value={String(pageSize)} onValueChange={(v) => setPageSize(Number(v))}>
              <SelectTrigger data-testid="audit-page-size"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="10">10</SelectItem>
                <SelectItem value="25">25</SelectItem>
                <SelectItem value="50">50</SelectItem>
                <SelectItem value="100">100</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="md:col-span-6 flex items-center justify-between">
            <div className="text-xs text-muted-foreground flex items-center gap-2" data-testid="audit-filtered-count">
              <Search className="h-3 w-3" />
              <span data-testid="audit-filtered-count-value">{sorted.length}</span> de {entries.length} registro(s) · página {currentPage}/{totalPages}
            </div>
            <Button variant="ghost" size="sm" onClick={clearFilters}>
              <X className="h-4 w-4 mr-1" /> Limpar filtros
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>
                  <button className="text-left" onClick={() => toggleSort("createdAt")} data-testid="audit-sort-createdAt">
                    Quando{sortIcon("createdAt")}
                  </button>
                </TableHead>
                <TableHead>
                  <button className="text-left" onClick={() => toggleSort("action")} data-testid="audit-sort-action">
                    Ação{sortIcon("action")}
                  </button>
                </TableHead>
                <TableHead>
                  <button className="text-left" onClick={() => toggleSort("actorEmail")} data-testid="audit-sort-actor">
                    Executor{sortIcon("actorEmail")}
                  </button>
                </TableHead>
                <TableHead>Rota</TableHead>
                <TableHead>
                  <button className="text-left" onClick={() => toggleSort("target")} data-testid="audit-sort-target">
                    Integração / Alvo{sortIcon("target")}
                  </button>
                </TableHead>
                <TableHead>Detalhes (incidente)</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {paged.length === 0 ? (
                <TableRow><TableCell colSpan={6} className="text-center py-6 text-sm text-muted-foreground">Sem eventos registrados.</TableCell></TableRow>
              ) : paged.map((e) => (
                <TableRow
                  key={e.id}
                  data-testid="audit-row"
                  data-id={e.id}
                  className="cursor-pointer hover:bg-muted/40"
                  onClick={() => setSelected(e)}
                >
                  <TableCell className="whitespace-nowrap text-xs">{new Date(e.createdAt).toLocaleString("pt-BR")}</TableCell>
                  <TableCell><Badge variant="outline">{e.action}</Badge></TableCell>
                  <TableCell className="text-xs" data-testid="audit-actor">{e.actorEmail ?? e.actorId ?? "—"}</TableCell>
                  <TableCell className="text-xs font-mono">{e.route}</TableCell>
                  <TableCell className="text-xs" data-testid="audit-target">{e.target ?? "—"}</TableCell>
                  <TableCell className="text-xs" data-testid="audit-details">{e.details ?? "—"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
        <Button
          size="sm" variant="outline"
          disabled={currentPage <= 1}
          onClick={() => setPage((p) => Math.max(1, p - 1))}
          data-testid="audit-page-prev"
        >
          Anterior
        </Button>
        <span className="text-xs text-muted-foreground" data-testid="audit-page-indicator">
          {currentPage} / {totalPages}
        </span>
        <Button
          size="sm" variant="outline"
          disabled={currentPage >= totalPages}
          onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
          data-testid="audit-page-next"
        >
          Próxima
        </Button>
        {/* Cursor keyset: carrega mais registros antigos sem OFFSET. */}
        <Button
          size="sm" variant="outline"
          disabled={!nextCursor || loadingMore}
          onClick={() => void loadMore()}
          data-testid="audit-cursor-load-more"
          title={nextCursor ? "Buscar mais registros antigos via cursor (keyset)" : "Sem mais registros"}
        >
          {loadingMore ? <RefreshCw className="mr-1 h-3 w-3 animate-spin" /> : null}
          {nextCursor ? "Carregar mais antigas (cursor)" : "Fim do histórico"}
        </Button>
      </div>

      {resumable && !bgCsv && (
        <div
          data-testid="bg-csv-resume-banner"
          className="mt-4 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 flex flex-wrap items-center gap-3"
        >
          <PlayCircle className="h-4 w-4 text-amber-600" />
          <div className="text-sm flex-1 min-w-0">
            {resumable.status === "failed"
              ? <>Exportação em background <strong>falhou</strong> na página {(resumable.failedAtPage ?? 0) + 1}: <strong>{resumable.rows.toLocaleString("pt-BR")}</strong> registros já processados. Retomar a partir da etapa que quebrou?</>
              : <>Exportação em background interrompida: <strong>{resumable.rows.toLocaleString("pt-BR")}</strong> registros já processados. Continuar do cursor salvo?</>}
          </div>
          <Button
            size="sm"
            onClick={async () => {
              const j = resumable;
              setResumable(null);
              await runBgCsv({ resumeFrom: j });
            }}
          >
            Retomar
          </Button>
          <Button
            size="sm" variant="ghost"
            onClick={async () => {
              const { deleteBgCsvJob } = await import("@/lib/bg-csv-history");
              await deleteBgCsvJob(resumable.id);
              setResumable(null);
              setBgHistoryKey((k) => k + 1);
            }}
          >
            Descartar
          </Button>
        </div>
      )}

      <BgCsvHistoryPanel
        refreshKey={bgHistoryKey}
        onResume={async (j) => { await runBgCsv({ resumeFrom: j }); }}
      />

      <AppSettingsReadPanel />

      <BackfillHistorySection />

      <DetailsDialog entry={selected} onClose={() => setSelected(null)} />

    </div>
  );
}

function probableCause(e: SensitiveAuditEntry): string {
  const d = (e.details ?? "").toLowerCase();
  if (d.includes("cancel")) return "Ação de cancelamento (manual pelo operador).";
  if (d.includes("export") || e.action === "export_csv" || e.action === "export_json")
    return "Exportação de dados sensíveis para arquivo local.";
  if (e.action === "resend_notification") return "Reenvio manual de notificação.";
  if (e.action === "manual_replay") return "Reexecução manual de webhook.";
  if (e.action === "cross_user_access") return "Acesso a dados de outro usuário via query string.";
  if (e.action === "plan_change") return "Alteração de plano de assinatura.";
  return "Não classificada.";
}

function DetailsDialog({ entry, onClose }: { entry: SensitiveAuditEntry | null; onClose: () => void }) {
  const open = !!entry;
  const payload = useMemo(() => entry ? JSON.stringify(entry, null, 2) : "", [entry]);
  const link = entry ? auditLink(entry) : "";

  const copy = (text: string, label: string) => {
    if (typeof navigator === "undefined" || !navigator.clipboard) return;
    void navigator.clipboard.writeText(text).then(() => toast.success(`${label} copiado.`));
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl" data-testid="audit-details-dialog">
        <DialogHeader>
          <DialogTitle>Registro de auditoria</DialogTitle>
          <DialogDescription>
            Payload completo, alvo, causa provável e ações disponíveis.
          </DialogDescription>
        </DialogHeader>
        {entry && (
          <div className="space-y-3 text-sm">
            <div className="grid grid-cols-2 gap-2">
              <div><span className="text-muted-foreground">Ação:</span> <Badge variant="outline">{entry.action}</Badge></div>
              <div><span className="text-muted-foreground">Quando:</span> {new Date(entry.createdAt).toLocaleString("pt-BR")}</div>
              <div><span className="text-muted-foreground">Executor:</span> {entry.actorEmail ?? entry.actorId ?? "—"}</div>
              <div><span className="text-muted-foreground">Rota:</span> <code className="text-xs">{entry.route}</code></div>
              <div data-testid="audit-details-target">
                <span className="text-muted-foreground">Alvo:</span> {entry.target ?? "—"}
              </div>
              <div data-testid="audit-details-cause">
                <span className="text-muted-foreground">Causa provável:</span> {probableCause(entry)}
              </div>
            </div>
            <div>
              <Label className="text-xs">Motivo</Label>
              <div
                data-testid="audit-details-reason"
                className="mt-1 rounded-md bg-muted/50 p-2 text-sm break-words"
              >
                {entry.details ?? "—"}
              </div>
            </div>

            <div>
              <Label className="text-xs">Payload completo</Label>
              <pre
                data-testid="audit-details-payload"
                className="mt-1 max-h-64 overflow-auto rounded-md bg-muted p-2 text-xs"
              >{payload}</pre>
            </div>
            <div>
              <Label className="text-xs">Link de auditoria</Label>
              <div className="mt-1 flex items-center gap-2">
                <Input readOnly value={link} data-testid="audit-details-link" />
                <Button size="sm" variant="outline" onClick={() => copy(link, "Link")}><Copy className="h-4 w-4" /></Button>
              </div>
            </div>
          </div>
        )}
        <DialogFooter className="gap-2">
          <Button variant="outline" size="sm" onClick={() => copy(payload, "Payload")} data-testid="audit-details-copy-payload">
            <Copy className="h-4 w-4 mr-2" /> Copiar JSON
          </Button>
          {entry?.target && entry.target !== "all" && (
            <Button asChild variant="outline" size="sm" data-testid="audit-details-open-integration">
              <Link to="/admin/apis"><ExternalLink className="h-4 w-4 mr-2" /> Abrir integração</Link>
            </Button>
          )}
        <Button size="sm" onClick={onClose}>Fechar</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
  );
}

// ------------------------- Backfill history --------------------------------

type BackfillRow = {
  id: string; source: string; status: "success" | "failure" | "partial";
  events_count: number; duration_ms: number;
  window_from: string | null; window_to: string | null;
  error: string | null; actor_email: string | null; created_at: string;
};

function BackfillHistorySection() {
  const [rows, setRows] = useState<BackfillRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [source, setSource] = useState("");
  const [status, setStatus] = useState<"" | BackfillRow["status"]>("");
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => {
    setBusy(true);
    try {
      const r = await listBackfillHistory({
        data: { page, pageSize, source: source || undefined, status: status || undefined },
      });
      setRows(r.rows as BackfillRow[]);
      setTotal(r.total);
    } catch { /* RLS/offline */ }
    finally { setBusy(false); }
  }, [page, pageSize, source, status]);

  useEffect(() => { void reload(); }, [reload]);

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  const exportCsv = async () => {
    const r = await listBackfillHistory({
      data: { page: 1, pageSize: 1000, source: source || undefined, status: status || undefined },
    });
    const header = ["quando", "source", "status", "events", "duration_ms", "window_from", "window_to", "actor", "error"].map(esc).join(",");
    const lines = (r.rows as BackfillRow[]).map((row) => [
      esc(row.created_at), esc(row.source), esc(row.status),
      esc(row.events_count), esc(row.duration_ms),
      esc(row.window_from ?? ""), esc(row.window_to ?? ""),
      esc(row.actor_email ?? ""), esc(row.error ?? ""),
    ].join(","));
    downloadCsv(`nertracker-backfill-history-${Date.now()}.csv`, [header, ...lines].join("\n") + "\n");
    toast.success(`CSV exportado (${r.rows.length}).`);
  };

  return (
    <Card className="mt-6" data-testid="backfill-history-card">
      <div className="flex items-center justify-between p-4 pb-2">
        <div>
          <div className="text-base font-semibold">Histórico de backfills</div>
          <div className="text-xs text-muted-foreground">
            Execuções (sucesso/falha), intervalo, contagem e duração.
          </div>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => void reload()} disabled={busy}>
            <RefreshCw className={`h-4 w-4 mr-2 ${busy ? "animate-spin" : ""}`} /> Atualizar
          </Button>
          <Button variant="outline" size="sm" onClick={() => void exportCsv()} data-testid="backfill-export-csv">
            <FileDown className="h-4 w-4 mr-2" /> CSV
          </Button>
        </div>
      </div>
      <CardContent className="pt-0">
        <div className="grid gap-3 mb-3 md:grid-cols-3">
          <div>
            <Label className="text-xs">Fonte</Label>
            <Input value={source} onChange={(e) => { setPage(1); setSource(e.target.value); }} placeholder="sensitive_audit, api_status…" />
          </div>
          <div>
            <Label className="text-xs">Status</Label>
            <Select value={status || "all"} onValueChange={(v) => { setPage(1); setStatus(v === "all" ? "" : v as BackfillRow["status"]); }}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos</SelectItem>
                <SelectItem value="success">success</SelectItem>
                <SelectItem value="failure">failure</SelectItem>
                <SelectItem value="partial">partial</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label className="text-xs">Por página</Label>
            <Input type="number" min={5} max={100} value={pageSize} onChange={(e) => { setPage(1); setPageSize(Math.max(5, Math.min(100, Number(e.target.value) || 10))); }} />
          </div>
        </div>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Quando</TableHead>
              <TableHead>Fonte</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Eventos</TableHead>
              <TableHead>Duração</TableHead>
              <TableHead>Janela</TableHead>
              <TableHead>Erro</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 ? (
              <TableRow><TableCell colSpan={7} className="text-center py-6 text-sm text-muted-foreground">Sem execuções.</TableCell></TableRow>
            ) : rows.map((r) => (
              <TableRow key={r.id} data-testid="backfill-row">
                <TableCell className="text-xs whitespace-nowrap">{new Date(r.created_at).toLocaleString("pt-BR")}</TableCell>
                <TableCell className="text-xs">{r.source}</TableCell>
                <TableCell>
                  {r.status === "success" ? <Badge className="bg-emerald-600">success</Badge>
                    : r.status === "partial" ? <Badge>partial</Badge>
                    : <Badge variant="destructive">failure</Badge>}
                </TableCell>
                <TableCell className="text-xs">{r.events_count}</TableCell>
                <TableCell className="text-xs">{r.duration_ms}ms</TableCell>
                <TableCell className="text-xs whitespace-nowrap">
                  {r.window_from && r.window_to
                    ? `${new Date(r.window_from).toLocaleDateString("pt-BR")} → ${new Date(r.window_to).toLocaleDateString("pt-BR")}`
                    : "—"}
                </TableCell>
                <TableCell className="text-xs text-red-500 max-w-[240px] truncate" title={r.error ?? ""}>{r.error ?? "—"}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <div className="mt-3 flex items-center justify-end gap-2">
          <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Anterior</Button>
          <span className="text-xs text-muted-foreground">{page} / {totalPages}</span>
          <Button size="sm" variant="outline" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>Próxima</Button>
        </div>
      </CardContent>
    </Card>
  );
}

// ------------------------- app_settings_read painel -----------------------

/**
 * Painel dedicado a eventos `action=app_settings_read`, com filtros por
 * user_id (ator) e intervalo de datas + export CSV do escopo filtrado.
 * Consulta o backend paginado (`loadSensitiveAuditPage` já com filtro de ação),
 * então os dados aqui não dependem do estado `entries` da tabela principal.
 */
function AppSettingsReadPanel() {
  const [rows, setRows] = useState<SensitiveAuditEntry[]>([]);
  const [userQ, setUserQ] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => {
    setBusy(true);
    try {
      const { items } = await loadSensitiveAuditPage({
        limit: 500,
        cursor: null,
        actorEmail: userQ.trim() || undefined,
        action: "app_settings_read",
        from: from || undefined,
        to: to || undefined,
      });
      setRows(items);
    } catch { /* RLS/offline */ }
    finally { setBusy(false); }
  }, [userQ, from, to]);

  useEffect(() => { void reload(); }, [reload]);

  const exportCsv = () => {
    const header = ["timestamp", "actor_id", "actor_email", "target", "details", "route"].map(esc).join(",");
    const lines = rows.map((r) => [
      esc(r.createdAt), esc(r.actorId ?? ""), esc(r.actorEmail ?? ""),
      esc(r.target ?? ""), esc(r.details ?? ""), esc(r.route),
    ].join(","));
    const preamble = [
      `# NerTracker — app_settings_read`,
      `# Gerado em: ${new Date().toISOString()}`,
      `# Filtros: user=${userQ || "*"} · de=${from || "*"} · até=${to || "*"}`,
      `# Total: ${rows.length}`,
    ].map((l) => esc(l)).join("\n");
    downloadCsv(
      `nertracker-app-settings-read-${Date.now()}.csv`,
      [preamble, header, ...lines].join("\n") + "\n",
    );
    toast.success(`CSV exportado (${rows.length}).`);
  };

  return (
    <Card className="mt-6" data-testid="app-settings-read-panel">
      <div className="flex items-center justify-between p-4 pb-2">
        <div>
          <div className="text-base font-semibold">Leituras de app_settings</div>
          <div className="text-xs text-muted-foreground">
            Eventos <code>action=app_settings_read</code>. Filtre por ator (user_id/email) e período.
          </div>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => void reload()} disabled={busy}>
            <RefreshCw className={`h-4 w-4 mr-2 ${busy ? "animate-spin" : ""}`} /> Atualizar
          </Button>
          <Button
            variant="outline" size="sm" onClick={exportCsv}
            data-testid="app-settings-read-export-csv"
            disabled={rows.length === 0}
          >
            <FileDown className="h-4 w-4 mr-2" /> CSV ({rows.length})
          </Button>
        </div>
      </div>
      <CardContent className="pt-0">
        <div className="grid gap-3 mb-3 md:grid-cols-3">
          <div>
            <Label className="text-xs">Ator (email ou user_id)</Label>
            <Input
              value={userQ}
              onChange={(e) => setUserQ(e.target.value)}
              placeholder="usuario@dominio.com"
              data-testid="app-settings-read-user"
            />
          </div>
          <div>
            <Label className="text-xs">De</Label>
            <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} data-testid="app-settings-read-from" />
          </div>
          <div>
            <Label className="text-xs">Até</Label>
            <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} data-testid="app-settings-read-to" />
          </div>
        </div>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Quando</TableHead>
              <TableHead>Ator</TableHead>
              <TableHead>Alvo (chave)</TableHead>
              <TableHead>Detalhes</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 ? (
              <TableRow><TableCell colSpan={4} className="text-center py-6 text-sm text-muted-foreground">Sem leituras registradas.</TableCell></TableRow>
            ) : rows.map((r) => (
              <TableRow key={r.id} data-testid="app-settings-read-row">
                <TableCell className="whitespace-nowrap text-xs">{new Date(r.createdAt).toLocaleString("pt-BR")}</TableCell>
                <TableCell className="text-xs">{r.actorEmail ?? r.actorId ?? "—"}</TableCell>
                <TableCell className="text-xs">{r.target ?? "—"}</TableCell>
                <TableCell className="text-xs">{r.details ?? "—"}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <div className="mt-2 text-xs text-muted-foreground" data-testid="app-settings-read-count">
          Total exibido: {rows.length}
        </div>
      </CardContent>
    </Card>
  );
}

