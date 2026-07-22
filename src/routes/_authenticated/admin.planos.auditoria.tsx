import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { zodValidator, fallback } from "@tanstack/zod-adapter";
import {
  exportManualSyncAudits,
  listManualSyncAudits,
  syncSinglePlanWithStripe,
} from "@/lib/subscription-plans.functions";
import { getLiveThresholds, setLiveThresholds as setLiveThresholdsFn } from "@/lib/audit-live-settings.functions";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { useRequireRole } from "@/lib/require-role";
import { toast } from "sonner";
import {
  ArrowLeft,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  Filter,
  Loader2,
  RefreshCw,
  Search,
  Save,
  Download,
  Trash2,
  Copy,
  Link2,
  PlayCircle,
  FileDown,
  GitCompareArrows,
  Zap,
  Radio,
} from "lucide-react";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";

const searchSchema = z.object({
  env: fallback(z.string(), "all").default("all"),
  slug: fallback(z.string(), "").default(""),
  reasonQuery: fallback(z.string(), "").default(""),
  marketplace: fallback(z.string(), "").default(""),
  adapter: fallback(z.string(), "").default(""),
  from: fallback(z.string(), "").default(""),
  to: fallback(z.string(), "").default(""),
  q: fallback(z.string(), "").default(""),
  sortBy: fallback(z.string(), "created_at").default("created_at"),
  sortDir: fallback(z.string(), "desc").default("desc"),
  page: fallback(z.number().int(), 1).default(1),
  pageSize: fallback(z.number().int(), 25).default(25),
  detail: fallback(z.string(), "").default(""),
  live: fallback(z.number().int(), 1).default(1),
});

