import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import * as React from "react";

import { useServerFn } from "@tanstack/react-start";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { toast } from "sonner";
import { Pencil, Plus, Trash2, Loader2, RefreshCw, Download, History, ExternalLink, Lock, AlertTriangle, Power, CheckCircle2, Eye, Search, GitCompare, FileJson, Radio, RadioTower, Shield } from "lucide-react";
import { useRequireRole } from "@/lib/require-role";
import {
  listAllPlans,
  upsertPlan,
  togglePlanActive,
  deletePlan,
  listPlanHistory,
  exportPlanHistory,
  getPlanSyncState,
  syncPlansWithStripe,
  syncSinglePlanWithStripe,
  getPlansSystemConfig,
} from "@/lib/subscription-plans.functions";

export const Route = createFileRoute("/_authenticated/admin/planos")({
  head: () => ({ meta: [{ title: "Admin — Planos" }] }),
  component: AdminPlanosPage,
});

type Plan = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  price_cents: number;
  currency: string;
  interval: string;
  features: unknown;
  highlight: boolean;
  active: boolean;
  sort_order: number;
};

type HistoryRow = {
  id: string;
  plan_id: string | null;
  plan_slug: string;
  actor_user_id: string | null;
  action: string;
  field: string | null;
  old_value: unknown;
  new_value: unknown;
  delta_cents: number | null;
  created_at: string;
};

type SyncState = {
  id: number;
  status: string;
  locked_by: string | null;
  locked_at: string | null;
  last_run_at: string | null;
  last_result: any;
  last_error: string | null;
};

type TypeFilter = "drift" | "stripe" | "cron" | "webhook" | "blocked" | "edit";
const TYPE_LABELS: Record<TypeFilter, string> = {
  drift: "Drift",
  stripe: "Stripe",
  cron: "Cron",
  webhook: "Webhook",
  blocked: "Bloqueados",
  edit: "Edições",
};

type PendingAction =
  | { kind: "toggle"; plan: Plan; nextActive: boolean }
  | { kind: "delete"; plan: Plan };

const empty = {
  id: undefined as string | undefined,
  slug: "",
  name: "",
  description: "",
  price_cents: 0,
  currency: "BRL",
  interval: "month" as "month" | "year",
  features: "" as string,
  highlight: false,
  active: true,
  sort_order: 0,
};

const PAGE_SIZE = 25;

