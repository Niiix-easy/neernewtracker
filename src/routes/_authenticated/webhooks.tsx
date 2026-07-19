import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { zodValidator, fallback } from "@tanstack/zod-adapter";
import { z } from "zod";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { PageHeader, MockNotice } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Loader2, RefreshCw, Download, X, AlertTriangle, Trash2, Copy, ArrowUpDown, Link2 } from "lucide-react";
import type { WebhookLog } from "@/lib/webhook-store";
import { downloadCsvStream, toCsvStream, type CsvColumn } from "@/lib/csv";
import { useRequireRole } from "@/lib/require-role";
import { useAuth } from "@/lib/mock-auth";
import {
  cleanupReprocessHistory,
  getAlertSettingsFn,
  getRetentionStatus,
  getWebhookAdminView,
  listReprocessAttemptsPaged,
  openAttemptByCorrelationId,
  reprocessFailedWebhook,
} from "@/lib/webhook-admin.functions";

const attemptsSearchSchema = z.object({
  corr: fallback(z.string(), "").default(""),
  source: fallback(z.string(), "").default(""),
  provider: fallback(z.string(), "all").default("all"),
  status: fallback(z.string(), "all").default("all"),
  actor: fallback(z.string(), "").default(""),
  q: fallback(z.string(), "").default(""),
  from: fallback(z.string(), "").default(""),
  to: fallback(z.string(), "").default(""),
  sortBy: fallback(z.string(), "at").default("at"),
  sortDir: fallback(z.string(), "desc").default("desc"),
  page: fallback(z.number().int(), 1).default(1),
});

export const Route = createFileRoute("/_authenticated/webhooks")({
  head: () => ({ meta: [{ title: "Webhooks — NeerTracker" }] }),
  validateSearch: zodValidator(attemptsSearchSchema),
  component: WebhooksPage,
});


const providers = [
  { id: "hotmart", label: "Hotmart" },
  { id: "kiwify", label: "Kiwify" },
  { id: "stripe", label: "Stripe" },
  { id: "mercadopago", label: "Mercado Pago" },
];

type FailedRef = {
  id: string;
  reason: string;
  idempotencyKey: string;
  createdAt: string;
  preview: string;
};

type ReprocessAttempt = {
  id: string;
  correlationId: string;
  provider: string;
  failedId: string;
  idempotencyKey: string;
  status: "success" | "duplicated" | "failed";
  httpStatus: number;
  error?: string;
  durationMs: number;
  at: string;
  actorSubject?: string;
  actorEmail?: string;
  actorVia?: "bearer" | "shared" | "mock";
};

/** Config default de alerta — sobrescrita pelo backend (getAlertSettingsFn). */
const DEFAULT_FAILURE_ALERT_THRESHOLD = 3;
const DEFAULT_FAILURE_ALERT_WINDOW_MS = 15 * 60 * 1000;
const DEFAULT_CORRELATION_ALERT_THRESHOLD = 2;

