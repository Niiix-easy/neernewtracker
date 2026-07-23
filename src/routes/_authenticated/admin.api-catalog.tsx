/**
 * /admin/api-catalog — catálogo de endpoints HTTP da aplicação.
 *
 * Lista todas as rotas /api criadas no projeto para que o usuário logado
 * consiga usar sua própria API (curl, integrações externas, webhooks).
 * Inclui método, categoria, descrição, autenticação exigida, botão de
 * copiar URL absoluta e um painel de detalhes por endpoint (status,
 * headers de resposta e exemplo cURL pronto para colar).
 */
import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useRef, useState } from "react";
import { Copy, Search, Check, ExternalLink, ShieldCheck, Loader2, Info } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { useRequireRole } from "@/lib/require-role";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/_authenticated/admin/api-catalog")({
  ssr: false,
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
  previouslyFailed?: boolean;
  recovered?: boolean;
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

function keyOf(e: ApiEntry) {
  return `${e.method}-${e.path}`;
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

function ApiCatalogPage() {
  useRequireRole("admin", "/resumo");
  const [query, setQuery] = useState("");
  const [copied, setCopied] = useState<string | null>(null);
  const [testing, setTesting] = useState<string | null>(null);
  const [results, setResults] = useState<Record<string, TestResult>>({});
  const [detailKey, setDetailKey] = useState<string | null>(null);
  const [runningBatch, setRunningBatch] = useState<"none" | "all" | "failures">("none");
  const cancelBatch = useRef(false);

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
      const res = await fetch(`${origin}${entry.path}`, { method, headers });
      const text = await res.text().catch(() => "");
      const respHeaders: Record<string, string> = {};
      res.headers.forEach((v, k) => {
        respHeaders[k] = v;
      });
      const ok = validateExpectation(entry.auth, res.status);
      const prev = results[key];
      const result: TestResult = {
        status: res.status,
        ok,
        expected,
        body: text.slice(0, 400),
        headers: respHeaders,
        ranAt: Date.now(),
        previouslyFailed: prev ? !prev.ok : false,
        recovered: prev ? !prev.ok && ok : false,
      };
      setResults((r) => ({ ...r, [key]: result }));
      if (result.recovered) {
        toast.success(`✓ Recuperado: ${entry.path}`, { description: `Status ${res.status}` });
      } else {
        toast[ok ? "success" : "error"](`${res.status} · ${entry.path}`, { description: expected });
      }
      return result;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const result: TestResult = {
        status: 0,
        ok: false,
        expected: "resposta HTTP",
        body: msg,
        headers: {},
        ranAt: Date.now(),
      };
      setResults((r) => ({ ...r, [key]: result }));
      toast.error("Falha de rede", { description: msg });
      return result;
    } finally {
      setTesting(null);
    }
  }

  async function runBatch(mode: "all" | "failures") {
    cancelBatch.current = false;
    setRunningBatch(mode);
    try {
      const list = filtered.filter((e) => {
        if (e.path.includes(":")) return false;
        if (mode === "failures") {
          const prev = results[keyOf(e)];
          return !prev || !prev.ok;
        }
        return true;
      });
      if (!list.length) {
        toast.info(mode === "failures" ? "Nenhuma falha registrada" : "Nada para testar");
        return;
      }
      let recovered = 0;
      for (const e of list) {
        if (cancelBatch.current) break;
        const r = await testAuth(e);
        if (r?.recovered) recovered++;
      }
      toast.success(
        `Testes concluídos${mode === "failures" ? " (só falhas)" : ""}`,
        { description: recovered ? `${recovered} endpoint(s) voltaram a passar` : undefined },
      );
    } finally {
      setRunningBatch("none");
    }
  }

  const failuresCount = useMemo(
    () => Object.values(results).filter((r) => !r.ok).length,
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
            <Button
              size="sm"
              variant="outline"
              data-testid="api-catalog-test-all"
              disabled={runningBatch !== "none"}
              onClick={() => runBatch("all")}
            >
              {runningBatch === "all" ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="mr-1 h-3.5 w-3.5" />}
              Testar todos
            </Button>
            <Button
              size="sm"
              variant="outline"
              data-testid="api-catalog-test-failures"
              disabled={runningBatch !== "none" || failuresCount === 0}
              onClick={() => runBatch("failures")}
            >
              {runningBatch === "failures" ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="mr-1 h-3.5 w-3.5" />}
              Testar apenas falhas
            </Button>
            {runningBatch !== "none" && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  cancelBatch.current = true;
                }}
              >
                Cancelar
              </Button>
            )}
          </div>
          <p className="mt-3 text-xs text-muted-foreground">
            Base URL: <code className="rounded bg-muted px-1.5 py-0.5">{origin || "(preview)"}</code>
            {" "}— rotas <code>/api/admin/*</code> exigem token admin;{" "}
            <code>/api/public/webhooks/*</code> exigem assinatura HMAC.
          </p>
        </CardContent>
      </Card>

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
                            → {result.status || "ERR"} · esperado: {result.expected}
                            {result.recovered && <span className="ml-1 rounded bg-emerald-500/20 px-1">recuperado</span>}
                          </div>
                        )}
                      </td>
                      <td className="py-2 pr-3">
                        <Badge variant={AUTH_BADGE[e.auth].variant}>{AUTH_BADGE[e.auth].label}</Badge>
                      </td>
                      <td className="py-2 pr-3 text-muted-foreground">{e.description}</td>
                      <td className="py-2 pr-3 text-right">
                        <div className="flex justify-end gap-1">
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => testAuth(e)}
                            disabled={testing === key || e.path.includes(":")}
                            data-testid={`api-catalog-test-${key}`}
                            aria-label={`Testar autenticação ${e.method} ${e.path}`}
                            title="Testar autenticação"
                          >
                            {testing === key ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <ShieldCheck className="h-3.5 w-3.5" />
                            )}
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => setDetailKey(key)}
                            data-testid={`api-catalog-detail-${key}`}
                            aria-label={`Detalhes ${e.method} ${e.path}`}
                            title="Ver detalhes / cURL"
                          >
                            <Info className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => copyText(`${origin}${e.path}`, "URL copiada", e.path)}
                            data-testid={`api-catalog-copy-${key}`}
                            aria-label={`Copiar URL ${e.method} ${e.path}`}
                          >
                            {copied === e.path ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                          </Button>
                          {e.auth === "public" && !e.path.includes(":") && (
                            <Button
                              size="sm"
                              variant="ghost"
                              asChild
                              aria-label={`Abrir ${e.path}`}
                            >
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
    </div>
  );
}

function DetailPanel({
  entry,
  result,
  origin,
  onCopy,
  onTest,
  testing,
}: {
  entry: ApiEntry;
  result: TestResult | null;
  origin: string;
  onCopy: (text: string, label: string, tag?: string) => void;
  onTest: () => void;
  testing: boolean;
}) {
  const [token, setToken] = useState<string | null>(null);
  useMemo(() => {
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
            </div>
            <div className="mt-1 text-muted-foreground">Rodado em {new Date(result.ranAt).toLocaleString()}</div>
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
          <Button
            size="sm"
            variant="ghost"
            onClick={() => onCopy(curl, "cURL copiado", `curl-${keyOf(entry)}`)}
            data-testid="api-catalog-detail-copy-curl"
          >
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
