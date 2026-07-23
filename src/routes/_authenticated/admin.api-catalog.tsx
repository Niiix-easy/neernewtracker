/**
 * /admin/api-catalog — catálogo de endpoints HTTP da aplicação.
 *
 * Novidades desta iteração:
 *  - Persistência dos resultados de "Testar autenticação" em localStorage,
 *    com histórico das últimas execuções por rota+viewport (comparação
 *    entre execuções e destaque de mudança de status).
 *  - Timeout configurável e política de retry com backoff exponencial
 *    (evita travar o painel em requisições lentas / intermitentes).
 */
import { createFileRoute, useNavigate, useSearch } from "@tanstack/react-router";
import { zodValidator, fallback } from "@tanstack/zod-adapter";
import { z } from "zod";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Copy, Search, Check, ExternalLink, ShieldCheck, Loader2, Info, History, Trash2, Download, RefreshCw, ChevronDown, ChevronRight, Archive, ImageIcon, RotateCw, Link2 } from "lucide-react";
import { toast } from "sonner";
import {
  ResponsiveContainer, LineChart, Line, XAxis, YAxis, Tooltip as RTooltip, Legend, CartesianGrid,
} from "recharts";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { Progress } from "@/components/ui/progress";
import { useRequireRole } from "@/lib/require-role";
import { supabase } from "@/integrations/supabase/client";
import { downloadSvg, downloadPngFromSvg } from "@/lib/chart-export";
import { generateCompareReport } from "@/lib/api-catalog-compare-pdf";
import { buildExtendedHistoryCsv } from "@/lib/api-catalog-compare-csv";

// TTL cache leve para o histórico da nuvem (30s). Invalidado ao rodar
// nova execução ou clicar em "Recarregar nuvem".
const CLOUD_CACHE_TTL_MS = 30_000;
const _cloudCache = new Map<string, { ts: number; data: Record<string, HistoryEntry[]> | HistoryEntry[] }>();
export function invalidateCloudHistoryCache(routeKey?: string) {
  if (routeKey) _cloudCache.delete(`route:${routeKey}`);
  else _cloudCache.clear();
}