async function hmacHex(secret: string, body: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function LEVEL_STYLES(level: WebhookLog["level"]) {
  if (level === "error") return "bg-destructive/15 text-destructive";
  if (level === "warn") return "bg-yellow-500/15 text-yellow-500";
  return "bg-primary/15 text-primary";
}

function WebhookProviderCard({
  provider,
  onSent,
}: {
  provider: { id: string; label: string };
  onSent: () => void;
}) {
  const [secret, setSecret] = useState("dev-mock-secret");
  const [sending, setSending] = useState(false);
  const url = `${typeof window !== "undefined" ? window.location.origin : ""}/api/public/webhooks/${provider.id}`;

  async function test(kind: "valid" | "invalid" | "duplicate" | "replay" | "malformed") {
    setSending(true);
    try {
      const body =
        kind === "malformed"
          ? "{not json"
          : JSON.stringify({
              event: "sale.approved",
              provider: provider.id,
              amount: 197,
              at: new Date().toISOString(),
            });
      const timestamp = kind === "replay" ? String(Date.now() - 10 * 60_000) : String(Date.now());
      const useSecret = kind === "invalid" ? "wrong-secret" : secret;
      const signature = `sha256=${await hmacHex(useSecret, `${timestamp}.${body}`)}`;
      const idem = kind === "duplicate" ? "test-dup-key" : crypto.randomUUID();
      const send = async () =>
        fetch(`/api/public/webhooks/${provider.id}`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-signature": signature,
            "x-timestamp": timestamp,
            "x-idempotency-key": idem,
          },
          body,
        });
      let res = await send();
      if (kind === "duplicate") res = await send();
      const json = await res.json();
      if (res.ok) toast.success(`${provider.label}: ${json.duplicated ? "duplicata detectada" : "processado"}`);
      else toast.error(`${provider.label}: ${json.error ?? res.status}`);
      onSent();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao enviar");
    } finally {
      setSending(false);
    }
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0">
        <CardTitle className="text-base">{provider.label}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div>
          <Label className="text-xs">URL do webhook (cole no painel do provedor)</Label>
          <div className="mt-1 rounded-md border border-border/60 bg-muted/40 px-3 py-2 font-mono text-xs">
            {url}
          </div>
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${provider.id}-secret`}>Segredo HMAC (SHA-256)</Label>
          <Input
            id={`${provider.id}-secret`}
            value={secret}
            onChange={(e) => setSecret(e.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            Assinatura sobre <code className="font-mono">timestamp.body</code>. Rate limit
            60 req/min por IP; janela replay ±5 min. Em prod, defina{" "}
            <code className="font-mono">WEBHOOK_SECRET_{provider.id.toUpperCase()}</code>.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={sending} onClick={() => test("valid")}>
            {sending && <Loader2 className="mr-2 h-3 w-3 animate-spin" />}
            Válido
          </Button>
          <Button size="sm" variant="outline" disabled={sending} onClick={() => test("invalid")}>
            HMAC inválido
          </Button>
          <Button size="sm" variant="outline" disabled={sending} onClick={() => test("duplicate")}>
            Idempotência
          </Button>
          <Button size="sm" variant="outline" disabled={sending} onClick={() => test("replay")}>
            Replay
          </Button>
          <Button size="sm" variant="outline" disabled={sending} onClick={() => test("malformed")}>
            JSON quebrado
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function WebhooksPage() {
  const { allowed, loading: roleLoading } = useRequireRole("admin");
  const { user } = useAuth();
  const navigate = useNavigate({ from: "/webhooks" });
  const search = Route.useSearch();
  const [logs, setLogs] = useState<Record<string, WebhookLog[]>>({});
  const [failed, setFailed] = useState<Record<string, FailedRef[]>>({});
  const [pageResult, setPageResult] = useState<{
    items: (ReprocessAttempt & { provider: string })[];
    total: number;
    totalPages: number;
    page: number;
  }>({ items: [], total: 0, totalPages: 1, page: 1 });
  const [alertAttempts, setAlertAttempts] = useState<(ReprocessAttempt & { provider: string })[]>([]);
  const [retention, setRetention] = useState<{
    retentionMs: number;
    lastRunAt: string | null;
    lastRemoved: number;
    totalRuns: number;
    totalRemoved: number;
    nextScheduledAt: string | null;
    attemptsTotal: number;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [attemptsLoading, setAttemptsLoading] = useState(false);
  const [reprocessing, setReprocessing] = useState<string | null>(null);
  const [exportAttemptsOpen, setExportAttemptsOpen] = useState(false);
  const [detailAttempt, setDetailAttempt] = useState<(ReprocessAttempt & { provider: string }) | null>(null);
  const [cleaning, setCleaning] = useState(false);
  const [alertSettings, setAlertSettingsState] = useState<{
    providerFailureThreshold: number;
    correlationFailureThreshold: number;
    windowMs: number;
  }>({
    providerFailureThreshold: DEFAULT_FAILURE_ALERT_THRESHOLD,
    correlationFailureThreshold: DEFAULT_CORRELATION_ALERT_THRESHOLD,
    windowMs: DEFAULT_FAILURE_ALERT_WINDOW_MS,
  });
  const A_PAGE_SIZE = 10;

  const setSearch = useCallback(
    (patch: Partial<typeof search>) => {
      navigate({ search: (prev: typeof search) => ({ ...prev, ...patch }), replace: true });
    },
    [navigate],
  );

  async function fetchLogs() {
    if (!allowed) return;
    setLoading(true);
    try {
      const results = await Promise.all(
        providers.map(async (p) => {
          try {
            const data = await getWebhookAdminView({ data: { provider: p.id } });
            return [
              p.id,
              {
                logs: (data.logs ?? []) as WebhookLog[],
                failed: (data.failed ?? []) as FailedRef[],
              },
            ] as [string, { logs: WebhookLog[]; failed: FailedRef[] }];
          } catch {
            return [p.id, { logs: [] as WebhookLog[], failed: [] as FailedRef[] }] as [
              string,
              { logs: WebhookLog[]; failed: FailedRef[] },
            ];
          }
        }),
      );
      setLogs(Object.fromEntries(results.map(([id, d]) => [id, d.logs])));
      setFailed(Object.fromEntries(results.map(([id, d]) => [id, d.failed])));
    } finally {
      setLoading(false);
    }
  }

  const fetchAttempts = useCallback(async () => {
    if (!allowed) return;
    setAttemptsLoading(true);
    try {
      const cutoff = new Date(Date.now() - alertSettings.windowMs).toISOString();
      const [pageRes, alertRes, retState] = await Promise.all([
        listReprocessAttemptsPaged({
          data: {
            provider: search.provider !== "all" ? search.provider : undefined,
            status:
              search.status === "success" || search.status === "duplicated" || search.status === "failed"
                ? search.status
                : undefined,
            actor: search.actor || undefined,
            q: search.q || undefined,
            from: search.from ? new Date(`${search.from}T00:00:00`).toISOString() : undefined,
            to: search.to ? new Date(`${search.to}T23:59:59.999`).toISOString() : undefined,
            sortBy: (["at", "provider", "actor", "status", "correlationId"] as const).includes(search.sortBy as never)
              ? (search.sortBy as "at")
              : "at",
            sortDir: search.sortDir === "asc" ? "asc" : "desc",
            page: search.page,
            pageSize: A_PAGE_SIZE,
          },
        }),
        listReprocessAttemptsPaged({
          data: { status: "failed", from: cutoff, pageSize: 200, page: 1 },
        }),
        getRetentionStatus(),
      ]);
      setPageResult({
        items: pageRes.items as (ReprocessAttempt & { provider: string })[],
        total: pageRes.total,
        totalPages: pageRes.totalPages,
        page: pageRes.page,
      });
      setAlertAttempts(alertRes.items as (ReprocessAttempt & { provider: string })[]);
      setRetention(retState);
    } finally {
      setAttemptsLoading(false);
    }
  }, [
    allowed,
    search.provider,
    search.status,
    search.actor,
    search.q,
    search.from,
    search.to,
    search.sortBy,
    search.sortDir,
    search.page,
    alertSettings.windowMs,
  ]);

  async function reprocess(providerId: string, id: string) {
    setReprocessing(id);
    try {
      const result = await reprocessFailedWebhook({
        data: {
          provider: providerId,
          id,
          actor: user ? { subject: user.id, email: user.email } : undefined,
        },
      });
      if (result.ok) {
        toast.success(result.duplicated ? "Reprocessado (idempotência preservada)" : "Reprocessado com sucesso");
      } else {
        toast.error(`Falha ao reprocessar: ${result.error ?? result.httpStatus}`);
      }
      await Promise.all([fetchLogs(), fetchAttempts()]);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao reprocessar");
    } finally {
      setReprocessing(null);
    }
  }

  useEffect(() => {
    if (allowed) fetchLogs();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allowed]);

  useEffect(() => {
    if (!allowed) return;
    (async () => {
      try {
        const s = await getAlertSettingsFn();
        setAlertSettingsState(s);
      } catch {
        /* keep defaults */
      }
    })();
  }, [allowed]);

  useEffect(() => {
    if (allowed) fetchAttempts();
  }, [allowed, fetchAttempts]);

  // Deep link: ?corr=rp_... abre modal e registra visualização no audit server-side.
  const deepLinkRef = useRef<string | null>(null);
  useEffect(() => {
    if (!allowed || !search.corr || deepLinkRef.current === search.corr) return;
    deepLinkRef.current = search.corr;
    (async () => {
      try {
        const res = await openAttemptByCorrelationId({
          data: {
            correlationId: search.corr,
            source: search.source === "admin_alert" ? "admin_alert" : "deep_link",
            userAgent: typeof navigator !== "undefined" ? navigator.userAgent.slice(0, 500) : undefined,
            actor: user ? { subject: user.id, email: user.email } : undefined,
          },
        });
        if (res.ok) {
          setDetailAttempt(res.attempt as ReprocessAttempt & { provider: string });
        } else {
          toast.error("Correlation ID não encontrado.");
          setSearch({ corr: "" });
        }
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Falha ao abrir tentativa");
      }
    })();
  }, [allowed, search.corr, user, setSearch]);

  if (roleLoading || !allowed) return null;

  const flatLogs = providers
    .flatMap((p) => logs[p.id] ?? [])
    .sort((a, b) => (a.receivedAt < b.receivedAt ? 1 : -1))
    .slice(0, 60);

  const flatFailed = providers.flatMap((p) => (failed[p.id] ?? []).map((f) => ({ ...f, provider: p.id })));

  const aProvider = search.provider;
  const aStatus = search.status;
  const aActor = search.actor;
  const aQuery = search.q;
  const aFrom = search.from;
  const aTo = search.to;
  const aSortBy = search.sortBy;
  const aSortDir = search.sortDir;
  const aPage = pageResult.page;
  const attemptsPageItems = pageResult.items;
  const filteredTotal = pageResult.total;
  const aTotalPages = pageResult.totalPages;

  const hasAttemptFilters = aProvider !== "all" || aStatus !== "all" || aActor || aQuery || aFrom || aTo;

  // Alertas: providers com muitas falhas de reprocessamento na janela recente.
  const providerAlerts = (() => {
    const counts = new Map<string, number>();
    for (const a of alertAttempts) counts.set(a.provider, (counts.get(a.provider) ?? 0) + 1);
    return [...counts.entries()]
      .filter(([, n]) => n >= alertSettings.providerFailureThreshold)
      .map(([provider, count]) => ({ provider, count }));
  })();

  // Alertas: correlationIds com falhas repetidas na janela — sinal de retry loop.
  const correlationAlerts = (() => {
    const counts = new Map<string, { provider: string; count: number }>();
    for (const a of alertAttempts) {
      const cur = counts.get(a.correlationId);
      if (cur) cur.count += 1;
      else counts.set(a.correlationId, { provider: a.provider, count: 1 });
    }
    return [...counts.entries()]
      .filter(([, v]) => v.count >= alertSettings.correlationFailureThreshold)
      .map(([correlationId, v]) => ({ correlationId, provider: v.provider, count: v.count }));
  })();

  function clearAttemptFilters() {
    setSearch({ provider: "all", status: "all", actor: "", q: "", from: "", to: "", page: 1 });
  }

  async function runCleanup() {
    setCleaning(true);
    try {
      const { removed } = await cleanupReprocessHistory();
      toast.success(`Retenção aplicada: ${removed} registro(s) removido(s).`);
      await fetchAttempts();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha na limpeza");
    } finally {
      setCleaning(false);
    }
  }
  const [quickExporting, setQuickExporting] = useState<null | "csv" | "json">(null);

  const fetchAllAttemptsFiltered = useCallback(async (): Promise<AttemptRow[]> => {
    const all: AttemptRow[] = [];
    const pageSize = 200;
    for (let p = 1; p < 100; p++) {
      const r = await listReprocessAttemptsPaged({
        data: {
          provider: search.provider !== "all" ? search.provider : undefined,
          status:
            search.status === "success" || search.status === "duplicated" || search.status === "failed"
              ? search.status
              : undefined,
          actor: search.actor || undefined,
          q: search.q || undefined,
          from: search.from ? new Date(`${search.from}T00:00:00`).toISOString() : undefined,
          to: search.to ? new Date(`${search.to}T23:59:59.999`).toISOString() : undefined,
          sortBy: (["at", "provider", "actor", "status", "correlationId"] as const).includes(search.sortBy as never)
            ? (search.sortBy as "at")
            : "at",
          sortDir: search.sortDir === "asc" ? "asc" : "desc",
          page: p,
          pageSize,
        },
      });
      all.push(...(r.items as AttemptRow[]));
      if (p >= r.totalPages) break;
    }
    return all;
  }, [search.provider, search.status, search.actor, search.q, search.from, search.to, search.sortBy, search.sortDir]);

  async function quickExport(format: "csv" | "json") {
    setQuickExporting(format);
    try {
      const rows = await fetchAllAttemptsFiltered();
      const stamp = new Date().toISOString().slice(0, 10);
      const name = `webhook_reprocess_${stamp}.${format}`;
      if (format === "csv") {
        const stream = toCsvStream(rows, ATTEMPT_COLUMNS as unknown as CsvColumn<AttemptRow>[], { chunkSize: 200 });
        await downloadCsvStream(name, stream);
      } else {
        const blob = toJsonBlob(rows, ATTEMPT_COLUMNS);
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      toast.success(`Exportado ${rows.length} tentativa(s) (${format.toUpperCase()}).`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao exportar");
    } finally {
      setQuickExporting(null);
    }
  }

  async function copyDeepLink(correlationId: string) {
    const url = `${window.location.origin}/webhooks?corr=${encodeURIComponent(correlationId)}`;
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Deep link copiado.");
    } catch {
      toast.error("Falha ao copiar deep link.");
    }
  }

  const attemptStyle = (s: ReprocessAttempt["status"]) =>
    s === "success"
      ? "bg-primary/15 text-primary"
      : s === "duplicated"
        ? "bg-yellow-500/15 text-yellow-500"
        : "bg-destructive/15 text-destructive";




  return (
    <div>
      <PageHeader
        title="Webhooks"
        description="Endpoints públicos com HMAC-SHA256, rate limit, replay protection, idempotência e reprocessamento manual."
      />
      <MockNotice />

      {providerAlerts.length > 0 && (
        <div className="mb-4 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm">
          <div className="flex items-center gap-2 font-medium text-destructive">
            <AlertTriangle className="h-4 w-4" />
            Muitas falhas de reprocessamento nos últimos {alertSettings.windowMs / 60000} min
          </div>
          <ul className="mt-2 space-y-1 text-xs text-destructive/90">
            {providerAlerts.map((a) => (
              <li key={a.provider}>
                <span className="font-medium capitalize">{a.provider}</span>: {a.count} tentativa(s)
                falha(s) (limite {alertSettings.providerFailureThreshold}) · investigue segredo/rotina do provedor.
              </li>
            ))}
          </ul>
        </div>
      )}

      {correlationAlerts.length > 0 && (
        <div className="mb-4 rounded-md border border-yellow-500/40 bg-yellow-500/10 p-3 text-sm">
          <div className="flex items-center gap-2 font-medium text-yellow-600 dark:text-yellow-500">
            <AlertTriangle className="h-4 w-4" />
            Correlations com falhas repetidas nos últimos {alertSettings.windowMs / 60000} min
          </div>
          <ul className="mt-2 space-y-1 text-xs">
            {correlationAlerts.map((a) => (
              <li key={a.correlationId} className="flex items-center gap-2">
                <Badge variant="outline" className="capitalize">{a.provider}</Badge>
                <button
                  className="font-mono text-primary hover:underline"
                  onClick={() => setSearch({ corr: a.correlationId })}
                >
                  {a.correlationId}
                </button>
                <span className="text-muted-foreground">
                  · {a.count} falhas (limite {alertSettings.correlationFailureThreshold})
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="mb-6 grid gap-4 md:grid-cols-2">
        {providers.map((p) => (
          <WebhookProviderCard key={p.id} provider={p} onSent={fetchLogs} />
        ))}
      </div>

      <Card className="mb-6">
        <CardHeader className="flex flex-row items-center justify-between space-y-0">
          <CardTitle>Requisições falhas · fila de reprocessamento</CardTitle>
          <Badge variant="outline">{flatFailed.length}</Badge>
        </CardHeader>
        <CardContent>
          {flatFailed.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Nenhuma falha guardada. Ao acumular erros de assinatura, replay ou JSON, elas aparecem aqui para reprocessamento.
            </p>
          ) : (
            <div className="space-y-2">
              {flatFailed.map((f) => (
                <div
                  key={f.id}
                  className="flex items-start justify-between gap-3 rounded-md border border-border/60 bg-card/40 p-3 text-sm"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge className="bg-destructive/15 text-destructive">{f.reason}</Badge>
                      <span className="font-medium capitalize">{f.provider}</span>
                      <span className="text-xs text-muted-foreground">
                        {new Date(f.createdAt).toLocaleString("pt-BR")}
                      </span>
                    </div>
                    <div className="mt-1 truncate font-mono text-xs text-muted-foreground">
                      {f.preview}
                    </div>
                    <div className="mt-1 truncate font-mono text-[10px] text-muted-foreground">
                      idem: {f.idempotencyKey}
                    </div>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={reprocessing === f.id}
                    onClick={() => reprocess(f.provider, f.id)}
                  >
                    {reprocessing === f.id ? (
                      <Loader2 className="mr-2 h-3 w-3 animate-spin" />
                    ) : (
                      <RefreshCw className="mr-2 h-3 w-3" />
                    )}
                    Reprocessar
                  </Button>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {retention && (
        <Card className="mb-6">
          <CardHeader>
            <CardTitle className="text-base">Política de retenção</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-3 text-sm sm:grid-cols-4">
            <RetentionCell label="Janela" value={`${Math.round(retention.retentionMs / 86_400_000)} dias`} />
            <RetentionCell
              label="Última execução"
              value={retention.lastRunAt ? new Date(retention.lastRunAt).toLocaleString("pt-BR") : "—"}
              sub={`removeu ${retention.lastRemoved}`}
            />
            <RetentionCell
              label="Próxima execução"
              value={retention.nextScheduledAt ? new Date(retention.nextScheduledAt).toLocaleString("pt-BR") : "—"}
              sub="job horário"
            />
            <RetentionCell
              label="Totais"
              value={`${retention.attemptsTotal} tentativas`}
              sub={`${retention.totalRuns} runs · ${retention.totalRemoved} removidos`}
            />
          </CardContent>
        </Card>
      )}

      <Card className="mb-6">
        <CardHeader className="flex flex-row items-center justify-between space-y-0">
          <div>
            <CardTitle>Tentativas de reprocessamento</CardTitle>
            <p className="mt-1 text-xs text-muted-foreground">
              Filtros/ordenação/paginação aplicados no servidor. Retenção de {retention ? Math.round(retention.retentionMs / 86_400_000) : 30} dias.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline">{filteredTotal} tentativa(s)</Badge>
            {attemptsLoading && <Loader2 className="h-3 w-3 animate-spin text-muted-foreground" />}
            <Button
              size="sm"
              variant="outline"
              onClick={() => quickExport("csv")}
              disabled={filteredTotal === 0 || quickExporting !== null}
              title="Exporta CSV rápido com todas as tentativas filtradas"
            >
              {quickExporting === "csv" ? (
                <Loader2 className="mr-2 h-3 w-3 animate-spin" />
              ) : (
                <Download className="mr-2 h-3 w-3" />
              )}
              CSV
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => quickExport("json")}
              disabled={filteredTotal === 0 || quickExporting !== null}
              title="Exporta JSON rápido com todas as tentativas filtradas"
            >
              {quickExporting === "json" ? (
                <Loader2 className="mr-2 h-3 w-3 animate-spin" />
              ) : (
                <Download className="mr-2 h-3 w-3" />
              )}
              JSON
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setExportAttemptsOpen(true)}
              disabled={filteredTotal === 0}
            >
              <Download className="mr-2 h-3 w-3" /> Exportar…
            </Button>
            <Button size="sm" variant="ghost" onClick={runCleanup} disabled={cleaning}>
              {cleaning ? (
                <Loader2 className="mr-2 h-3 w-3 animate-spin" />
              ) : (
                <Trash2 className="mr-2 h-3 w-3" />
              )}
              Aplicar retenção
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          <div>
            <Label className="text-xs">Busca (correlationId, provider, idempotency, failed id)</Label>
            <Input
              placeholder="rp_stripe_…  ou  stripe  ou  key-abc"
              value={aQuery}
              onChange={(e) => setSearch({ q: e.target.value, page: 1 })}
            />
          </div>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-6">
            <div>
              <Label className="text-xs">Provider</Label>
              <Select value={aProvider} onValueChange={(v) => setSearch({ provider: v, page: 1 })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todos</SelectItem>
                  {providers.map((p) => (
                    <SelectItem key={p.id} value={p.id}>{p.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="text-xs">Status</Label>
              <Select value={aStatus} onValueChange={(v) => setSearch({ status: v, page: 1 })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todos</SelectItem>
                  <SelectItem value="success">success</SelectItem>
                  <SelectItem value="duplicated">duplicated</SelectItem>
                  <SelectItem value="failed">failed</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="text-xs">Ator (email/subject)</Label>
              <Input
                placeholder="ex.: admin@…"
                value={aActor}
                onChange={(e) => setSearch({ actor: e.target.value, page: 1 })}
              />
            </div>
            <div>
              <Label className="text-xs">De</Label>
              <Input type="date" value={aFrom} onChange={(e) => setSearch({ from: e.target.value, page: 1 })} />
            </div>
            <div>
              <Label className="text-xs">Até</Label>
              <Input type="date" value={aTo} onChange={(e) => setSearch({ to: e.target.value, page: 1 })} />
            </div>
            {hasAttemptFilters && (
              <div className="flex items-end">
                <Button size="sm" variant="ghost" onClick={clearAttemptFilters}>
                  <X className="mr-1 h-3 w-3" /> Limpar
                </Button>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 border-t border-border/40 pt-2 text-xs">
            <ArrowUpDown className="h-3 w-3 text-muted-foreground" />
            <span className="text-muted-foreground">Ordenar por</span>
            <Select value={aSortBy} onValueChange={(v) => setSearch({ sortBy: v, page: 1 })}>
              <SelectTrigger className="h-8 w-[160px]"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="at">Data</SelectItem>
                <SelectItem value="provider">Provider</SelectItem>
                <SelectItem value="actor">Ator</SelectItem>
                <SelectItem value="status">Resultado</SelectItem>
                <SelectItem value="correlationId">Correlation ID</SelectItem>
              </SelectContent>
            </Select>
            <Select value={aSortDir} onValueChange={(v) => setSearch({ sortDir: v, page: 1 })}>
              <SelectTrigger className="h-8 w-[120px]"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="desc">Desc</SelectItem>
                <SelectItem value="asc">Asc</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {filteredTotal === 0 ? (
            <p className="text-sm text-muted-foreground">
              {hasAttemptFilters
                ? "Nenhuma tentativa corresponde aos filtros."
                : "Nenhuma tentativa registrada. Reprocesse uma falha para começar o histórico."}
            </p>
          ) : (
            <div className="space-y-2">
              {attemptsPageItems.map((a) => (
                <div
                  key={a.id}
                  className="flex items-start justify-between gap-3 rounded-md border border-border/60 bg-card/40 p-3 text-sm"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge className={attemptStyle(a.status)}>{a.status}</Badge>
                      <span className="font-medium capitalize">{a.provider}</span>
                      <Badge variant="outline">HTTP {a.httpStatus}</Badge>
                      <span className="text-xs text-muted-foreground">
                        {new Date(a.at).toLocaleString("pt-BR")}
                      </span>
                      <span className="text-xs text-muted-foreground">{a.durationMs}ms</span>
                    </div>
                    {a.error && (
                      <div className="mt-1 text-xs text-destructive">erro: {a.error}</div>
                    )}
                    <div className="mt-1 truncate font-mono text-[10px] text-muted-foreground">
                      idem: {a.idempotencyKey}
                    </div>
                    <div className="mt-1 flex items-center gap-1 truncate font-mono text-[10px] text-muted-foreground">
                      <span>corr:</span>
                      <button
                        className="font-medium text-foreground/80 hover:underline"
                        onClick={() => setSearch({ corr: a.correlationId })}
                        title="Abrir detalhes por correlation ID"
                      >
                        {a.correlationId}
                      </button>
                      <button
                        className="ml-1 text-muted-foreground hover:text-foreground"
                        onClick={() => copyDeepLink(a.correlationId)}
                        title="Copiar deep link"
                      >
                        <Link2 className="h-3 w-3" />
                      </button>
                    </div>
                    {(a.actorEmail || a.actorSubject) && (
                      <div className="mt-1 text-[11px] text-muted-foreground">
                        por <span className="font-medium">{a.actorEmail ?? a.actorSubject}</span>
                        {a.actorVia && (
                          <span className="ml-1 opacity-70">({a.actorVia})</span>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="flex flex-col gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={reprocessing === a.failedId}
                      onClick={() => reprocess(a.provider, a.failedId)}
                      title="Tenta novamente reusando o mesmo idempotency key — duplicatas viram status 'duplicated'."
                    >
                      {reprocessing === a.failedId ? (
                        <Loader2 className="mr-2 h-3 w-3 animate-spin" />
                      ) : (
                        <RefreshCw className="mr-2 h-3 w-3" />
                      )}
                      Tentar novamente
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setSearch({ corr: a.correlationId })}>
                      Detalhes
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {aTotalPages > 1 && (
            <div className="flex items-center justify-between pt-1 text-xs">
              <span className="text-muted-foreground">
                Página {aPage} de {aTotalPages} · {filteredTotal} tentativa(s)
              </span>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" disabled={aPage === 1} onClick={() => setSearch({ page: Math.max(1, aPage - 1) })}>
                  Anterior
                </Button>
                <Button size="sm" variant="outline" disabled={aPage === aTotalPages} onClick={() => setSearch({ page: Math.min(aTotalPages, aPage + 1) })}>
                  Próxima
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>





      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0">
          <CardTitle>Logs recentes</CardTitle>
          <Button size="sm" variant="outline" onClick={fetchLogs} disabled={loading}>
            {loading && <Loader2 className="mr-2 h-3 w-3 animate-spin" />}
            Atualizar
          </Button>
        </CardHeader>
        <CardContent>
          {flatLogs.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Sem logs ainda — envie um teste em algum provedor acima.
            </p>
          ) : (
            <div className="space-y-2">
              {flatLogs.map((l) => (
                <div
                  key={l.id}
                  className="flex items-start justify-between gap-3 rounded-md border border-border/60 bg-card/40 p-3 text-sm"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge className={LEVEL_STYLES(l.level)}>{l.level}</Badge>
                      <span className="font-medium capitalize">{l.provider}</span>
                      <span className="text-muted-foreground">·</span>
                      <span className="font-mono text-xs">{l.event}</span>
                      <Badge variant="outline">HTTP {l.status}</Badge>
                    </div>
                    <div className="mt-1 text-sm text-muted-foreground">{l.message}</div>
                    {l.idempotencyKey && (
                      <div className="mt-1 truncate font-mono text-[10px] text-muted-foreground">
                        idem: {l.idempotencyKey}
                      </div>
                    )}
                  </div>
                  <div className="shrink-0 text-right text-xs text-muted-foreground">
                    <div>{new Date(l.receivedAt).toLocaleTimeString("pt-BR")}</div>
                    <div>{l.durationMs}ms</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <ExportAttemptsDialog
        open={exportAttemptsOpen}
        onOpenChange={setExportAttemptsOpen}
        filteredCount={filteredTotal}
        pageItems={attemptsPageItems}
        fetchAllFiltered={async () => {
          const all: AttemptRow[] = [];
          const pageSize = 200;
          for (let p = 1; p < 100; p++) {
            const r = await listReprocessAttemptsPaged({
              data: {
                provider: search.provider !== "all" ? search.provider : undefined,
                status:
                  search.status === "success" || search.status === "duplicated" || search.status === "failed"
                    ? search.status
                    : undefined,
                actor: search.actor || undefined,
                q: search.q || undefined,
                from: search.from ? new Date(`${search.from}T00:00:00`).toISOString() : undefined,
                to: search.to ? new Date(`${search.to}T23:59:59.999`).toISOString() : undefined,
                sortBy: (["at", "provider", "actor", "status", "correlationId"] as const).includes(search.sortBy as never)
                  ? (search.sortBy as "at")
                  : "at",
                sortDir: search.sortDir === "asc" ? "asc" : "desc",
                page: p,
                pageSize,
              },
            });
            all.push(...(r.items as AttemptRow[]));
            if (p >= r.totalPages) break;
          }
          return all;
        }}
      />


      <AttemptDetailsDialog
        attempt={detailAttempt}
        onOpenChange={(o) => {
          if (!o) {
            setDetailAttempt(null);
            if (search.corr) {
              deepLinkRef.current = null;
              setSearch({ corr: "", source: "" });
            }
          }
        }}
      />

    </div>
  );
}

function AttemptDetailsDialog({
  attempt,
  onOpenChange,
}: {
  attempt: (ReprocessAttempt & { provider: string }) | null;
  onOpenChange: (open: boolean) => void;
}) {
  const open = attempt !== null;
  async function copyCorr() {
    if (!attempt) return;
    try {
      await navigator.clipboard.writeText(attempt.correlationId);
      toast.success("Correlation ID copiado");
    } catch {
      toast.error("Falha ao copiar");
    }
  }
  async function copyDeepLink() {
    if (!attempt) return;
    const url = `${window.location.origin}/webhooks?corr=${encodeURIComponent(attempt.correlationId)}`;
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Deep link copiado");
    } catch {
      toast.error("Falha ao copiar deep link");
    }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Detalhes da tentativa</DialogTitle>
          <DialogDescription>
            Metadados server-side desta execução de reprocessamento.
          </DialogDescription>
        </DialogHeader>
        {attempt && (
          <div className="space-y-2 text-sm">
            <DetailRow label="Correlation ID">
              <span className="font-mono text-xs">{attempt.correlationId}</span>
              <Button size="sm" variant="ghost" onClick={copyCorr} title="Copiar correlation ID">
                <Copy className="h-3 w-3" />
              </Button>
              <Button size="sm" variant="ghost" onClick={copyDeepLink} title="Copiar deep link">
                <Link2 className="h-3 w-3" />
              </Button>
            </DetailRow>

            <DetailRow label="Attempt ID"><span className="font-mono text-xs">{attempt.id}</span></DetailRow>
            <DetailRow label="Provider">{attempt.provider}</DetailRow>
            <DetailRow label="Status">
              <Badge>{attempt.status}</Badge>
              <Badge variant="outline">HTTP {attempt.httpStatus}</Badge>
            </DetailRow>
            <DetailRow label="Quando">{new Date(attempt.at).toLocaleString("pt-BR")}</DetailRow>
            <DetailRow label="Duração">{attempt.durationMs} ms</DetailRow>
            <DetailRow label="Idempotency"><span className="font-mono text-xs">{attempt.idempotencyKey}</span></DetailRow>
            <DetailRow label="Failed ID"><span className="font-mono text-xs">{attempt.failedId}</span></DetailRow>
            {attempt.error && <DetailRow label="Erro"><span className="text-destructive">{attempt.error}</span></DetailRow>}
            <DetailRow label="Ator">
              {attempt.actorEmail ?? attempt.actorSubject ?? "—"}
              {attempt.actorVia && <span className="opacity-70">({attempt.actorVia})</span>}
            </DetailRow>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Fechar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DetailRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 border-b border-border/40 py-1 last:border-0">
      <span className="text-xs uppercase tracking-wide text-muted-foreground">{label}</span>
      <div className="flex flex-wrap items-center gap-2 text-right">{children}</div>
    </div>
  );
}

function RetentionCell({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-md border border-border/60 bg-card/40 p-3">
      <div className="text-xs uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className="mt-1 text-sm font-medium">{value}</div>
      {sub && <div className="text-[11px] text-muted-foreground">{sub}</div>}
    </div>
  );
}


type AttemptRow = ReprocessAttempt & { provider: string };

type AttemptColKey =
  | "at"
  | "correlationId"
  | "provider"
  | "status"
  | "httpStatus"
  | "durationMs"
  | "idempotencyKey"
  | "failedId"
  | "error"
  | "actorEmail"
  | "actorSubject"
  | "actorVia"
  | "id";

const ATTEMPT_COLUMNS: {
  key: AttemptColKey;
  header: string;
  value: (a: AttemptRow) => string | number;
}[] = [
  { key: "at", header: "Quando", value: (a) => a.at },
  { key: "correlationId", header: "Correlation_id", value: (a) => a.correlationId },
  { key: "provider", header: "Provider", value: (a) => a.provider },
  { key: "status", header: "Status", value: (a) => a.status },
  { key: "httpStatus", header: "HTTP", value: (a) => a.httpStatus },
  { key: "durationMs", header: "Duracao_ms", value: (a) => a.durationMs },
  { key: "idempotencyKey", header: "Idempotency_key", value: (a) => a.idempotencyKey },
  { key: "failedId", header: "Failed_id", value: (a) => a.failedId },
  { key: "error", header: "Erro", value: (a) => a.error ?? "" },
  { key: "actorEmail", header: "Ator_email", value: (a) => a.actorEmail ?? "" },
  { key: "actorSubject", header: "Ator_subject", value: (a) => a.actorSubject ?? "" },
  { key: "actorVia", header: "Ator_via", value: (a) => a.actorVia ?? "" },
  { key: "id", header: "Attempt_id", value: (a) => a.id },
];

/** Neutraliza strings potencialmente interpretadas como fórmula quando o
 *  JSON é convertido em planilha (importadores de CSV a partir de JSON).
 *  Mesmo critério do escape CSV (=, +, -, @, TAB, CR). */
function sanitizeJsonValue(v: string | number): string | number {
  if (typeof v !== "string") return v;
  if (v.length > 0 && /^[=+\-@\t\r]/.test(v)) return `'${v}`;
  return v;
}