export const Route = createFileRoute("/_authenticated/admin/planos/auditoria")({
  validateSearch: zodValidator(searchSchema),
  head: () => ({
    meta: [
      { title: "Auditoria de re-sincronizações manuais · Admin" },
      { name: "description", content: "Trilha de auditoria de re-sincronizações manuais de planos com Stripe." },
      { property: "og:title", content: "Auditoria de planos · Admin" },
      { property: "og:description", content: "Trilha de auditoria de re-sincronizações manuais de planos com Stripe." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: AuditoriaPage,
});

type AuditRow = {
  id: string;
  actor_user_id: string | null;
  action: "plan_manual_single_sync" | "plan_manual_single_sync_blocked" | string;
  target_id: string | null;
  details: Record<string, any> | null;
  created_at: string;
};

type Filters = {
  env: "all" | "sandbox" | "live";
  slug: string;
  reasonQuery: string;
  marketplace: string;
  adapter: string;
  from: string;
  to: string;
  q: string;
};

type SortKey = "created_at" | "action" | "duration_ms" | "reason";
type SortDir = "asc" | "desc";
type ExportFormat = "csv" | "json" | "pdf";

const EMPTY: Filters = { env: "all", slug: "", reasonQuery: "", marketplace: "", adapter: "", from: "", to: "", q: "" };
const PRESETS_KEY = "admin.planos.auditoria.presets.v1";

function normEnv(v: string): Filters["env"] {
  return v === "sandbox" || v === "live" ? v : "all";
}
function normSortKey(v: string): SortKey {
  return (["created_at", "action", "duration_ms", "reason"] as const).includes(v as SortKey)
    ? (v as SortKey)
    : "created_at";
}
function normSortDir(v: string): SortDir {
  return v === "asc" ? "asc" : "desc";
}

function fmt(d: string) {
  try {
    return new Date(d).toLocaleString("pt-BR");
  } catch {
    return d;
  }
}

function loadPresets(): Record<string, Filters> {
  try {
    const raw = localStorage.getItem(PRESETS_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function AuditoriaPage() {
  const { allowed, loading } = useRequireRole("admin");
  const listFn = useServerFn(listManualSyncAudits);
  const exportFn = useServerFn(exportManualSyncAudits);
  const resyncFn = useServerFn(syncSinglePlanWithStripe);
  const navigate = useNavigate();
  const search = Route.useSearch();

  const f: Filters = {
    env: normEnv(search.env),
    slug: search.slug,
    reasonQuery: search.reasonQuery,
    marketplace: search.marketplace,
    adapter: search.adapter,
    from: search.from,
    to: search.to,
    q: search.q,
  };
  const sortBy = normSortKey(search.sortBy);
  const sortDir = normSortDir(search.sortDir);
  const page = Math.max(1, search.page || 1);
  const pageSize = Math.max(10, Math.min(200, search.pageSize || 25));
  const liveEnabled = (search.live ?? 1) === 1;

  const [rows, setRows] = useState<AuditRow[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [presets, setPresets] = useState<Record<string, Filters>>({});
  const [presetName, setPresetName] = useState("");
  const [resyncingId, setResyncingId] = useState<string | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkReason, setBulkReason] = useState("");
  const [bulkRunning, setBulkRunning] = useState(false);
  const [bulkProgress, setBulkProgress] = useState<{ done: number; total: number; ok: number; fail: number }>({ done: 0, total: 0, ok: 0, fail: 0 });
  const [lastRefresh, setLastRefresh] = useState<number>(Date.now());
  const [exporting, setExporting] = useState<ExportFormat | null>(null);
  const [liveTelemetry, setLiveTelemetry] = useState({
    polls: 0,
    lastLatencyMs: 0,
    lastLagMs: 0,
    lastNew: 0,
    duplicatesSuppressed: 0,
    lastCorrelationIds: [] as string[],
    lastRequestId: "" as string,
    avgLatencyMs: 0,
    maxLatencyMs: 0,
    history: [] as Array<{ requestId: string; at: number; latencyMs: number; lagMs: number; newEvents: number; duplicates: number; source?: "poll" | "stream" }>,
    suppressedDuplicates: [] as Array<{ id: string; requestId: string; at: number; source: "poll" | "stream"; correlationId?: string }>,
  });
  const [streamConnected, setStreamConnected] = useState(false);
  const [streamHealth, setStreamHealth] = useState<{
    reconnects: number;
    lastConnectedAt: number | null;
    lastDisconnectAt: number | null;
    lastStatus: string;
  }>({ reconnects: 0, lastConnectedAt: null, lastDisconnectAt: null, lastStatus: "idle" });
  // Filtros e paginação dos duplicados suprimidos
  const [dupFilters, setDupFilters] = useState<{ q: string; requestId: string; correlationId: string; from: string; to: string }>(
    { q: "", requestId: "", correlationId: "", from: "", to: "" },
  );
  const [dupPage, setDupPage] = useState(1);
  const [dupPageSize, setDupPageSize] = useState<20 | 50 | 100>(20);
  const LIVE_THRESHOLDS_KEY = "neertracker.auditoria.live.thresholds";
  const [liveThresholds, setLiveThresholds] = useState<{ duplicates: number; latencyMs: number }>(() => {
    if (typeof window === "undefined") return { duplicates: 5, latencyMs: 2000 };
    try {
      const raw = window.localStorage.getItem(LIVE_THRESHOLDS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          duplicates: Number.isFinite(parsed?.duplicates) ? Number(parsed.duplicates) : 5,
          latencyMs: Number.isFinite(parsed?.latencyMs) ? Number(parsed.latencyMs) : 2000,
        };
      }
    } catch { /* ignore */ }
    return { duplicates: 5, latencyMs: 2000 };
  });
  const [thresholdsSyncState, setThresholdsSyncState] = useState<"idle" | "loading" | "saving" | "saved" | "error">("idle");
  const getThresholdsFn = useServerFn(getLiveThresholds);
  const setThresholdsFn = useServerFn(setLiveThresholdsFn);
  // Carregar thresholds do servidor ao montar (fallback = localStorage)
  useEffect(() => {
    let cancelled = false;
    (async () => {
      setThresholdsSyncState("loading");
      try {
        const r = (await getThresholdsFn()) as { duplicates: number; latencyMs: number };
        if (!cancelled && r) {
          setLiveThresholds({ duplicates: r.duplicates, latencyMs: r.latencyMs });
          setThresholdsSyncState("saved");
        }
      } catch {
        if (!cancelled) setThresholdsSyncState("error");
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Persistência: localStorage (cache) + servidor (debounce 500ms)
  useEffect(() => {
    try { window.localStorage.setItem(LIVE_THRESHOLDS_KEY, JSON.stringify(liveThresholds)); } catch { /* ignore */ }
    const t = setTimeout(async () => {
      setThresholdsSyncState("saving");
      try {
        await setThresholdsFn({ data: { duplicates: liveThresholds.duplicates, latencyMs: liveThresholds.latencyMs } });
        setThresholdsSyncState("saved");
      } catch {
        setThresholdsSyncState("error");
      }
    }, 500);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveThresholds.duplicates, liveThresholds.latencyMs]);
  const duplicatesAlert = liveTelemetry.duplicatesSuppressed >= liveThresholds.duplicates && liveThresholds.duplicates > 0;
  const latencyAlert = liveTelemetry.lastLatencyMs >= liveThresholds.latencyMs && liveThresholds.latencyMs > 0;

  function exportLiveTelemetryCsv() {
    const header = ["hora_iso", "request_id", "latency_ms", "lag_ms", "novos", "duplicados", "origem"];
    const lines = [header.join(",")];
    for (const h of liveTelemetry.history) {
      lines.push([
        new Date(h.at).toISOString(),
        h.requestId,
        String(h.latencyMs),
        String(h.lagMs),
        String(h.newEvents),
        String(h.duplicates),
        h.source ?? "poll",
      ].map((v) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)).join(","));
    }
    const meta = [
      `# exported_at,${new Date().toISOString()}`,
      `# polls,${liveTelemetry.polls}`,
      `# duplicados_suprimidos_total,${liveTelemetry.duplicatesSuppressed}`,
      `# latencia_media_ms,${liveTelemetry.avgLatencyMs}`,
      `# latencia_pico_ms,${liveTelemetry.maxLatencyMs}`,
      `# threshold_duplicados,${liveThresholds.duplicates}`,
      `# threshold_latencia_ms,${liveThresholds.latencyMs}`,
      `# stream_connected,${streamConnected}`,
      "",
    ].join("\n");
    downloadText(
      `auditoria-live-dedup-${new Date().toISOString().replace(/[:.]/g, "-")}.csv`,
      meta + lines.join("\n"),
      "text/csv;charset=utf-8",
    );
  }

  function exportLiveTelemetryJson() {
    const payload = {
      exported_at: new Date().toISOString(),
      stream_connected: streamConnected,
      thresholds: liveThresholds,
      metrics: {
        polls: liveTelemetry.polls,
        duplicates_suppressed_total: liveTelemetry.duplicatesSuppressed,
        latency_avg_ms: liveTelemetry.avgLatencyMs,
        latency_max_ms: liveTelemetry.maxLatencyMs,
        last_latency_ms: liveTelemetry.lastLatencyMs,
        last_lag_ms: liveTelemetry.lastLagMs,
        last_new_events: liveTelemetry.lastNew,
        last_request_id: liveTelemetry.lastRequestId,
        last_correlation_ids: liveTelemetry.lastCorrelationIds,
      },
      history: liveTelemetry.history.map((h) => ({
        request_id: h.requestId,
        at: new Date(h.at).toISOString(),
        latency_ms: h.latencyMs,
        lag_ms: h.lagMs,
        new_events: h.newEvents,
        duplicates: h.duplicates,
        source: h.source ?? "poll",
      })),
      suppressed_duplicates: liveTelemetry.suppressedDuplicates.map((d) => ({
        event_id: d.id,
        request_id: d.requestId,
        at: new Date(d.at).toISOString(),
        source: d.source,
        correlation_id: d.correlationId ?? null,
      })),
    };
    downloadText(
      `auditoria-live-dedup-${new Date().toISOString().replace(/[:.]/g, "-")}.json`,
      JSON.stringify(payload, null, 2),
      "application/json",
    );
  }

  // Duplicados suprimidos — filtro + paginação
  const filteredSuppressedDuplicates = useMemo(() => {
    const q = dupFilters.q.trim().toLowerCase();
    const rid = dupFilters.requestId.trim().toLowerCase();
    const cid = dupFilters.correlationId.trim().toLowerCase();
    const fromTs = dupFilters.from ? new Date(dupFilters.from).getTime() : null;
    const toTs = dupFilters.to ? new Date(dupFilters.to).getTime() : null;
    return liveTelemetry.suppressedDuplicates.filter((d) => {
      if (fromTs !== null && d.at < fromTs) return false;
      if (toTs !== null && d.at > toTs) return false;
      if (rid && !d.requestId.toLowerCase().includes(rid)) return false;
      if (cid && !(d.correlationId ?? "").toLowerCase().includes(cid)) return false;
      if (q) {
        const hay = `${d.id} ${d.requestId} ${d.correlationId ?? ""} ${d.source}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [liveTelemetry.suppressedDuplicates, dupFilters]);

  const dupTotalPages = Math.max(1, Math.ceil(filteredSuppressedDuplicates.length / dupPageSize));
  const dupCurrentPage = Math.min(dupPage, dupTotalPages);
  const dupPageRows = useMemo(
    () => filteredSuppressedDuplicates.slice((dupCurrentPage - 1) * dupPageSize, dupCurrentPage * dupPageSize),
    [filteredSuppressedDuplicates, dupCurrentPage, dupPageSize],
  );
  // Se filtros mudarem, volta para a página 1
  useEffect(() => { setDupPage(1); }, [dupFilters.q, dupFilters.requestId, dupFilters.correlationId, dupFilters.from, dupFilters.to, dupPageSize]);

  function exportSuppressedDupesCsv() {
    const header = ["hora_iso", "event_id", "request_id", "correlation_id", "origem"];
    const lines = [header.join(",")];
    for (const d of filteredSuppressedDuplicates) {
      const cells = [
        new Date(d.at).toISOString(),
        d.id,
        d.requestId,
        d.correlationId ?? "",
        d.source,
      ].map((v) => {
        const s = String(v ?? "");
        // Neutraliza fórmulas (CWE-1236) e escapa RFC 4180
        const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
        return /[",\n;]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
      });
      lines.push(cells.join(","));
    }
    downloadText(
      `auditoria-duplicados-suprimidos-${new Date().toISOString().replace(/[:.]/g, "-")}.csv`,
      "\ufeff" + lines.join("\n") + "\n",
      "text/csv;charset=utf-8;",
    );
  }

  function exportSuppressedDupesJson() {
    const payload = {
      exported_at: new Date().toISOString(),
      filters: dupFilters,
      total: filteredSuppressedDuplicates.length,
      entries: filteredSuppressedDuplicates.map((d) => ({
        event_id: d.id,
        request_id: d.requestId,
        correlation_id: d.correlationId ?? null,
        at: new Date(d.at).toISOString(),
        source: d.source,
      })),
    };
    downloadText(
      `auditoria-duplicados-suprimidos-${new Date().toISOString().replace(/[:.]/g, "-")}.json`,
      JSON.stringify(payload, null, 2),
      "application/json",
    );
  }



  // Filtros "draft" (edição livre antes de aplicar → URL)
  const [draft, setDraft] = useState<Filters>(f);
  useEffect(() => {
    setDraft(f);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search.env, search.slug, search.reasonQuery, search.marketplace, search.adapter, search.from, search.to, search.q]);

  useEffect(() => {
    setPresets(loadPresets());
  }, []);

  function updateSearch(next: Partial<z.infer<typeof searchSchema>>) {
    navigate({
      to: "/admin/planos/auditoria",
      search: (prev: any) => ({ ...prev, ...next }) as any,
      replace: false,
    });
  }

  const load = async (filters: Filters = f) => {
    setLoadingList(true);
    try {
      const args: any = { env: filters.env, limit: 500 };
      if (filters.slug.trim()) args.slug = filters.slug.trim();
      if (filters.reasonQuery.trim()) args.reasonQuery = filters.reasonQuery.trim();
      if (filters.from) args.from = new Date(`${filters.from}T00:00:00`).toISOString();
      if (filters.to) args.to = new Date(`${filters.to}T23:59:59.999`).toISOString();
      const r = (await listFn({ data: args })) as { rows: AuditRow[] };
      setRows(r.rows ?? []);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setLoadingList(false);
    }
  };

  useEffect(() => {
    if (allowed) void load(f);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allowed, search.env, search.slug, search.reasonQuery, search.from, search.to]);

  // Polling em tempo real (5s) — pausa quando aba está oculta ou live=0.
  useEffect(() => {
    if (!allowed || !liveEnabled) return;
    const t = setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      if (bulkRunning) return;
      void (async () => {
        try {
          const args: any = { env: f.env, limit: 500 };
          if (f.slug.trim()) args.slug = f.slug.trim();
          if (f.reasonQuery.trim()) args.reasonQuery = f.reasonQuery.trim();
          if (f.from) args.from = new Date(`${f.from}T00:00:00`).toISOString();
          if (f.to) args.to = new Date(`${f.to}T23:59:59.999`).toISOString();
          const started = performance.now();
          const r = (await listFn({ data: args })) as { rows: AuditRow[] };
          const latencyMs = Math.round(performance.now() - started);
          setRows((prev) => {
            const nextRows = r.rows ?? [];
            const seen = new Set<string>();
            const duplicateIds: string[] = [];
            const deduped = nextRows.filter((row) => {
              if (seen.has(row.id)) {
                duplicateIds.push(row.id);
                return false;
              }
              seen.add(row.id);
              return true;
            });
            const prevTop = prev[0]?.id;
            const nextTop = deduped[0]?.id;
            const newestAt = deduped[0]?.created_at ? new Date(deduped[0].created_at).getTime() : Date.now();
            const lagMs = Math.max(0, Date.now() - newestAt);
            const lastCorrelationIds = deduped
              .slice(0, 5)
              .map((row) => String((row.details as any)?.correlation_id ?? ""))
              .filter(Boolean);
            let count = 0;
            if (prevTop && nextTop && prevTop !== nextTop) {
              const delta = deduped.findIndex((row) => row.id === prevTop);
              count = delta === -1 ? deduped.length : delta;
              if (count > 0) toast.info(`${count} novo(s) evento(s) recebido(s)`);
            }
            const requestId = (typeof crypto !== "undefined" && "randomUUID" in crypto)
              ? crypto.randomUUID()
              : `poll-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
            setLiveTelemetry((cur) => {
              const nextPolls = cur.polls + 1;
              const avgLatencyMs = Math.round((cur.avgLatencyMs * cur.polls + latencyMs) / nextPolls);
              const maxLatencyMs = Math.max(cur.maxLatencyMs, latencyMs);
              const history = [
                { requestId, at: Date.now(), latencyMs, lagMs, newEvents: count, duplicates: duplicateIds.length, source: "poll" as const },
                ...cur.history,
              ].slice(0, 20);
              const now = Date.now();
              const newSuppressed = duplicateIds.map((id) => {
                const row = nextRows.find((r) => r.id === id);
                return {
                  id,
                  requestId,
                  at: now,
                  source: "poll" as const,
                  correlationId: row ? String((row.details as any)?.correlation_id ?? "") || undefined : undefined,
                };
              });
              const suppressedDuplicates = [...newSuppressed, ...cur.suppressedDuplicates].slice(0, 100);
              return {
                polls: nextPolls,
                lastLatencyMs: latencyMs,
                lastLagMs: lagMs,
                lastNew: count,
                duplicatesSuppressed: cur.duplicatesSuppressed + duplicateIds.length,
                lastCorrelationIds,
                lastRequestId: requestId,
                avgLatencyMs,
                maxLatencyMs,
                history,
                suppressedDuplicates,
              };
            });
            const payload = {
              source: "admin.planos.auditoria.live",
              request_id: requestId,
              latency_ms: latencyMs,
              lag_ms: lagMs,
              fetched: nextRows.length,
              rendered: deduped.length,
              new_events: count,
              duplicate_ids: duplicateIds,
              correlation_ids: lastCorrelationIds,
            };
            if (duplicateIds.length > 0) console.warn("[audit-live-dedup] duplicate events suppressed", payload);
            else console.info("[audit-live-dedup] poll", payload);
            return deduped;
          });
          setLastRefresh(Date.now());
        } catch {
          /* silencioso — polling não deve poluir UI */
        }
      })();
    }, streamConnected ? 30000 : 5000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allowed, liveEnabled, bulkRunning, streamConnected, search.env, search.slug, search.reasonQuery, search.from, search.to]);

  // Streaming via Supabase Realtime — INSERT em admin_sensitive_audit.
  // Fallback: se a subscrição falhar, o polling continua em 5s (acima).
  useEffect(() => {
    if (!allowed || !liveEnabled) return;
    const channel = supabase
      .channel("admin-audit-live")
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "admin_sensitive_audit" },
        (payload) => {
          const row = payload.new as AuditRow;
          if (!row || !["plan_manual_single_sync", "plan_manual_single_sync_blocked"].includes(row.action)) return;
          const requestId = (typeof crypto !== "undefined" && "randomUUID" in crypto)
            ? crypto.randomUUID()
            : `stream-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
          const receivedAt = Date.now();
          const createdAt = row.created_at ? new Date(row.created_at).getTime() : receivedAt;
          const lagMs = Math.max(0, receivedAt - createdAt);
          setRows((prev) => {
            if (prev.some((r) => r.id === row.id)) {
              // Duplicado (já veio via poll ou stream)
              setLiveTelemetry((cur) => ({
                ...cur,
                duplicatesSuppressed: cur.duplicatesSuppressed + 1,
                suppressedDuplicates: [
                  {
                    id: row.id,
                    requestId,
                    at: receivedAt,
                    source: "stream" as const,
                    correlationId: String((row.details as any)?.correlation_id ?? "") || undefined,
                  },
                  ...cur.suppressedDuplicates,
                ].slice(0, 100),
              }));
              console.warn("[audit-live-dedup] duplicate stream event suppressed", { id: row.id, requestId });
              return prev;
            }
            setLiveTelemetry((cur) => {
              const history = [
                { requestId, at: receivedAt, latencyMs: 0, lagMs, newEvents: 1, duplicates: 0, source: "stream" as const },
                ...cur.history,
              ].slice(0, 20);
              return {
                ...cur,
                lastLagMs: lagMs,
                lastNew: 1,
                lastRequestId: requestId,
                history,
              };
            });
            console.info("[audit-live-stream] new event", { id: row.id, requestId, lagMs });
            toast.info("Novo evento recebido (stream)");
            setLastRefresh(receivedAt);
            return [row, ...prev];
          });
        },
      )
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          setStreamConnected((was) => {
            setStreamHealth((h) => ({
              reconnects: was ? h.reconnects : (h.lastConnectedAt ? h.reconnects + 1 : h.reconnects),
              lastConnectedAt: Date.now(),
              lastDisconnectAt: h.lastDisconnectAt,
              lastStatus: status,
            }));
            return true;
          });
          console.info("[audit-live-stream] connected");
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          setStreamConnected(false);
          setStreamHealth((h) => ({ ...h, lastDisconnectAt: Date.now(), lastStatus: status }));
          console.warn("[audit-live-stream] disconnected", status);
        }
      });
    return () => {
      setStreamConnected(false);
      supabase.removeChannel(channel);
    };
  }, [allowed, liveEnabled]);


  // Filtro client-side (busca livre + marketplace/adapter)
  const filteredAll = useMemo(() => {
    const q = f.q.trim().toLowerCase();
    const mk = f.marketplace.trim().toLowerCase();
    const ad = f.adapter.trim().toLowerCase();
    return rows.filter((r) => {
      const d = (r.details ?? {}) as any;
      if (mk) {
        const v = String(d.marketplace ?? d.marketplace_slug ?? "").toLowerCase();
        if (!v.includes(mk)) return false;
      }
      if (ad) {
        const v = String(d.adapter ?? d.adapter_name ?? "").toLowerCase();
        if (!v.includes(ad)) return false;
      }
      if (!q) return true;
      const hay = [
        r.actor_user_id ?? "",
        r.id,
        r.target_id ?? "",
        d.actor_email ?? "",
        d.slug ?? "",
        d.reason ?? "",
        d.correlation_id ?? "",
        d.marketplace ?? "",
        d.adapter ?? "",
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [rows, f.q, f.marketplace, f.adapter]);

  // Ordenação
  const sorted = useMemo(() => {
    const copy = [...filteredAll];
    const dir = sortDir === "asc" ? 1 : -1;
    copy.sort((a, b) => {
      const da = (a.details ?? {}) as any;
      const db = (b.details ?? {}) as any;
      let va: any;
      let vb: any;
      if (sortBy === "created_at") {
        va = new Date(a.created_at).getTime();
        vb = new Date(b.created_at).getTime();
      } else if (sortBy === "action") {
        va = a.action;
        vb = b.action;
      } else if (sortBy === "duration_ms") {
        va = Number(da.duration_ms ?? 0);
        vb = Number(db.duration_ms ?? 0);
      } else {
        va = String(da.reason ?? "").toLowerCase();
        vb = String(db.reason ?? "").toLowerCase();
      }
      if (va < vb) return -1 * dir;
      if (va > vb) return 1 * dir;
      return 0;
    });
    return copy;
  }, [filteredAll, sortBy, sortDir]);

  const totalPages = Math.max(1, Math.ceil(sorted.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const pageRows = useMemo(
    () => sorted.slice((currentPage - 1) * pageSize, currentPage * pageSize),
    [sorted, currentPage, pageSize],
  );

  const detailRow = useMemo(
    () => (search.detail ? rows.find((r) => r.id === search.detail) ?? null : null),
    [rows, search.detail],
  );

  const metrics = useMemo(() => {
    const total = filteredAll.length;
    const blocked = filteredAll.filter((r) => r.action === "plan_manual_single_sync_blocked").length;
    const ok = total - blocked;
    const successRate = total ? (ok / total) * 100 : 0;
    const durations = filteredAll
      .map((r) => Number((r.details as any)?.duration_ms))
      .filter((n) => Number.isFinite(n) && n > 0);
    const avgDuration = durations.length
      ? durations.reduce((a, b) => a + b, 0) / durations.length
      : 0;
    const countBy = (key: string) => {
      const m = new Map<string, number>();
      for (const r of filteredAll) {
        const v = String((r.details as any)?.[key] ?? "").trim();
        if (!v) continue;
        m.set(v, (m.get(v) ?? 0) + 1);
      }
      return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
    };
    return {
      total,
      blocked,
      ok,
      successRate,
      avgDuration,
      topReasons: countBy("reason"),
      topPlans: countBy("slug"),
    };
  }, [filteredAll]);

  const timeline = useMemo(() => {
    if (filteredAll.length === 0) return { buckets: [] as { label: string; ok: number; blocked: number; ts: number }[], max: 0 };
    const times = filteredAll.map((r) => new Date(r.created_at).getTime()).sort((a, b) => a - b);
    const span = times[times.length - 1] - times[0];
    const useDay = span > 1000 * 60 * 60 * 24 * 2;
    const bucketMs = useDay ? 1000 * 60 * 60 * 24 : 1000 * 60 * 60;
    const map = new Map<number, { ok: number; blocked: number }>();
    for (const r of filteredAll) {
      const t = new Date(r.created_at).getTime();
      const key = Math.floor(t / bucketMs) * bucketMs;
      const cur = map.get(key) ?? { ok: 0, blocked: 0 };
      if (r.action === "plan_manual_single_sync_blocked") cur.blocked += 1;
      else cur.ok += 1;
      map.set(key, cur);
    }
    const buckets = [...map.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([ts, v]) => ({
        ts,
        ok: v.ok,
        blocked: v.blocked,
        label: useDay
          ? new Date(ts).toLocaleDateString("pt-BR")
          : new Date(ts).toLocaleString("pt-BR", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" }),
      }));
    const max = Math.max(1, ...buckets.map((b) => b.ok + b.blocked));
    return { buckets, max };
  }, [filteredAll]);

  function applyDraft() {
    updateSearch({
      env: draft.env,
      slug: draft.slug,
      reasonQuery: draft.reasonQuery,
      marketplace: draft.marketplace,
      adapter: draft.adapter,
      from: draft.from,
      to: draft.to,
      q: draft.q,
      page: 1,
    });
  }

  function clearAll() {
    setDraft(EMPTY);
    updateSearch({
      env: "all",
      slug: "",
      reasonQuery: "",
      marketplace: "",
      adapter: "",
      from: "",
      to: "",
      q: "",
      page: 1,
    });
  }

  function toggleSort(key: SortKey) {
    if (sortBy === key) {
      updateSearch({ sortDir: sortDir === "asc" ? "desc" : "asc" });
    } else {
      updateSearch({ sortBy: key, sortDir: "desc" });
    }
  }

  const savePreset = () => {
    const name = presetName.trim();
    if (!name) {
      toast.error("Informe um nome para o preset.");
      return;
    }
    const next = { ...presets, [name]: { ...draft } };
    localStorage.setItem(PRESETS_KEY, JSON.stringify(next));
    setPresets(next);
    setPresetName("");
    toast.success(`Preset "${name}" salvo.`);
  };

  const applyPreset = (name: string) => {
    const p = presets[name];
    if (!p) return;
    setDraft(p);
    updateSearch({ ...p, page: 1 });
  };

  const removePreset = (name: string) => {
    const next = { ...presets };
    delete next[name];
    localStorage.setItem(PRESETS_KEY, JSON.stringify(next));
    setPresets(next);
  };

  const stamp = new Date().toISOString().replace(/[:.]/g, "-");

  async function getServerExport(format: ExportFormat) {
    if (pageRows.length === 0) {
      toast.error("Nada para exportar com os filtros atuais.");
      return null;
    }
    setExporting(format);
    try {
      return await exportFn({
        data: {
          filters: f,
          sort: { by: sortBy, dir: sortDir },
          page: currentPage,
          pageSize,
          columns: [
            "created_at",
            "action",
            "actor_user_id",
            "actor_email",
            "slug",
            "env",
            "marketplace",
            "adapter",
            "reason",
            "correlation_id",
            "duration_ms",
            "id",
          ],
        },
      }) as any;
    } catch (e) {
      toast.error((e as Error).message);
      return null;
    } finally {
      setExporting(null);
    }
  }

  function downloadText(filename: string, text: string, type: string) {
    const blob = new Blob([text], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const exportCsv = async () => {
    const payload = await getServerExport("csv");
    if (!payload) return;
    downloadText(`auditoria-planos-${stamp}.csv`, payload.csv, "text/csv;charset=utf-8");
  };

  const exportJson = async () => {
    const serverPayload = await getServerExport("json");
    if (!serverPayload) return;
    const jsonPayload = {
      exported_at: serverPayload.exported_at,
      contract: serverPayload.contract,
      metrics: serverPayload.metrics,
      rows: serverPayload.rows,
      checksum: serverPayload.checksum,
    };
    downloadText(`auditoria-planos-${stamp}.json`, JSON.stringify(jsonPayload, null, 2), "application/json");
  };

  async function shareLink() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      toast.success("Link com filtros copiado para a área de transferência.");
    } catch {
      toast.error("Não foi possível copiar. Copie manualmente da barra do navegador.");
    }
  }

  async function reexecute(row: AuditRow) {
    const d = (row.details ?? {}) as any;
    const slug = d.slug ?? row.target_id ?? "";
    const env = (d.env === "live" ? "live" : "sandbox") as "sandbox" | "live";
    if (!slug) {
      toast.error("Registro sem slug — não é possível reexecutar.");
      return;
    }
    const reason =
      window.prompt(
        `Reexecutar re-sincronização de "${slug}" (${env}).\nInforme o motivo:`,
        d.reason ? `retry: ${d.reason}` : "retry via auditoria",
      );
    if (reason === null) return;
    setResyncingId(row.id);
    try {
      await resyncFn({ data: { slug, env, reason: reason.trim() || "retry via auditoria" } });
      toast.success(`Re-sincronização de "${slug}" enviada.`);
      await load(f);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setResyncingId(null);
    }
  }

  // Falhas visíveis (aplicando filtros atuais) que podem ser reexecutadas.
  const failedRows = useMemo(() => {
    return sorted.filter((r) => {
      const d = (r.details ?? {}) as any;
      const isBlocked = r.action === "plan_manual_single_sync_blocked";
      const isError = d.status === "error" || Boolean(d.error) || Boolean(d.error_stack);
      const slug = d.slug ?? r.target_id;
      return (isBlocked || isError) && Boolean(slug);
    });
  }, [sorted]);

  async function bulkRetry() {
    const reason = bulkReason.trim();
    if (!reason || reason.length < 5) {
      toast.error("Motivo obrigatório (mín. 5 caracteres).");
      return;
    }
    if (failedRows.length === 0) {
      toast.error("Nenhuma falha visível para reexecutar.");
      return;
    }
    setBulkRunning(true);
    setBulkProgress({ done: 0, total: failedRows.length, ok: 0, fail: 0 });
    let ok = 0;
    let fail = 0;
    for (let i = 0; i < failedRows.length; i++) {
      const row = failedRows[i];
      const d = (row.details ?? {}) as any;
      const slug = d.slug ?? row.target_id ?? "";
      const env = (d.env === "live" ? "live" : "sandbox") as "sandbox" | "live";
      try {
        await resyncFn({ data: { slug, env, reason: `bulk-retry: ${reason}` } });
        ok += 1;
      } catch {
        fail += 1;
      }
      setBulkProgress({ done: i + 1, total: failedRows.length, ok, fail });
      // pequena pausa para respeitar rate-limits do backend
      await new Promise((r) => setTimeout(r, 400));
    }
    toast.success(`Re-execução em lote concluída · ${ok} ok · ${fail} falha(s)`);
    setBulkRunning(false);
    setBulkOpen(false);
    setBulkReason("");
    await load(f);
  }

  async function exportPdf() {
    const payload = await getServerExport("pdf");
    if (!payload) return;
    const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
    const pageW = doc.internal.pageSize.getWidth();
    doc.setFontSize(14);
    doc.text("Auditoria — re-sincronizações manuais de planos", 40, 40);
    doc.setFontSize(9);
    doc.setTextColor(120);
    doc.text(`Gerado em ${new Date().toLocaleString("pt-BR")}`, 40, 56);

    const filtersLine = [
      `env=${f.env}`,
      f.slug && `slug=${f.slug}`,
      f.marketplace && `marketplace=${f.marketplace}`,
      f.adapter && `adapter=${f.adapter}`,
      f.reasonQuery && `motivo~${f.reasonQuery}`,
      f.from && `de=${f.from}`,
      f.to && `até=${f.to}`,
      f.q && `busca="${f.q}"`,
    ]
      .filter(Boolean)
      .join(" · ");
    doc.text(`Filtros: ${filtersLine || "—"}`, 40, 70);

    // Métricas agregadas
    doc.setTextColor(0);
    doc.setFontSize(11);
    doc.text("Métricas agregadas", 40, 96);
    doc.setFontSize(9);
    const cards: [string, string][] = [
      ["Total (filtrado)", String(payload.metrics.total)],
      ["Executadas (ok)", String(payload.metrics.ok)],
      ["Bloqueadas", String(payload.metrics.blocked)],
      ["Taxa de sucesso", `${payload.metrics.successRate.toFixed(1)}%`],
      ["Duração média", payload.metrics.avgDuration ? `${Math.round(payload.metrics.avgDuration)} ms` : "—"],
    ];
    let cx = 40;
    for (const [k, v] of cards) {
      doc.setDrawColor(200);
      doc.rect(cx, 106, 140, 40);
      doc.setTextColor(120);
      doc.text(k, cx + 8, 120);
      doc.setTextColor(0);
      doc.setFontSize(12);
      doc.text(v, cx + 8, 138);
      doc.setFontSize(9);
      cx += 148;
    }

    // Top motivos / planos
    let topY = 160;
    doc.setFontSize(11);
    doc.text("Top motivos", 40, topY);
    doc.text("Top planos", pageW / 2 + 20, topY);
    doc.setFontSize(9);
    topY += 14;
    let errY = topY + 20;
    doc.setFontSize(11);
    const errorRows = payload.rows.filter((r: AuditRow) => {
      const d = (r.details ?? {}) as any;
      return r.action === "plan_manual_single_sync_blocked" || d.status === "error" || d.error;
    });
    doc.text(`Destaques de erros (${errorRows.length})`, 40, errY);
    doc.setFontSize(8);
    errY += 12;
    errorRows.slice(0, 8).forEach((r: AuditRow) => {
      const d = (r.details ?? {}) as any;
      const line = `${fmt(r.created_at)} · ${d.slug ?? r.target_id ?? "—"} · ${d.env ?? "—"} · ${String(d.error ?? d.block_reason ?? r.action).slice(0, 120)}`;
      const wrapped = doc.splitTextToSize(line, pageW - 80);
      doc.text(wrapped, 40, errY);
      errY += wrapped.length * 10 + 2;
    });

    // Tabela
    autoTable(doc, {
      startY: errY + 10,
      styles: { fontSize: 7, cellPadding: 3 },
      headStyles: { fillColor: [40, 40, 40] },
      head: [[
        "Quando", "Ação", "Plano", "Env", "Marketplace", "Adapter",
        "Ator", "Motivo", "Duração", "Correlation",
      ]],
      body: payload.rows.map((r: AuditRow) => {
        const d = (r.details ?? {}) as any;
        return [
          fmt(r.created_at),
          r.action === "plan_manual_single_sync_blocked" ? "bloqueado" : (d.status === "error" ? "erro" : "executado"),
          d.slug ?? r.target_id ?? "—",
          d.env ?? "—",
          d.marketplace ?? d.marketplace_slug ?? "—",
          d.adapter ?? d.adapter_name ?? "—",
          d.actor_email ?? (r.actor_user_id ?? "").slice(0, 8),
          String(d.reason ?? "").slice(0, 60),
          d.duration_ms ? `${Math.round(Number(d.duration_ms))} ms` : "—",
          d.correlation_id ? String(d.correlation_id).slice(0, 10) : "—",
        ];
      }),
      didDrawPage: () => {
        const p = doc.internal.pages.length - 1;
        doc.setFontSize(8);
        doc.setTextColor(150);
        doc.text(`Página ${p}`, pageW - 60, doc.internal.pageSize.getHeight() - 20);
        doc.setTextColor(0);
      },
    });

    doc.save(`auditoria-planos-${stamp}.pdf`);
  }

  if (loading || !allowed) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      </div>
    );
  }

  const SortIcon = ({ k }: { k: SortKey }) =>
    sortBy !== k ? (
      <ArrowUpDown className="ml-1 inline h-3 w-3 opacity-50" />
    ) : sortDir === "asc" ? (
      <ArrowUp className="ml-1 inline h-3 w-3" />
    ) : (
      <ArrowDown className="ml-1 inline h-3 w-3" />
    );

  return (
    <div className="mx-auto max-w-6xl p-4 md:p-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Button size="sm" variant="ghost" asChild>
            <Link to="/admin/planos">
              <ArrowLeft className="mr-1.5 h-4 w-4" /> Voltar aos planos
            </Link>
          </Button>
          <h1 className="text-xl font-semibold">Auditoria · re-sincronizações manuais</h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant={liveEnabled ? "default" : "outline"}
            onClick={() => updateSearch({ live: liveEnabled ? 0 : 1 })}
            title={liveEnabled ? "Atualizando a cada 5s — clique para pausar" : "Pausado — clique para retomar"}
            data-testid="auditoria-live-toggle"
          >
            <Radio className={`mr-1.5 h-3.5 w-3.5 ${liveEnabled ? "animate-pulse" : ""}`} />
            {liveEnabled ? "Ao vivo" : "Pausado"}
          </Button>
          <Button
            size="sm"
            variant="destructive"
            onClick={() => setBulkOpen(true)}
            disabled={loadingList || failedRows.length === 0}
            title={failedRows.length === 0 ? "Nenhuma falha visível" : `Reexecutar ${failedRows.length} falha(s)`}
            data-testid="auditoria-bulk-retry-open"
          >
            <Zap className="mr-1.5 h-3.5 w-3.5" /> Reexecutar falhas ({failedRows.length})
          </Button>
          <Button size="sm" variant="outline" onClick={shareLink}>
            <Link2 className="mr-1.5 h-3.5 w-3.5" /> Copiar link
          </Button>
          <Button size="sm" variant="outline" onClick={exportCsv} disabled={loadingList || exporting === "csv"} data-testid="auditoria-export-csv">
            <Download className="mr-1.5 h-3.5 w-3.5" /> CSV
          </Button>
          <Button size="sm" variant="outline" onClick={exportJson} disabled={loadingList || exporting === "json"} data-testid="auditoria-export-json">
            <Download className="mr-1.5 h-3.5 w-3.5" /> JSON
          </Button>
          <Button size="sm" variant="outline" onClick={exportPdf} disabled={loadingList || exporting === "pdf"} data-testid="auditoria-export-pdf">
            <FileDown className="mr-1.5 h-3.5 w-3.5" /> PDF
          </Button>
          <Button size="sm" variant="outline" onClick={() => load(f)} disabled={loadingList}>
            <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${loadingList ? "animate-spin" : ""}`} /> Atualizar
          </Button>
        </div>
      </div>
      {liveEnabled && (
        <Card className="mb-4" data-testid="auditoria-live-telemetry">
          <CardHeader className="pb-2 flex flex-row items-center justify-between space-y-0">
            <div className="flex items-center gap-2">
              <CardTitle className="text-sm">Painel Ao vivo · deduplicação e latência</CardTitle>
              <Badge variant={streamConnected ? "default" : "outline"} className="text-[10px]" data-testid="live-stream-status">
                <Radio className={`mr-1 h-3 w-3 ${streamConnected ? "text-emerald-500 animate-pulse" : "text-muted-foreground"}`} />
                {streamConnected ? "streaming" : "polling"}
              </Badge>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-[11px] text-muted-foreground">
                última sync {new Date(lastRefresh).toLocaleTimeString("pt-BR")}
              </span>
              <Button
                size="sm"
                variant="outline"
                onClick={exportLiveTelemetryCsv}
                disabled={liveTelemetry.history.length === 0 && liveTelemetry.suppressedDuplicates.length === 0}
                data-testid="live-export-csv"
              >
                <Download className="mr-1.5 h-3.5 w-3.5" /> CSV
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={exportLiveTelemetryJson}
                disabled={liveTelemetry.history.length === 0 && liveTelemetry.suppressedDuplicates.length === 0}
                data-testid="live-export-json"
              >
                <FileDown className="mr-1.5 h-3.5 w-3.5" /> JSON
              </Button>
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            {(duplicatesAlert || latencyAlert) && (
              <div
                className="rounded-md border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300"
                data-testid="live-alert-banner"
                role="alert"
              >
                <div className="font-semibold">Limite ultrapassado no modo Ao vivo</div>
                <ul className="mt-1 list-disc pl-4">
                  {duplicatesAlert && (
                    <li data-testid="live-alert-duplicates">
                      duplicados suprimidos {liveTelemetry.duplicatesSuppressed} ≥ limite {liveThresholds.duplicates}
                    </li>
                  )}
                  {latencyAlert && (
                    <li data-testid="live-alert-latency">
                      latência da última chamada {liveTelemetry.lastLatencyMs}ms ≥ limite {liveThresholds.latencyMs}ms
                    </li>
                  )}
                </ul>
              </div>
            )}
            <div className="flex flex-wrap items-end gap-3 rounded-md border bg-muted/20 px-3 py-2">
              <div className="space-y-1">
                <Label htmlFor="live-thr-dup" className="text-[10px] uppercase text-muted-foreground">Limite duplicados</Label>
                <Input
                  id="live-thr-dup"
                  type="number"
                  min={0}
                  className="h-8 w-24"
                  value={liveThresholds.duplicates}
                  onChange={(e) => setLiveThresholds((s) => ({ ...s, duplicates: Math.max(0, Number(e.target.value) || 0) }))}
                  data-testid="live-threshold-duplicates"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="live-thr-lat" className="text-[10px] uppercase text-muted-foreground">Limite latência (ms)</Label>
                <Input
                  id="live-thr-lat"
                  type="number"
                  min={0}
                  step={100}
                  className="h-8 w-28"
                  value={liveThresholds.latencyMs}
                  onChange={(e) => setLiveThresholds((s) => ({ ...s, latencyMs: Math.max(0, Number(e.target.value) || 0) }))}
                  data-testid="live-threshold-latency"
                />
              </div>
              <span className="text-[10px] text-muted-foreground" data-testid="live-thresholds-sync-state">
                salvos no servidor{thresholdsSyncState === "saving" ? " · salvando…" : thresholdsSyncState === "saved" ? " · sincronizado" : thresholdsSyncState === "error" ? " · falha (cache local)" : thresholdsSyncState === "loading" ? " · carregando…" : ""} · 0 desativa o alerta
              </span>
              <div className="flex items-center gap-2">
                <span className="text-[10px] text-muted-foreground">Origem:</span>
                <span className="text-[10px] font-medium">{streamConnected ? "Realtime (fallback poll 30s)" : "Poll 5s"}</span>
              </div>
            </div>
            {/* Saúde do streaming */}
            <div className="rounded-md border bg-muted/30 p-2" data-testid="stream-health-panel">
              <div className="mb-1 flex items-center justify-between">
                <div className="text-[11px] font-semibold">Saúde do streaming</div>
                <Badge
                  variant={streamConnected ? "default" : "outline"}
                  className={`text-[10px] ${streamConnected ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" : ""}`}
                  data-testid="stream-health-status"
                >
                  {streamConnected ? "conectado" : "desconectado"}
                </Badge>
              </div>
              <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
                <div>
                  <div className="text-[10px] uppercase text-muted-foreground">Status</div>
                  <div className="text-[11px] font-medium" data-testid="stream-health-last-status">{streamHealth.lastStatus}</div>
                </div>
                <div>
                  <div className="text-[10px] uppercase text-muted-foreground">Reconexões</div>
                  <div className="text-[11px] font-semibold" data-testid="stream-health-reconnects">{streamHealth.reconnects}</div>
                </div>
                <div>
                  <div className="text-[10px] uppercase text-muted-foreground">Atraso atual (lag)</div>
                  <div className="text-[11px] font-semibold">{liveTelemetry.lastLagMs}ms</div>
                </div>
                <div>
                  <div className="text-[10px] uppercase text-muted-foreground">
                    {streamConnected ? "Conectado desde" : "Desconectado desde"}
                  </div>
                  <div className="text-[11px] font-medium">
                    {streamConnected
                      ? (streamHealth.lastConnectedAt ? new Date(streamHealth.lastConnectedAt).toLocaleTimeString("pt-BR") : "—")
                      : (streamHealth.lastDisconnectAt ? new Date(streamHealth.lastDisconnectAt).toLocaleTimeString("pt-BR") : "—")}
                  </div>
                </div>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-6">
              <div>
                <div className="text-[10px] uppercase text-muted-foreground">Polls</div>
                <div className="text-lg font-semibold" data-testid="live-polls">{liveTelemetry.polls}</div>
              </div>
              <div>
                <div className="text-[10px] uppercase text-muted-foreground">Latência (última)</div>
                <div className={`text-lg font-semibold ${latencyAlert ? "text-amber-600" : ""}`} data-testid="live-latency">{liveTelemetry.lastLatencyMs}ms</div>
                <div className="text-[10px] text-muted-foreground">média {liveTelemetry.avgLatencyMs}ms · pico {liveTelemetry.maxLatencyMs}ms</div>
              </div>
              <div>
                <div className="text-[10px] uppercase text-muted-foreground">Atraso</div>
                <div className="text-lg font-semibold">{liveTelemetry.lastLagMs}ms</div>
              </div>
              <div>
                <div className="text-[10px] uppercase text-muted-foreground">Novos</div>
                <div className="text-lg font-semibold">{liveTelemetry.lastNew}</div>
              </div>
              <div>
                <div className="text-[10px] uppercase text-muted-foreground">Duplicados suprimidos</div>
                <div className={`text-lg font-semibold ${duplicatesAlert ? "text-amber-600" : liveTelemetry.duplicatesSuppressed > 0 ? "text-amber-600" : ""}`} data-testid="live-duplicates">
                  {liveTelemetry.duplicatesSuppressed}
                </div>
              </div>
              <div>
                <div className="text-[10px] uppercase text-muted-foreground">Request ID</div>
                <div className="truncate font-mono text-[11px]" title={liveTelemetry.lastRequestId} data-testid="live-request-id">
                  {liveTelemetry.lastRequestId || "—"}
                </div>
              </div>
            </div>
            {liveTelemetry.lastCorrelationIds.length > 0 && (
              <div className="text-[11px] text-muted-foreground">
                Correlation IDs recentes: <span className="font-mono">{liveTelemetry.lastCorrelationIds.join(", ")}</span>
              </div>
            )}
            {liveTelemetry.history.length > 0 && (
              <div className="overflow-hidden rounded-md border">
                <table className="w-full text-[11px]">
                  <thead className="bg-muted/40 text-muted-foreground">
                    <tr>
                      <th className="px-2 py-1 text-left">Hora</th>
                      <th className="px-2 py-1 text-left">Request ID</th>
                      <th className="px-2 py-1 text-right">Latência</th>
                      <th className="px-2 py-1 text-right">Atraso</th>
                      <th className="px-2 py-1 text-right">Novos</th>
                      <th className="px-2 py-1 text-right">Duplicados</th>
                    </tr>
                  </thead>
                  <tbody>
                    {liveTelemetry.history.map((h) => (
                      <tr key={h.requestId} className="border-t">
                        <td className="px-2 py-1">{new Date(h.at).toLocaleTimeString("pt-BR")}</td>
                        <td className="px-2 py-1 font-mono truncate max-w-[220px]" title={h.requestId}>{h.requestId}</td>
                        <td className="px-2 py-1 text-right">{h.latencyMs}ms</td>
                        <td className="px-2 py-1 text-right">{h.lagMs}ms</td>
                        <td className="px-2 py-1 text-right">{h.newEvents}</td>
                        <td className={`px-2 py-1 text-right ${h.duplicates > 0 ? "text-amber-600 font-semibold" : ""}`}>{h.duplicates}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {liveTelemetry.suppressedDuplicates.length > 0 && (
              <div className="space-y-2" data-testid="live-suppressed-duplicates">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                    Duplicados suprimidos ({filteredSuppressedDuplicates.length} / {liveTelemetry.suppressedDuplicates.length})
                  </div>
                  <div className="flex flex-wrap items-center gap-1">
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 px-2 text-[11px]"
                      onClick={exportSuppressedDupesCsv}
                      disabled={filteredSuppressedDuplicates.length === 0}
                      data-testid="dup-export-csv"
                    >
                      Exportar CSV
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 px-2 text-[11px]"
                      onClick={exportSuppressedDupesJson}
                      disabled={filteredSuppressedDuplicates.length === 0}
                      data-testid="dup-export-json"
                    >
                      Exportar JSON
                    </Button>
                  </div>
                </div>
                {/* Filtros */}
                <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
                  <Input
                    placeholder="Buscar (event/req/corr)"
                    value={dupFilters.q}
                    onChange={(e) => setDupFilters((f) => ({ ...f, q: e.target.value }))}
                    className="h-7 text-[11px]"
                    data-testid="dup-filter-q"
                  />
                  <Input
                    placeholder="Request ID"
                    value={dupFilters.requestId}
                    onChange={(e) => setDupFilters((f) => ({ ...f, requestId: e.target.value }))}
                    className="h-7 text-[11px]"
                    data-testid="dup-filter-request-id"
                  />
                  <Input
                    placeholder="Correlation ID"
                    value={dupFilters.correlationId}
                    onChange={(e) => setDupFilters((f) => ({ ...f, correlationId: e.target.value }))}
                    className="h-7 text-[11px]"
                    data-testid="dup-filter-correlation-id"
                  />
                  <Input
                    type="datetime-local"
                    value={dupFilters.from}
                    onChange={(e) => setDupFilters((f) => ({ ...f, from: e.target.value }))}
                    className="h-7 text-[11px]"
                    data-testid="dup-filter-from"
                  />
                  <Input
                    type="datetime-local"
                    value={dupFilters.to}
                    onChange={(e) => setDupFilters((f) => ({ ...f, to: e.target.value }))}
                    className="h-7 text-[11px]"
                    data-testid="dup-filter-to"
                  />
                </div>
                <div className="overflow-hidden rounded-md border border-amber-500/30">
                  <table className="w-full text-[11px]">
                    <thead className="bg-amber-500/10 text-muted-foreground">
                      <tr>
                        <th className="px-2 py-1 text-left">Hora</th>
                        <th className="px-2 py-1 text-left">Event ID</th>
                        <th className="px-2 py-1 text-left">Request ID</th>
                        <th className="px-2 py-1 text-left">Correlation ID</th>
                        <th className="px-2 py-1 text-left">Origem</th>
                      </tr>
                    </thead>
                    <tbody data-testid="dup-tbody">
                      {dupPageRows.map((d, i) => (
                        <tr key={`${d.id}-${d.requestId}-${i}`} className="border-t" data-testid="dup-row">
                          <td className="px-2 py-1">{new Date(d.at).toLocaleTimeString("pt-BR")}</td>
                          <td className="px-2 py-1 font-mono truncate max-w-[160px]" title={d.id}>{d.id}</td>
                          <td className="px-2 py-1 font-mono truncate max-w-[180px]" title={d.requestId}>{d.requestId}</td>
                          <td className="px-2 py-1 font-mono truncate max-w-[180px]" title={d.correlationId ?? ""}>{d.correlationId ?? "—"}</td>
                          <td className="px-2 py-1">
                            <Badge variant="outline" className="text-[10px]">{d.source}</Badge>
                          </td>
                        </tr>
                      ))}
                      {dupPageRows.length === 0 && (
                        <tr>
                          <td colSpan={5} className="px-2 py-3 text-center text-[11px] text-muted-foreground">
                            Nenhum duplicado corresponde aos filtros
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
                {/* Paginação */}
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <div className="flex items-center gap-2">
                    <span className="text-muted-foreground">Itens por página:</span>
                    <select
                      value={dupPageSize}
                      onChange={(e) => setDupPageSize(Number(e.target.value) as 20 | 50 | 100)}
                      className="h-6 rounded border bg-background px-1 text-[11px]"
                      data-testid="dup-page-size"
                    >
                      <option value={20}>20</option>
                      <option value={50}>50</option>
                      <option value={100}>100</option>
                    </select>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-6 px-2 text-[11px]"
                      onClick={() => setDupPage((p) => Math.max(1, p - 1))}
                      disabled={dupCurrentPage <= 1}
                      data-testid="dup-page-prev"
                    >
                      Anterior
                    </Button>
                    <span className="text-muted-foreground" data-testid="dup-page-indicator">
                      {dupCurrentPage} / {dupTotalPages}
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-6 px-2 text-[11px]"
                      onClick={() => setDupPage((p) => Math.min(dupTotalPages, p + 1))}
                      disabled={dupCurrentPage >= dupTotalPages}
                      data-testid="dup-page-next"
                    >
                      Próxima
                    </Button>
                  </div>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Métricas agregadas */}
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-xs text-muted-foreground">Total (filtrado)</CardTitle></CardHeader>
          <CardContent className="text-2xl font-semibold">{metrics.total}</CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-xs text-muted-foreground">Taxa de sucesso</CardTitle></CardHeader>
          <CardContent>
            <div className="text-2xl font-semibold text-emerald-600">{metrics.successRate.toFixed(1)}%</div>
            <div className="mt-1 text-[11px] text-muted-foreground">{metrics.ok} ok · {metrics.blocked} bloqueadas</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-xs text-muted-foreground">Duração média</CardTitle></CardHeader>
          <CardContent>
            <div className="text-2xl font-semibold">{metrics.avgDuration ? `${Math.round(metrics.avgDuration)} ms` : "—"}</div>
            <div className="mt-1 text-[11px] text-muted-foreground">apenas execuções com duração registrada</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-xs text-muted-foreground">Bloqueadas</CardTitle></CardHeader>
          <CardContent className="text-2xl font-semibold text-red-600">{metrics.blocked}</CardContent>
        </Card>
      </div>

      <div className="mb-4 grid grid-cols-1 gap-3 md:grid-cols-2">
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-xs text-muted-foreground">Top motivos</CardTitle></CardHeader>
          <CardContent>
            {metrics.topReasons.length === 0 ? (
              <p className="text-xs text-muted-foreground">Sem motivos registrados.</p>
            ) : (
              <ul className="space-y-1 text-xs">
                {metrics.topReasons.map(([reason, n]) => (
                  <li key={reason} className="flex items-center justify-between gap-2">
                    <span className="truncate" title={reason}>{reason}</span>
                    <Badge variant="secondary">{n}</Badge>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-xs text-muted-foreground">Top planos</CardTitle></CardHeader>
          <CardContent>
            {metrics.topPlans.length === 0 ? (
              <p className="text-xs text-muted-foreground">Sem planos registrados.</p>
            ) : (
              <ul className="space-y-1 text-xs">
                {metrics.topPlans.map(([slug, n]) => (
                  <li key={slug} className="flex items-center justify-between gap-2">
                    <code className="rounded bg-muted px-1 font-mono">{slug}</code>
                    <Badge variant="secondary">{n}</Badge>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Timeline gráfica */}
      <Card className="mb-4">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">Timeline de execuções</CardTitle>
        </CardHeader>
        <CardContent>
          {timeline.buckets.length === 0 ? (
            <p className="py-4 text-center text-xs text-muted-foreground">Sem dados para plotar.</p>
          ) : (
            <div className="flex items-end gap-1 overflow-x-auto pb-2" style={{ minHeight: 120 }}>
              {timeline.buckets.map((b) => {
                const totalH = ((b.ok + b.blocked) / timeline.max) * 100;
                const okH = b.ok + b.blocked ? (b.ok / (b.ok + b.blocked)) * totalH : 0;
                const blH = totalH - okH;
                return (
                  <div
                    key={b.ts}
                    className="flex min-w-[24px] flex-col items-center gap-1"
                    title={`${b.label} · ${b.ok} ok · ${b.blocked} bloqueadas`}
                  >
                    <div className="flex h-24 w-6 flex-col-reverse overflow-hidden rounded bg-muted/40">
                      <div className="w-full bg-emerald-500" style={{ height: `${okH}%` }} />
                      <div className="w-full bg-red-500" style={{ height: `${blH}%` }} />
                    </div>
                    <span className="max-w-[48px] truncate text-[9px] text-muted-foreground">{b.label}</span>
                  </div>
                );
              })}
            </div>
          )}
          <div className="mt-2 flex gap-3 text-[11px] text-muted-foreground">
            <span className="flex items-center gap-1"><span className="inline-block h-2 w-2 rounded bg-emerald-500" /> executadas</span>
            <span className="flex items-center gap-1"><span className="inline-block h-2 w-2 rounded bg-red-500" /> bloqueadas</span>
          </div>
        </CardContent>
      </Card>

      <Card className="mb-4">
        <CardHeader className="pb-3">
          <CardTitle className="text-sm">
            <Filter className="mr-1.5 inline h-3.5 w-3.5" /> Filtros
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-6">
            <div>
              <Label className="text-xs">Ambiente</Label>
              <div className="mt-1 flex gap-1">
                {(["all", "sandbox", "live"] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setDraft((s) => ({ ...s, env: t }))}
                    className={`rounded-full border px-3 py-1 text-xs transition ${
                      draft.env === t ? "border-primary bg-primary text-primary-foreground" : "border-input bg-background hover:bg-muted"
                    }`}
                  >
                    {t === "all" ? "Todos" : t}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <Label htmlFor="a-slug" className="text-xs">Plano (slug)</Label>
              <Input id="a-slug" value={draft.slug} onChange={(e) => setDraft((s) => ({ ...s, slug: e.target.value }))} placeholder="ex.: pro_monthly" className="h-9" data-testid="auditoria-filter-slug" />
            </div>
            <div>
              <Label htmlFor="a-reason" className="text-xs">Motivo contém</Label>
              <Input id="a-reason" value={draft.reasonQuery} onChange={(e) => setDraft((s) => ({ ...s, reasonQuery: e.target.value }))} placeholder="ex.: correção" className="h-9" data-testid="auditoria-filter-reason" />
            </div>
            <div>
              <Label htmlFor="a-from" className="text-xs">De</Label>
              <Input id="a-from" type="date" value={draft.from} onChange={(e) => setDraft((s) => ({ ...s, from: e.target.value }))} className="h-9" />
            </div>
            <div>
              <Label htmlFor="a-to" className="text-xs">Até</Label>
              <Input id="a-to" type="date" value={draft.to} onChange={(e) => setDraft((s) => ({ ...s, to: e.target.value }))} className="h-9" />
            </div>
            <div>
              <Label htmlFor="a-mk" className="text-xs">Marketplace</Label>
              <Input id="a-mk" value={draft.marketplace} onChange={(e) => setDraft((s) => ({ ...s, marketplace: e.target.value }))} placeholder="ex.: shopee" className="h-9" data-testid="auditoria-filter-marketplace" />
            </div>
            <div>
              <Label htmlFor="a-ad" className="text-xs">Adapter</Label>
              <Input id="a-ad" value={draft.adapter} onChange={(e) => setDraft((s) => ({ ...s, adapter: e.target.value }))} placeholder="ex.: woocommerce" className="h-9" data-testid="auditoria-filter-adapter" />
            </div>
            <div>
              <Label htmlFor="a-q" className="text-xs">Busca livre</Label>
              <Input
                id="a-q"
                value={draft.q}
                onChange={(e) => setDraft((s) => ({ ...s, q: e.target.value }))}
                placeholder="email, ID, motivo, correlation…"
                className="h-9"
                data-testid="auditoria-filter-q"
              />
            </div>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" onClick={applyDraft} disabled={loadingList} data-testid="auditoria-apply-filters">
              <Search className="mr-1.5 h-3.5 w-3.5" /> Aplicar filtros
            </Button>
            <Button size="sm" variant="ghost" onClick={clearAll} disabled={loadingList}>
              Limpar
            </Button>
            <p className="ml-auto self-center text-[10px] text-muted-foreground">
              Filtros ficam na URL — copie o link para compartilhar/recarregar com os mesmos resultados.
            </p>
          </div>

          {/* Presets */}
          <div className="mt-4 rounded-md border border-dashed p-3">
            <div className="mb-2 text-xs font-medium">Presets de filtros</div>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                value={presetName}
                onChange={(e) => setPresetName(e.target.value)}
                placeholder="nome do preset (ex.: live-bloqueadas)"
                className="h-8 max-w-[260px] text-xs"
              />
              <Button size="sm" variant="outline" onClick={savePreset}>
                <Save className="mr-1.5 h-3.5 w-3.5" /> Salvar atual
              </Button>
              {Object.keys(presets).length > 0 && (
                <div className="flex flex-wrap items-center gap-1">
                  {Object.keys(presets).map((n) => (
                    <span key={n} className="inline-flex items-center gap-1 rounded-full border bg-muted/40 pl-2 pr-1 text-xs">
                      <button className="hover:underline" onClick={() => applyPreset(n)}>{n}</button>
                      <button
                        aria-label={`Remover preset ${n}`}
                        className="rounded-full p-0.5 text-muted-foreground hover:text-destructive"
                        onClick={() => removePreset(n)}
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
            <p className="mt-2 text-[10px] text-muted-foreground">
              Presets ficam salvos neste navegador. Os filtros aplicados são sempre refletidos na URL e usados nos exports CSV/JSON.
            </p>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3 flex flex-row items-center justify-between">
          <CardTitle className="text-sm">
            Registros ({sorted.length}{sorted.length !== rows.length ? ` de ${rows.length}` : ""})
          </CardTitle>
          <div className="flex items-center gap-2 text-xs">
            <Label htmlFor="a-ps" className="text-[11px] text-muted-foreground">Por página</Label>
            <select
              id="a-ps"
              className="h-7 rounded border bg-background px-1 text-xs"
              value={pageSize}
              onChange={(e) => updateSearch({ pageSize: Number(e.target.value), page: 1 })}
              data-testid="auditoria-page-size"
            >
              {[10, 25, 50, 100, 200].map((n) => (
                <option key={n} value={n}>{n}</option>
              ))}
            </select>
          </div>
        </CardHeader>
        <CardContent>
          {loadingList ? (
            <div className="flex items-center justify-center py-8 text-muted-foreground">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Carregando…
            </div>
          ) : sorted.length === 0 ? (
            <p className="py-6 text-center text-xs text-muted-foreground">Nenhum registro encontrado com os filtros atuais.</p>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b text-left text-[11px] uppercase text-muted-foreground">
                      <th className="py-2 pr-3">
                        <button className="hover:underline" onClick={() => toggleSort("created_at")}>
                          Quando <SortIcon k="created_at" />
                        </button>
                      </th>
                      <th className="py-2 pr-3">
                        <button className="hover:underline" onClick={() => toggleSort("action")}>
                          Ação <SortIcon k="action" />
                        </button>
                      </th>
                      <th className="py-2 pr-3">Plano</th>
                      <th className="py-2 pr-3">Env</th>
                      <th className="py-2 pr-3">Marketplace</th>
                      <th className="py-2 pr-3">Adapter</th>
                      <th className="py-2 pr-3">Ator</th>
                      <th className="py-2 pr-3">
                        <button className="hover:underline" onClick={() => toggleSort("reason")}>
                          Motivo <SortIcon k="reason" />
                        </button>
                      </th>
                      <th className="py-2 pr-3">
                        <button className="hover:underline" onClick={() => toggleSort("duration_ms")}>
                          Duração <SortIcon k="duration_ms" />
                        </button>
                      </th>
                      <th className="py-2 pr-3">Correlation</th>
                      <th className="py-2 pr-3"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {pageRows.map((r) => {
                      const d = (r.details ?? {}) as any;
                      const blocked = r.action === "plan_manual_single_sync_blocked";
                      const hasFailure = blocked || d.status === "error" || Boolean(d.error) || Boolean(d.error_stack);
                      return (
                        <tr
                          key={r.id}
                          data-testid={`auditoria-row-${r.id}`}
                          className="border-b last:border-0 cursor-pointer hover:bg-muted/40"
                          onClick={() => updateSearch({ detail: r.id })}
                        >
                          <td className="py-2 pr-3 whitespace-nowrap">{fmt(r.created_at)}</td>
                          <td className="py-2 pr-3">
                            {blocked ? (
                              <Badge variant="destructive" className="text-[10px]">bloqueado</Badge>
                            ) : (
                              <Badge className="text-[10px]">executado</Badge>
                            )}
                          </td>
                          <td className="py-2 pr-3 font-mono">{d.slug ?? r.target_id ?? "—"}</td>
                          <td className="py-2 pr-3">
                            <Badge variant="outline" className="text-[10px]">{d.env ?? "—"}</Badge>
                          </td>
                          <td className="py-2 pr-3 text-[11px]">{d.marketplace ?? d.marketplace_slug ?? <span className="text-muted-foreground">—</span>}</td>
                          <td className="py-2 pr-3 text-[11px]">{d.adapter ?? d.adapter_name ?? <span className="text-muted-foreground">—</span>}</td>
                          <td className="py-2 pr-3 font-mono" title={d.actor_email ?? r.actor_user_id ?? ""}>
                            {d.actor_email ?? ((r.actor_user_id ?? "").slice(0, 8) || "—")}
                          </td>
                          <td className="py-2 pr-3 max-w-[220px] truncate" title={d.reason ?? ""}>
                            {d.reason ?? <span className="text-muted-foreground">—</span>}
                          </td>
                          <td className="py-2 pr-3">
                            {d.duration_ms ? `${Math.round(Number(d.duration_ms))} ms` : "—"}
                          </td>
                          <td className="py-2 pr-3 font-mono text-[10px]">{d.correlation_id ? String(d.correlation_id).slice(0, 8) : "—"}</td>
                          <td className="py-2 pr-3" onClick={(e) => e.stopPropagation()}>
                            <div className="flex gap-1">
                              {hasFailure && (d.slug || r.target_id) && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => reexecute(r)}
                                  disabled={resyncingId === r.id}
                                  title="Reexecutar re-sincronização"
                                >
                                  {resyncingId === r.id ? (
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                  ) : (
                                    <PlayCircle className="h-3.5 w-3.5" />
                                  )}
                                </Button>
                              )}
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => updateSearch({ detail: r.id })}
                              >
                                Detalhes
                              </Button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Paginação */}
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-muted-foreground">
                  Página {currentPage} de {totalPages} · mostrando {pageRows.length} de {sorted.length}
                </span>
                <div className="flex gap-1">
                  <Button size="sm" variant="outline" onClick={() => updateSearch({ page: 1 })} disabled={currentPage === 1}>«</Button>
                  <Button size="sm" variant="outline" onClick={() => updateSearch({ page: currentPage - 1 })} disabled={currentPage === 1} data-testid="auditoria-page-prev">Anterior</Button>
                  <Button size="sm" variant="outline" onClick={() => updateSearch({ page: currentPage + 1 })} disabled={currentPage === totalPages} data-testid="auditoria-page-next">Próxima</Button>
                  <Button size="sm" variant="outline" onClick={() => updateSearch({ page: totalPages })} disabled={currentPage === totalPages}>»</Button>
                </div>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      <DetailSheet
        row={detailRow}
        allRows={rows}
        onClose={() => updateSearch({ detail: "" })}
        onReexecute={reexecute}
        resyncingId={resyncingId}
      />

      <Dialog open={bulkOpen} onOpenChange={(o) => !bulkRunning && setBulkOpen(o)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Zap className="h-4 w-4" /> Reexecutar falhas em lote
            </DialogTitle>
            <DialogDescription>
              Isto reenviará a re-sincronização de <strong>{failedRows.length}</strong> registro(s) com falha
              nos filtros atuais. Um motivo é obrigatório e ficará registrado na auditoria de cada re-execução.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-xs">
            <div>
              <Label htmlFor="bulk-reason" className="text-xs">Motivo (obrigatório)</Label>
              <Textarea
                id="bulk-reason"
                value={bulkReason}
                onChange={(e) => setBulkReason(e.target.value)}
                placeholder="ex.: reprocessamento após correção do adapter Shopee"
                disabled={bulkRunning}
                rows={3}
              />
            </div>
            <div className="max-h-40 overflow-auto rounded border bg-muted/20 p-2">
              <div className="mb-1 text-[10px] uppercase text-muted-foreground">Registros afetados</div>
              <ul className="space-y-0.5 font-mono text-[10px]">
                {failedRows.slice(0, 15).map((r) => {
                  const d = (r.details ?? {}) as any;
                  return (
                    <li key={r.id}>
                      {fmt(r.created_at)} · {d.slug ?? r.target_id} · {d.env ?? "—"}
                    </li>
                  );
                })}
                {failedRows.length > 15 && (
                  <li className="text-muted-foreground">… +{failedRows.length - 15} outros</li>
                )}
              </ul>
            </div>
            {bulkRunning && (
              <div className="rounded border bg-muted/20 p-2 text-[11px]">
                <div className="mb-1 flex items-center justify-between">
                  <span>Progresso</span>
                  <span className="font-mono">{bulkProgress.done}/{bulkProgress.total}</span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded bg-muted">
                  <div
                    className="h-full bg-primary transition-all"
                    style={{ width: `${bulkProgress.total ? (bulkProgress.done / bulkProgress.total) * 100 : 0}%` }}
                  />
                </div>
                <div className="mt-1 flex gap-3 text-[10px] text-muted-foreground">
                  <span className="text-emerald-600">✓ {bulkProgress.ok}</span>
                  <span className="text-red-600">✗ {bulkProgress.fail}</span>
                </div>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setBulkOpen(false)} disabled={bulkRunning}>Cancelar</Button>
            <Button
              variant="destructive"
              onClick={bulkRetry}
              disabled={bulkRunning || bulkReason.trim().length < 5 || failedRows.length === 0}
            >
              {bulkRunning ? (
                <><Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> Executando…</>
              ) : (
                <><Zap className="mr-1.5 h-3.5 w-3.5" /> Confirmar re-execução ({failedRows.length})</>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function DetailSheet({
  row,
  allRows,
  onClose,
  onReexecute,
  resyncingId,
}: {
  row: AuditRow | null;
  allRows: AuditRow[];
  onClose: () => void;
  onReexecute: (row: AuditRow) => void;
  resyncingId: string | null;
}) {
  const open = !!row;
  const d = (row?.details ?? {}) as any;
  const blocked = row?.action === "plan_manual_single_sync_blocked";
  const hasFailure = blocked || d.status === "error" || Boolean(d.error) || Boolean(d.error_stack);
  const slug = d.slug ?? row?.target_id ?? "";
  const [showDiff, setShowDiff] = useState(false);

  // Última tentativa anterior para o mesmo slug (independente do resultado),
  // usada para comparar o payload bruto.
  const previous = useMemo<AuditRow | null>(() => {
    if (!row) return null;
    const key = String(d.slug ?? row.target_id ?? "").toLowerCase();
    if (!key) return null;
    const older = allRows.filter((r) => {
      if (r.id === row.id) return false;
      const rd = (r.details ?? {}) as any;
      const k2 = String(rd.slug ?? r.target_id ?? "").toLowerCase();
      return k2 === key && new Date(r.created_at).getTime() < new Date(row.created_at).getTime();
    });
    older.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
    return older[0] ?? null;
  }, [row, allRows, d.slug]);

  const diff = useMemo(() => {
    if (!row || !previous) return null;
    const a = (previous.details ?? {}) as Record<string, any>;
    const b = (row.details ?? {}) as Record<string, any>;
    // Campos voláteis por natureza — sempre diferem entre tentativas e
    // gerariam falsos positivos ao destacar "diferenças relevantes".
    const VOLATILE = new Set([
      "duration_ms",
      "correlation_id",
      "started_at",
      "finished_at",
      "timestamp",
      "request_id",
      "trace_id",
    ]);
    const keys = Array.from(new Set([...Object.keys(a), ...Object.keys(b)]))
      .filter((k) => !VOLATILE.has(k))
      .sort();
    const changed: { key: string; before: any; after: any; kind: "added" | "removed" | "changed" }[] = [];
    for (const k of keys) {
      const va = a[k];
      const vb = b[k];
      const sa = JSON.stringify(va);
      const sb = JSON.stringify(vb);
      if (sa === sb) continue;
      if (va === undefined) changed.push({ key: k, before: undefined, after: vb, kind: "added" });
      else if (vb === undefined) changed.push({ key: k, before: va, after: undefined, kind: "removed" });
      else changed.push({ key: k, before: va, after: vb, kind: "changed" });
    }
    // Realce apenas campos com sinal real de falha/roteamento — remove
    // duration_ms/correlation_id daqui: são voláteis, já filtrados acima.
    const relevantKeys = new Set([
      "status",
      "error",
      "error_stack",
      "block_reason",
      "outcome",
      "adapter",
      "marketplace",
      "stripe_price_id",
    ]);
    changed.sort((x, y) => {
      const xr = relevantKeys.has(x.key) ? 0 : 1;
      const yr = relevantKeys.has(y.key) ? 0 : 1;
      return xr - yr || x.key.localeCompare(y.key);
    });
    return { changed, relevantKeys };
  }, [row, previous]);

  async function copyJson() {
    if (!row) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(row, null, 2));
      toast.success("Payload copiado.");
    } catch {
      toast.error("Falha ao copiar.");
    }
  }

  return (
    <Sheet open={open} onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="right" className="w-full sm:max-w-2xl overflow-y-auto">
        {row && (
          <>
            <SheetHeader>
              <SheetTitle className="flex items-center gap-2">
                {blocked ? (
                  <Badge variant="destructive">bloqueado</Badge>
                ) : (
                  <Badge>{d.status === "error" ? "erro" : "executado"}</Badge>
                )}
                <span className="font-mono text-sm">{slug || "—"}</span>
                <Badge variant="outline" className="text-[10px]">{d.env ?? "—"}</Badge>
              </SheetTitle>
              <SheetDescription>
                {fmt(row.created_at)} · Audit ID <code className="font-mono">{row.id.slice(0, 12)}…</code>
              </SheetDescription>
            </SheetHeader>

            <div className="mt-4 space-y-4 text-xs">
              <section className="grid grid-cols-2 gap-3">
                <Info label="Ator (email)" value={d.actor_email ?? "—"} mono />
                <Info label="Ator (id)" value={row.actor_user_id ?? "—"} mono />
                <Info label="Correlation ID" value={d.correlation_id ?? "—"} mono />
                <Info label="Duração" value={d.duration_ms ? `${Math.round(Number(d.duration_ms))} ms` : "—"} />
                <Info label="Marketplace" value={d.marketplace ?? d.marketplace_slug ?? "—"} />
                <Info label="Adapter" value={d.adapter ?? d.adapter_name ?? "—"} />
                <Info label="Ação" value={row.action} mono />
                <Info label="Motivo bloqueio" value={d.block_reason ?? "—"} />
              </section>

              {/* Comparação com tentativa anterior */}
              <section className="rounded border">
                <div className="flex items-center justify-between border-b bg-muted/20 px-2 py-1.5">
                  <span className="flex items-center gap-1.5 text-[11px] font-medium">
                    <GitCompareArrows className="h-3.5 w-3.5" />
                    Comparar com última tentativa
                  </span>
                  <div className="flex items-center gap-2">
                    {previous && (
                      <span className="text-[10px] text-muted-foreground">
                        anterior: {fmt(previous.created_at)}
                      </span>
                    )}
                    <Button size="sm" variant="ghost" onClick={() => setShowDiff((s) => !s)} disabled={!previous}>
                      {showDiff ? "Ocultar" : "Mostrar"} diff
                    </Button>
                  </div>
                </div>
                {!previous ? (
                  <p className="p-3 text-[11px] text-muted-foreground">Nenhuma tentativa anterior para este plano.</p>
                ) : showDiff && diff ? (
                  diff.changed.length === 0 ? (
                    <p className="p-3 text-[11px] text-muted-foreground">Payloads idênticos entre as duas tentativas.</p>
                  ) : (
                    <div className="max-h-72 overflow-auto">
                      <table className="w-full font-mono text-[10px]">
                        <thead>
                          <tr className="border-b bg-muted/10 text-left">
                            <th className="px-2 py-1">Campo</th>
                            <th className="px-2 py-1">Antes</th>
                            <th className="px-2 py-1">Depois</th>
                          </tr>
                        </thead>
                        <tbody>
                          {diff.changed.map((c) => {
                            const highlight = hasFailure && diff.relevantKeys.has(c.key);
                            return (
                              <tr
                                key={c.key}
                                className={`border-b last:border-0 ${highlight ? "bg-amber-50 dark:bg-amber-950/20" : ""}`}
                              >
                                <td className="px-2 py-1 align-top">
                                  <span className={highlight ? "font-semibold text-amber-700 dark:text-amber-300" : ""}>{c.key}</span>
                                  <div className="text-[9px] uppercase text-muted-foreground">{c.kind}</div>
                                </td>
                                <td className="px-2 py-1 align-top text-red-700 dark:text-red-300 max-w-[200px] break-all">
                                  {c.before === undefined ? "—" : JSON.stringify(c.before)}
                                </td>
                                <td className="px-2 py-1 align-top text-emerald-700 dark:text-emerald-300 max-w-[200px] break-all">
                                  {c.after === undefined ? "—" : JSON.stringify(c.after)}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )
                ) : (
                  <p className="p-3 text-[11px] text-muted-foreground">
                    {diff ? `${diff.changed.length} campo(s) diferentes. Clique em "Mostrar diff" para inspecionar.` : ""}
                  </p>
                )}
              </section>

              {d.reason && (
                <section>
                  <div className="mb-1 text-[10px] uppercase text-muted-foreground">Motivo</div>
                  <div className="rounded border bg-muted/30 p-2">{d.reason}</div>
                </section>
              )}

              {(d.error || d.error_stack) && (
                <section>
                  <div className="mb-1 flex items-center justify-between">
                    <span className="text-[10px] uppercase text-muted-foreground">Erro / Stack completa</span>
                  </div>
                  {d.error && (
                    <div className="mb-2 rounded border border-red-300 bg-red-50 p-2 text-red-900 dark:bg-red-950/40 dark:text-red-200">
                      {String(d.error)}
                    </div>
                  )}
                  {d.error_stack && (
                    <pre className="max-h-64 overflow-auto rounded border bg-muted/40 p-2 font-mono text-[10px] leading-tight whitespace-pre-wrap">
                      {String(d.error_stack)}
                    </pre>
                  )}
                </section>
              )}

              <section>
                <div className="mb-1 flex items-center justify-between">
                  <span className="text-[10px] uppercase text-muted-foreground">Payload bruto</span>
                  <Button size="sm" variant="ghost" onClick={copyJson}>
                    <Copy className="mr-1 h-3 w-3" /> Copiar
                  </Button>
                </div>
                <pre className="max-h-80 overflow-auto rounded border bg-muted/40 p-2 font-mono text-[10px] leading-tight whitespace-pre-wrap">
                  {JSON.stringify(row, null, 2)}
                </pre>
              </section>

              <section className="flex flex-wrap gap-2 pt-2">
                {hasFailure && slug && (
                  <Button
                    size="sm"
                    onClick={() => onReexecute(row)}
                    disabled={resyncingId === row.id}
                  >
                    {resyncingId === row.id ? (
                      <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <PlayCircle className="mr-1.5 h-3.5 w-3.5" />
                    )}
                    Reexecutar re-sincronização
                  </Button>
                )}
                <Button size="sm" variant="outline" asChild>
                  <Link
                    to="/admin/planos"
                    search={{ audit: row.id, slug: slug || undefined } as any}
                  >
                    Abrir no histórico
                  </Link>
                </Button>
                <Button size="sm" variant="ghost" onClick={onClose}>Fechar</Button>
              </section>
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

function Info({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="rounded border bg-muted/20 p-2">
      <div className="mb-0.5 text-[10px] uppercase text-muted-foreground">{label}</div>
      <div className={mono ? "font-mono break-all" : "break-words"}>{value}</div>
    </div>
  );
}