function AdminPlanosPage() {
  const { allowed, loading: gateLoading } = useRequireRole("admin");
  const router = useRouter();
  const listFn = useServerFn(listAllPlans);
  const upsertFn = useServerFn(upsertPlan);
  const toggleFn = useServerFn(togglePlanActive);
  const deleteFn = useServerFn(deletePlan);
  const historyFn = useServerFn(listPlanHistory);
  const exportHistoryFn = useServerFn(exportPlanHistory);
  const syncStateFn = useServerFn(getPlanSyncState);
  const syncFn = useServerFn(syncPlansWithStripe);
  const configFn = useServerFn(getPlansSystemConfig);
  const syncSingleFn = useServerFn(syncSinglePlanWithStripe);

  const [plans, setPlans] = useState<Plan[]>([]);
  const [history, setHistory] = useState<HistoryRow[]>([]);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [syncState, setSyncState] = useState<SyncState | null>(null);
  const [config, setConfig] = useState<{
    monitorSecretConfigured: boolean;
    stripeSandboxConfigured: boolean;
    stripeLiveConfigured: boolean;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [exporting, setExporting] = useState<null | "csv" | "json">(null);
  const [open, setOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyFrom, setHistoryFrom] = useState("");
  const [historyTo, setHistoryTo] = useState("");
  const [historySearch, setHistorySearch] = useState("");
  const [historyTypes, setHistoryTypes] = useState<Set<TypeFilter>>(new Set());
  const [historyOffset, setHistoryOffset] = useState(0);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [runDetail, setRunDetail] = useState<HistoryRow | null>(null);
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [pendingReason, setPendingReason] = useState("");
  const [pendingSubmitting, setPendingSubmitting] = useState(false);
  const [runsExportOpen, setRunsExportOpen] = useState(false);
  const [runsFrom, setRunsFrom] = useState("");
  const [runsTo, setRunsTo] = useState("");
  const [runsType, setRunsType] = useState<"all" | "cron" | "webhook">("all");
  const [runsEnv, setRunsEnv] = useState<"all" | "sandbox" | "live">("all");
  const [runsSlug, setRunsSlug] = useState("");
  const [runsExporting, setRunsExporting] = useState<null | "csv" | "json" | "both">(null);
  const RUNS_CSV_COLUMNS = [
    { key: "created_at", label: "Timestamp" },
    { key: "kind", label: "Tipo (cron/webhook)" },
    { key: "env", label: "Ambiente (marketplace/adapter)" },
    { key: "status", label: "Status final" },
    { key: "duration_ms", label: "Duração (ms)" },
    { key: "total", label: "Planos afetados" },
    { key: "errors", label: "Erros" },
    { key: "blocked", label: "Bloqueios correlacionados (±2min)" },
    { key: "reason", label: "Motivo / correlation_id" },
    { key: "actor", label: "Ator" },
    { key: "plan_slug", label: "Plano (slug)" },
    { key: "error_summary", label: "Erro / stack resumido" },
  ] as const;
  type RunsCsvCol = typeof RUNS_CSV_COLUMNS[number]["key"];
  const [runsCsvCols, setRunsCsvCols] = useState<Set<RunsCsvCol>>(
    new Set<RunsCsvCol>(["created_at", "kind", "env", "status", "duration_ms", "total", "errors", "blocked", "reason"])
  );
  const [streamStatus, setStreamStatus] = useState<"connecting" | "live" | "fallback" | "reconnecting">("connecting");
  const [streamAttempt, setStreamAttempt] = useState(0);
  const [streamNextRetryAt, setStreamNextRetryAt] = useState<number | null>(null);
  // Cooldown client-side por (slug|env), espelha rate limit servidor (15s / 5-per-min).
  const [singleSyncCooldowns, setSingleSyncCooldowns] = useState<Record<string, number>>({});
  const [now, setNow] = useState(() => Date.now());
  // Progresso da re-sincronização individual (por slug|env): passos executados,
  // passo atual e mensagem final (sucesso/erro). Renderizado no drawer em tempo real.
  const [singleSyncProgress, setSingleSyncProgress] = useState<
    Record<string, { steps: string[]; step: number; done: boolean; error?: string; ok?: string }>
  >({});
  const [form, setForm] = useState(empty);


  const locked = syncState?.status === "running";
  const drift = syncState?.status === "drift";
  const nonIdle = !!syncState && syncState.status !== "idle";

  const reload = async () => {
    setLoading(true);
    try {
      const [p, h, s, c] = await Promise.all([
        listFn() as Promise<Plan[]>,
        historyFn({ data: { limit: 50, offset: 0 } }),
        syncStateFn() as Promise<SyncState>,
        configFn() as Promise<any>,
      ]);
      setPlans(p);
      setHistory((h as any).rows ?? []);
      setHistoryTotal((h as any).total ?? 0);
      setSyncState(s);
      setConfig(c);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (allowed) void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allowed]);

  // Tick global de 1s — alimenta cooldowns, backoff SSE e contagem regressiva de reconexão.
  useEffect(() => {
    const t = setInterval(() => {
      setNow(Date.now());
      setSingleSyncCooldowns((prev) => {
        const cutoff = Date.now();
        const cleaned: Record<string, number> = {};
        let changed = false;
        for (const [k, v] of Object.entries(prev)) {
          if (v > cutoff) cleaned[k] = v;
          else changed = true;
        }
        return changed ? cleaned : prev;
      });
    }, 1000);
    return () => clearInterval(t);
  }, []);




  // Atualizações em tempo real via SSE (/api/public/plans-sync-stream).
  // Reconexão automática com backoff exponencial (1s → 2s → 4s → … máx 30s) e
  // fallback para polling depois de 5 tentativas seguidas de falha.
  useEffect(() => {
    if (!allowed) return;
    let closed = false;
    let poll: ReturnType<typeof setInterval> | null = null;
    let es: EventSource | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;
    let prevStatus: string | undefined = syncState?.status;
    let prevStreamStatus: "connecting" | "live" | "fallback" | "reconnecting" = "connecting";

    const setStatus = (s: "connecting" | "live" | "fallback" | "reconnecting") => {
      if (closed) return;
      setStreamStatus(s);
      // Notifica transições relevantes (sem alertar sobre a conexão inicial).
      if (prevStreamStatus !== s) {
        if (prevStreamStatus === "reconnecting" && s === "live") {
          toast.success("Conexão em tempo real restabelecida (Live).");
        } else if (prevStreamStatus === "reconnecting" && s === "fallback") {
          toast.warning("Não foi possível reconectar SSE — usando polling (Fallback).");
        } else if (prevStreamStatus === "live" && s === "reconnecting") {
          toast.warning("Conexão em tempo real perdida — reconectando…");
        } else if (prevStreamStatus === "fallback" && s === "live") {
          toast.success("SSE reconectado — modo Live retomado.");
        }
      }
      prevStreamStatus = s;
    };

    const refetch = async () => {
      if (closed) return;
      try {
        const [s, c] = await Promise.all([
          syncStateFn() as Promise<SyncState>,
          configFn() as Promise<any>,
        ]);
        setSyncState(s);
        setConfig(c);
        if (prevStatus === "running" && s.status !== "running") {
          await reload();
        }
        prevStatus = s.status;
      } catch {
        // ignore
      }
    };

    const startPolling = () => {
      if (poll) return;
      setStatus("fallback");
      setStreamNextRetryAt(null);
      poll = setInterval(refetch, locked ? 3000 : 5000);
    };

    const stopPolling = () => {
      if (poll) {
        clearInterval(poll);
        poll = null;
      }
    };

    const scheduleReconnect = () => {
      if (closed) return;
      attempt += 1;
      setStreamAttempt(attempt);
      // Backoff exponencial com jitter, cap em 30s.
      const base = Math.min(30_000, 1000 * Math.pow(2, attempt - 1));
      const jitter = Math.floor(Math.random() * 500);
      const delay = base + jitter;
      setStreamNextRetryAt(Date.now() + delay);
      if (attempt >= 5) {
        // Depois de 5 tentativas seguidas sem sucesso, cai para polling
        // mas mantém tentativas periódicas de reabrir SSE.
        startPolling();
      } else {
        setStatus("reconnecting");
      }
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        openStream();
      }, delay);
    };

    const openStream = () => {
      if (closed) return;
      try {
        if (typeof window === "undefined" || !("EventSource" in window)) {
          startPolling();
          return;
        }
        if (attempt === 0) setStatus("connecting");
        es = new EventSource("/api/public/plans-sync-stream");
        es.addEventListener("hello", () => {
          attempt = 0;
          setStreamAttempt(0);
          setStreamNextRetryAt(null);
          stopPolling();
          setStatus("live");
          void refetch();
        });
        es.addEventListener("tick", () => {
          attempt = 0;
          setStreamAttempt(0);
          setStreamNextRetryAt(null);
          stopPolling();
          setStatus("live");
          void refetch();
        });
        es.onerror = () => {
          es?.close();
          es = null;
          scheduleReconnect();
        };
      } catch {
        scheduleReconnect();
      }
    };

    openStream();

    return () => {
      closed = true;
      es?.close();
      if (reconnectTimer) clearTimeout(reconnectTimer);
      stopPolling();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allowed, locked]);


  const historyArgs = () => {
    const args: any = { limit: PAGE_SIZE, offset: historyOffset };
    if (historyFrom) args.from = new Date(`${historyFrom}T00:00:00`).toISOString();
    if (historyTo) args.to = new Date(`${historyTo}T23:59:59.999`).toISOString();
    if (historySearch.trim()) args.search = historySearch.trim();
    if (historyTypes.size > 0) args.types = Array.from(historyTypes);
    return args;
  };

  const reloadHistory = async () => {
    setHistoryLoading(true);
    try {
      const res = (await historyFn({ data: historyArgs() })) as { rows: HistoryRow[]; total: number };
      setHistory(res.rows ?? []);
      setHistoryTotal(res.total ?? 0);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setHistoryLoading(false);
    }
  };

  useEffect(() => {
    if (!historyOpen || !allowed) return;
    void reloadHistory();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [historyOpen, historyFrom, historyTo, historySearch, historyTypes, historyOffset, allowed]);

  // reset paginação quando filtros mudam
  useEffect(() => {
    setHistoryOffset(0);
  }, [historyFrom, historyTo, historySearch, historyTypes]);

  const runExport = async (format: "csv" | "json") => {
    setExporting(format);
    try {
      const { limit: _l, offset: _o, ...rest } = historyArgs();
      const res = (await exportHistoryFn({
        data: { format, limit: 5000, ...rest },
      })) as { filename: string; content: string; rowCount: number };
      const blob = new Blob([res.content], {
        type: format === "csv" ? "text/csv;charset=utf-8" : "application/json",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = res.filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success(`Exportado — ${res.rowCount} registro(s).`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setExporting(null);
    }
  };

  if (gateLoading || !allowed)
    return (
      <div className="flex min-h-[40vh] items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );

  const openNew = () => {
    if (locked) {
      toast.error("Sincronização em andamento — aguarde para criar um plano.");
      return;
    }
    setForm(empty);
    setOpen(true);
  };

  const openEdit = (p: Plan) => {
    if (locked) {
      toast.error("Sincronização em andamento — aguarde para editar.");
      return;
    }
    setForm({
      id: p.id,
      slug: p.slug,
      name: p.name,
      description: p.description ?? "",
      price_cents: p.price_cents,
      currency: p.currency,
      interval: (p.interval as "month" | "year") ?? "month",
      features: Array.isArray(p.features) ? (p.features as string[]).join("\n") : "",
      highlight: p.highlight,
      active: p.active,
      sort_order: p.sort_order,
    });
    setOpen(true);
  };

  const submit = async () => {
    try {
      await upsertFn({
        data: {
          id: form.id,
          slug: form.slug.trim(),
          name: form.name.trim(),
          description: form.description.trim() || null,
          price_cents: Math.round(Number(form.price_cents) || 0),
          currency: form.currency.toUpperCase(),
          interval: form.interval,
          features: form.features
            .split("\n")
            .map((l) => l.trim())
            .filter(Boolean),
          highlight: form.highlight,
          active: form.active,
          sort_order: Number(form.sort_order) || 0,
        },
      });
      toast.success("Plano salvo");
      setOpen(false);
      await reload();
      router.invalidate();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const requestToggle = (p: Plan) => {
    if (locked) {
      toast.error("Sincronização em andamento — ação bloqueada.");
      return;
    }
    setPendingReason("");
    setPending({ kind: "toggle", plan: p, nextActive: !p.active });
  };

  const requestDelete = (p: Plan) => {
    if (locked) {
      toast.error("Sincronização em andamento — exclusão bloqueada.");
      return;
    }
    setPendingReason("");
    setPending({ kind: "delete", plan: p });
  };

  const confirmPending = async () => {
    if (!pending) return;
    // Se estado não é idle, exige justificativa
    if (nonIdle && pendingReason.trim().length < 5) {
      toast.error("Informe um motivo (mínimo 5 caracteres) para registrar no histórico.");
      return;
    }
    setPendingSubmitting(true);
    try {
      const reason = pendingReason.trim() || undefined;
      if (pending.kind === "toggle") {
        await toggleFn({ data: { id: pending.plan.id, active: pending.nextActive, reason } });
        toast.success(`Plano ${pending.nextActive ? "ativado" : "desativado"}.`);
      } else {
        await deleteFn({ data: { id: pending.plan.id, reason } });
        toast.success("Plano excluído.");
      }
      setPending(null);
      setPendingReason("");
      await reload();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setPendingSubmitting(false);
    }
  };

  const runSync = async (env: "sandbox" | "live") => {
    if (!confirm(`Sincronizar preços com Stripe (${env})? Edições ficam bloqueadas até concluir.`)) return;
    setSyncing(true);
    try {
      const s = (await syncStateFn()) as SyncState;
      setSyncState({ ...s, status: "running" });
      const result = await syncFn({ data: { env } });
      toast.success(`Sincronização concluída: ${(result as any).created} criados, ${(result as any).unchanged} sem mudança, ${(result as any).errors} erros`);
      await reload();
    } catch (e) {
      toast.error((e as Error).message);
      await reload();
    } finally {
      setSyncing(false);
    }
  };

  const exportPlans = (format: "csv" | "json") => {
    const rows = plans.map((p) => ({
      slug: p.slug,
      name: p.name,
      description: p.description ?? "",
      price_cents: p.price_cents,
      price_formatted: fmt(p.price_cents, p.currency),
      currency: p.currency,
      interval: p.interval,
      active: p.active,
      highlight: p.highlight,
      sort_order: p.sort_order,
      features: Array.isArray(p.features) ? (p.features as string[]).join(" | ") : "",
    }));
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    if (format === "json") {
      const blob = new Blob([JSON.stringify(rows, null, 2)], { type: "application/json" });
      downloadBlob(blob, `planos-${stamp}.json`);
    } else {
      const headers = Object.keys(rows[0] ?? { slug: "" });
      const csv = [
        headers.join(","),
        ...rows.map((r) =>
          headers
            .map((h) => {
              const v = (r as any)[h];
              const s = v === null || v === undefined ? "" : String(v);
              return `"${s.replace(/"/g, '""')}"`;
            })
            .join(",")
        ),
      ].join("\n");
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
      downloadBlob(blob, `planos-${stamp}.csv`);
    }
  };

  const downloadBlob = (blob: Blob, name: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
  };

  const fmt = (cents: number, cur: string) =>
    new Intl.NumberFormat("pt-BR", { style: "currency", currency: cur }).format(cents / 100);

  const fmtDate = (s: string) => new Date(s).toLocaleString("pt-BR");

  const toggleType = (t: TypeFilter) => {
    setHistoryTypes((prev) => {
      const next = new Set(prev);
      if (next.has(t)) next.delete(t);
      else next.add(t);
      return next;
    });
  };

  const isRunSummary = (h: HistoryRow) =>
    h.action === "cron_run_summary" || h.action === "webhook_run_summary";

  const pageCount = Math.max(1, Math.ceil(historyTotal / PAGE_SIZE));
  const currentPage = Math.floor(historyOffset / PAGE_SIZE) + 1;

  return (
    <div>
      <PageHeader
        title="Planos & Mensalidades"
        description="Ative, edite, sincronize com Stripe e audite mudanças."
      />

      {/* Config warning */}
      {config && !config.monitorSecretConfigured && (
        <div className="mb-4 flex items-start gap-3 rounded-lg border border-amber-500/40 bg-amber-500/5 p-3 text-sm">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <div>
            <div className="font-medium">MONITOR_SHARED_SECRET não configurado</div>
            <div className="text-muted-foreground">
              O agendamento automático (pg_cron) não conseguirá autenticar e retornará 401 ao chamar
              <code className="mx-1 rounded bg-muted px-1">/api/public/hooks/plans-sync</code>.
              Configure o secret em Project Settings → Secrets e defina também
              <code className="mx-1 rounded bg-muted px-1">app.monitor_secret</code> no Postgres.
            </div>
          </div>
        </div>
      )}

      {/* Drift alert */}
      {drift && (
        <div className="mb-4 flex items-start justify-between gap-3 rounded-lg border border-red-500/40 bg-red-500/5 p-3 text-sm">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
            <div>
              <div className="font-medium">Divergência detectada com Stripe (drift)</div>
              <div className="text-muted-foreground">
                Um evento do Stripe indicou preço/produto diferente do estado local. Reveja o histórico
                para o resumo da diferença ou rode a sincronização manual para reconciliar.
              </div>
              {syncState?.last_error && (
                <div className="mt-1 text-xs text-red-600">Último erro: {syncState.last_error}</div>
              )}
            </div>
          </div>
          <div className="flex shrink-0 gap-2">
            <Button size="sm" variant="outline" asChild>
              <Link to="/admin/planos/auditoria">
                <Shield className="mr-1.5 h-3.5 w-3.5" /> Auditoria
              </Link>
            </Button>
            <Button size="sm" variant="outline" onClick={() => setHistoryOpen(true)}>
              <History className="mr-1.5 h-3.5 w-3.5" /> Ver histórico
            </Button>
            <Button size="sm" onClick={() => runSync("sandbox")} disabled={syncing}>
              <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} /> Re-sincronizar
            </Button>
          </div>
        </div>
      )}

      {/* Sync state panel */}
      <Card className="mb-4">
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-3">
            <CardTitle className="text-base">
              Sincronização com Stripe
              <span className="ml-2 inline-flex items-center gap-1 text-xs font-normal text-muted-foreground">
                {streamStatus === "live" ? (
                  <>
                    <RadioTower className="h-3 w-3 text-emerald-500" /> tempo real (SSE)
                  </>
                ) : streamStatus === "fallback" ? (
                  <>
                    <Radio className="h-3 w-3 text-amber-500" /> fallback: polling
                    {streamAttempt > 0 && <span className="text-[10px] text-muted-foreground">(retry #{streamAttempt})</span>}
                  </>
                ) : streamStatus === "reconnecting" ? (
                  <>
                    <Radio className="h-3 w-3 animate-pulse text-amber-500" /> reconectando SSE… tentativa {streamAttempt}
                    {streamNextRetryAt && (
                      <span className="text-[10px] text-muted-foreground">
                        (em {Math.max(0, Math.ceil((streamNextRetryAt - now) / 1000))}s)
                      </span>
                    )}
                  </>
                ) : (
                  <>
                    <Radio className="h-3 w-3 animate-pulse" /> conectando…
                  </>
                )}
              </span>
            </CardTitle>
            {locked ? (
              <Badge variant="destructive" className="gap-1">
                <Lock className="h-3 w-3" /> Bloqueado
              </Badge>
            ) : drift ? (
              <Badge variant="destructive">drift</Badge>
            ) : syncState?.status === "error" ? (
              <Badge variant="destructive">erro</Badge>
            ) : (
              <Badge variant="secondary" className="gap-1">
                <CheckCircle2 className="h-3 w-3" /> {syncState?.status ?? "idle"}
              </Badge>
            )}
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid gap-3 text-sm sm:grid-cols-3">
            <div>
              <div className="text-xs text-muted-foreground">Última execução</div>
              <div>{syncState?.last_run_at ? fmtDate(syncState.last_run_at) : "—"}</div>
            </div>
            <div>
              <div className="text-xs text-muted-foreground">Último resultado</div>
              <div>
                {syncState?.last_result ? (
                  <>
                    {syncState.last_result.created ?? 0} criados · {syncState.last_result.unchanged ?? 0} iguais · {syncState.last_result.errors ?? 0} erros
                    <span className="ml-1 text-muted-foreground">({syncState.last_result.env})</span>
                  </>
                ) : (
                  "—"
                )}
              </div>
            </div>
            <div>
              <div className="text-xs text-muted-foreground">Cron / secrets</div>
              <div className="flex flex-wrap gap-1">
                <Badge variant={config?.monitorSecretConfigured ? "secondary" : "destructive"} className="text-[10px]">
                  MONITOR_SHARED_SECRET {config?.monitorSecretConfigured ? "OK" : "ausente"}
                </Badge>
                <Badge variant={config?.stripeSandboxConfigured ? "secondary" : "outline"} className="text-[10px]">
                  sandbox {config?.stripeSandboxConfigured ? "OK" : "—"}
                </Badge>
                <Badge variant={config?.stripeLiveConfigured ? "secondary" : "outline"} className="text-[10px]">
                  live {config?.stripeLiveConfigured ? "OK" : "—"}
                </Badge>
              </div>
            </div>
          </div>
          {syncState?.last_error && !drift && (
            <div className="rounded border border-destructive/30 bg-destructive/5 p-2 text-xs text-destructive">
              Último erro: {syncState.last_error}
            </div>
          )}
          <div className="flex flex-wrap gap-2 border-t pt-3">
            <Button size="sm" onClick={() => runSync("sandbox")} disabled={syncing || locked}>
              <RefreshCw className={`mr-2 h-4 w-4 ${syncing ? "animate-spin" : ""}`} /> Forçar re-sincronização (sandbox)
            </Button>
            <Button size="sm" variant="outline" onClick={() => runSync("live")} disabled={syncing || locked}>
              <RefreshCw className={`mr-2 h-4 w-4 ${syncing ? "animate-spin" : ""}`} /> Sincronizar (live)
            </Button>
            <Button size="sm" variant="outline" onClick={() => exportPlans("csv")}>
              <Download className="mr-2 h-4 w-4" /> CSV planos
            </Button>
            <Button size="sm" variant="outline" onClick={() => exportPlans("json")}>
              <Download className="mr-2 h-4 w-4" /> JSON planos
            </Button>
            <Button size="sm" variant="outline" onClick={() => setHistoryOpen(true)}>
              <History className="mr-2 h-4 w-4" /> Histórico
            </Button>
            <Button size="sm" variant="outline" onClick={() => setRunsExportOpen(true)}>
              <FileJson className="mr-2 h-4 w-4" /> Exportar execuções
            </Button>
            <Button size="sm" variant="outline" asChild>
              <a href="/planos" target="_blank" rel="noopener noreferrer">
                <ExternalLink className="mr-2 h-4 w-4" /> Prévia pública
              </a>
            </Button>
            <Button size="sm" className="ml-auto" onClick={openNew} disabled={locked}>
              <Plus className="mr-2 h-4 w-4" /> Novo plano
            </Button>
          </div>
        </CardContent>
      </Card>

      {loading ? (
        <div className="text-sm text-muted-foreground">Carregando…</div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {plans.map((p) => (
            <Card key={p.id} className={p.highlight ? "border-primary/60" : ""}>
              <CardHeader className="flex flex-row items-start justify-between gap-2">
                <div>
                  <CardTitle className="flex items-center gap-2">
                    {p.name}
                    {p.highlight && <Badge>Destaque</Badge>}
                  </CardTitle>
                  <div className="mt-1 text-xs text-muted-foreground">{p.slug}</div>
                </div>
                <Badge variant={p.active ? "default" : "secondary"}>
                  {p.active ? "Ativo" : "Inativo"}
                </Badge>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="text-2xl font-bold">
                  {fmt(p.price_cents, p.currency)}
                  <span className="text-sm font-normal text-muted-foreground">
                    /{p.interval === "year" ? "ano" : "mês"}
                  </span>
                </div>
                {p.description && (
                  <p className="text-sm text-muted-foreground">{p.description}</p>
                )}
                <ul className="space-y-1 text-sm">
                  {(Array.isArray(p.features) ? (p.features as string[]) : []).map((f, i) => (
                    <li key={i}>• {f}</li>
                  ))}
                </ul>
                <div className="flex flex-col gap-2 border-t pt-3">
                  <div className="flex items-center justify-between rounded-md bg-muted/40 px-2 py-1.5">
                    <div className="flex items-center gap-2">
                      <Power className={`h-4 w-4 ${p.active ? "text-emerald-600" : "text-muted-foreground"}`} />
                      <span className="text-sm font-medium">{p.active ? "Ativo" : "Desativado"}</span>
                    </div>
                    <Switch checked={p.active} onCheckedChange={() => requestToggle(p)} disabled={locked} aria-label="Ativar/desativar plano" />
                  </div>
                  <div className="flex gap-2">
                    <Button size="sm" variant="default" className="flex-1" onClick={() => openEdit(p)} disabled={locked}>
                      <Pencil className="mr-2 h-4 w-4" /> Editar
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => requestToggle(p)} disabled={locked} title={p.active ? "Desativar" : "Ativar"}>
                      <Power className="mr-2 h-4 w-4" /> {p.active ? "Off" : "On"}
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => requestDelete(p)} disabled={locked} title="Excluir">
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* Edit dialog */}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{form.id ? "Editar plano" : "Novo plano"}</DialogTitle>
          </DialogHeader>
          <div className="grid gap-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Slug</Label>
                <Input value={form.slug} onChange={(e) => setForm({ ...form, slug: e.target.value })} placeholder="pro" />
              </div>
              <div>
                <Label>Nome</Label>
                <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Pro" />
              </div>
            </div>
            <div>
              <Label>Descrição</Label>
              <Input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <Label>Preço (centavos)</Label>
                <Input type="number" value={form.price_cents} onChange={(e) => setForm({ ...form, price_cents: Number(e.target.value) })} />
              </div>
              <div>
                <Label>Moeda</Label>
                <Input value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value })} maxLength={3} />
              </div>
              <div>
                <Label>Intervalo</Label>
                <select
                  className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                  value={form.interval}
                  onChange={(e) => setForm({ ...form, interval: e.target.value as "month" | "year" })}
                >
                  <option value="month">Mensal</option>
                  <option value="year">Anual</option>
                </select>
              </div>
            </div>
            <div>
              <Label>Features (uma por linha)</Label>
              <Textarea rows={5} value={form.features} onChange={(e) => setForm({ ...form, features: e.target.value })} />
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <Label>Ordem</Label>
                <Input type="number" value={form.sort_order} onChange={(e) => setForm({ ...form, sort_order: Number(e.target.value) })} />
              </div>
              <div className="flex items-end gap-2">
                <Switch checked={form.highlight} onCheckedChange={(v) => setForm({ ...form, highlight: v })} />
                <span className="text-sm">Destaque</span>
              </div>
              <div className="flex items-end gap-2">
                <Switch checked={form.active} onCheckedChange={(v) => setForm({ ...form, active: v })} />
                <span className="text-sm">Ativo</span>
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              Cancelar
            </Button>
            <Button onClick={submit}>Salvar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Confirmação de toggle/delete com motivo (obrigatório se não idle) */}
      <Dialog open={!!pending} onOpenChange={(v) => !v && setPending(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              {pending?.kind === "delete"
                ? `Excluir plano "${pending?.plan.name}"?`
                : pending?.kind === "toggle"
                ? `${pending.nextActive ? "Ativar" : "Desativar"} plano "${pending.plan.name}"?`
                : "Confirmar ação"}
            </DialogTitle>
            <DialogDescription>
              {pending?.kind === "delete"
                ? "Esta ação é permanente. O plano será removido do catálogo e das opções de assinatura."
                : "Alterar o status do plano interfere em novas assinaturas."}
            </DialogDescription>
          </DialogHeader>

          {nonIdle && (
            <div className="rounded-md border border-amber-500/40 bg-amber-500/5 p-3 text-sm">
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                <div>
                  <div className="font-medium">
                    Sincronização não está em idle (status: {syncState?.status})
                  </div>
                  <div className="text-xs text-muted-foreground">
                    Ações são possíveis, mas exigem justificativa para auditoria e serão registradas no histórico.
                  </div>
                </div>
              </div>
            </div>
          )}

          <div className="grid gap-1.5">
            <Label htmlFor="pending-reason" className="text-sm">
              Motivo {nonIdle ? <span className="text-destructive">*</span> : <span className="text-muted-foreground">(opcional)</span>}
            </Label>
            <Textarea
              id="pending-reason"
              rows={3}
              value={pendingReason}
              onChange={(e) => setPendingReason(e.target.value)}
              placeholder="Ex: reajuste anual, plano descontinuado, correção de erro…"
              maxLength={500}
            />
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setPending(null)} disabled={pendingSubmitting}>
              Cancelar
            </Button>
            <Button
              variant={pending?.kind === "delete" ? "destructive" : "default"}
              onClick={confirmPending}
              disabled={pendingSubmitting}
            >
              {pendingSubmitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {pending?.kind === "delete"
                ? "Excluir"
                : pending?.nextActive
                ? "Ativar"
                : "Desativar"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* History dialog */}
      <Dialog open={historyOpen} onOpenChange={setHistoryOpen}>
        <DialogContent className="max-w-5xl">
          <DialogHeader>
            <DialogTitle>Histórico de mudanças</DialogTitle>
            <DialogDescription>
              Auditoria de edições, sincronizações cron/webhook, drifts e tentativas bloqueadas.
            </DialogDescription>
          </DialogHeader>
          <div className="mb-3 space-y-2 border-b pb-3">
            <div className="flex flex-wrap items-end gap-2">
              <div className="grid gap-1">
                <Label htmlFor="hist-from" className="text-xs">De</Label>
                <Input id="hist-from" type="date" value={historyFrom} onChange={(e) => setHistoryFrom(e.target.value)} className="h-8 w-40" />
              </div>
              <div className="grid gap-1">
                <Label htmlFor="hist-to" className="text-xs">Até</Label>
                <Input id="hist-to" type="date" value={historyTo} onChange={(e) => setHistoryTo(e.target.value)} className="h-8 w-40" />
              </div>
              <div className="grid gap-1">
                <Label htmlFor="hist-search" className="text-xs">Busca (nome/slug/campo)</Label>
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    id="hist-search"
                    value={historySearch}
                    onChange={(e) => setHistorySearch(e.target.value)}
                    className="h-8 w-56 pl-7"
                    placeholder="Ex: pro, price_cents"
                  />
                </div>
              </div>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setHistoryFrom("");
                  setHistoryTo("");
                  setHistorySearch("");
                  setHistoryTypes(new Set());
                }}
                className="h-8"
              >
                Limpar
              </Button>
              <div className="ml-auto flex gap-2">
                <Button size="sm" variant="outline" onClick={() => runExport("csv")} disabled={!!exporting}>
                  {exporting === "csv" ? <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" /> : <Download className="mr-2 h-3.5 w-3.5" />}
                  CSV
                </Button>
                <Button size="sm" variant="outline" onClick={() => runExport("json")} disabled={!!exporting}>
                  {exporting === "json" ? <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" /> : <Download className="mr-2 h-3.5 w-3.5" />}
                  JSON
                </Button>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs text-muted-foreground">Tipos:</span>
              {(Object.keys(TYPE_LABELS) as TypeFilter[]).map((t) => {
                const active = historyTypes.has(t);
                return (
                  <button
                    key={t}
                    type="button"
                    onClick={() => toggleType(t)}
                    className={`rounded-full border px-2 py-0.5 text-xs transition ${
                      active
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-input bg-background hover:bg-muted"
                    }`}
                  >
                    {TYPE_LABELS[t]}
                  </button>
                );
              })}
              <span className="ml-auto text-xs text-muted-foreground">
                {historyTotal} registro(s) · página {currentPage}/{pageCount}
              </span>
            </div>
          </div>
          <div className="max-h-[55vh] overflow-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Quando</TableHead>
                  <TableHead>Plano</TableHead>
                  <TableHead>Ação</TableHead>
                  <TableHead>Campo</TableHead>
                  <TableHead>De → Para</TableHead>
                  <TableHead>Δ (centavos)</TableHead>
                  <TableHead>Ator</TableHead>
                  <TableHead className="w-10" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {historyLoading && (
                  <TableRow>
                    <TableCell colSpan={8} className="text-center text-sm text-muted-foreground">
                      <Loader2 className="mx-auto h-4 w-4 animate-spin" />
                    </TableCell>
                  </TableRow>
                )}
                {!historyLoading && history.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={8} className="text-center text-sm text-muted-foreground">
                      Sem registros.
                    </TableCell>
                  </TableRow>
                )}
                {!historyLoading &&
                  history.map((h) => (
                    <TableRow key={h.id} className={h.action === "blocked_attempt" ? "bg-amber-500/5" : ""}>
                      <TableCell className="text-xs">{fmtDate(h.created_at)}</TableCell>
                      <TableCell>{h.plan_slug}</TableCell>
                      <TableCell>
                        <Badge
                          variant={
                            h.action === "blocked_attempt"
                              ? "destructive"
                              : isRunSummary(h)
                              ? "default"
                              : "secondary"
                          }
                        >
                          {h.action}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-xs">{h.field ?? "—"}</TableCell>
                      <TableCell className="max-w-[220px] truncate text-xs">
                        {formatVal(h.old_value)} → {formatVal(h.new_value)}
                      </TableCell>
                      <TableCell className={h.delta_cents ? (h.delta_cents > 0 ? "text-emerald-600" : "text-red-600") : ""}>
                        {h.delta_cents !== null && h.delta_cents !== undefined
                          ? (h.delta_cents > 0 ? "+" : "") + h.delta_cents
                          : "—"}
                      </TableCell>
                      <TableCell className="font-mono text-[10px]">{h.actor_user_id?.slice(0, 8) ?? "—"}</TableCell>
                      <TableCell>
                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-6 w-6"
                          onClick={() => setRunDetail(h)}
                          title={isRunSummary(h) ? "Ver execução" : "Ver diff / detalhes"}
                        >
                          {isRunSummary(h) ? <Eye className="h-3.5 w-3.5" /> : <GitCompare className="h-3.5 w-3.5" />}
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
              </TableBody>
            </Table>
          </div>
          <div className="flex items-center justify-between border-t pt-3">
            <div className="text-xs text-muted-foreground">
              Mostrando {history.length === 0 ? 0 : historyOffset + 1}–{historyOffset + history.length} de {historyTotal}
            </div>
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={historyOffset === 0 || historyLoading}
                onClick={() => setHistoryOffset((o) => Math.max(0, o - PAGE_SIZE))}
              >
                ← Anterior
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={historyOffset + PAGE_SIZE >= historyTotal || historyLoading}
                onClick={() => setHistoryOffset((o) => o + PAGE_SIZE)}
              >
                Próxima →
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Drawer de detalhe de execução (cron/webhook run summary), tentativas bloqueadas e diff de rows regulares */}
      <Dialog open={!!runDetail} onOpenChange={(v) => !v && setRunDetail(null)}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>
              {runDetail?.action === "blocked_attempt"
                ? "Tentativa bloqueada"
                : runDetail?.action === "cron_run_summary"
                ? "Execução automática (cron)"
                : runDetail?.action === "webhook_run_summary"
                ? "Execução (webhook)"
                : runDetail?.action === "drift_detected"
                ? "Divergência com Stripe (drift)"
                : `Detalhe · ${runDetail?.action ?? ""}`}
            </DialogTitle>
            <DialogDescription>
              {runDetail && fmtDate(runDetail.created_at)} · plano {runDetail?.plan_slug ?? "—"} · ator {runDetail?.actor_user_id?.slice(0, 8) ?? "—"}
            </DialogDescription>
          </DialogHeader>
          {runDetail && (
            <RunDetailBody
              row={runDetail}
              history={history}
              cooldowns={singleSyncCooldowns}
              nowMs={now}
              progress={singleSyncProgress}
              onSyncSingle={async (slug, env, reason) => {
                const key = `${slug}|${env}`;
                const until = singleSyncCooldowns[key] ?? 0;
                if (until > Date.now()) {
                  const secs = Math.ceil((until - Date.now()) / 1000);
                  toast.error(`Aguarde ${secs}s antes de re-sincronizar '${slug}' (${env}) novamente.`);
                  return;
                }
                const steps = [
                  "Validando permissões e cooldown",
                  "Consultando preço atual no Stripe",
                  "Aplicando reconciliação (create/update/unchanged)",
                  "Registrando histórico + auditoria",
                ];
                setSingleSyncProgress((prev) => ({ ...prev, [key]: { steps, step: 0, done: false } }));
                // Animação de progresso client-side alinhada às fases reais do
                // syncSinglePlanWithStripe (server fn). Para em `steps.length - 1`
                // e aguarda a resposta real para marcar "done".
                const iv = setInterval(() => {
                  setSingleSyncProgress((prev) => {
                    const cur = prev[key];
                    if (!cur || cur.done || cur.step >= cur.steps.length - 1) return prev;
                    return { ...prev, [key]: { ...cur, step: cur.step + 1 } };
                  });
                }, 600);
                try {
                  const r = (await syncSingleFn({ data: { slug, env, reason } })) as {
                    status: string;
                    stripe_price_id?: string | null;
                  };
                  clearInterval(iv);
                  setSingleSyncCooldowns((prev) => ({ ...prev, [key]: Date.now() + 15_000 }));
                  setSingleSyncProgress((prev) => ({
                    ...prev,
                    [key]: {
                      steps,
                      step: steps.length - 1,
                      done: true,
                      ok: `${r.status}${r.stripe_price_id ? ` · ${r.stripe_price_id}` : ""}`,
                    },
                  }));
                  toast.success(`Plano ${slug}: ${r.status}${r.stripe_price_id ? ` (${r.stripe_price_id})` : ""}`);
                  await reload();
                  // Limpa o progresso do slug após 8s.
                  setTimeout(() => {
                    setSingleSyncProgress((prev) => {
                      if (!prev[key]) return prev;
                      const { [key]: _, ...rest } = prev;
                      return rest;
                    });
                  }, 8_000);
                } catch (e) {
                  clearInterval(iv);
                  const msg = (e as Error).message;
                  const m = /Aguarde (\d+)s/.exec(msg);
                  if (m) {
                    setSingleSyncCooldowns((prev) => ({ ...prev, [key]: Date.now() + Number(m[1]) * 1000 }));
                  }
                  setSingleSyncProgress((prev) => {
                    const cur = prev[key] ?? { steps, step: 0, done: false };
                    return { ...prev, [key]: { ...cur, done: true, error: msg } };
                  });
                  toast.error(msg);
                }
              }}
            />
          )}


          <DialogFooter>
            <Button variant="outline" onClick={() => setRunDetail(null)}>
              Fechar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog: Export execuções (cron / webhook) */}
      <Dialog open={runsExportOpen} onOpenChange={setRunsExportOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Exportar execuções</DialogTitle>
            <DialogDescription>
              Baixe resumos de execuções automáticas (cron) e/ou webhooks do Stripe filtrados por período.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            <div className="grid grid-cols-2 gap-2">
              <div>
                <Label htmlFor="runs-from" className="text-xs">De</Label>
                <Input id="runs-from" type="date" value={runsFrom} onChange={(e) => setRunsFrom(e.target.value)} className="h-9" />
              </div>
              <div>
                <Label htmlFor="runs-to" className="text-xs">Até</Label>
                <Input id="runs-to" type="date" value={runsTo} onChange={(e) => setRunsTo(e.target.value)} className="h-9" />
              </div>
            </div>
            <div>
              <Label className="text-xs">Tipo / Adapter</Label>
              <div className="mt-1 flex flex-wrap gap-2">
                {(["all", "cron", "webhook"] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setRunsType(t)}
                    className={`rounded-full border px-3 py-1 text-xs transition ${
                      runsType === t ? "border-primary bg-primary text-primary-foreground" : "border-input bg-background hover:bg-muted"
                    }`}
                  >
                    {t === "all" ? "Todas" : t === "cron" ? "Cron (agendado)" : "Webhook (Stripe)"}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <Label className="text-xs">Ambiente (marketplace/adapter)</Label>
              <div className="mt-1 flex flex-wrap gap-2">
                {(["all", "sandbox", "live"] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setRunsEnv(t)}
                    className={`rounded-full border px-3 py-1 text-xs transition ${
                      runsEnv === t ? "border-primary bg-primary text-primary-foreground" : "border-input bg-background hover:bg-muted"
                    }`}
                  >
                    {t === "all" ? "Todos" : t === "sandbox" ? "Sandbox / Preview" : "Live / Produção"}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <Label htmlFor="runs-slug" className="text-xs">Filtrar por plano (slug — opcional)</Label>
              <Input
                id="runs-slug"
                value={runsSlug}
                onChange={(e) => setRunsSlug(e.target.value)}
                placeholder="ex.: pro_monthly"
                className="h-9"
              />
              <p className="mt-1 text-[11px] text-muted-foreground">
                Deixe vazio para exportar execuções de todos os planos.
              </p>
            </div>

            <div className="rounded-md border p-2">
              <div className="mb-1 flex items-center justify-between">
                <Label className="text-xs">Colunas do CSV</Label>
                <div className="flex gap-1">
                  <button
                    type="button"
                    className="text-[10px] text-muted-foreground underline"
                    onClick={() => setRunsCsvCols(new Set(RUNS_CSV_COLUMNS.map((c) => c.key)))}
                  >
                    marcar todas
                  </button>
                  <button
                    type="button"
                    className="text-[10px] text-muted-foreground underline"
                    onClick={() => setRunsCsvCols(new Set())}
                  >
                    limpar
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-1">
                {RUNS_CSV_COLUMNS.map((c) => {
                  const checked = runsCsvCols.has(c.key);
                  return (
                    <label key={c.key} className="flex items-center gap-2 text-[11px]">
                      <input
                        type="checkbox"
                        className="h-3 w-3 accent-primary"
                        checked={checked}
                        onChange={() =>
                          setRunsCsvCols((prev) => {
                            const next = new Set(prev);
                            if (next.has(c.key)) next.delete(c.key);
                            else next.add(c.key);
                            return next;
                          })
                        }
                      />
                      <span>{c.label}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          </div>
          <DialogFooter className="flex-col gap-2 sm:flex-row">
            <Button variant="outline" onClick={() => setRunsExportOpen(false)} disabled={!!runsExporting}>
              Cancelar
            </Button>
            {(["csv", "json", "both"] as const).map((fmt) => (
              <Button
                key={fmt}
                variant={fmt === "both" ? "default" : "outline"}
                disabled={!!runsExporting || (fmt !== "json" && runsCsvCols.size === 0)}
                onClick={async () => {
                  setRunsExporting(fmt);
                  try {
                    // Sempre buscamos JSON para gerar o CSV configurável no cliente.
                    const args: any = { format: "json", limit: 5000 };
                    if (runsFrom) args.from = new Date(`${runsFrom}T00:00:00`).toISOString();
                    if (runsTo) args.to = new Date(`${runsTo}T23:59:59.999`).toISOString();
                    args.types = runsType === "all" ? ["cron", "webhook"] : [runsType];
                    if (runsEnv !== "all") args.env = runsEnv;
                    if (runsSlug.trim()) args.slug = runsSlug.trim();
                    const res = (await exportHistoryFn({ data: args })) as { filename: string; content: string; rowCount: number };

                    const envTag = runsEnv === "all" ? "" : `-${runsEnv}`;
                    const slugTag = runsSlug.trim() ? `-${runsSlug.trim()}` : "";
                    const baseName = res.filename
                      .replace("plan-change-history", `plan-runs${envTag}${slugTag}`)
                      .replace(/\.(csv|json)$/i, "");

                    if (fmt === "json" || fmt === "both") {
                      downloadTextContent(`${baseName}.json`, res.content, "application/json");
                    }
                    if (fmt === "csv" || fmt === "both") {
                      const selectedCols = RUNS_CSV_COLUMNS.filter((c) => runsCsvCols.has(c.key));
                      const csv = buildRunsCsvFromJson(res.content, selectedCols);
                      downloadTextContent(`${baseName}.csv`, csv.content, "text/csv;charset=utf-8");
                    }

                    toast.success(
                      fmt === "both"
                        ? `${res.rowCount} execução(ões) exportada(s) como CSV + JSON.`
                        : `${res.rowCount} execução(ões) exportada(s).`
                    );
                  } catch (e) {
                    toast.error((e as Error).message);
                  } finally {
                    setRunsExporting(null);
                  }
                }}
              >
                {runsExporting === fmt ? (
                  <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />
                ) : fmt === "csv" ? (
                  <Download className="mr-2 h-3.5 w-3.5" />
                ) : fmt === "json" ? (
                  <FileJson className="mr-2 h-3.5 w-3.5" />
                ) : (
                  <Download className="mr-2 h-3.5 w-3.5" />
                )}
                {fmt === "both" ? "CSV + JSON" : fmt.toUpperCase()}
              </Button>
            ))}

          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function downloadJsonPayload(name: string, value: unknown) {
  const blob = new Blob([JSON.stringify(value ?? {}, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

function downloadTextContent(name: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

// Escape RFC-4180 CSV; envolve com aspas quando necessário.
function csvEscape(v: unknown): string {
  if (v === null || v === undefined) return "";
  const s = typeof v === "string" ? v : typeof v === "object" ? JSON.stringify(v) : String(v);
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

// Reduz um payload JSON de export (linhas de plan_change_history de cron/webhook)
// a um CSV configurável, aceitando o conjunto de colunas escolhido pelo usuário.
function buildRunsCsvFromJson(
  json: string,
  cols: readonly { key: string; label: string }[],
): { content: string; rowCount: number } {
  let rows: any[];
  try {
    const parsed = JSON.parse(json);
    rows = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.rows) ? parsed.rows : [];
  } catch {
    return { content: cols.map((c) => csvEscape(c.label)).join(",") + "\r\n", rowCount: 0 };
  }
  const header = cols.map((c) => csvEscape(c.label)).join(",");
  const lines = rows.map((r: any) => {
    const v = r?.new_value ?? r?.old_value ?? {};
    const kind = r?.action === "cron_run_summary" ? "cron" : r?.action === "webhook_run_summary" ? "webhook" : (r?.action ?? "");
    const total = Number(v?.total ?? 0);
    const errors = Number(v?.errors ?? 0);
    const status = errors > 0 && total > 0 ? (errors === total ? "error" : "partial") : "ok";
    // Coleta resumida do erro/stack: prioriza `error`/`error_summary` no topo,
    // depois varre `results[]` extraindo mensagens de falha (limitando tamanho).
    let errorSummary = "";
    const topErr = v?.error_summary ?? v?.error ?? r?.new_value?.error ?? "";
    if (topErr) errorSummary = String(topErr);
    if (!errorSummary && Array.isArray(v?.results)) {
      const msgs = v.results
        .filter((x: any) => x && (x.status === "error" || x.error))
        .map((x: any) => `${x.slug ?? x.plan_slug ?? "?"}: ${String(x.error ?? x.message ?? "erro").slice(0, 160)}`);
      errorSummary = msgs.slice(0, 5).join(" | ");
    }
    if (errorSummary.length > 500) errorSummary = errorSummary.slice(0, 497) + "…";
    const map: Record<string, unknown> = {
      created_at: r?.created_at ?? "",
      kind,
      env: v?.env ?? "",
      status,
      duration_ms: v?.duration_ms ?? "",
      total,
      errors,
      blocked: v?.blocked_nearby ?? "",
      reason: v?.correlation_id ?? v?.reason ?? "",
      actor: r?.actor_user_id ?? "",
      plan_slug: r?.plan_slug ?? "",
      error_summary: errorSummary,
    };
    return cols.map((c) => csvEscape(map[c.key])).join(",");
  });
  return { content: [header, ...lines].join("\r\n") + "\r\n", rowCount: rows.length };
}


function DiffPanel({ row }: { row: HistoryRow }) {
  const fmtCents = (v: unknown) => {
    if (typeof v === "number") {
      const sign = v > 0 ? "+" : "";
      return `${sign}${v} centavos (${sign}${(v / 100).toFixed(2)})`;
    }
    return "—";
  };
  const stringify = (v: unknown) => {
    if (v === null || v === undefined) return "—";
    if (typeof v === "object") return JSON.stringify(v, null, 2);
    return String(v);
  };
  return (
    <div className="space-y-3">
      <div className="grid gap-2 text-sm sm:grid-cols-2">
        <div className="rounded-md border border-red-500/30 bg-red-500/5 p-3">
          <div className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-red-600">Antes (old_value)</div>
          <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-words text-[11px]">{stringify(row.old_value)}</pre>
        </div>
        <div className="rounded-md border border-emerald-500/30 bg-emerald-500/5 p-3">
          <div className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-emerald-600">Depois (new_value)</div>
          <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-words text-[11px]">{stringify(row.new_value)}</pre>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3 rounded-md border p-2 text-xs">
        <div>
          <span className="text-muted-foreground">Campo:</span>{" "}
          <code className="rounded bg-muted px-1">{row.field ?? "—"}</code>
        </div>
        <div>
          <span className="text-muted-foreground">Ação:</span>{" "}
          <Badge variant="secondary">{row.action}</Badge>
        </div>
        <div className={row.delta_cents ? (row.delta_cents > 0 ? "text-emerald-600" : "text-red-600") : "text-muted-foreground"}>
          <span className="text-muted-foreground">Delta:</span> {fmtCents(row.delta_cents)}
        </div>
      </div>
    </div>
  );
}

function fmtDurationMs(ms: number | null | undefined): string {
  if (!ms || ms <= 0) return "—";
  if (ms < 1000) return `${ms}ms`;
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(1)}s`;
  const m = Math.floor(s / 60);
  const rest = Math.round(s - m * 60);
  return `${m}m ${rest}s`;
}

function ResyncButton({
  slug,
  env,
  reason,
  cooldowns,
  nowMs,
  onSyncSingle,
  variant = "outline",
  label,
}: {
  slug: string;
  env: "sandbox" | "live";
  reason: string;
  cooldowns: Record<string, number>;
  nowMs: number;
  onSyncSingle: (slug: string, env: "sandbox" | "live", reason?: string) => Promise<void>;
  variant?: "default" | "outline";
  label?: string;
}) {
  const key = `${slug}|${env}`;
  const until = cooldowns[key] ?? 0;
  const remaining = Math.max(0, Math.ceil((until - nowMs) / 1000));
  const disabled = remaining > 0;
  return (
    <Button
      size="sm"
      variant={variant}
      disabled={disabled}
      onClick={() => void onSyncSingle(slug, env, reason.trim() || undefined)}
      title={disabled ? `Aguarde ${remaining}s (cooldown anti-spam)` : `Re-sincronizar ${slug} (${env})`}
      className="gap-1"
    >
      <RefreshCw className="h-3.5 w-3.5" />
      {label ?? `Re-sync ${slug} (${env})`}
      {disabled && <span className="ml-1 rounded bg-background/60 px-1 text-[10px] font-mono">{remaining}s</span>}
    </Button>
  );
}

function findCorrelatedRun(row: HistoryRow, history: HistoryRow[]): HistoryRow | null {
  const isCron = row.action === "cron_run_summary";
  const isWebhook = row.action === "webhook_run_summary";
  if (!isCron && !isWebhook) return null;
  const otherAction = isCron ? "webhook_run_summary" : "cron_run_summary";
  const val = (row.new_value ?? row.old_value) as any;
  const corrId = val?.correlation_id ?? val?.correlationId ?? null;
  const ts = new Date(row.created_at).getTime();

  const candidates = history.filter((h) => h.action === otherAction);
  if (corrId) {
    const byId = candidates.find((h) => {
      const v = (h.new_value ?? h.old_value) as any;
      return (v?.correlation_id ?? v?.correlationId) === corrId;
    });
    if (byId) return byId;
  }
  // Fallback: same env + within ±120s.
  const env = val?.env;
  let best: { row: HistoryRow; diff: number } | null = null;
  for (const c of candidates) {
    const cv = (c.new_value ?? c.old_value) as any;
    if (env && cv?.env && cv.env !== env) continue;
    const diff = Math.abs(new Date(c.created_at).getTime() - ts);
    if (diff > 120_000) continue;
    if (!best || diff < best.diff) best = { row: c, diff };
  }
  return best?.row ?? null;
}

type ProgressMap = Record<string, { steps: string[]; step: number; done: boolean; error?: string; ok?: string }>;

function ResyncProgressPanel({ slug, env, progress }: { slug: string; env: "sandbox" | "live"; progress: ProgressMap }) {
  const key = `${slug}|${env}`;
  const p = progress[key];
  if (!p) return null;
  const total = p.steps.length;
  const done = p.done;
  const pct = done ? 100 : Math.round(((p.step + 1) / total) * 100);
  const bar = p.error ? "bg-red-500" : done ? "bg-emerald-500" : "bg-primary";
  return (
    <div className="rounded-md border p-3 text-xs">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="font-medium">
          Re-sincronizando <code className="rounded bg-muted px-1">{slug}</code> ({env})
        </span>
        <span className="text-muted-foreground">{pct}%</span>
      </div>
      <div className="h-2 w-full overflow-hidden rounded bg-muted">
        <div className={`h-full transition-all duration-300 ${bar}`} style={{ width: `${pct}%` }} />
      </div>
      <ol className="mt-2 space-y-1">
        {p.steps.map((s, i) => {
          const isCurrent = !done && i === p.step;
          const isDone = i < p.step || (done && !p.error);
          const isFailed = done && p.error && i === p.step;
          return (
            <li key={i} className="flex items-center gap-2">
              {isFailed ? (
                <AlertTriangle className="h-3 w-3 text-red-500" />
              ) : isDone ? (
                <CheckCircle2 className="h-3 w-3 text-emerald-500" />
              ) : isCurrent ? (
                <Loader2 className="h-3 w-3 animate-spin text-primary" />
              ) : (
                <span className="inline-block h-3 w-3 rounded-full border" />
              )}
              <span className={isCurrent ? "font-medium" : "text-muted-foreground"}>{s}</span>
            </li>
          );
        })}
      </ol>
      {p.error && (
        <div className="mt-2 rounded border border-red-500/40 bg-red-500/5 p-2 text-[11px] text-red-600">
          Falha: {p.error}
        </div>
      )}
      {p.ok && !p.error && (
        <div className="mt-2 rounded border border-emerald-500/40 bg-emerald-500/5 p-2 text-[11px] text-emerald-700">
          Concluído: {p.ok}
        </div>
      )}
    </div>
  );
}

function RunDetailBody({
  row,
  history,
  cooldowns,
  nowMs,
  onSyncSingle,
  progress,
}: {
  row: HistoryRow;
  history: HistoryRow[];
  cooldowns: Record<string, number>;
  nowMs: number;
  onSyncSingle: (slug: string, env: "sandbox" | "live", reason?: string) => Promise<void>;
  progress: ProgressMap;
}) {
  const value = (row.new_value ?? row.old_value) as any;
  const rawPayload = {
    row_id: row.id,
    created_at: row.created_at,
    action: row.action,
    plan_slug: row.plan_slug,
    plan_id: row.plan_id,
    field: row.field,
    old_value: row.old_value,
    new_value: row.new_value,
    delta_cents: row.delta_cents,
  };
  const stamp = row.id.slice(0, 8);
  const [reason, setReason] = useState("");

  const isRunSummary = row.action === "cron_run_summary" || row.action === "webhook_run_summary";
  const isBlocked = row.action === "blocked_attempt" || row.action === "manual_single_sync_blocked";

  // ── Cabeçalho de resumo visual (status/duração/planos/bloqueios) ─────────────
  const startedAt = value?.started_at ? new Date(value.started_at).getTime() : new Date(row.created_at).getTime();
  const finishedAt = value?.finished_at ? new Date(value.finished_at).getTime() : (isRunSummary && value?.duration_ms ? startedAt + Number(value.duration_ms) : null);
  const durationMs = value?.duration_ms ?? (finishedAt ? finishedAt - startedAt : null);

  const total = Number(value?.total ?? (Array.isArray(value?.results) ? value.results.length : 0));
  const errors = Number(value?.errors ?? 0);
  const finalStatus: "ok" | "error" | "partial" | "blocked" | "info" = isBlocked
    ? "blocked"
    : errors > 0 && total > 0
    ? (errors === total ? "error" : "partial")
    : isRunSummary
    ? "ok"
    : "info";

  // Conta bloqueios correlatos: mesmas janela ±120s.
  const blockedNearby = React.useMemo(() => {
    const ts = new Date(row.created_at).getTime();
    return history.filter((h) => {
      if (h.action !== "blocked_attempt" && h.action !== "manual_single_sync_blocked") return false;
      const diff = Math.abs(new Date(h.created_at).getTime() - ts);
      return diff <= 120_000;
    }).length;
  }, [history, row.created_at]);

  const statusStyles: Record<typeof finalStatus, string> = {
    ok: "bg-emerald-500/10 text-emerald-600 border-emerald-500/30",
    error: "bg-red-500/10 text-red-600 border-red-500/30",
    partial: "bg-amber-500/10 text-amber-600 border-amber-500/30",
    blocked: "bg-amber-500/10 text-amber-600 border-amber-500/30",
    info: "bg-muted text-foreground border-input",
  };
  const statusLabel: Record<typeof finalStatus, string> = {
    ok: "Concluída com sucesso",
    error: "Falhou",
    partial: "Parcial (com erros)",
    blocked: "Bloqueada",
    info: "Registro",
  };

  const SummaryHeader = (
    <div className="grid grid-cols-2 gap-2 rounded-md border p-3 sm:grid-cols-4">
      <div className={`col-span-2 rounded-md border px-3 py-2 sm:col-span-1 ${statusStyles[finalStatus]}`}>
        <div className="text-[10px] uppercase tracking-wide opacity-70">Status final</div>
        <div className="text-sm font-semibold">{statusLabel[finalStatus]}</div>
      </div>
      <div className="rounded-md border p-2">
        <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Duração total</div>
        <div className="text-sm font-semibold">{fmtDurationMs(durationMs)}</div>
      </div>
      <div className="rounded-md border p-2">
        <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Planos afetados</div>
        <div className="text-sm font-semibold">
          {total} {errors > 0 && <span className="text-red-600 text-xs">({errors} erros)</span>}
        </div>
      </div>
      <div className="rounded-md border p-2">
        <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Bloqueios (±2min)</div>
        <div className="text-sm font-semibold">{blockedNearby}</div>
      </div>
    </div>
  );

  // Motivo/parâmetros (input para re-sync manual, sempre disponível para trilha de auditoria).
  const ReasonInput = row.plan_slug && !row.plan_slug.startsWith("__") ? (
    <div>
      <Label htmlFor={`reason-${stamp}`} className="text-xs">
        Motivo / parâmetros para re-sincronização manual (registrado na trilha de auditoria)
      </Label>
      <Textarea
        id={`reason-${stamp}`}
        value={reason}
        onChange={(e) => setReason(e.target.value.slice(0, 500))}
        rows={2}
        placeholder="ex.: corrigir drift após alteração manual no dashboard do Stripe"
        className="mt-1 text-xs"
      />
      <p className="mt-1 text-[10px] text-muted-foreground">
        Cooldown anti-spam: 15s por plano/ambiente, máx. 5 re-sincronizações manuais por minuto.
      </p>
    </div>
  ) : null;

  // ── Branch: tentativa bloqueada / manual_single_sync_blocked ─────────────────
  if (isBlocked) {
    return (
      <div className="space-y-3 text-sm">
        {SummaryHeader}
        <div className="rounded-md border border-amber-500/40 bg-amber-500/5 p-3">
          <div className="font-medium">Motivo: {row.field ?? "—"}</div>
          <div className="text-xs text-muted-foreground">
            Endpoint: <code className="rounded bg-muted px-1">{value?.endpoint ?? value?.block_reason ?? "—"}</code>
          </div>
        </div>
        <DiffPanel row={row} />
        {ReasonInput}
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => downloadJsonPayload(`blocked-${stamp}.json`, rawPayload)}>
            <Download className="mr-2 h-3.5 w-3.5" /> Baixar registro (JSON)
          </Button>
          {row.plan_slug && !row.plan_slug.startsWith("__") && (
            <ResyncButton
              slug={row.plan_slug}
              env={(value?.env as "sandbox" | "live") ?? "sandbox"}
              reason={reason}
              cooldowns={cooldowns}
              nowMs={nowMs}
              onSyncSingle={onSyncSingle}
              variant="default"
              label={`Re-sync ${row.plan_slug} (${value?.env ?? "sandbox"})`}
            />
          )}
        </div>
      </div>
    );
  }

  // ── Branch: cron/webhook run summary ─────────────────────────────────────────
  if (isRunSummary) {
    const results: Array<{ slug: string; status: string; stripe_price_id?: string | null; error?: string }> = Array.isArray(value?.results) ? value.results : [];
    const summary = [
      { label: "Total", value: value?.total ?? results.length },
      { label: "Criados", value: value?.created ?? 0 },
      { label: "Sem mudança", value: value?.unchanged ?? 0 },
      { label: "Ignorados", value: value?.skipped ?? 0 },
      { label: "Erros", value: value?.errors ?? 0 },
    ];
    const statusBadge = (s: string) => {
      if (s === "created") return <Badge variant="default">created</Badge>;
      if (s === "unchanged") return <Badge variant="secondary">unchanged</Badge>;
      if (s === "skipped_free") return <Badge variant="outline">skipped</Badge>;
      if (s === "error") return <Badge variant="destructive">error</Badge>;
      return <Badge variant="secondary">{s}</Badge>;
    };
    const runEnv = (value?.env as "sandbox" | "live") ?? "sandbox";
    const correlated = findCorrelatedRun(row, history);

    return (
      <div className="space-y-3 text-sm">
        {SummaryHeader}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          {summary.map((s) => (
            <div key={s.label} className="rounded-md border p-2">
              <div className="text-[10px] uppercase tracking-wide text-muted-foreground">{s.label}</div>
              <div className="text-lg font-semibold">{s.value}</div>
            </div>
          ))}
        </div>
        {value?.env && (
          <div className="text-xs text-muted-foreground">
            Ambiente: <code className="rounded bg-muted px-1">{value.env}</code>
            {value?.correlation_id && (
              <>
                {" · "}Correlation:{" "}
                <code className="rounded bg-muted px-1 font-mono text-[10px]">{value.correlation_id}</code>
              </>
            )}
          </div>
        )}
        {ReasonInput}
        <div className="max-h-64 overflow-auto rounded border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Plano (slug)</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>stripe_price_id</TableHead>
                <TableHead>Motivo / Erro</TableHead>
                <TableHead className="w-[140px]">Ações</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {results.length === 0 && (
                <TableRow>
                  <TableCell colSpan={5} className="text-center text-xs text-muted-foreground">
                    Sem resultados por plano no payload agregado.
                  </TableCell>
                </TableRow>
              )}
              {results.map((r, i) => (
                <TableRow key={i}>
                  <TableCell className="font-mono text-xs">{r.slug}</TableCell>
                  <TableCell>{statusBadge(r.status)}</TableCell>
                  <TableCell className="font-mono text-[10px]">{r.stripe_price_id ?? "—"}</TableCell>
                  <TableCell className="text-xs text-red-600">{r.error ?? "—"}</TableCell>
                  <TableCell>
                    <ResyncButton
                      slug={r.slug}
                      env={runEnv}
                      reason={reason}
                      cooldowns={cooldowns}
                      nowMs={nowMs}
                      onSyncSingle={onSyncSingle}
                      label="Re-sync"
                    />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        <div className="flex flex-wrap gap-2 border-t pt-3">
          <Button size="sm" variant="outline" onClick={() => downloadJsonPayload(`${row.action}-${stamp}.json`, value ?? {})}>
            <Download className="mr-2 h-3.5 w-3.5" /> Baixar payload da execução (JSON)
          </Button>
          <Button size="sm" variant="outline" onClick={() => downloadJsonPayload(`row-${stamp}.json`, rawPayload)}>
            <FileJson className="mr-2 h-3.5 w-3.5" /> Baixar registro bruto
          </Button>
          <Button
            size="sm"
            onClick={() => {
              const bundle = {
                bundle_generated_at: new Date().toISOString(),
                bundle_version: "1",
                correlation: {
                  correlation_id: value?.correlation_id ?? null,
                  matched_by: value?.correlation_id ? "correlation_id" : correlated ? "time_window_120s" : "none",
                  env: value?.env ?? null,
                },
                cron_run_summary: row.action === "cron_run_summary" ? { row: rawPayload, payload: value } : (correlated && correlated.action === "cron_run_summary" ? { row: { id: correlated.id, created_at: correlated.created_at, action: correlated.action, plan_slug: correlated.plan_slug }, payload: correlated.new_value ?? correlated.old_value } : null),
                webhook_run_summary: row.action === "webhook_run_summary" ? { row: rawPayload, payload: value } : (correlated && correlated.action === "webhook_run_summary" ? { row: { id: correlated.id, created_at: correlated.created_at, action: correlated.action, plan_slug: correlated.plan_slug }, payload: correlated.new_value ?? correlated.old_value } : null),
              };
              downloadJsonPayload(`plan-run-bundle-${stamp}.json`, bundle);
            }}
            title={correlated ? "Baixa o par correlacionado cron+webhook" : "Baixa apenas esta execução (nenhum par correlacionado encontrado)"}
          >
            <Download className="mr-2 h-3.5 w-3.5" />
            Baixar pacote correlacionado (.json)
            {!correlated && <Badge variant="outline" className="ml-2 text-[10px]">sem par</Badge>}
          </Button>
        </div>
        <details className="rounded border p-2">
          <summary className="cursor-pointer text-xs text-muted-foreground">Payload agregado</summary>
          <pre className="mt-2 max-h-56 overflow-auto text-[11px]">{JSON.stringify(value ?? {}, null, 2)}</pre>
        </details>
      </div>
    );
  }

  // ── Branch: linhas regulares (edição, drift, price_updated, single_sync…) ────
  const showResync = !!row.plan_slug && !row.plan_slug.startsWith("__") && !!row.plan_id;
  return (
    <div className="space-y-3 text-sm">
      {SummaryHeader}
      <DiffPanel row={row} />
      {ReasonInput}
      <div className="flex flex-wrap gap-2 border-t pt-3">
        <Button size="sm" variant="outline" onClick={() => downloadJsonPayload(`row-${stamp}.json`, rawPayload)}>
          <Download className="mr-2 h-3.5 w-3.5" /> Baixar registro (JSON)
        </Button>
        {showResync && (
          <>
            <ResyncButton slug={row.plan_slug} env="sandbox" reason={reason} cooldowns={cooldowns} nowMs={nowMs} onSyncSingle={onSyncSingle} variant="default" />
            <ResyncButton slug={row.plan_slug} env="live" reason={reason} cooldowns={cooldowns} nowMs={nowMs} onSyncSingle={onSyncSingle} label={`Re-sync ${row.plan_slug} (live)`} />
          </>
        )}
      </div>
      {showResync && (
        <div className="mt-2 space-y-2">
          <ResyncProgressPanel slug={row.plan_slug} env="sandbox" progress={progress} />
          <ResyncProgressPanel slug={row.plan_slug} env="live" progress={progress} />
        </div>
      )}
    </div>

  );
}


function formatVal(v: unknown): string {
  if (v === null || v === undefined) return "—";
  if (typeof v === "object") return JSON.stringify(v).slice(0, 60);
  return String(v);
}