function toJsonBlob(rows: AttemptRow[], cols: { key: string; header: string; value: (a: AttemptRow) => string | number }[]): Blob {
  const out = rows.map((r) => {
    const o: Record<string, string | number> = {};
    for (const c of cols) o[c.header] = sanitizeJsonValue(c.value(r));
    return o;
  });
  return new Blob([JSON.stringify(out, null, 2)], { type: "application/json;charset=utf-8" });
}

function ExportAttemptsDialog({
  open,
  onOpenChange,
  filteredCount,
  pageItems,
  fetchAllFiltered,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  filteredCount: number;
  pageItems: AttemptRow[];
  fetchAllFiltered: () => Promise<AttemptRow[]>;
}) {
  const [format, setFormat] = useState<"csv" | "json">("csv");
  const defaultName = `webhook_reprocess_${new Date().toISOString().slice(0, 10)}.${format}`;
  const [filename, setFilename] = useState(defaultName);
  const [scope, setScope] = useState<"filtered" | "page">("filtered");
  const [selected, setSelected] = useState<Set<AttemptColKey>>(
    () => new Set(ATTEMPT_COLUMNS.map((c) => c.key)),
  );
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setFormat("csv");
      setFilename(`webhook_reprocess_${new Date().toISOString().slice(0, 10)}.csv`);
      setScope("filtered");
      setSelected(new Set(ATTEMPT_COLUMNS.map((c) => c.key)));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    setFilename((f) => {
      const base = f.replace(/\.(csv|json)$/i, "");
      return `${base}.${format}`;
    });
  }, [format]);

  const cols = ATTEMPT_COLUMNS.filter((c) => selected.has(c.key)).map(
    (c) => ({ key: c.key, header: c.header, value: c.value }),
  );

  async function doExport() {
    if (cols.length === 0) {
      toast.error("Selecione ao menos uma coluna.");
      return;
    }
    setBusy(true);
    try {
      const rows = scope === "filtered" ? await fetchAllFiltered() : pageItems;
      const ext = `.${format}`;
      const trimmed = filename.trim();
      const name = trimmed.toLowerCase().endsWith(ext) ? trimmed : `${trimmed}${ext}`;
      if (format === "csv") {
        const stream = toCsvStream(rows, cols as CsvColumn<AttemptRow>[], { chunkSize: 200 });
        await downloadCsvStream(name || defaultName, stream);
      } else {
        const blob = toJsonBlob(rows, cols);
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = name || defaultName;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      toast.success(`Exportado ${rows.length} tentativa(s) (${format.toUpperCase()}).`);
      onOpenChange(false);
    } finally {
      setBusy(false);
    }
  }


  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Exportar tentativas de reprocessamento</DialogTitle>
          <DialogDescription>
            Respeita provider, status, ator e período selecionados. Fórmulas neutralizadas em CSV e JSON.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div>
            <Label className="text-xs">Formato</Label>
            <div className="mt-1 flex gap-2">
              <Button size="sm" variant={format === "csv" ? "default" : "outline"} onClick={() => setFormat("csv")}>
                CSV
              </Button>
              <Button size="sm" variant={format === "json" ? "default" : "outline"} onClick={() => setFormat("json")}>
                JSON
              </Button>
            </div>
          </div>
          <div>
            <Label className="text-xs">Nome do arquivo</Label>
            <Input value={filename} onChange={(e) => setFilename(e.target.value)} placeholder={defaultName} />
          </div>
          <div>
            <Label className="text-xs">Escopo</Label>
            <div className="mt-1 flex gap-2">
              <Button size="sm" variant={scope === "filtered" ? "default" : "outline"} onClick={() => setScope("filtered")}>
                Todas filtradas ({filteredCount})
              </Button>
              <Button size="sm" variant={scope === "page" ? "default" : "outline"} onClick={() => setScope("page")}>
                Página atual ({pageItems.length})
              </Button>
            </div>
          </div>
          <div>
            <Label className="text-xs">Colunas</Label>
            <div className="mt-2 grid grid-cols-2 gap-2">
              {ATTEMPT_COLUMNS.map((c) => (
                <label key={c.key} className="flex items-center gap-2 text-sm">
                  <Checkbox
                    checked={selected.has(c.key)}
                    onCheckedChange={(v) => {
                      setSelected((prev) => {
                        const next = new Set(prev);
                        if (v) next.add(c.key);
                        else next.delete(c.key);
                        return next;
                      });
                    }}
                  />
                  {c.header}
                </label>
              ))}
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancelar</Button>
          <Button onClick={doExport} disabled={busy}>
            {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Exportar {scope === "filtered" ? filteredCount : pageItems.length} linha(s)
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

