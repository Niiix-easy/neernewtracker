/**
 * /admin/api-catalog — catálogo de endpoints HTTP da aplicação.
 *
 * Lista todas as rotas /api criadas no projeto para que o usuário logado
 * consiga usar sua própria API (curl, integrações externas, webhooks).
 * Inclui método, categoria, descrição, autenticação exigida e botão de
 * copiar URL absoluta (baseada em `window.location.origin`).
 */
import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { Copy, Search, Check, ExternalLink, ShieldCheck, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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

const ENTRIES: ApiEntry[] = [
  // Admin
  { method: "GET", path: "/api/admin", category: "Admin", auth: "admin", description: "Índice das rotas administrativas." },
  { method: "GET", path: "/api/admin/users", category: "Admin", auth: "admin", description: "Lista usuários." },
  { method: "PATCH", path: "/api/admin/users", category: "Admin", auth: "admin", description: "Altera role de um usuário." },
  { method: "GET", path: "/api/admin/audit", category: "Admin", auth: "admin", description: "Log de auditoria paginado." },

  // Webhooks
  { method: "POST", path: "/api/public/webhooks/:provider", category: "Webhooks", auth: "signed", description: "Ingestão pública (Stripe, etc.) com HMAC + idempotência." },
  { method: "GET", path: "/api/public/webhooks/:provider", category: "Webhooks", auth: "admin", description: "Inspeção de logs e falhas por provider." },
  { method: "POST", path: "/api/public/webhooks/:provider?action=reprocess&id=<id>", category: "Webhooks", auth: "admin", description: "Reprocessa entrega falha preservando idempotência." },
  { method: "POST", path: "/api/public/webhooks/marketplace/:platform", category: "Webhooks", auth: "signed", description: "Webhook por marketplace (Hotmart, Kiwify, Eduzz, etc.)." },
  { method: "POST", path: "/api/public/payments/webhook", category: "Payments", auth: "signed", description: "Webhook oficial de pagamentos (Stripe)." },
  { method: "POST", path: "/api/public/payments/webhook-mock", category: "Payments", auth: "signed", description: "Mock para testes em staging." },

  // Streaming (SSE)
  { method: "GET", path: "/api/public/apis-stream", category: "Streaming", auth: "user", description: "SSE — status agregado das integrações." },
  { method: "GET", path: "/api/public/audit-stream", category: "Streaming", auth: "admin", description: "SSE — auditoria sensível em tempo real." },
  { method: "GET", path: "/api/public/marketplace-status-stream", category: "Streaming", auth: "user", description: "SSE — status por marketplace." },
  { method: "GET", path: "/api/public/module-health-stream", category: "Streaming", auth: "user", description: "SSE — saúde dos módulos (SEFAZ, Slack, Cron)." },
  { method: "GET", path: "/api/public/plans-sync-stream", category: "Streaming", auth: "admin", description: "SSE — sincronização de planos Stripe." },

  // Monitors
  { method: "GET", path: "/api/public/monitors/duplicate-rate", category: "Monitors", auth: "signed", description: "Métrica de duplicatas do webhook (Prometheus/JSON)." },

  // Hooks (cron)
  { method: "POST", path: "/api/public/hooks/evaluate-sales-alerts", category: "Hooks", auth: "signed", description: "Cron — avalia alertas de queda de vendas." },
  { method: "POST", path: "/api/public/hooks/fiscal-sync", category: "Hooks", auth: "signed", description: "Cron — sincroniza deep-links fiscais (SEFAZ)." },
  { method: "POST", path: "/api/public/hooks/lgpd-cleanup", category: "Hooks", auth: "signed", description: "Cron — expira requests LGPD antigos." },
  { method: "POST", path: "/api/public/hooks/marketplace-sync", category: "Hooks", auth: "signed", description: "Cron — sincroniza vendas por marketplace." },
  { method: "POST", path: "/api/public/hooks/plans-sync", category: "Hooks", auth: "signed", description: "Cron — reconcilia planos com Stripe." },
  { method: "POST", path: "/api/public/hooks/retention-cleanup", category: "Hooks", auth: "signed", description: "Cron — retenção/limpeza por tabela." },
  { method: "POST", path: "/api/public/hooks/retry-notifications", category: "Hooks", auth: "signed", description: "Cron — reenvio agendado de notificações falhas." },
  { method: "POST", path: "/api/public/hooks/security-rescan", category: "Hooks", auth: "signed", description: "Cron — re-scan de segurança." },

  // Pixel
  { method: "POST", path: "/api/public/pixel", category: "Pixel", auth: "public", description: "Ingestão de eventos do Pixel (UTM, pageviews, cliques)." },
  { method: "GET", path: "/api/public/pixel", category: "Pixel", auth: "public", description: "Diagnóstico do endpoint do Pixel." },

  // PWA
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

function ApiCatalogPage() {
  useRequireRole("admin", "/resumo");
  const [query, setQuery] = useState("");
  const [copied, setCopied] = useState<string | null>(null);
  const [testing, setTesting] = useState<string | null>(null);
  const [results, setResults] = useState<Record<string, { status: number; ok: boolean; expected: string; body: string }>>({});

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

  async function copyUrl(path: string) {
    const url = `${origin}${path}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(path);
      toast.success("URL copiada", { description: url });
      setTimeout(() => setCopied((c) => (c === path ? null : c)), 1500);
    } catch {
      toast.error("Não foi possível copiar");
    }
  }

  /**
   * Testa autenticação enviando uma requisição real (sem body destrutivo) com
   * os headers corretos por tipo de auth e comparando com a resposta esperada:
   *  - public: espera 200/204
   *  - user: bearer da sessão atual → espera 200/204
   *  - admin: bearer da sessão atual → 200 se admin, 401/403 caso contrário
   *  - signed: sem assinatura → espera 401 (prova que o gate HMAC funciona)
   * GET vai como GET; POST/PATCH/DELETE viram OPTIONS/HEAD equivalente (usamos
   * OPTIONS) para não disparar side-effects. Path com `:param` é pulado.
   */
  async function testAuth(entry: ApiEntry) {
    if (entry.path.includes(":")) {
      toast.info("Rota com parâmetro dinâmico — teste manual");
      return;
    }
    const key = `${entry.method}-${entry.path}`;
    setTesting(key);
    try {
      const headers: Record<string, string> = {};
      let expected = "";
      if (entry.auth === "user" || entry.auth === "admin") {
        const { data } = await supabase.auth.getSession();
        const token = data.session?.access_token;
        if (!token) {
          toast.error("Sem sessão ativa para testar");
          setTesting(null);
          return;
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
      const ok = validateExpectation(entry.auth, res.status);
      setResults((r) => ({
        ...r,
        [key]: { status: res.status, ok, expected, body: text.slice(0, 200) },
      }));
      toast[ok ? "success" : "error"](`${res.status} · ${entry.path}`, { description: expected });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setResults((r) => ({ ...r, [key]: { status: 0, ok: false, expected: "resposta HTTP", body: msg } }));
      toast.error("Falha de rede", { description: msg });
    } finally {
      setTesting(null);
    }
  }

  function validateExpectation(auth: ApiAuth, status: number): boolean {
    if (auth === "public") return status < 400;
    if (auth === "user") return status < 400 || status === 405;
    if (auth === "admin") return status < 400 || status === 401 || status === 403;
    if (auth === "signed") return status === 401 || status === 403;
    return false;
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Catálogo de APIs"
        description="Endpoints HTTP disponíveis na aplicação — use com curl, integrações ou seu próprio backend."
      />

      <Card>
        <CardContent className="pt-6">
          <div className="flex items-center gap-2">
            <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
            <Input
              placeholder="Buscar por path, método, categoria…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              data-testid="api-catalog-search"
            />
            <Badge variant="secondary">{filtered.length} rotas</Badge>
            <Button
              size="sm"
              variant="outline"
              data-testid="api-catalog-test-all"
              disabled={!!testing}
              onClick={async () => {
                for (const e of filtered) {
                  if (e.path.includes(":")) continue;
                  await testAuth(e);
                }
                toast.success("Testes concluídos");
              }}
            >
              <ShieldCheck className="mr-1 h-3.5 w-3.5" /> Testar todos
            </Button>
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
                    const key = `${e.method}-${e.path}`;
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
                            {result.body && <div className="mt-0.5 truncate text-muted-foreground" title={result.body}>{result.body}</div>}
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
                            onClick={() => copyUrl(e.path)}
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
    </div>
  );
}