export const Route = createFileRoute("/_authenticated/admin/api-catalog")({
  ssr: false,
  validateSearch: zodValidator(z.object({
    hstatus: fallback(z.string(), "").default(""),
    hviewports: fallback(z.string(), "").default(""),
    hflags: fallback(z.string(), "").default(""),
    htags: fallback(z.string(), "").default(""),
    hq: fallback(z.string(), "").default(""),
    cmpA: fallback(z.string(), "").default(""),
    cmpB: fallback(z.string(), "").default(""),
    cmpVp: fallback(z.string(), "").default(""),
    cmpStatus: fallback(z.string(), "").default(""),
    cmpScale: fallback(z.string(), "").default(""),
    cmpDpi: fallback(z.string(), "").default(""),
    cmpMaxKb: fallback(z.string(), "").default(""),


  })),
  head: () => ({
    meta: [
      { title: "Catálogo de APIs — Admin" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: ApiCatalogPage,
});

type ApiAuth = "public" | "signed" | "admin" | "user";
type ApiEntry = {
  method: "GET" | "POST" | "PATCH" | "DELETE" | "OPTIONS";
  path: string;
  category: "Admin" | "Webhooks" | "Streaming" | "Monitors" | "Hooks" | "PWA" | "Pixel" | "Payments";
  auth: ApiAuth;
  description: string;
};

type TestResult = {
  status: number;
  ok: boolean;
  expected: string;
  body: string;
  headers: Record<string, string>;
  ranAt: number;
  durationMs: number;
  attempts: number;
  viewport: string;
  previouslyFailed?: boolean;
  recovered?: boolean;
  timedOut?: boolean;
  changed?: boolean;
  previousStatus?: number;
};

type HistoryEntry = Pick<
  TestResult,
  "status" | "ok" | "ranAt" | "durationMs" | "attempts" | "viewport" | "timedOut"
> & {
  id?: string;
  source?: "local" | "cloud";
  headers?: Record<string, string>;
  body?: string;
  expected?: string;
  notes?: string;
  tags?: string[];
  changed?: boolean;
  recovered?: boolean;
  previousStatus?: number | null;
};

const ENTRIES: ApiEntry[] = [
  { method: "GET", path: "/api/admin", category: "Admin", auth: "admin", description: "Índice das rotas administrativas." },
  { method: "GET", path: "/api/admin/users", category: "Admin", auth: "admin", description: "Lista usuários." },
  { method: "PATCH", path: "/api/admin/users", category: "Admin", auth: "admin", description: "Altera role de um usuário." },
  { method: "GET", path: "/api/admin/audit", category: "Admin", auth: "admin", description: "Log de auditoria paginado." },
  { method: "POST", path: "/api/public/webhooks/:provider", category: "Webhooks", auth: "signed", description: "Ingestão pública (Stripe, etc.) com HMAC + idempotência." },
  { method: "GET", path: "/api/public/webhooks/:provider", category: "Webhooks", auth: "admin", description: "Inspeção de logs e falhas por provider." },
  { method: "POST", path: "/api/public/webhooks/:provider?action=reprocess&id=<id>", category: "Webhooks", auth: "admin", description: "Reprocessa entrega falha preservando idempotência." },
  { method: "POST", path: "/api/public/webhooks/marketplace/:platform", category: "Webhooks", auth: "signed", description: "Webhook por marketplace (Hotmart, Kiwify, Eduzz, etc.)." },
  { method: "POST", path: "/api/public/payments/webhook", category: "Payments", auth: "signed", description: "Webhook oficial de pagamentos (Stripe)." },
  { method: "POST", path: "/api/public/payments/webhook-mock", category: "Payments", auth: "signed", description: "Mock para testes em staging." },
  { method: "GET", path: "/api/public/apis-stream", category: "Streaming", auth: "user", description: "SSE — status agregado das integrações." },
  { method: "GET", path: "/api/public/audit-stream", category: "Streaming", auth: "admin", description: "SSE — auditoria sensível em tempo real." },
  { method: "GET", path: "/api/public/marketplace-status-stream", category: "Streaming", auth: "user", description: "SSE — status por marketplace." },
  { method: "GET", path: "/api/public/module-health-stream", category: "Streaming", auth: "user", description: "SSE — saúde dos módulos (SEFAZ, Slack, Cron)." },
  { method: "GET", path: "/api/public/plans-sync-stream", category: "Streaming", auth: "admin", description: "SSE — sincronização de planos Stripe." },
  { method: "GET", path: "/api/public/monitors/duplicate-rate", category: "Monitors", auth: "signed", description: "Métrica de duplicatas do webhook (Prometheus/JSON)." },
  { method: "POST", path: "/api/public/hooks/evaluate-sales-alerts", category: "Hooks", auth: "signed", description: "Cron — avalia alertas de queda de vendas." },
  { method: "POST", path: "/api/public/hooks/fiscal-sync", category: "Hooks", auth: "signed", description: "Cron — sincroniza deep-links fiscais (SEFAZ)." },
  { method: "POST", path: "/api/public/hooks/lgpd-cleanup", category: "Hooks", auth: "signed", description: "Cron — expira requests LGPD antigos." },
  { method: "POST", path: "/api/public/hooks/marketplace-sync", category: "Hooks", auth: "signed", description: "Cron — sincroniza vendas por marketplace." },
  { method: "POST", path: "/api/public/hooks/plans-sync", category: "Hooks", auth: "signed", description: "Cron — reconcilia planos com Stripe." },
  { method: "POST", path: "/api/public/hooks/retention-cleanup", category: "Hooks", auth: "signed", description: "Cron — retenção/limpeza por tabela." },
  { method: "POST", path: "/api/public/hooks/retry-notifications", category: "Hooks", auth: "signed", description: "Cron — reenvio agendado de notificações falhas." },
  { method: "POST", path: "/api/public/hooks/security-rescan", category: "Hooks", auth: "signed", description: "Cron — re-scan de segurança." },
  { method: "POST", path: "/api/public/pixel", category: "Pixel", auth: "public", description: "Ingestão de eventos do Pixel (UTM, pageviews, cliques)." },
  { method: "GET", path: "/api/public/pixel", category: "Pixel", auth: "public", description: "Diagnóstico do endpoint do Pixel." },
  { method: "GET", path: "/api/public/pwa-manifest", category: "PWA", auth: "public", description: "Manifest dinâmico do PWA." },
];

const AUTH_BADGE: Record<ApiAuth, { label: string; variant: "default" | "secondary" | "destructive" | "outline" }> = {
  public: { label: "público", variant: "secondary" },
  signed: { label: "HMAC", variant: "outline" },
  user: { label: "usuário", variant: "default" },
  admin: { label: "admin", variant: "destructive" },
};

const METHOD_COLOR: Record<ApiEntry["method"], string> = {
  GET: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
  POST: "bg-blue-500/15 text-blue-700 dark:text-blue-400",
  PATCH: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  DELETE: "bg-red-500/15 text-red-700 dark:text-red-400",
  OPTIONS: "bg-muted text-muted-foreground",
};

const CACHE_KEY = "nertracker.apiCatalog.results.v2";
const HISTORY_KEY = "nertracker.apiCatalog.history.v2";
const OPTS_KEY = "nertracker.apiCatalog.opts.v1";
const MAX_HISTORY = 10;

function keyOf(e: ApiEntry) {
  return `${e.method}-${e.path}`;
}

function viewportTag(): string {
  if (typeof window === "undefined") return "ssr";
  return `${window.innerWidth}x${window.innerHeight}`;
}

function validateExpectation(auth: ApiAuth, status: number): boolean {
  if (auth === "public") return status < 400;
  if (auth === "user") return status < 400 || status === 405;
  if (auth === "admin") return status < 400 || status === 401 || status === 403;
  if (auth === "signed") return status === 401 || status === 403;
  return false;
}

function buildCurl(entry: ApiEntry, origin: string, token: string | null): string {
  const url = `${origin}${entry.path}`;
  const parts = [`curl -i -X ${entry.method} '${url}'`];
  if (entry.auth === "user" || entry.auth === "admin") {
    parts.push(`  -H 'Authorization: Bearer ${token ?? "<SEU_TOKEN>"}'`);
  }
  if (entry.auth === "signed") {
    parts.push(`  -H 'x-webhook-signature: <HMAC_SHA256_DO_BODY>'`);
    parts.push(`  -H 'content-type: application/json'`);
    parts.push(`  --data '{"example":true}'`);
  }
  if (entry.method !== "GET" && entry.auth !== "signed") {
    parts.push(`  -H 'content-type: application/json'`);
  }
  return parts.join(" \\\n");
}

function loadJSON<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function saveJSON(key: string, value: unknown) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* quota */
  }
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(t);
  }
}

function ApiCatalogPage() {
  useRequireRole("admin", "/resumo");
  const [query, setQuery] = useState("");
  const [copied, setCopied] = useState<string | null>(null);
  const [testing, setTesting] = useState<string | null>(null);
  const [results, setResults] = useState<Record<string, TestResult>>(() => loadJSON(CACHE_KEY, {}));
  const [history, setHistory] = useState<Record<string, HistoryEntry[]>>(() => loadJSON(HISTORY_KEY, {}));
  const [detailKey, setDetailKey] = useState<string | null>(null);
  const [historyKey, setHistoryKey] = useState<string | null>(null);
  const [runningBatch, setRunningBatch] = useState<"none" | "all" | "failures" | "changed">("none");
  const cancelBatch = useRef(false);
  const [cloudHistory, setCloudHistory] = useState<Record<string, HistoryEntry[]>>({});
  const [loadingCloud, setLoadingCloud] = useState(false);

  const initialOpts = loadJSON<{ timeoutMs: number; retries: number }>(OPTS_KEY, { timeoutMs: 8000, retries: 1 });
  const [timeoutMs, setTimeoutMs] = useState(initialOpts.timeoutMs);
  const [retries, setRetries] = useState(initialOpts.retries);

  useEffect(() => saveJSON(CACHE_KEY, results), [results]);
  useEffect(() => saveJSON(HISTORY_KEY, history), [history]);
  useEffect(() => saveJSON(OPTS_KEY, { timeoutMs, retries }), [timeoutMs, retries]);

  const origin = typeof window !== "undefined" ? window.location.origin : "";

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return ENTRIES;
    return ENTRIES.filter(
      (e) =>
        e.path.toLowerCase().includes(q) ||
        e.description.toLowerCase().includes(q) ||
        e.category.toLowerCase().includes(q) ||
        e.method.toLowerCase().includes(q),
    );
  }, [query]);

  const grouped = useMemo(() => {
    const map = new Map<string, ApiEntry[]>();
    for (const e of filtered) {
      if (!map.has(e.category)) map.set(e.category, []);
      map.get(e.category)!.push(e);
    }
    return Array.from(map.entries());
  }, [filtered]);

  const detailEntry = useMemo(
    () => (detailKey ? ENTRIES.find((e) => keyOf(e) === detailKey) ?? null : null),
    [detailKey],
  );
  const historyEntry = useMemo(
    () => (historyKey ? ENTRIES.find((e) => keyOf(e) === historyKey) ?? null : null),
    [historyKey],
  );

  async function copyText(text: string, label: string, tag?: string) {
    try {
      await navigator.clipboard.writeText(text);
      if (tag) {
        setCopied(tag);
        setTimeout(() => setCopied((c) => (c === tag ? null : c)), 1500);
      }
      toast.success(label);
    } catch {
      toast.error("Não foi possível copiar");
    }
  }

  async function testAuth(entry: ApiEntry): Promise<TestResult | null> {
    if (entry.path.includes(":")) {
      toast.info("Rota com parâmetro dinâmico — teste manual");
      return null;
    }
    const key = keyOf(entry);
    setTesting(key);
    const startedAt = Date.now();
    const vp = viewportTag();
    try {
      const headers: Record<string, string> = {};
      let expected = "";
      if (entry.auth === "user" || entry.auth === "admin") {
        const { data } = await supabase.auth.getSession();
        const token = data.session?.access_token;
        if (!token) {
          toast.error("Sem sessão ativa para testar");
          return null;
        }
        headers.Authorization = `Bearer ${token}`;
        expected = entry.auth === "admin" ? "200 (admin) ou 401/403" : "200/204";
      } else if (entry.auth === "signed") {
        expected = "401 (sem HMAC deve ser rejeitado)";
      } else {
        expected = "200/204";
      }
      const method = entry.method === "GET" ? "GET" : "OPTIONS";

      let attempt = 0;
      let lastErr: unknown = null;
      let res: Response | null = null;
      let timedOut = false;
      const maxAttempts = Math.max(1, retries + 1);
      while (attempt < maxAttempts) {
        attempt++;
        try {
          res = await fetchWithTimeout(`${origin}${entry.path}`, { method, headers }, timeoutMs);
          lastErr = null;
          break;
        } catch (err) {
          lastErr = err;
          timedOut = (err as { name?: string })?.name === "AbortError";
          if (attempt < maxAttempts) {
            const backoff = Math.min(2000, 250 * 2 ** (attempt - 1));
            await new Promise((r) => setTimeout(r, backoff));
          }
        }
      }

      const prev = results[key];
      if (!res) {
        const msg = timedOut ? `Timeout após ${timeoutMs}ms` : lastErr instanceof Error ? lastErr.message : String(lastErr);
        const result: TestResult = {
          status: 0,
          ok: false,
          expected,
          body: msg,
          headers: {},
          ranAt: Date.now(),
          durationMs: Date.now() - startedAt,
          attempts: attempt,
          viewport: vp,
          timedOut,
          previouslyFailed: prev ? !prev.ok : false,
          recovered: false,
        };
        setResults((r) => ({ ...r, [key]: result }));
        pushHistory(key, result);
        toast.error(timedOut ? "Timeout" : "Falha de rede", { description: `${attempt} tentativa(s) — ${msg}` });
        return result;
      }

      const text = await res.text().catch(() => "");
      const respHeaders: Record<string, string> = {};
      res.headers.forEach((v, k) => {
        respHeaders[k] = v;
      });
      const ok = validateExpectation(entry.auth, res.status);
      const statusChanged = !!(prev && prev.status !== res.status);
      const result: TestResult = {
        status: res.status,
        ok,
        expected,
        body: text.slice(0, 400),
        headers: respHeaders,
        ranAt: Date.now(),
        durationMs: Date.now() - startedAt,
        attempts: attempt,
        viewport: vp,
        previouslyFailed: prev ? !prev.ok : false,
        recovered: prev ? !prev.ok && ok : false,
        changed: statusChanged,
        previousStatus: prev?.status,
      };
      setResults((r) => ({ ...r, [key]: result }));
      pushHistory(key, result);
      persistCloud(entry, result).catch(() => {});
      if (result.recovered) {
        toast.success(`✓ Recuperado: ${entry.path}`, { description: `Status ${res.status} · ${attempt} tentativa(s)` });
      } else if (statusChanged) {
        toast.message(`${res.status} · ${entry.path}`, { description: `mudou de ${prev!.status} para ${res.status}` });
      } else {
        toast[ok ? "success" : "error"](`${res.status} · ${entry.path}`, { description: expected });
      }
      return result;
    } finally {
      setTesting(null);
    }
  }

  function pushHistory(key: string, r: TestResult) {
    setHistory((h) => {
      const prev = h[key] ?? [];
      const next: HistoryEntry[] = [
        { status: r.status, ok: r.ok, ranAt: r.ranAt, durationMs: r.durationMs, attempts: r.attempts, viewport: r.viewport, timedOut: r.timedOut, headers: r.headers, body: r.body, expected: r.expected, source: "local" as const },
        ...prev,
      ].slice(0, MAX_HISTORY);
      return { ...h, [key]: next };
    });
  }

  async function persistCloud(entry: ApiEntry, r: TestResult) {
    const { data: sess } = await supabase.auth.getSession();
    const uid = sess.session?.user?.id;
    if (!uid) return;
    // Table added via migration; types may not be regenerated yet.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (supabase as any).from("api_catalog_test_runs").insert({
      user_id: uid,
      route_key: keyOf(entry),
      method: entry.method,
      path: entry.path,
      auth_kind: entry.auth,
      status: r.status,
      ok: r.ok,
      expected: r.expected,
      body_snippet: r.body,
      headers: r.headers,
      viewport: r.viewport,
      duration_ms: r.durationMs,
      attempts: r.attempts,
      timed_out: !!r.timedOut,
      previous_status: r.previousStatus ?? null,
      changed: !!r.changed,
      recovered: !!r.recovered,
      ran_at: new Date(r.ranAt).toISOString(),
    });
    invalidateCloudHistoryCache(keyOf(entry));
  }

  async function loadCloudHistory(routeKey?: string, opts?: { force?: boolean }) {
    const cacheKey = routeKey ? `route:${routeKey}` : "all";
    const cached = _cloudCache.get(cacheKey);
    const now = Date.now();
    if (!opts?.force && cached && now - cached.ts < CLOUD_CACHE_TTL_MS) {
      if (routeKey) setCloudHistory((prev) => ({ ...prev, [routeKey]: (cached.data as HistoryEntry[]) ?? [] }));
      else setCloudHistory(cached.data as Record<string, HistoryEntry[]>);
      return;
    }
    setLoadingCloud(true);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let q: any = (supabase as any).from("api_catalog_test_runs").select("*").order("ran_at", { ascending: false }).limit(routeKey ? 50 : 500);
      if (routeKey) q = q.eq("route_key", routeKey);
      const { data, error } = await q;
      if (error) throw error;
      const grouped: Record<string, HistoryEntry[]> = {};
      for (const row of data ?? []) {
        const key = row.route_key as string;
        (grouped[key] ||= []).push({
          id: row.id,
          source: "cloud",
          status: row.status,
          ok: row.ok,
          ranAt: new Date(row.ran_at).getTime(),
          durationMs: row.duration_ms,
          attempts: row.attempts,
          viewport: row.viewport,
          timedOut: row.timed_out,
          headers: row.headers ?? {},
          body: row.body_snippet ?? "",
          expected: row.expected ?? "",
          notes: row.notes ?? "",
          tags: row.tags ?? [],
          changed: !!row.changed,
          recovered: !!row.recovered,
          previousStatus: row.previous_status,
        });
      }
      if (routeKey) {
        _cloudCache.set(cacheKey, { ts: now, data: grouped[routeKey] ?? [] });
        setCloudHistory((prev) => ({ ...prev, [routeKey]: grouped[routeKey] ?? [] }));
      } else {
        _cloudCache.set(cacheKey, { ts: now, data: grouped });
        setCloudHistory(grouped);
      }
    } catch (err) {
      toast.error("Falha ao carregar histórico da nuvem", { description: (err as Error).message });
    } finally {
      setLoadingCloud(false);
    }
  }

  useEffect(() => { loadCloudHistory().catch(() => {}); }, []);

  function clearAll() {
    setResults({});
    setHistory({});
    toast.success("Cache e histórico local limpos (nuvem preservada)");
  }

  async function runBatch(mode: "all" | "failures" | "changed") {
    cancelBatch.current = false;
    setRunningBatch(mode);
    try {
      const list = filtered.filter((e) => {
        if (e.path.includes(":")) return false;
        const prev = results[keyOf(e)];
        if (mode === "failures") return !prev || !prev.ok;
        if (mode === "changed") return !!prev && (prev.changed || prev.recovered);
        return true;
      });
      if (!list.length) {
        const msg = mode === "failures" ? "Nenhuma falha registrada" : mode === "changed" ? "Nenhum endpoint alterado desde a última execução" : "Nada para testar";
        toast.info(msg);
        return;
      }
      let recovered = 0;
      for (const e of list) {
        if (cancelBatch.current) break;
        const r = await testAuth(e);
        if (r?.recovered) recovered++;
      }
      const label = mode === "failures" ? " (só falhas)" : mode === "changed" ? " (só alterados)" : "";
      toast.success(`Testes concluídos${label}`, {
        description: recovered ? `${recovered} endpoint(s) voltaram a passar` : `${list.length} rota(s) testada(s)`,
      });
    } finally {
      setRunningBatch("none");
    }
  }

  const failuresCount = useMemo(
    () => Object.values(results).filter((r) => !r.ok).length,
    [results],
  );
  const changedCount = useMemo(
    () => Object.values(results).filter((r) => r.changed || r.recovered).length,
    [results],
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Catálogo de APIs"
        description="Endpoints HTTP disponíveis na aplicação — use com curl, integrações ou seu próprio backend."
      />

      <Card>
        <CardContent className="pt-6">
          <div className="flex flex-wrap items-center gap-2">
            <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
            <Input
              placeholder="Buscar por path, método, categoria…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              data-testid="api-catalog-search"
              className="min-w-[220px] flex-1"
            />
            <Badge variant="secondary">{filtered.length} rotas</Badge>
            {failuresCount > 0 && (
              <Badge variant="destructive" data-testid="api-catalog-failures-count">
                {failuresCount} falha(s)
              </Badge>
            )}
            {changedCount > 0 && (
              <Badge variant="outline" data-testid="api-catalog-changed-count">
                {changedCount} alterado(s)
              </Badge>
            )}
            <Button size="sm" variant="outline" data-testid="api-catalog-test-all"
              disabled={runningBatch !== "none"} onClick={() => runBatch("all")}>
              {runningBatch === "all" ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="mr-1 h-3.5 w-3.5" />}
              Testar todos
            </Button>
            <Button size="sm" variant="outline" data-testid="api-catalog-test-failures"
              disabled={runningBatch !== "none" || failuresCount === 0} onClick={() => runBatch("failures")}>
              {runningBatch === "failures" ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="mr-1 h-3.5 w-3.5" />}
              Testar apenas falhas
            </Button>
            <Button size="sm" variant="outline" data-testid="api-catalog-test-changed"
              disabled={runningBatch !== "none" || changedCount === 0} onClick={() => runBatch("changed")}>
              {runningBatch === "changed" ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="mr-1 h-3.5 w-3.5" />}
              Testar somente alterados
            </Button>
            {runningBatch !== "none" && (
              <Button size="sm" variant="ghost" onClick={() => { cancelBatch.current = true; }}>
                Cancelar
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={clearAll} data-testid="api-catalog-clear-cache">
              <Trash2 className="mr-1 h-3.5 w-3.5" /> Limpar cache
            </Button>
          </div>

          <div className="mt-3 flex flex-wrap items-end gap-4 text-xs">
            <div className="flex flex-col gap-1">
              <Label htmlFor="cat-timeout" className="text-[11px] text-muted-foreground">Timeout (ms)</Label>
              <Input id="cat-timeout" type="number" min={500} max={60000} step={500}
                value={timeoutMs} onChange={(e) => setTimeoutMs(Math.max(500, Number(e.target.value) || 8000))}
                data-testid="api-catalog-timeout" className="h-8 w-28" />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="cat-retries" className="text-[11px] text-muted-foreground">Retries (backoff)</Label>
              <Input id="cat-retries" type="number" min={0} max={5} step={1}
                value={retries} onChange={(e) => setRetries(Math.max(0, Math.min(5, Number(e.target.value) || 0)))}
                data-testid="api-catalog-retries" className="h-8 w-20" />
            </div>
            <p className="ml-auto max-w-md text-[11px] text-muted-foreground">
              Base URL: <code className="rounded bg-muted px-1.5 py-0.5">{origin || "(preview)"}</code> — resultados
              e histórico são persistidos em <code>localStorage</code> por rota + viewport ({viewportTag()}).
            </p>
          </div>
        </CardContent>
      </Card>

      <RouteSummaryCard
        entries={ENTRIES}
        cloudHistory={cloudHistory}
        localHistory={history}
        runningBatch={runningBatch}
        onRerun={(entry) => testAuth(entry)}
        onOpenHistory={(key) => setHistoryKey(key)}
      />

      {grouped.map(([category, list]) => (
        <Card key={category} data-testid={`api-catalog-group-${category}`}>
          <CardHeader>
            <CardTitle className="text-base">{category}</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-sm">
                <thead>
                  <tr className="border-b text-left text-xs uppercase text-muted-foreground">
                    <th className="py-2 pr-3">Método</th>
                    <th className="py-2 pr-3">Path</th>
                    <th className="py-2 pr-3">Auth</th>
                    <th className="py-2 pr-3">Descrição</th>
                    <th className="py-2 pr-3 text-right">Ações</th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((e) => {
                    const key = keyOf(e);
                    const result = results[key];
                    const hist = history[key] ?? [];
                    const changed = hist.length >= 2 && hist[0].status !== hist[1].status;
                    return (
                    <tr key={key} className="border-b last:border-0">
                      <td className="py-2 pr-3">
                        <span className={`rounded px-2 py-0.5 font-mono text-xs font-semibold ${METHOD_COLOR[e.method]}`}>
                          {e.method}
                        </span>
                      </td>
                      <td className="py-2 pr-3">
                        <code className="whitespace-nowrap font-mono text-xs">{e.path}</code>
                        {result && (
                          <div
                            data-testid={`api-catalog-result-${key}`}
                            className={`mt-1 text-[10px] font-mono ${result.ok ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400"}`}
                          >
                            → {result.status || "ERR"} · {result.durationMs}ms · {result.attempts}x
                            {result.timedOut && <span className="ml-1 rounded bg-amber-500/20 px-1">timeout</span>}
                            {result.recovered && <span className="ml-1 rounded bg-emerald-500/20 px-1">recuperado</span>}
                            {changed && !result.recovered && <span className="ml-1 rounded bg-blue-500/20 px-1">mudou</span>}
                          </div>
                        )}
                      </td>
                      <td className="py-2 pr-3">
                        <Badge variant={AUTH_BADGE[e.auth].variant}>{AUTH_BADGE[e.auth].label}</Badge>
                      </td>
                      <td className="py-2 pr-3 text-muted-foreground">{e.description}</td>
                      <td className="py-2 pr-3 text-right">
                        <div className="flex justify-end gap-1">
                          <Button size="sm" variant="ghost" onClick={() => testAuth(e)}
                            disabled={testing === key || e.path.includes(":")}
                            data-testid={`api-catalog-test-${key}`}
                            aria-label={`Testar autenticação ${e.method} ${e.path}`} title="Testar autenticação">
                            {testing === key ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="h-3.5 w-3.5" />}
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => setHistoryKey(key)}
                            disabled={hist.length === 0}
                            data-testid={`api-catalog-history-${key}`}
                            aria-label={`Histórico ${e.method} ${e.path}`} title="Histórico de execuções">
                            <History className="h-3.5 w-3.5" />
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => setDetailKey(key)}
                            data-testid={`api-catalog-detail-${key}`}
                            aria-label={`Detalhes ${e.method} ${e.path}`} title="Ver detalhes / cURL">
                            <Info className="h-3.5 w-3.5" />
                          </Button>
                          <Button size="sm" variant="ghost"
                            onClick={() => copyText(`${origin}${e.path}`, "URL copiada", e.path)}
                            data-testid={`api-catalog-copy-${key}`}
                            aria-label={`Copiar URL ${e.method} ${e.path}`}>
                            {copied === e.path ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                          </Button>
                          {e.auth === "public" && !e.path.includes(":") && (
                            <Button size="sm" variant="ghost" asChild aria-label={`Abrir ${e.path}`}>
                              <a href={e.path} target="_blank" rel="noreferrer">
                                <ExternalLink className="h-3.5 w-3.5" />
                              </a>
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      ))}

      <Sheet open={!!detailKey} onOpenChange={(o) => !o && setDetailKey(null)}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-lg" data-testid="api-catalog-detail-panel">
          {detailEntry && (
            <DetailPanel
              entry={detailEntry}
              result={results[keyOf(detailEntry)] ?? null}
              origin={origin}
              onCopy={copyText}
              onTest={() => testAuth(detailEntry)}
              testing={testing === keyOf(detailEntry)}
            />
          )}
        </SheetContent>
      </Sheet>

      <Sheet
        open={!!historyKey}
        onOpenChange={(o) => {
          if (!o) setHistoryKey(null);
          else if (historyKey) loadCloudHistory(historyKey).catch(() => {});
        }}
      >
        <SheetContent className="w-full overflow-y-auto sm:max-w-2xl" data-testid="api-catalog-history-panel">
          {historyEntry && (
            <HistoryPanel
              entry={historyEntry}
              localItems={history[keyOf(historyEntry)] ?? []}
              cloudItems={cloudHistory[keyOf(historyEntry)] ?? []}
              loadingCloud={loadingCloud}
              onReloadCloud={() => loadCloudHistory(keyOf(historyEntry))}
              onRerun={() => testAuth(historyEntry)}
              rerunning={testing === keyOf(historyEntry)}
              onClear={() => {
                setHistory((h) => {
                  const { [keyOf(historyEntry)]: _, ...rest } = h;
                  return rest;
                });
                setHistoryKey(null);
              }}
            />
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}

function DetailPanel({
  entry, result, origin, onCopy, onTest, testing,
}: {
  entry: ApiEntry;
  result: TestResult | null;
  origin: string;
  onCopy: (text: string, label: string, tag?: string) => void;
  onTest: () => void;
  testing: boolean;
}) {
  const [token, setToken] = useState<string | null>(null);
  useEffect(() => {
    if (entry.auth === "user" || entry.auth === "admin") {
      supabase.auth.getSession().then(({ data }) => setToken(data.session?.access_token ?? null));
    }
  }, [entry.auth]);
  const curl = buildCurl(entry, origin, token);

  return (
    <div className="space-y-4">
      <SheetHeader>
        <SheetTitle className="flex items-center gap-2">
          <span className={`rounded px-2 py-0.5 font-mono text-xs font-semibold ${METHOD_COLOR[entry.method]}`}>{entry.method}</span>
          <code className="text-sm">{entry.path}</code>
        </SheetTitle>
        <SheetDescription>{entry.description}</SheetDescription>
      </SheetHeader>

      <div className="flex items-center gap-2 text-xs">
        <Badge variant={AUTH_BADGE[entry.auth].variant}>{AUTH_BADGE[entry.auth].label}</Badge>
        <Badge variant="outline">{entry.category}</Badge>
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold">Resultado do teste</h3>
          <Button size="sm" variant="outline" onClick={onTest} disabled={testing || entry.path.includes(":")}
            data-testid="api-catalog-detail-run">
            {testing ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="mr-1 h-3.5 w-3.5" />}
            Executar agora
          </Button>
        </div>
        {result ? (
          <div className="rounded border p-3 text-xs">
            <div className={result.ok ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400"}>
              <strong>Status:</strong> {result.status || "ERR"} — esperado {result.expected}
              {result.recovered && <span className="ml-2 rounded bg-emerald-500/20 px-1.5 py-0.5">recuperado</span>}
              {result.timedOut && <span className="ml-2 rounded bg-amber-500/20 px-1.5 py-0.5">timeout</span>}
            </div>
            <div className="mt-1 text-muted-foreground">
              {new Date(result.ranAt).toLocaleString()} · {result.durationMs}ms · {result.attempts} tentativa(s) · viewport {result.viewport}
            </div>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">Nenhum teste executado ainda.</p>
        )}
      </div>

      {result && Object.keys(result.headers).length > 0 && (
        <div className="space-y-1">
          <h3 className="text-sm font-semibold">Headers de resposta</h3>
          <div className="max-h-48 overflow-auto rounded border" data-testid="api-catalog-detail-headers">
            <table className="w-full text-xs">
              <tbody>
                {Object.entries(result.headers).map(([k, v]) => (
                  <tr key={k} className="border-b last:border-0">
                    <td className="whitespace-nowrap bg-muted/50 px-2 py-1 font-mono font-semibold">{k}</td>
                    <td className="break-all px-2 py-1 font-mono">{v}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {result?.body && (
        <div className="space-y-1">
          <h3 className="text-sm font-semibold">Corpo (primeiros 400 chars)</h3>
          <pre className="max-h-48 overflow-auto rounded border bg-muted/40 p-2 text-[11px]" data-testid="api-catalog-detail-body">
            {result.body}
          </pre>
        </div>
      )}

      <div className="space-y-1">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold">Exemplo cURL</h3>
          <Button size="sm" variant="ghost"
            onClick={() => onCopy(curl, "cURL copiado", `curl-${keyOf(entry)}`)}
            data-testid="api-catalog-detail-copy-curl">
            <Copy className="mr-1 h-3.5 w-3.5" /> Copiar
          </Button>
        </div>
        <pre className="overflow-auto rounded border bg-muted/40 p-2 text-[11px]" data-testid="api-catalog-detail-curl">
{curl}
        </pre>
      </div>
    </div>
  );
}

type StatusFilter = "all" | "changed" | "recovered" | "timeout" | "error" | "ok";
type SortKey = "ranAt" | "status" | "durationMs" | "attempts" | "viewport";
type SortDir = "asc" | "desc";

function statusMatches(h: HistoryEntry, f: StatusFilter): boolean {
  switch (f) {
    case "all": return true;
    case "changed": return !!h.changed;
    case "recovered": return !!h.recovered;
    case "timeout": return !!h.timedOut;
    case "error": return !h.ok;
    case "ok": return !!h.ok;
  }
}

function downloadBlob(name: string, mime: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const a = document.createElement("a");
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5_000);
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));
}

function buildCompareJSON(entry: ApiEntry, a: HistoryEntry, b: HistoryEntry) {
  const headerKeys = Array.from(new Set([...Object.keys(a.headers ?? {}), ...Object.keys(b.headers ?? {})])).sort();
  const headerDiff = headerKeys.map((k) => {
    const va = a.headers?.[k] ?? ""; const vb = b.headers?.[k] ?? "";
    const state = va === vb ? "=" : !vb ? "add" : !va ? "remove" : "change";
    return { key: k, previous: vb, current: va, state };
  });
  return {
    route: { method: entry.method, path: entry.path, category: entry.category, auth: entry.auth },
    current: { ranAt: new Date(a.ranAt).toISOString(), viewport: a.viewport, status: a.status, ok: a.ok, durationMs: a.durationMs, body: a.body ?? "", notes: a.notes ?? "", tags: a.tags ?? [] },
    previous: { ranAt: new Date(b.ranAt).toISOString(), viewport: b.viewport, status: b.status, ok: b.ok, durationMs: b.durationMs, body: b.body ?? "", notes: b.notes ?? "", tags: b.tags ?? [] },
    statusDelta: a.status === b.status ? null : { from: b.status, to: a.status },
    headerDiff,
    bodyChanged: (a.body ?? "") !== (b.body ?? ""),
  };
}

function buildCompareHTML(entry: ApiEntry, a: HistoryEntry, b: HistoryEntry): string {
  const j = buildCompareJSON(entry, a, b);
  const headerRows = j.headerDiff.map((h) => `<tr><td><code>${escapeHtml(h.key)}</code></td><td>${escapeHtml(h.previous || "—")}</td><td>${escapeHtml(h.current || "—")}</td><td class="s-${h.state}">${h.state}</td></tr>`).join("");
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Comparação — ${escapeHtml(entry.method)} ${escapeHtml(entry.path)}</title>
<style>body{font-family:-apple-system,Segoe UI,sans-serif;max-width:1000px;margin:2rem auto;padding:0 1rem;color:#111}
h1{margin:.2rem 0}.meta{color:#6b7280;font-size:.85rem}
table{border-collapse:collapse;width:100%;margin:.5rem 0;font-size:13px}
th,td{border:1px solid #e5e7eb;padding:.4rem .6rem;text-align:left;vertical-align:top}
th{background:#f3f4f6}.s-add{color:#059669}.s-remove{color:#dc2626}.s-change{color:#d97706}.s-\\==color:#6b7280
.grid{display:grid;grid-template-columns:1fr 1fr;gap:.5rem}pre{background:#f9fafb;padding:.5rem;overflow:auto;font-size:12px;max-height:280px}
.delta{font-weight:600}</style></head><body>
<h1>Comparação de execuções</h1>
<p class="meta"><code>${escapeHtml(entry.method)} ${escapeHtml(entry.path)}</code> · gerado em ${new Date().toISOString()}</p>
<h2>Δ Status</h2>
<p class="delta">${j.statusDelta ? `${j.statusDelta.from} → ${j.statusDelta.to}` : `= sem mudança (${j.current.status})`}</p>
<h2>Execuções</h2>
<div class="grid">
<div><h3>Anterior</h3><p class="meta">${j.previous.ranAt} · viewport ${escapeHtml(j.previous.viewport)}</p><p>status <b>${j.previous.status}</b> · ${j.previous.durationMs}ms</p>${j.previous.notes ? `<p><i>${escapeHtml(j.previous.notes)}</i></p>` : ""}${(j.previous.tags||[]).length ? `<p>tags: ${(j.previous.tags||[]).map((t: string) => `<code>${escapeHtml(t)}</code>`).join(" ")}</p>` : ""}</div>
<div><h3>Atual</h3><p class="meta">${j.current.ranAt} · viewport ${escapeHtml(j.current.viewport)}</p><p>status <b>${j.current.status}</b> · ${j.current.durationMs}ms</p>${j.current.notes ? `<p><i>${escapeHtml(j.current.notes)}</i></p>` : ""}${(j.current.tags||[]).length ? `<p>tags: ${(j.current.tags||[]).map((t: string) => `<code>${escapeHtml(t)}</code>`).join(" ")}</p>` : ""}</div>
</div>
<h2>Δ Headers</h2>
<table><thead><tr><th>Header</th><th>Anterior</th><th>Atual</th><th>Δ</th></tr></thead><tbody>${headerRows || `<tr><td colspan="4">nenhum</td></tr>`}</tbody></table>
<h2>Δ Corpo</h2>
${j.bodyChanged ? `<div class="grid"><pre>${escapeHtml(j.previous.body || "(vazio)")}</pre><pre>${escapeHtml(j.current.body || "(vazio)")}</pre></div>` : `<p class="meta">= corpo idêntico</p>`}
</body></html>`;
}

function csvEscape(v: unknown): string {
  const s = v === null || v === undefined ? "" : String(v);
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n;]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

function buildHistoryCSV(entry: ApiEntry, items: HistoryEntry[]): string {
  const cols = ["ranAt", "source", "status", "ok", "durationMs", "attempts", "viewport", "timedOut", "changed", "recovered", "previousStatus", "expected", "notes", "tags", "body"];
  const head = ["route_method", "route_path", ...cols].map(csvEscape).join(",");
  const lines = items.map((h) => [
    entry.method, entry.path,
    new Date(h.ranAt).toISOString(),
    h.source ?? "local", h.status, h.ok, h.durationMs, h.attempts, h.viewport,
    !!h.timedOut, !!h.changed, !!h.recovered, h.previousStatus ?? "",
    h.expected ?? "", h.notes ?? "", (h.tags ?? []).join("|"), (h.body ?? "").replace(/\s+/g, " ").slice(0, 400),
  ].map(csvEscape).join(","));
  return "\ufeff" + [head, ...lines].join("\n") + "\n";
}

function buildHistoryJSON(entry: ApiEntry, items: HistoryEntry[]): string {
  return JSON.stringify({
    exportedAt: new Date().toISOString(),
    route: { method: entry.method, path: entry.path, category: entry.category, auth: entry.auth },
    count: items.length,
    items: items.map((h) => ({
      ranAt: new Date(h.ranAt).toISOString(),
      source: h.source ?? "local",
      status: h.status,
      ok: h.ok,
      durationMs: h.durationMs,
      attempts: h.attempts,
      viewport: h.viewport,
      flags: {
        timedOut: !!h.timedOut,
        changed: !!h.changed,
        recovered: !!h.recovered,
      },
      previousStatus: h.previousStatus ?? null,
      expected: h.expected ?? null,
      notes: h.notes ?? "",
      tags: h.tags ?? [],
      headers: h.headers ?? {},
      body: (h.body ?? "").slice(0, 4000),
    })),
  }, null, 2);
}

type DiffSummary = {
  perViewport: Record<string, { changed: number; recovered: number; timeout: number; error: number; total: number }>;
  totals: { changed: number; recovered: number; timeout: number; error: number; total: number };
};

function summarize(items: HistoryEntry[]): DiffSummary {
  const perViewport: DiffSummary["perViewport"] = {};
  const totals = { changed: 0, recovered: 0, timeout: 0, error: 0, total: 0 };
  for (const h of items) {
    const vp = h.viewport || "?";
    const bucket = (perViewport[vp] ||= { changed: 0, recovered: 0, timeout: 0, error: 0, total: 0 });
    bucket.total++; totals.total++;
    if (h.changed) { bucket.changed++; totals.changed++; }
    if (h.recovered) { bucket.recovered++; totals.recovered++; }
    if (h.timedOut) { bucket.timeout++; totals.timeout++; }
    if (!h.ok) { bucket.error++; totals.error++; }
  }
  return { perViewport, totals };
}

function HistoryPanel({
  entry, localItems, cloudItems, loadingCloud, onReloadCloud, onClear, onRerun, rerunning,
}: {
  entry: ApiEntry;
  localItems: HistoryEntry[];
  cloudItems: HistoryEntry[];
  loadingCloud: boolean;
  onReloadCloud: () => void;
  onClear: () => void;
  onRerun?: () => void | Promise<unknown>;
  rerunning?: boolean;
}) {
  const merged = useMemo(() => {
    const seen = new Set<number>();
    const all: HistoryEntry[] = [];
    for (const it of cloudItems) { seen.add(Math.floor(it.ranAt / 1000)); all.push(it); }
    for (const it of localItems) if (!seen.has(Math.floor(it.ranAt / 1000))) all.push(it);
    return all;
  }, [cloudItems, localItems]);

  // Filtros persistidos na URL (compartilháveis). status/viewports/flags/tags como CSV.
  const search = useSearch({ from: "/_authenticated/admin/api-catalog" });
  const navigate = useNavigate({ from: "/_authenticated/admin/api-catalog" });

  const csvToSet = (s: string) => new Set(s.split(",").map((x) => x.trim()).filter(Boolean));
  const [statusSet, setStatusSet] = useState<Set<string>>(() => csvToSet(search.hstatus));
  const [viewportSet, setViewportSet] = useState<Set<string>>(() => csvToSet(search.hviewports));
  const [flagSet, setFlagSet] = useState<Set<string>>(() => csvToSet(search.hflags));
  const [tagSet, setTagSet] = useState<Set<string>>(() => csvToSet(search.htags));
  const [textFilter, setTextFilter] = useState(search.hq);

  const [sortKey, setSortKey] = useState<SortKey>("ranAt");
  const [sortDir, setSortDir] = useState<SortDir>("desc");
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState<number>(20);


  // Auto-refresh
  const [autoRefreshSec, setAutoRefreshSec] = useState(0); // 0 = off
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [archiving, setArchiving] = useState(false);
  const [archiveDays, setArchiveDays] = useState(30);
  const [maxKeep, setMaxKeep] = useState(200);

  useEffect(() => {
    if (autoRefreshSec <= 0) return;
    const id = setInterval(() => onReloadCloud(), autoRefreshSec * 1000);
    return () => clearInterval(id);
  }, [autoRefreshSec, onReloadCloud]);

  const setToCsv = (s: Set<string>) => Array.from(s).join(",");
  // Sync filtros -> URL (replace, para não poluir histórico)
  useEffect(() => {
    navigate({
      replace: true,
      search: ((prev: Record<string, unknown>) => ({
        ...prev,
        hstatus: setToCsv(statusSet),
        hviewports: setToCsv(viewportSet),
        hflags: setToCsv(flagSet),
        htags: setToCsv(tagSet),
        hq: textFilter,
      })) as never,
    });
  }, [statusSet, viewportSet, flagSet, tagSet, textFilter, navigate]);

  const viewports = useMemo(() => {
    const set = new Set<string>();
    merged.forEach((h) => set.add(h.viewport));
    return Array.from(set).sort();
  }, [merged]);

  const allTags = useMemo(() => {
    const set = new Set<string>();
    merged.forEach((h) => (h.tags ?? []).forEach((t) => set.add(t)));
    return Array.from(set).sort();
  }, [merged]);

  const matchStatus = (h: HistoryEntry) => {
    if (statusSet.size === 0) return true;
    return Array.from(statusSet).some((s) => statusMatches(h, s as StatusFilter));
  };
  const matchFlags = (h: HistoryEntry) => {
    if (flagSet.size === 0) return true;
    if (flagSet.has("changed") && !h.changed) return false;
    if (flagSet.has("recovered") && !h.recovered) return false;
    if (flagSet.has("timeout") && !h.timedOut) return false;
    if (flagSet.has("error") && h.ok) return false;
    return true;
  };

  const filtered = useMemo(() => {
    const txt = textFilter.trim().toLowerCase();
    const arr = merged.filter((h) => {
      if (!matchStatus(h)) return false;
      if (viewportSet.size > 0 && !viewportSet.has(h.viewport)) return false;
      if (!matchFlags(h)) return false;
      if (tagSet.size > 0) {
        const hs = (h.tags ?? []).map((t) => t.toLowerCase());
        const wanted = Array.from(tagSet).map((t) => t.toLowerCase());
        if (!wanted.some((w) => hs.some((t) => t.includes(w)))) return false;
      }
      if (txt) {
        const hay = `${h.notes ?? ""} ${h.body ?? ""} ${h.expected ?? ""} ${(h.tags ?? []).join(" ")}`.toLowerCase();
        if (!hay.includes(txt)) return false;
      }
      return true;
    });
    arr.sort((x, y) => {
      const dir = sortDir === "asc" ? 1 : -1;
      const va = (x as unknown as Record<string, unknown>)[sortKey] as string | number;
      const vb = (y as unknown as Record<string, unknown>)[sortKey] as string | number;
      if (va === vb) return 0;
      return (va > vb ? 1 : -1) * dir;
    });
    return arr;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [merged, statusSet, viewportSet, flagSet, tagSet, textFilter, sortKey, sortDir]);

  useEffect(() => { setPage(0); }, [statusSet, viewportSet, flagSet, tagSet, textFilter, sortKey, sortDir]);

  const toggleSetItem = (setter: React.Dispatch<React.SetStateAction<Set<string>>>, val: string) => {
    setter((cur) => {
      const next = new Set(cur);
      if (next.has(val)) next.delete(val); else next.add(val);
      return next;
    });
  };

  const clearAllFilters = () => {
    setStatusSet(new Set()); setViewportSet(new Set()); setFlagSet(new Set());
    setTagSet(new Set()); setTextFilter("");
  };

  const summary = useMemo(() => summarize(filtered), [filtered]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const pageItems = filtered.slice(page * pageSize, page * pageSize + pageSize);

  const [selected, setSelected] = useState<string[]>(() => [search.cmpA, search.cmpB].filter(Boolean));
  const idOf = (h: HistoryEntry) => h.id ?? `local-${h.ranAt}`;

  // Persist compare pair na URL para links compartilháveis.
  useEffect(() => {
    navigate({
      replace: true,
      search: ((prev: Record<string, unknown>) => ({ ...prev, cmpA: selected[0] ?? "", cmpB: selected[1] ?? "" })) as never,
    });
  }, [selected, navigate]);

  function toggle(id: string) {
    setSelected((cur) => {
      if (cur.includes(id)) return cur.filter((x) => x !== id);
      if (cur.length >= 2) return [cur[1], id];
      return [...cur, id];
    });
  }

  function toggleExpand(id: string) {
    setExpanded((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  const [a, b] = useMemo(() => {
    const sel = selected.map((id) => merged.find((h) => idOf(h) === id)).filter(Boolean) as HistoryEntry[];
    sel.sort((x, y) => y.ranAt - x.ranAt);
    return [sel[0], sel[1]] as [HistoryEntry | undefined, HistoryEntry | undefined];
  }, [selected, merged]);

  function toggleSort(key: SortKey) {
    if (sortKey === key) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else { setSortKey(key); setSortDir("desc"); }
  }

  function exportCompareJSON() {
    if (!a || !b) return;
    const safe = entry.path.replace(/[^a-z0-9]+/gi, "_").slice(0, 60);
    downloadBlob(`compare_${safe}_${a.ranAt}.json`, "application/json", JSON.stringify(buildCompareJSON(entry, a, b), null, 2));
  }
  function exportCompareHTML() {
    if (!a || !b) return;
    const safe = entry.path.replace(/[^a-z0-9]+/gi, "_").slice(0, 60);
    downloadBlob(`compare_${safe}_${a.ranAt}.html`, "text/html", buildCompareHTML(entry, a, b));
  }

  function exportHistoryCSV() {
    if (!filtered.length) { toast.info("Nada para exportar"); return; }
    const safe = entry.path.replace(/[^a-z0-9]+/gi, "_").slice(0, 60);
    downloadBlob(`history_${safe}_${Date.now()}.csv`, "text/csv;charset=utf-8", buildHistoryCSV(entry, filtered));
    toast.success(`Exportadas ${filtered.length} execuções (CSV)`);
  }

  function exportHistoryJSON() {
    if (!filtered.length) { toast.info("Nada para exportar"); return; }
    const safe = entry.path.replace(/[^a-z0-9]+/gi, "_").slice(0, 60);
    downloadBlob(`history_${safe}_${Date.now()}.json`, "application/json", buildHistoryJSON(entry, filtered));
    toast.success(`Exportadas ${filtered.length} execuções (JSON)`);
  }

  const cloudRow = (h: HistoryEntry) => h.source === "cloud" && h.id;

  async function saveMeta(h: HistoryEntry, patch: { notes?: string; tags?: string[] }) {
    if (!cloudRow(h)) {
      toast.error("Apenas execuções em nuvem podem receber notas/tags");
      return;
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error } = await (supabase as any)
      .from("api_catalog_test_runs")
      .update(patch)
      .eq("id", h.id);
    if (error) { toast.error("Falha ao salvar", { description: error.message }); return; }
    toast.success("Nota/tags salvas");
    onReloadCloud();
  }

  async function archiveOld() {
    if (!confirm(`Arquivar execuções em nuvem com mais de ${archiveDays} dias desta rota?`)) return;
    setArchiving(true);
    try {
      const cutoff = new Date(Date.now() - archiveDays * 86400_000).toISOString();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error, count } = await (supabase as any)
        .from("api_catalog_test_runs")
        .delete({ count: "exact" })
        .eq("route_key", keyOf(entry))
        .lt("ran_at", cutoff);
      if (error) throw error;
      toast.success(`${count ?? 0} execuções arquivadas`);
      onReloadCloud();
    } catch (err) {
      toast.error("Falha ao arquivar", { description: (err as Error).message });
    } finally {
      setArchiving(false);
    }
  }

  async function trimExcess() {
    if (!confirm(`Manter apenas as ${maxKeep} execuções mais recentes desta rota (nuvem)?`)) return;
    setArchiving(true);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any)
        .from("api_catalog_test_runs")
        .select("id, ran_at")
        .eq("route_key", keyOf(entry))
        .order("ran_at", { ascending: false });
      if (error) throw error;
      const ids = ((data ?? []) as Array<{ id: string }>).slice(maxKeep).map((r) => r.id);
      if (!ids.length) { toast.info("Nada a remover"); return; }
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error: delErr } = await (supabase as any)
        .from("api_catalog_test_runs").delete().in("id", ids);
      if (delErr) throw delErr;
      toast.success(`${ids.length} execuções antigas removidas`);
      onReloadCloud();
    } catch (err) {
      toast.error("Falha no trim", { description: (err as Error).message });
    } finally {
      setArchiving(false);
    }
  }

  const sortArrow = (k: SortKey) => sortKey === k ? (sortDir === "asc" ? " ▲" : " ▼") : "";

  return (
    <div className="space-y-4">
      <SheetHeader>
        <SheetTitle className="flex items-center gap-2">
          <span className={`rounded px-2 py-0.5 font-mono text-xs font-semibold ${METHOD_COLOR[entry.method]}`}>{entry.method}</span>
          <code className="text-sm">{entry.path}</code>
        </SheetTitle>
        <SheetDescription>
          {filtered.length}/{merged.length} exec — nuvem ({cloudItems.length}) · local ({localItems.length}). Selecione até 2 para comparar.
        </SheetDescription>
      </SheetHeader>

      {/* Resumo em destaque */}
      <div className="rounded border bg-muted/30 p-3" data-testid="api-catalog-history-summary" aria-live="polite">
        <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
          <span className="font-semibold">Resumo (filtro atual):</span>
          <Badge variant="outline" className="text-amber-600">changed {summary.totals.changed}</Badge>
          <Badge variant="outline" className="text-emerald-600">recovered {summary.totals.recovered}</Badge>
          <Badge variant="outline" className="text-red-600">error {summary.totals.error}</Badge>
          <Badge variant="outline" className="text-orange-600">timeout {summary.totals.timeout}</Badge>
          <Badge variant="secondary">total {summary.totals.total}</Badge>
        </div>
        {Object.keys(summary.perViewport).length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-[11px]">
              <thead>
                <tr className="text-left text-muted-foreground">
                  <th className="py-0.5 pr-2">Viewport</th>
                  <th className="py-0.5 pr-2">changed</th>
                  <th className="py-0.5 pr-2">recovered</th>
                  <th className="py-0.5 pr-2">timeout</th>
                  <th className="py-0.5 pr-2">error</th>
                  <th className="py-0.5 pr-2">total</th>
                </tr>
              </thead>
              <tbody>
                {Object.entries(summary.perViewport).sort((x, y) => y[1].total - x[1].total).map(([vp, s]) => (
                  <tr key={vp} className="border-t border-border/40">
                    <td className="py-0.5 pr-2 font-mono">{vp}</td>
                    <td className="py-0.5 pr-2 font-mono text-amber-600">{s.changed}</td>
                    <td className="py-0.5 pr-2 font-mono text-emerald-600">{s.recovered}</td>
                    <td className="py-0.5 pr-2 font-mono text-orange-600">{s.timeout}</td>
                    <td className="py-0.5 pr-2 font-mono text-red-600">{s.error}</td>
                    <td className="py-0.5 pr-2 font-mono">{s.total}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="space-y-2 rounded border bg-background/40 p-2" data-testid="api-catalog-history-filters">
        <div className="flex flex-wrap items-center gap-2">
          <Label className="text-[10px] uppercase text-muted-foreground">Status</Label>
          {(["changed", "recovered", "timeout", "error", "ok"] as const).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => toggleSetItem(setStatusSet, s)}
              className={`rounded-full border px-2 py-0.5 text-[10px] font-medium transition ${statusSet.has(s) ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background hover:bg-muted"}`}
              data-testid={`api-catalog-filter-status-${s}`}
              aria-pressed={statusSet.has(s)}
            >
              {s}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Label className="text-[10px] uppercase text-muted-foreground">Flags</Label>
          {(["changed", "recovered", "timeout", "error"] as const).map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => toggleSetItem(setFlagSet, f)}
              className={`rounded-full border px-2 py-0.5 text-[10px] font-medium transition ${flagSet.has(f) ? "border-amber-600 bg-amber-600 text-white" : "border-border bg-background hover:bg-muted"}`}
              data-testid={`api-catalog-filter-flag-${f}`}
              aria-pressed={flagSet.has(f)}
            >
              {f}
            </button>
          ))}
        </div>
        {viewports.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <Label className="text-[10px] uppercase text-muted-foreground">Viewport</Label>
            {viewports.map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => toggleSetItem(setViewportSet, v)}
                className={`rounded border px-2 py-0.5 font-mono text-[10px] transition ${viewportSet.has(v) ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background hover:bg-muted"}`}
                data-testid={`api-catalog-filter-viewport-${v}`}
                aria-pressed={viewportSet.has(v)}
              >
                {v}
              </button>
            ))}
          </div>
        )}
        {allTags.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <Label className="text-[10px] uppercase text-muted-foreground">Tags</Label>
            {allTags.map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => toggleSetItem(setTagSet, t)}
                className={`rounded border px-2 py-0.5 text-[10px] transition ${tagSet.has(t) ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background hover:bg-muted"}`}
                data-testid={`api-catalog-filter-tag-${t}`}
                aria-pressed={tagSet.has(t)}
              >
                {t}
              </button>
            ))}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Label className="text-[10px] uppercase text-muted-foreground">Busca</Label>
          <Input
            value={textFilter}
            onChange={(e) => setTextFilter(e.target.value)}
            placeholder="notas, corpo, esperado, tags..."
            className="h-7 flex-1 text-xs"
            data-testid="api-catalog-filter-text"
          />
          <Button size="sm" variant="ghost" onClick={clearAllFilters} data-testid="api-catalog-filter-clear">
            Limpar filtros
          </Button>
        </div>
      </div>

      <HistoryCharts items={filtered} />


      <div className="flex flex-wrap items-end justify-end gap-2">
        <div className="flex flex-col gap-1">
          <Label className="text-[10px] uppercase text-muted-foreground">Auto-refresh</Label>
          <select
            className="h-7 rounded border bg-background px-2 text-xs"
            value={autoRefreshSec}
            onChange={(e) => setAutoRefreshSec(Number(e.target.value))}
            data-testid="api-catalog-history-autorefresh"
            aria-label="Intervalo de atualização automática"
          >
            <option value={0}>desligado</option>
            <option value={10}>10s</option>
            <option value={30}>30s</option>
            <option value={60}>60s</option>
            <option value={300}>5min</option>
          </select>
        </div>
        <Button size="sm" variant="ghost" onClick={onReloadCloud} disabled={loadingCloud} data-testid="api-catalog-history-reload">
          {loadingCloud ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="mr-1 h-3.5 w-3.5" />}
          Recarregar
        </Button>
        <Button size="sm" variant="secondary" onClick={exportHistoryCSV} disabled={filtered.length === 0} data-testid="api-catalog-history-export-csv">
          <Download className="mr-1 h-3.5 w-3.5" /> CSV filtrado
        </Button>
        <Button size="sm" variant="secondary" onClick={exportHistoryJSON} disabled={filtered.length === 0} data-testid="api-catalog-history-export-json">
          <Download className="mr-1 h-3.5 w-3.5" /> JSON filtrado
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setSelected([])} disabled={selected.length === 0}>
          Limpar seleção
        </Button>
        <Button size="sm" variant="secondary" onClick={exportCompareJSON} disabled={!a || !b} data-testid="api-catalog-export-compare-json">
          Diff JSON
        </Button>
        <Button size="sm" variant="secondary" onClick={exportCompareHTML} disabled={!a || !b} data-testid="api-catalog-export-compare-html">
          Diff HTML
        </Button>
        <Button size="sm" variant="ghost" onClick={onClear} data-testid="api-catalog-history-clear">
          <Trash2 className="mr-1 h-3.5 w-3.5" /> Limpar local
        </Button>
      </div>

      {/* Arquivamento */}
      <div className="flex flex-wrap items-end gap-2 rounded border border-dashed p-2 text-xs">
        <Archive className="mt-3 h-4 w-4 text-muted-foreground" />
        <div className="flex flex-col gap-1">
          <Label className="text-[10px] uppercase">Arquivar &gt; N dias</Label>
          <Input type="number" min={1} max={365} value={archiveDays}
            onChange={(e) => setArchiveDays(Math.max(1, Number(e.target.value) || 30))}
            className="h-7 w-20 text-xs" data-testid="api-catalog-archive-days" />
        </div>
        <Button size="sm" variant="outline" onClick={archiveOld} disabled={archiving}
          data-testid="api-catalog-archive-old">
          {archiving ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <Archive className="mr-1 h-3.5 w-3.5" />}
          Arquivar antigas
        </Button>
        <div className="flex flex-col gap-1">
          <Label className="text-[10px] uppercase">Manter últimas</Label>
          <Input type="number" min={10} max={5000} step={10} value={maxKeep}
            onChange={(e) => setMaxKeep(Math.max(10, Number(e.target.value) || 200))}
            className="h-7 w-24 text-xs" data-testid="api-catalog-keep-max" />
        </div>
        <Button size="sm" variant="outline" onClick={trimExcess} disabled={archiving}
          data-testid="api-catalog-trim-excess">
          Aplicar limite
        </Button>
        <p className="ml-auto max-w-xs text-[10px] text-muted-foreground">
          Reduz custo e mantém o painel responsivo. Ação irreversível — nuvem apenas.
        </p>
      </div>

      <div className="overflow-auto rounded border">
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b bg-muted/50 text-left">
              <th className="px-2 py-1"><span className="sr-only">Expandir</span></th>
              <th className="px-2 py-1"><span className="sr-only">Selecionar</span></th>
              <th className="cursor-pointer px-2 py-1" onClick={() => toggleSort("ranAt")}>Quando{sortArrow("ranAt")}</th>
              <th className="px-2 py-1">Origem</th>
              <th className="cursor-pointer px-2 py-1" onClick={() => toggleSort("status")}>Status{sortArrow("status")}</th>
              <th className="cursor-pointer px-2 py-1" onClick={() => toggleSort("durationMs")}>Duração{sortArrow("durationMs")}</th>
              <th className="cursor-pointer px-2 py-1" onClick={() => toggleSort("attempts")}>Tent.{sortArrow("attempts")}</th>
              <th className="cursor-pointer px-2 py-1" onClick={() => toggleSort("viewport")}>Viewport{sortArrow("viewport")}</th>
              <th className="px-2 py-1">Flags</th>
              <th className="px-2 py-1">Notas/Tags</th>
            </tr>
          </thead>
          <tbody>
            {pageItems.map((h) => {
              const id = idOf(h);
              const isSel = selected.includes(id);
              const isExp = expanded.has(id);
              return (
                <Fragment key={id}>
                <tr className={`border-b align-top ${isSel ? "bg-primary/5" : ""}`}>

                  <td className="px-1 py-1">
                    <button
                      type="button"
                      onClick={() => toggleExpand(id)}
                      aria-expanded={isExp}
                      aria-label={isExp ? "Recolher detalhes" : "Expandir detalhes"}
                      className="text-muted-foreground hover:text-foreground"
                      data-testid={`api-catalog-history-expand-${id}`}
                    >
                      {isExp ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                    </button>
                  </td>
                  <td className="px-2 py-1">
                    <input
                      type="checkbox"
                      checked={isSel}
                      onChange={() => toggle(id)}
                      aria-label={`Selecionar execução ${new Date(h.ranAt).toLocaleString()}`}
                      data-testid={`api-catalog-history-pick-${id}`}
                    />
                  </td>
                  <td className="px-2 py-1 font-mono">{new Date(h.ranAt).toLocaleString()}</td>
                  <td className="px-2 py-1">
                    <Badge variant={h.source === "cloud" ? "default" : "secondary"} className="text-[10px]">{h.source ?? "local"}</Badge>
                  </td>
                  <td className={`px-2 py-1 font-mono ${h.ok ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400"}`}>
                    {h.status || "ERR"}{h.timedOut && " ⏱"}
                  </td>
                  <td className="px-2 py-1 font-mono">{h.durationMs}ms</td>
                  <td className="px-2 py-1 font-mono">{h.attempts}</td>
                  <td className="px-2 py-1 font-mono">{h.viewport}</td>
                  <td className="px-2 py-1">
                    {h.changed && <Badge variant="outline" className="mr-1 text-[10px] text-amber-600">changed</Badge>}
                    {h.recovered && <Badge variant="outline" className="mr-1 text-[10px] text-emerald-600">recovered</Badge>}
                    {h.timedOut && <Badge variant="outline" className="text-[10px] text-red-600">timeout</Badge>}
                  </td>
                  <td className="min-w-[220px] px-2 py-1">
                    <NoteTagEditor h={h} disabled={!cloudRow(h)} onSave={(patch) => saveMeta(h, patch)} />
                  </td>
                </tr>
                {isExp && (
                  <tr key={`${id}-detail`} className="border-b bg-muted/20">
                    <td colSpan={10} className="px-3 py-2" data-testid={`api-catalog-history-detail-${id}`}>
                      <div className="grid grid-cols-2 gap-3 text-[11px] md:grid-cols-4">
                        <div><span className="text-muted-foreground">Timestamp:</span> <span className="font-mono">{new Date(h.ranAt).toISOString()}</span></div>
                        <div><span className="text-muted-foreground">Duração total:</span> <span className="font-mono">{h.durationMs} ms</span></div>
                        <div><span className="text-muted-foreground">Tentativas:</span> <span className="font-mono">{h.attempts}</span></div>
                        <div><span className="text-muted-foreground">Média/tentativa:</span> <span className="font-mono">{h.attempts ? Math.round(h.durationMs / h.attempts) : 0} ms</span></div>
                        <div><span className="text-muted-foreground">Origem:</span> <span className="font-mono">{h.source ?? "local"}</span></div>
                        <div><span className="text-muted-foreground">Esperado:</span> <span className="font-mono">{h.expected || "—"}</span></div>
                        <div><span className="text-muted-foreground">Status anterior:</span> <span className="font-mono">{h.previousStatus ?? "—"}</span></div>
                        <div><span className="text-muted-foreground">Timed out:</span> <span className="font-mono">{h.timedOut ? "sim" : "não"}</span></div>
                      </div>
                      {h.body && (
                        <details className="mt-2">
                          <summary className="cursor-pointer text-[11px] text-muted-foreground">Corpo (400 chars)</summary>
                          <pre className="mt-1 max-h-32 overflow-auto rounded border bg-background p-2 text-[10px]">{h.body}</pre>
                        </details>
                      )}
                      {Object.keys(h.headers ?? {}).length > 0 && (
                        <details className="mt-2">
                          <summary className="cursor-pointer text-[11px] text-muted-foreground">Headers ({Object.keys(h.headers ?? {}).length})</summary>
                          <div className="mt-1 max-h-32 overflow-auto rounded border bg-background">
                            <table className="w-full text-[10px]">
                              <tbody>
                                {Object.entries(h.headers ?? {}).map(([k, v]) => (
                                  <tr key={k} className="border-b last:border-0">
                                    <td className="whitespace-nowrap bg-muted/40 px-2 py-0.5 font-mono font-semibold">{k}</td>
                                    <td className="break-all px-2 py-0.5 font-mono">{v}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </details>
                      )}
                    </td>
                  </tr>
                )}
                </Fragment>
              );
            })}
            {pageItems.length === 0 && (
              <tr><td colSpan={10} className="px-2 py-4 text-center text-muted-foreground">Nada casa com os filtros atuais.</td></tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2">
          <span className="text-muted-foreground">Página {page + 1} de {pageCount} · {filtered.length} exec</span>
          <Label className="text-[10px] uppercase text-muted-foreground">Tamanho</Label>
          <select
            className="h-7 rounded border bg-background px-1 text-xs"
            value={pageSize}
            onChange={(e) => setPageSize(Number(e.target.value))}
            data-testid="api-catalog-history-page-size"
            aria-label="Itens por página"
          >
            {[20, 50, 100, 200].map((n) => <option key={n} value={n}>{n}/página</option>)}
          </select>
        </div>
        <div className="flex gap-2">
          <Button
            size="sm"
            variant="ghost"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(window.location.href);
                toast.success("Link da comparação copiado");
              } catch { toast.error("Não foi possível copiar"); }
            }}
            disabled={!a || !b}
            data-testid="api-catalog-history-share-link"
          >
            Copiar link
          </Button>
          <Button size="sm" variant="outline" disabled={page === 0} onClick={() => setPage((p) => Math.max(0, p - 1))} data-testid="api-catalog-history-prev">Anterior</Button>
          <Button size="sm" variant="outline" disabled={page + 1 >= pageCount} onClick={() => setPage((p) => Math.min(pageCount - 1, p + 1))} data-testid="api-catalog-history-next">Próxima</Button>
        </div>
      </div>

      {a && b && (
        <div className="space-y-2">
          <CompareView a={a} b={b} entry={entry} allItems={merged} />
          {onRerun && (a.changed || a.recovered || b.changed || b.recovered) && (
            <div className="flex justify-end">
              <Button
                size="sm"
                variant="default"
                onClick={() => onRerun()}
                disabled={!!rerunning}
                data-testid="api-catalog-compare-rerun"
              >
                {rerunning ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <RotateCw className="mr-1 h-3.5 w-3.5" />}
                Reexecutar esta rota (changed/recovered)
              </Button>
            </div>
          )}
        </div>
      )}
      {selected.length === 1 && (
        <p className="text-xs text-muted-foreground">Selecione mais uma execução para gerar o diff.</p>
      )}
    </div>
  );
}


function NoteTagEditor({ h, disabled, onSave }: { h: HistoryEntry; disabled: boolean; onSave: (patch: { notes?: string; tags?: string[] }) => void | Promise<void> }) {
  const [notes, setNotes] = useState(h.notes ?? "");
  const [tagsRaw, setTagsRaw] = useState((h.tags ?? []).join(", "));
  const dirty = notes !== (h.notes ?? "") || tagsRaw !== (h.tags ?? []).join(", ");
  return (
    <div className="space-y-1">
      <Input
        value={notes}
        disabled={disabled}
        onChange={(e) => setNotes(e.target.value)}
        placeholder={disabled ? "somente em execuções cloud" : "nota..."}
        className="h-6 text-[11px]"
        aria-label="Nota da execução"
      />
      <Input
        value={tagsRaw}
        disabled={disabled}
        onChange={(e) => setTagsRaw(e.target.value)}
        placeholder="tag1, tag2"
        className="h-6 text-[11px]"
        aria-label="Tags da execução"
      />
      {!disabled && dirty && (
        <Button
          size="sm"
          variant="secondary"
          className="h-6 text-[10px]"
          onClick={() => onSave({ notes, tags: tagsRaw.split(",").map((t) => t.trim()).filter(Boolean) })}
          data-testid="api-catalog-save-meta"
        >
          Salvar
        </Button>
      )}
    </div>
  );
}

function CompareView({ a, b, entry, allItems }: { a: HistoryEntry; b: HistoryEntry; entry?: ApiEntry; allItems?: HistoryEntry[] }) {
  const search = useSearch({ from: "/_authenticated/admin/api-catalog" }) as {
    cmpVp?: string; cmpStatus?: string; cmpScale?: string; cmpDpi?: string; cmpMaxKb?: string;
  };
  const navigate = useNavigate();

  const vpOverride = search.cmpVp || a.viewport;
  const statusOverride = search.cmpStatus || String(a.status);
  const scale = Math.max(1, Math.min(4, Number(search.cmpScale) || 2));
  const dpi = Number(search.cmpDpi) > 0 ? Number(search.cmpDpi) : 0;
  const maxKb = Number(search.cmpMaxKb) > 0 ? Number(search.cmpMaxKb) : 0;
  const effectiveScale = dpi > 0 ? dpi / 96 : scale;
  const maxBytes = maxKb > 0 ? maxKb * 1024 : undefined;

  const updateSearch = useCallback((patch: Record<string, string>) => {
    navigate({
      replace: true,
      search: ((prev: Record<string, unknown>) => ({ ...prev, ...patch })) as never,
    });
  }, [navigate]);

  const downloadBlobLocal = (name: string, mime: string, body: Blob | string) => {
    const blob = body instanceof Blob ? body : new Blob([body], { type: mime });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url; anchor.download = name;
    document.body.appendChild(anchor); anchor.click(); anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const chartInput = useMemo(() => ({
    method: entry?.method ?? "GET",
    path: entry?.path ?? "/",
    a: {
      ranAt: a.ranAt,
      viewport: vpOverride,
      status: Number(statusOverride) || a.status,
      durationMs: a.durationMs, ok: a.ok, timedOut: a.timedOut,
    },
    b: {
      ranAt: b.ranAt, viewport: b.viewport, status: b.status,
      durationMs: b.durationMs, ok: b.ok, timedOut: b.timedOut,
    },
  }), [entry, a, b, vpOverride, statusOverride]);

  const [previews, setPreviews] = useState<{ tlPng: string; tlSvg: string; hmPng: string; hmSvg: string; pdf: string; csv: string; zip: string }>({
    tlPng: "…", tlSvg: "…", hmPng: "…", hmSvg: "…", pdf: "…", csv: "…", zip: "…",
  });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const mod = await import("@/lib/api-catalog-compare-charts");
      if (cancelled) return;
      const safeRoute = `${chartInput.method}_${chartInput.path}`.replace(/[^a-z0-9]+/gi, "_").replace(/^_+|_+$/g, "");
      setPreviews({
        tlPng: mod.compareChartFilename(chartInput, "timeline", "png"),
        tlSvg: mod.compareChartFilename(chartInput, "timeline", "svg"),
        hmPng: mod.compareChartFilename(chartInput, "heatmap", "png"),
        hmSvg: mod.compareChartFilename(chartInput, "heatmap", "svg"),
        pdf: `compare_${safeRoute}_${a.ranAt}-${b.ranAt}.pdf`,
        csv: `history_${safeRoute}_${a.ranAt}-${b.ranAt}.ext.csv`,
        zip: `compare_${safeRoute}_vp-${chartInput.a.viewport}-vs-${chartInput.b.viewport}_st-${chartInput.a.status}-${chartInput.b.status}_ts-${a.ranAt}-${b.ranAt}.zip`,
      });
    })();
    return () => { cancelled = true; };
  }, [chartInput, a.ranAt, b.ranAt]);

  // Estado de progresso para downloads e ZIP.
  type Phase = "idle" | "preparing" | "generating" | "rendering" | "encoding" | "resizing" | "packing" | "validating" | "finalizing" | "downloading" | "done" | "canceled" | "error";
  const [progress, setProgress] = useState<{ phase: Phase; percent: number; message: string }>({ phase: "idle", percent: 0, message: "" });
  const setPhase = (phase: Phase, percent: number, message: string) =>
    setProgress({ phase, percent, message });
  const phaseLabel: Record<Phase, string> = {
    idle: "", preparing: "Preparando…", generating: "Gerando…", rendering: "Renderizando SVG…",
    encoding: "Gerando PNG…", resizing: "Ajustando ao limite…",
    packing: "Empacotando…", validating: "Validando integridade…",
    finalizing: "Finalizando…",
    downloading: "Preparando download…", done: "Concluído", canceled: "Cancelado", error: "Erro",
  };

  const exportPdf = () => {
    if (!entry) return;
    const blob = generateCompareReport({
      method: entry.method, path: entry.path, category: entry.category, auth: entry.auth,
      a: a as never, b: b as never,
    });
    downloadBlobLocal(previews.pdf, "application/pdf", blob);
  };
  const exportExtendedCsv = () => {
    if (!entry) return;
    const items = (allItems && allItems.length ? allItems : [a, b]) as never[];
    const csv = buildExtendedHistoryCsv(
      { method: entry.method, path: entry.path, category: entry.category, auth: entry.auth },
      items,
    );
    downloadBlobLocal(previews.csv, "text/csv;charset=utf-8", csv);
  };

  const exportCompareChart = async (chart: "timeline" | "heatmap", ext: "png" | "svg") => {
    if (!entry) return;
    try {
      setPhase("preparing", 5, "Preparando…");
      const mod = await import("@/lib/api-catalog-compare-charts");
      setPhase("rendering", 30, phaseLabel.rendering);
      const svg = chart === "timeline"
        ? mod.renderCompareTimelineSvg(chartInput)
        : mod.renderCompareHeatmapSvg(chartInput);
      const name = mod.compareChartFilename(chartInput, chart, ext);
      if (ext === "svg") {
        setPhase("downloading", 90, phaseLabel.downloading);
        downloadBlobLocal(name, "image/svg+xml;charset=utf-8", new Blob([svg], { type: "image/svg+xml;charset=utf-8" }));
        setPhase("done", 100, `${name}`);
        setTimeout(() => setPhase("idle", 0, ""), 1200);
        return;
      }
      const { svgStringToPngBlob } = await import("@/lib/chart-export");
      const blob = await svgStringToPngBlob(svg, {
        scale: effectiveScale,
        maxBytes,
        onProgress: (p, detail) => {
          if (p === "rendering") setPhase("rendering", 45, `Renderizando @ ${detail?.scale?.toFixed(2)}x`);
          if (p === "encoding") setPhase("encoding", 70, phaseLabel.encoding);
          if (p === "resizing") setPhase("resizing", 60, `Reduzindo para ${((detail?.bytes ?? 0) / 1024).toFixed(0)}KB…`);
        },
      });
      setPhase("downloading", 92, phaseLabel.downloading);
      downloadBlobLocal(name, "image/png", blob);
      setPhase("done", 100, `${name} · ${(blob.size / 1024).toFixed(1)}KB`);
      setTimeout(() => setPhase("idle", 0, ""), 1500);
    } catch (e) {
      setPhase("error", 100, (e as Error).message);
      toast.error("Falha ao exportar", { description: (e as Error).message });
    }
  };

  const [bundling, setBundling] = useState(false);
  const cancelBundle = useRef(false);
  const throwIfCanceled = () => {
    if (cancelBundle.current) throw new Error("Exportação cancelada");
  };
  const sha256Hex = async (data: Uint8Array): Promise<string> => {
    const copy = new Uint8Array(data.byteLength);
    copy.set(data);
    const hash = await crypto.subtle.digest("SHA-256", copy.buffer);
    return Array.from(new Uint8Array(hash)).map((b) => b.toString(16).padStart(2, "0")).join("");
  };

  const exportBundleZip = async () => {
    if (!entry) return;
    cancelBundle.current = false;
    setBundling(true);
    try {
      setPhase("preparing", 5, phaseLabel.preparing);
      const [chartsMod, jszipMod, chartExport] = await Promise.all([
        import("@/lib/api-catalog-compare-charts"),
        import("jszip"),
        import("@/lib/chart-export"),
      ]);
      throwIfCanceled();
      const JSZip = jszipMod.default;
      const zip = new JSZip();

      setPhase("packing", 15, "Adicionando PDF…");
      const pdfBlob = generateCompareReport({
        method: entry.method, path: entry.path, category: entry.category, auth: entry.auth,
        a: a as never, b: b as never,
      });
      zip.file(previews.pdf, pdfBlob);
      throwIfCanceled();

      setPhase("packing", 25, "Adicionando CSV estendido…");
      const items = (allItems && allItems.length ? allItems : [a, b]) as never[];
      const csv = buildExtendedHistoryCsv(
        { method: entry.method, path: entry.path, category: entry.category, auth: entry.auth },
        items,
      );
      zip.file(previews.csv, csv);
      throwIfCanceled();

      setPhase("rendering", 35, "Renderizando SVGs…");
      const tlSvg = chartsMod.renderCompareTimelineSvg(chartInput);
      const hmSvg = chartsMod.renderCompareHeatmapSvg(chartInput);
      zip.file(previews.tlSvg, tlSvg);
      zip.file(previews.hmSvg, hmSvg);
      throwIfCanceled();

      setPhase("encoding", 55, "Gerando PNGs…");
      const [tlPng, hmPng] = await Promise.all([
        chartExport.svgStringToPngBlob(tlSvg, { scale: effectiveScale, maxBytes }),
        chartExport.svgStringToPngBlob(hmSvg, { scale: effectiveScale, maxBytes }),
      ]);
      throwIfCanceled();
      zip.file(previews.tlPng, tlPng);
      zip.file(previews.hmPng, hmPng);

      zip.file("README.txt", [
        `NerTracker — Comparativo cmpA/cmpB`,
        `Rota: ${entry.method} ${entry.path}`,
        `A (mais recente): ${new Date(a.ranAt).toISOString()} · viewport ${chartInput.a.viewport} · status ${chartInput.a.status}`,
        `B (anterior):     ${new Date(b.ranAt).toISOString()} · viewport ${chartInput.b.viewport} · status ${chartInput.b.status}`,
        `Escala efetiva: ${effectiveScale.toFixed(2)}x${dpi ? ` (${dpi} DPI)` : ""}`,
        maxBytes ? `Limite por imagem: ${maxKb}KB` : "Sem limite de tamanho",
      ].join("\n"));

      setPhase("packing", 75, "Compactando ZIP…");
      const blob = await zip.generateAsync({ type: "blob" }, (m) => {
        setPhase("packing", 75 + Math.round(m.percent * 0.15), `Compactando ${m.percent.toFixed(0)}%…`);
      });
      throwIfCanceled();

      // Validação pós-geração + checksums SHA-256 por arquivo.
      setPhase("validating", 92, phaseLabel.validating);
      const expected = [previews.pdf, previews.csv, previews.tlSvg, previews.hmSvg, previews.tlPng, previews.hmPng, "README.txt"];
      const rezip = await JSZip.loadAsync(blob);
      const missing = expected.filter((f) => !rezip.files[f]);
      if (missing.length) throw new Error(`Arquivos ausentes no ZIP: ${missing.join(", ")}`);
      const manifest: Array<{ file: string; bytes: number; sha256: string }> = [];
      for (const f of expected) {
        throwIfCanceled();
        const buf = await rezip.files[f].async("uint8array");
        if (!buf || buf.byteLength === 0) throw new Error(`Arquivo vazio: ${f}`);
        const digest = await sha256Hex(buf);
        manifest.push({ file: f, bytes: buf.byteLength, sha256: digest });
      }
      // Anexa manifesto com checksums para auditoria.
      zip.file("MANIFEST.json", JSON.stringify({
        generatedAt: new Date().toISOString(),
        route: `${entry.method} ${entry.path}`,
        cmpA: a.ranAt, cmpB: b.ranAt,
        viewportA: chartInput.a.viewport, viewportB: chartInput.b.viewport,
        statusA: chartInput.a.status, statusB: chartInput.b.status,
        effectiveScale, dpi: dpi || null, maxKb: maxKb || null,
        algorithm: "SHA-256",
        files: manifest,
      }, null, 2));
      setPhase("finalizing", 96, phaseLabel.finalizing);
      const finalBlob = await zip.generateAsync({ type: "blob" });
      throwIfCanceled();

      setPhase("downloading", 98, phaseLabel.downloading);
      downloadBlobLocal(previews.zip, "application/zip", finalBlob);
      const totalKb = (finalBlob.size / 1024).toFixed(1);
      setPhase("done", 100, `${previews.zip} · ${totalKb}KB · ${manifest.length + 1} arquivos · SHA-256 ok`);
      toast.success("ZIP gerado e validado", { description: `${totalKb}KB · ${manifest.length + 1} arquivos · checksums SHA-256` });
      setTimeout(() => setPhase("idle", 0, ""), 2500);
    } catch (e) {
      const msg = (e as Error).message;
      const canceled = msg === "Exportação cancelada";
      setPhase(canceled ? "canceled" : "error", 100, msg);
      if (canceled) {
        toast.info("Exportação cancelada");
        setTimeout(() => setPhase("idle", 0, ""), 1200);
      } else {
        toast.error("Falha ao gerar ZIP", { description: msg });
      }
    } finally {
      cancelBundle.current = false;
      setBundling(false);
    }
  };


  const copyCompareLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      toast.success("Link copiado", { description: "cmpVp/cmpStatus/cmpScale incluídos na URL" });
    } catch (e) {
      toast.error("Não foi possível copiar", { description: (e as Error).message });
    }
  };



  const headerKeys = Array.from(
    new Set([...Object.keys(a.headers ?? {}), ...Object.keys(b.headers ?? {})]),
  ).sort();
  const bodyChanged = (a.body ?? "") !== (b.body ?? "");

  const flagPills = (h: HistoryEntry) => (
    <div className="mt-1 flex flex-wrap gap-1">
      {h.changed && <Badge variant="outline" className="text-[10px] text-amber-600">changed</Badge>}
      {h.recovered && <Badge variant="outline" className="text-[10px] text-emerald-600">recovered</Badge>}
      {h.timedOut && <Badge variant="outline" className="text-[10px] text-orange-600">timeout</Badge>}
      {!h.ok && <Badge variant="outline" className="text-[10px] text-red-600">error</Badge>}
      {h.ok && !h.changed && !h.recovered && !h.timedOut && (
        <Badge variant="outline" className="text-[10px] text-muted-foreground">ok</Badge>
      )}
    </div>
  );
  const viewportDelta = a.viewport === b.viewport
    ? <span className="text-muted-foreground">= viewport {a.viewport}</span>
    : <span className="text-amber-600 dark:text-amber-400">{b.viewport} → {a.viewport}</span>;

  const viewportOptions = Array.from(new Set([a.viewport, b.viewport, vpOverride])).filter(Boolean);
  const statusOptions = Array.from(new Set([String(a.status), String(b.status), statusOverride])).filter(Boolean);

  return (
    <div className="space-y-3 rounded border p-3" data-testid="api-catalog-compare">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Comparação entre execuções</h3>
        {entry && (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="default" onClick={exportBundleZip} disabled={bundling} data-testid="api-catalog-compare-export-zip">
              {bundling ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <Archive className="mr-1 h-3.5 w-3.5" />}
              Exportar tudo (ZIP)
            </Button>
            {bundling && (
              <Button size="sm" variant="ghost" onClick={() => { cancelBundle.current = true; }} data-testid="api-catalog-compare-cancel-zip">
                Cancelar
              </Button>
            )}

            <Button size="sm" variant="outline" onClick={exportPdf} disabled={bundling} data-testid="api-catalog-compare-export-pdf">
              <Download className="mr-1 h-3.5 w-3.5" /> PDF
            </Button>
            <Button size="sm" variant="outline" onClick={exportExtendedCsv} disabled={bundling} data-testid="api-catalog-compare-export-csv-ext">
              <Download className="mr-1 h-3.5 w-3.5" /> CSV estendido
            </Button>
            <Button size="sm" variant="ghost" onClick={copyCompareLink} disabled={bundling} data-testid="api-catalog-compare-copy-link">
              <Link2 className="mr-1 h-3.5 w-3.5" /> Copiar link
            </Button>
          </div>

        )}
      </div>

      {/* Seletores persistidos na URL: viewport / status / escala PNG */}
      <div className="flex flex-wrap items-end gap-3 rounded border bg-muted/30 p-2 text-xs" data-testid="api-catalog-compare-selectors">
        <div className="flex flex-col gap-1">
          <Label className="text-[11px] text-muted-foreground">Viewport (tag no arquivo)</Label>
          <select
            className="h-7 rounded border bg-background px-2 text-xs"
            value={vpOverride}
            onChange={(e) => updateSearch({ cmpVp: e.target.value })}
            data-testid="api-catalog-compare-vp-select"
          >
            {viewportOptions.map((v) => <option key={v} value={v}>{v}</option>)}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <Label className="text-[11px] text-muted-foreground">Status (tag no arquivo)</Label>
          <select
            className="h-7 rounded border bg-background px-2 text-xs"
            value={statusOverride}
            onChange={(e) => updateSearch({ cmpStatus: e.target.value })}
            data-testid="api-catalog-compare-status-select"
          >
            {statusOptions.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <Label className="text-[11px] text-muted-foreground">Escala PNG</Label>
          <select
            className="h-7 rounded border bg-background px-2 text-xs"
            value={String(scale)}
            onChange={(e) => updateSearch({ cmpScale: e.target.value })}
            data-testid="api-catalog-compare-scale-select"
          >
            <option value="1">1x (rápido)</option>
            <option value="2">2x (padrão)</option>
            <option value="3">3x (nítido)</option>
            <option value="4">4x (máx.)</option>
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <Label className="text-[11px] text-muted-foreground">DPI (opcional)</Label>
          <Input
            type="number" min={72} max={600} step={24}
            value={dpi || ""}
            placeholder="—"
            onChange={(e) => updateSearch({ cmpDpi: e.target.value })}
            className="h-7 w-24 text-xs"
            data-testid="api-catalog-compare-dpi-input"
          />
        </div>
        <div className="flex flex-col gap-1">
          <Label className="text-[11px] text-muted-foreground">Máx. por imagem (KB)</Label>
          <Input
            type="number" min={0} step={100}
            value={maxKb || ""}
            placeholder="—"
            onChange={(e) => updateSearch({ cmpMaxKb: e.target.value })}
            className="h-7 w-24 text-xs"
            data-testid="api-catalog-compare-maxkb-input"
          />
        </div>
        <div className="ml-auto text-[10px] text-muted-foreground">
          cmpA={a.ranAt} · cmpB={b.ranAt} · efetivo {effectiveScale.toFixed(2)}x
        </div>
      </div>

      {progress.phase !== "idle" && (
        <div
          className="rounded border bg-muted/20 p-2 text-[11px]"
          role="status"
          aria-live="polite"
          data-testid="api-catalog-compare-progress"
          data-phase={progress.phase}
        >
          <div className="mb-1 flex items-center justify-between">
            <span className="font-medium">{phaseLabel[progress.phase]}</span>
            <span className="text-muted-foreground">{progress.percent}%</span>
          </div>
          <Progress value={progress.percent} className="h-1.5" />
          {progress.message && <div className="mt-1 truncate text-muted-foreground" title={progress.message}>{progress.message}</div>}
        </div>
      )}


      {/* Prévia dos nomes de arquivo antes de baixar */}
      <div className="rounded border bg-muted/20 p-2 text-[11px]" data-testid="api-catalog-compare-filename-preview">
        <div className="mb-1 font-semibold">Prévia dos downloads</div>
        <div className="grid gap-2 md:grid-cols-2">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-muted-foreground">Timeline PNG ({scale}x)</div>
              <div className="truncate font-mono" title={previews.tlPng}>{previews.tlPng}</div>
            </div>
            <Button size="sm" variant="ghost" disabled={bundling} onClick={() => exportCompareChart("timeline", "png")} data-testid="api-catalog-compare-timeline-png">
              <Download className="h-3.5 w-3.5" />
            </Button>
          </div>
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-muted-foreground">Timeline SVG</div>
              <div className="truncate font-mono" title={previews.tlSvg}>{previews.tlSvg}</div>
            </div>
            <Button size="sm" variant="ghost" disabled={bundling} onClick={() => exportCompareChart("timeline", "svg")} data-testid="api-catalog-compare-timeline-svg">
              <Download className="h-3.5 w-3.5" />
            </Button>
          </div>
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-muted-foreground">Heatmap PNG ({scale}x)</div>
              <div className="truncate font-mono" title={previews.hmPng}>{previews.hmPng}</div>
            </div>
            <Button size="sm" variant="ghost" disabled={bundling} onClick={() => exportCompareChart("heatmap", "png")} data-testid="api-catalog-compare-heatmap-png">
              <Download className="h-3.5 w-3.5" />
            </Button>
          </div>
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-muted-foreground">Heatmap SVG</div>
              <div className="truncate font-mono" title={previews.hmSvg}>{previews.hmSvg}</div>
            </div>
            <Button size="sm" variant="ghost" disabled={bundling} onClick={() => exportCompareChart("heatmap", "svg")} data-testid="api-catalog-compare-heatmap-svg">
              <Download className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
        <div className="mt-2 border-t pt-2">
          <div className="text-muted-foreground">Bundle ZIP</div>
          <div className="truncate font-mono" title={previews.zip}>{previews.zip}</div>
        </div>
      </div>

      <div className="text-[11px] font-mono" data-testid="api-catalog-compare-viewport-delta">Δ viewport: {viewportDelta}</div>
      <div className="grid grid-cols-2 gap-3 text-xs">
        <div className="rounded border p-2" data-testid="api-catalog-compare-side-a">
          <div className="text-muted-foreground">Mais recente</div>
          <div className="font-mono">{new Date(a.ranAt).toLocaleString()}</div>
          <div className="font-mono">viewport {a.viewport} · {a.durationMs}ms</div>
          <div className={`font-mono ${a.ok ? "text-emerald-600" : "text-red-600"}`}>status {a.status}</div>
          {flagPills(a)}
        </div>
        <div className="rounded border p-2" data-testid="api-catalog-compare-side-b">
          <div className="text-muted-foreground">Anterior</div>
          <div className="font-mono">{new Date(b.ranAt).toLocaleString()}</div>
          <div className="font-mono">viewport {b.viewport} · {b.durationMs}ms</div>
          <div className={`font-mono ${b.ok ? "text-emerald-600" : "text-red-600"}`}>status {b.status}</div>
          {flagPills(b)}
        </div>
      </div>


      <div>
        <h4 className="mb-1 text-xs font-semibold">Δ Status</h4>
        <div className="font-mono text-xs">
          {a.status === b.status ? (
            <span className="text-muted-foreground">= sem mudança ({a.status})</span>
          ) : (
            <span className="text-amber-600 dark:text-amber-400">{b.status} → {a.status}</span>
          )}
        </div>
      </div>

      <div>
        <h4 className="mb-1 text-xs font-semibold">Δ Headers</h4>
        <div className="max-h-56 overflow-auto rounded border" data-testid="api-catalog-compare-headers">
          <table className="w-full text-[11px]">
            <thead>
              <tr className="border-b bg-muted/50 text-left">
                <th className="px-2 py-1">Header</th>
                <th className="px-2 py-1">Anterior</th>
                <th className="px-2 py-1">Atual</th>
                <th className="px-2 py-1">Δ</th>
              </tr>
            </thead>
            <tbody>
              {headerKeys.map((k) => {
                const va = a.headers?.[k] ?? "";
                const vb = b.headers?.[k] ?? "";
                const state = va === vb ? "=" : !vb ? "add" : !va ? "remove" : "change";
                return (
                  <tr key={k} className="border-b last:border-0">
                    <td className="px-2 py-1 font-mono font-semibold">{k}</td>
                    <td className="break-all px-2 py-1 font-mono text-muted-foreground">{vb || "—"}</td>
                    <td className="break-all px-2 py-1 font-mono">{va || "—"}</td>
                    <td className={`px-2 py-1 font-mono ${state === "=" ? "text-muted-foreground" : state === "add" ? "text-emerald-600" : state === "remove" ? "text-red-600" : "text-amber-600"}`}>
                      {state}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <div>
        <h4 className="mb-1 text-xs font-semibold">Δ Mensagem/Corpo</h4>
        {bodyChanged ? (
          <div className="grid grid-cols-2 gap-2">
            <pre className="max-h-40 overflow-auto rounded border bg-muted/40 p-2 text-[11px]">{b.body || "(vazio)"}</pre>
            <pre className="max-h-40 overflow-auto rounded border bg-muted/40 p-2 text-[11px]">{a.body || "(vazio)"}</pre>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">= corpo idêntico</p>
        )}
      </div>
    </div>
  );
}


/**
 * Timeline (linhas) + Heatmap por viewport, bucketizado por dia local (YYYY-MM-DD).
 * Usa apenas o conjunto `items` já filtrado — permite ver tendências de erro/timeout
 * e evolução de changed/recovered coerentes com os filtros ativos.
 */
function HistoryCharts({ items }: { items: HistoryEntry[] }) {
  const { series, heatmap, viewports, days, maxErr } = useMemo(() => {
    const dayKey = (ts: number) => {
      const d = new Date(ts);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    };
    const byDay = new Map<string, { changed: number; recovered: number; timeout: number; error: number; total: number }>();
    const heat = new Map<string, Map<string, number>>();
    const vps = new Set<string>();
    for (const h of items) {
      const k = dayKey(h.ranAt);
      const b = byDay.get(k) ?? { changed: 0, recovered: 0, timeout: 0, error: 0, total: 0 };
      b.total++;
      if (h.changed) b.changed++;
      if (h.recovered) b.recovered++;
      if (h.timedOut) b.timeout++;
      if (!h.ok) b.error++;
      byDay.set(k, b);
      vps.add(h.viewport);
      if (!h.ok || h.timedOut) {
        const row = heat.get(h.viewport) ?? new Map<string, number>();
        row.set(k, (row.get(k) ?? 0) + 1);
        heat.set(h.viewport, row);
      }
    }
    const daysSorted = Array.from(byDay.keys()).sort();
    const series = daysSorted.map((d) => ({ day: d, ...(byDay.get(d) as object) }));
    const viewportsSorted = Array.from(vps).sort();
    let maxErr = 0;
    for (const row of heat.values()) for (const v of row.values()) if (v > maxErr) maxErr = v;
    const heatmap = viewportsSorted.map((vp) => ({
      viewport: vp,
      cells: daysSorted.map((d) => ({ day: d, count: heat.get(vp)?.get(d) ?? 0 })),
    }));
    return { series, heatmap, viewports: viewportsSorted, days: daysSorted, maxErr };
  }, [items]);

  const timelineRef = useRef<HTMLDivElement | null>(null);
  const heatmapRef = useRef<HTMLDivElement | null>(null);

  const exportTimeline = useCallback((kind: "png" | "svg") => {
    const svg = timelineRef.current?.querySelector("svg");
    if (!svg) { toast.error("Gráfico não disponível"); return; }
    const name = `timeline_${Date.now()}.${kind}`;
    if (kind === "svg") downloadSvg(name, svg as SVGSVGElement);
    else downloadPngFromSvg(name, svg as SVGSVGElement, 2).catch((e) => toast.error("Falha ao exportar", { description: (e as Error).message }));
  }, []);

  const exportHeatmap = useCallback((kind: "png" | "svg") => {
    if (viewports.length === 0 || days.length === 0) { toast.error("Sem dados"); return; }
    const cellW = 32, cellH = 20, headerH = 22, labelW = 90;
    const w = labelW + days.length * cellW + 12;
    const h = headerH + viewports.length * cellH + 12;
    const parts: string[] = [];
    parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" font-family="ui-sans-serif, system-ui" font-size="10">`);
    parts.push(`<rect width="${w}" height="${h}" fill="#ffffff"/>`);
    days.forEach((d, i) => {
      parts.push(`<text x="${labelW + i * cellW + cellW / 2}" y="${headerH - 6}" text-anchor="middle" fill="#374151">${d.slice(5)}</text>`);
    });
    heatmap.forEach((row, r) => {
      const y = headerH + r * cellH;
      parts.push(`<text x="4" y="${y + cellH / 2 + 3}" fill="#374151">${row.viewport}</text>`);
      row.cells.forEach((c, i) => {
        const ratio = maxErr === 0 ? 0 : c.count / maxErr;
        const bg = c.count === 0 ? "#ffffff" : `rgba(220,38,38,${(0.15 + ratio * 0.75).toFixed(3)})`;
        const fg = ratio > 0.5 ? "#ffffff" : "#111827";
        parts.push(`<rect x="${labelW + i * cellW}" y="${y}" width="${cellW - 1}" height="${cellH - 1}" fill="${bg}" stroke="#e5e7eb"/>`);
        if (c.count) parts.push(`<text x="${labelW + i * cellW + cellW / 2}" y="${y + cellH / 2 + 3}" text-anchor="middle" fill="${fg}">${c.count}</text>`);
      });
    });
    parts.push(`</svg>`);
    const svgStr = parts.join("");
    const blob = new Blob([svgStr], { type: "image/svg+xml;charset=utf-8" });
    if (kind === "svg") {
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a"); a.href = url; a.download = `heatmap_${Date.now()}.svg`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return;
    }
    // PNG: usa a mesma raster do downloadPngFromSvg via SVG temporário.
    const parser = new DOMParser();
    const svgEl = parser.parseFromString(svgStr, "image/svg+xml").documentElement as unknown as SVGSVGElement;
    downloadPngFromSvg(`heatmap_${Date.now()}.png`, svgEl, 2).catch((e) => toast.error("Falha ao exportar", { description: (e as Error).message }));
  }, [heatmap, days, viewports, maxErr]);

  if (items.length === 0) return null;

  return (
    <div className="space-y-3 rounded border bg-background/40 p-3" data-testid="api-catalog-history-charts">
      <div>
        <div className="mb-1 flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold">Timeline (por dia)</h3>
          <div className="flex gap-1">
            <Button size="sm" variant="ghost" className="h-6 px-2 text-[10px]" onClick={() => exportTimeline("png")} data-testid="api-catalog-timeline-png">
              <ImageIcon className="mr-1 h-3 w-3" /> PNG
            </Button>
            <Button size="sm" variant="ghost" className="h-6 px-2 text-[10px]" onClick={() => exportTimeline("svg")} data-testid="api-catalog-timeline-svg">
              SVG
            </Button>
          </div>
        </div>
        {series.length === 0 ? (
          <p className="text-[11px] text-muted-foreground">Sem dados para plotar.</p>
        ) : (
          <div className="h-52" ref={timelineRef}>
            <ResponsiveContainer>
              <LineChart data={series} margin={{ top: 4, right: 8, left: 0, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" opacity={0.25} />
                <XAxis dataKey="day" tick={{ fontSize: 10 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 10 }} />
                <RTooltip />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Line type="monotone" dataKey="changed" stroke="#d97706" dot={false} />
                <Line type="monotone" dataKey="recovered" stroke="#10b981" dot={false} />
                <Line type="monotone" dataKey="timeout" stroke="#f97316" dot={false} />
                <Line type="monotone" dataKey="error" stroke="#dc2626" dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      <div>
        <div className="mb-1 flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold">Heatmap de erros/timeouts por viewport</h3>
          <div className="flex gap-1">
            <Button size="sm" variant="ghost" className="h-6 px-2 text-[10px]" onClick={() => exportHeatmap("png")} data-testid="api-catalog-heatmap-png">
              <ImageIcon className="mr-1 h-3 w-3" /> PNG
            </Button>
            <Button size="sm" variant="ghost" className="h-6 px-2 text-[10px]" onClick={() => exportHeatmap("svg")} data-testid="api-catalog-heatmap-svg">
              SVG
            </Button>
          </div>
        </div>
        {viewports.length === 0 || days.length === 0 ? (
          <p className="text-[11px] text-muted-foreground">Sem falhas registradas no filtro atual.</p>
        ) : (
          <div className="overflow-x-auto" ref={heatmapRef}>
            <table className="w-full border-collapse text-[10px]" role="table" aria-label="Heatmap de falhas por viewport e dia">
              <thead>
                <tr>
                  <th className="sticky left-0 bg-background px-1 py-0.5 text-left">Viewport</th>
                  {days.map((d) => (
                    <th key={d} className="px-1 py-0.5 font-mono text-[9px]" title={d}>
                      {d.slice(5)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {heatmap.map((row) => (
                  <tr key={row.viewport}>
                    <td className="sticky left-0 bg-background px-1 py-0.5 font-mono">{row.viewport}</td>
                    {row.cells.map((c) => {
                      const ratio = maxErr === 0 ? 0 : c.count / maxErr;
                      const bg = c.count === 0 ? "transparent" : `rgba(220,38,38,${0.15 + ratio * 0.75})`;
                      return (
                        <td
                          key={c.day}
                          className="border border-border/30 px-1 py-0.5 text-center font-mono"
                          style={{ background: bg, color: ratio > 0.5 ? "#fff" : undefined }}
                          title={`${row.viewport} · ${c.day} · ${c.count} falhas`}
                          data-testid={`api-catalog-heatmap-${row.viewport}-${c.day}`}
                        >
                          {c.count || ""}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="mt-1 flex items-center gap-2 text-[10px] text-muted-foreground">
              <span>menos</span>
              <span className="inline-block h-3 w-4" style={{ background: "rgba(220,38,38,0.2)" }} />
              <span className="inline-block h-3 w-4" style={{ background: "rgba(220,38,38,0.5)" }} />
              <span className="inline-block h-3 w-4" style={{ background: "rgba(220,38,38,0.9)" }} />
              <span>mais falhas (max = {maxErr})</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Resumo agrupado por rota — taxa de changed/recovered e top offenders.
 * Usa histórico local + nuvem já carregado para inferir onde está piorando
 * e permite reexecutar direto da tabela.
 */
function RouteSummaryCard({
  entries,
  cloudHistory,
  localHistory,
  runningBatch,
  onRerun,
  onOpenHistory,
}: {
  entries: ApiEntry[];
  cloudHistory: Record<string, HistoryEntry[]>;
  localHistory: Record<string, HistoryEntry[]>;
  runningBatch: "none" | "all" | "failures" | "changed";
  onRerun: (entry: ApiEntry) => void | Promise<unknown>;
  onOpenHistory: (key: string) => void;
}) {
  const [open, setOpen] = useState(true);
  const [showOnlyOffenders, setShowOnlyOffenders] = useState(true);
  const [reRunKey, setReRunKey] = useState<string | null>(null);

  const rows = useMemo(() => {
    return entries.map((e) => {
      const k = keyOf(e);
      const seen = new Set<number>();
      const cloud = cloudHistory[k] ?? [];
      const local = localHistory[k] ?? [];
      const merged: HistoryEntry[] = [];
      for (const it of cloud) { seen.add(Math.floor(it.ranAt / 1000)); merged.push(it); }
      for (const it of local) if (!seen.has(Math.floor(it.ranAt / 1000))) merged.push(it);
      const total = merged.length;
      const changed = merged.filter((h) => h.changed).length;
      const recovered = merged.filter((h) => h.recovered).length;
      const errors = merged.filter((h) => !h.ok).length;
      const timeouts = merged.filter((h) => h.timedOut).length;
      const lastRunAt = merged.reduce((mx, h) => Math.max(mx, h.ranAt), 0);
      const rate = total === 0 ? 0 : (changed + errors + timeouts) / total;
      return { entry: e, key: k, total, changed, recovered, errors, timeouts, lastRunAt, rate };
    });
  }, [entries, cloudHistory, localHistory]);

  const filteredRows = useMemo(
    () => showOnlyOffenders ? rows.filter((r) => r.changed + r.errors + r.timeouts > 0) : rows,
    [rows, showOnlyOffenders],
  );

  const sorted = useMemo(() => [...filteredRows].sort((a, b) => b.rate - a.rate || b.errors - a.errors), [filteredRows]);
  const offenders = sorted.slice(0, 5);
  const totals = useMemo(() => {
    return rows.reduce((acc, r) => ({
      total: acc.total + r.total,
      changed: acc.changed + r.changed,
      recovered: acc.recovered + r.recovered,
      errors: acc.errors + r.errors,
      timeouts: acc.timeouts + r.timeouts,
    }), { total: 0, changed: 0, recovered: 0, errors: 0, timeouts: 0 });
  }, [rows]);

  async function rerunOne(e: ApiEntry) {
    setReRunKey(keyOf(e));
    try { await onRerun(e); } finally { setReRunKey(null); }
  }

  const pct = (n: number, d: number) => (d === 0 ? "—" : `${((n / d) * 100).toFixed(1)}%`);

  return (
    <Card data-testid="api-catalog-route-summary">
      <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0">
        <div>
          <CardTitle className="text-base">Resumo por rota</CardTitle>
          <p className="mt-1 text-xs text-muted-foreground">
            Taxa de changed/recovered/erro/timeout e top ofensores — combina histórico local e em nuvem.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <label className="flex items-center gap-1 text-xs">
            <input
              type="checkbox"
              checked={showOnlyOffenders}
              onChange={(e) => setShowOnlyOffenders(e.target.checked)}
              data-testid="api-catalog-summary-offenders-only"
            />
            só ofensores
          </label>
          <Button size="sm" variant="ghost" onClick={() => setOpen((o) => !o)}>
            {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
            {open ? "Recolher" : "Expandir"}
          </Button>
        </div>
      </CardHeader>
      {open && (
        <CardContent className="space-y-3">
          <div className="flex flex-wrap gap-2 text-xs">
            <Badge variant="secondary">total {totals.total}</Badge>
            <Badge variant="outline" className="text-amber-600">changed {totals.changed}</Badge>
            <Badge variant="outline" className="text-emerald-600">recovered {totals.recovered}</Badge>
            <Badge variant="outline" className="text-red-600">error {totals.errors}</Badge>
            <Badge variant="outline" className="text-orange-600">timeout {totals.timeouts}</Badge>
          </div>

          {offenders.length > 0 && (
            <div className="rounded border bg-muted/30 p-2">
              <div className="mb-1 text-[10px] font-semibold uppercase text-muted-foreground">Top ofensores</div>
              <div className="flex flex-wrap gap-1">
                {offenders.map((o) => (
                  <button
                    key={o.key}
                    onClick={() => onOpenHistory(o.key)}
                    className="rounded border bg-background px-2 py-0.5 text-[10px] hover:bg-muted"
                    data-testid={`api-catalog-summary-offender-${o.key}`}
                    title={`${o.entry.method} ${o.entry.path}`}
                  >
                    <code className="font-mono">{o.entry.path}</code>{" "}
                    <span className="text-red-600">{pct(o.errors + o.timeouts + o.changed, o.total)}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-xs">
              <thead>
                <tr className="border-b bg-muted/50 text-left">
                  <th className="px-2 py-1">Rota</th>
                  <th className="px-2 py-1 text-right">Exec</th>
                  <th className="px-2 py-1 text-right">Changed</th>
                  <th className="px-2 py-1 text-right">Recovered</th>
                  <th className="px-2 py-1 text-right">Erros</th>
                  <th className="px-2 py-1 text-right">Timeout</th>
                  <th className="px-2 py-1 text-right">Último</th>
                  <th className="px-2 py-1 text-right">Ações</th>
                </tr>
              </thead>
              <tbody>
                {sorted.length === 0 && (
                  <tr><td colSpan={8} className="px-2 py-3 text-center text-muted-foreground">Nenhuma rota com atividade recente.</td></tr>
                )}
                {sorted.map((r) => (
                  <tr key={r.key} className="border-b last:border-0">
                    <td className="px-2 py-1">
                      <span className={`mr-2 rounded px-1.5 py-0.5 font-mono text-[10px] ${METHOD_COLOR[r.entry.method]}`}>{r.entry.method}</span>
                      <code className="font-mono">{r.entry.path}</code>
                    </td>
                    <td className="px-2 py-1 text-right font-mono">{r.total}</td>
                    <td className="px-2 py-1 text-right font-mono text-amber-600">{r.changed} <span className="text-muted-foreground">({pct(r.changed, r.total)})</span></td>
                    <td className="px-2 py-1 text-right font-mono text-emerald-600">{r.recovered} <span className="text-muted-foreground">({pct(r.recovered, r.total)})</span></td>
                    <td className="px-2 py-1 text-right font-mono text-red-600">{r.errors}</td>
                    <td className="px-2 py-1 text-right font-mono text-orange-600">{r.timeouts}</td>
                    <td className="px-2 py-1 text-right font-mono text-[10px]">{r.lastRunAt ? new Date(r.lastRunAt).toLocaleString() : "—"}</td>
                    <td className="px-2 py-1 text-right">
                      <div className="flex justify-end gap-1">
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-6 px-2 text-[10px]"
                          onClick={() => onOpenHistory(r.key)}
                          disabled={r.total === 0}
                        >
                          <History className="mr-1 h-3 w-3" /> Histórico
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-6 px-2 text-[10px]"
                          disabled={r.entry.path.includes(":") || runningBatch !== "none" || reRunKey === r.key}
                          onClick={() => rerunOne(r.entry)}
                          data-testid={`api-catalog-summary-rerun-${r.key}`}
                        >
                          {reRunKey === r.key ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <RotateCw className="mr-1 h-3 w-3" />}
                          Rerun
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      )}
    </Card>
  );
}
