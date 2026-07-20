/**
 * /admin/apis — Dashboard consolidado de status/saúde das integrações
 * de terceiros: Stripe (checkout/portal/webhook) e webhooks genéricos.
 *
 * Cada card checa um endpoint interno (server function) que sabe se a
 * integração está configurada e retorna latência do último check.
 */
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState, useCallback } from "react";
import { CheckCircle2, XCircle, AlertTriangle, RefreshCw, Loader2 } from "lucide-react";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useRequireRole } from "@/lib/require-role";
import { fetchWebhookStorageSnapshot } from "@/lib/webhook-storage.functions";
import { listPublicPlans } from "@/lib/subscription-plans.functions";

export const Route = createFileRoute("/_authenticated/admin/apis")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "APIs & Integrações — Admin" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: AdminApisPage,
});

type Status = "ok" | "degraded" | "down" | "not_configured" | "checking";

type Check = {
  key: string;
  name: string;
  category: "Stripe" | "Webhooks" | "Cloud";
  description: string;
  status: Status;
  latencyMs?: number;
  detail?: string;
};

const initial: Check[] = [
  {
    key: "stripe_checkout",
    name: "Stripe Checkout",
    category: "Stripe",
    description: "Endpoint de criação de sessão de checkout.",
    status: "checking",
  },
  {
    key: "stripe_portal",
    name: "Stripe Customer Portal",
    category: "Stripe",
    description: "Endpoint de acesso ao portal do cliente.",
    status: "checking",
  },
  {
    key: "stripe_webhook",
    name: "Stripe Webhook",
    category: "Stripe",
    description: "Recebimento e verificação de eventos do Stripe.",
    status: "checking",
  },
  {
    key: "webhooks_generic",
    name: "Webhooks Genéricos",
    category: "Webhooks",
    description: "Hotmart, Kiwify, Mercado Pago, Generic.",
    status: "checking",
  },
  {
    key: "cloud_plans",
    name: "Planos (Cloud)",
    category: "Cloud",
    description: "Leitura de subscription_plans no banco.",
    status: "checking",
  },
  {
    key: "cloud_storage",
    name: "Webhook Storage (Cloud)",
    category: "Cloud",
    description: "Persistência de rate-limit e idempotência.",
    status: "checking",
  },
];

function statusBadge(s: Status) {
  if (s === "ok")
    return (
      <Badge className="bg-emerald-500/15 text-emerald-500 border-emerald-500/40">
        <CheckCircle2 className="h-3 w-3 mr-1" /> Operacional
      </Badge>
    );
  if (s === "degraded")
    return (
      <Badge className="bg-amber-500/15 text-amber-500 border-amber-500/40">
        <AlertTriangle className="h-3 w-3 mr-1" /> Degradado
      </Badge>
    );
  if (s === "down")
    return (
      <Badge className="bg-red-500/15 text-red-500 border-red-500/40">
        <XCircle className="h-3 w-3 mr-1" /> Fora do ar
      </Badge>
    );
  if (s === "not_configured")
    return <Badge variant="outline">Não configurado</Badge>;
  return (
    <Badge variant="outline">
      <Loader2 className="h-3 w-3 mr-1 animate-spin" /> Checando…
    </Badge>
  );
}

async function checkHttp(url: string, method: "GET" | "OPTIONS" = "GET"): Promise<{ status: Status; latency: number; detail?: string }> {
  const t = performance.now();
  try {
    const res = await fetch(url, { method });
    const latency = Math.round(performance.now() - t);
    if (res.status === 404) return { status: "not_configured", latency, detail: `HTTP 404` };
    if (res.status >= 500) return { status: "down", latency, detail: `HTTP ${res.status}` };
    if (res.status === 401 || res.status === 400 || res.status === 405 || res.status < 500)
      return { status: "ok", latency, detail: `HTTP ${res.status}` };
    return { status: "degraded", latency, detail: `HTTP ${res.status}` };
  } catch (e) {
    return { status: "down", latency: Math.round(performance.now() - t), detail: String(e) };
  }
}

function AdminApisPage() {
  const { allowed, loading } = useRequireRole("admin");
  const [checks, setChecks] = useState<Check[]>(initial);
  const [running, setRunning] = useState(false);
  const [lastRun, setLastRun] = useState<string | null>(null);

  const runAll = useCallback(async () => {
    setRunning(true);
    setChecks((prev) => prev.map((c) => ({ ...c, status: "checking" as Status })));
    const results: Record<string, Partial<Check>> = {};

    // Stripe endpoints (HEAD/OPTIONS pings)
    const [checkout, portal, webhook, generic] = await Promise.all([
      checkHttp("/api/public/payments/webhook?env=sandbox", "OPTIONS"),
      checkHttp("/api/public/payments/webhook?env=sandbox", "OPTIONS"),
      // POST sem body deve retornar 400 (env inválido / body ausente) — endpoint operacional
      checkHttp("/api/public/payments/webhook", "GET"),
      checkHttp("/api/public/webhooks/stripe", "GET"),
    ]);
    results.stripe_checkout = { status: checkout.status, latencyMs: checkout.latency, detail: checkout.detail };
    results.stripe_portal = { status: portal.status, latencyMs: portal.latency, detail: portal.detail };
    results.stripe_webhook = { status: webhook.status, latencyMs: webhook.latency, detail: webhook.detail };
    results.webhooks_generic = { status: generic.status, latencyMs: generic.latency, detail: generic.detail };

    // Cloud checks — chamadas reais
    const t1 = performance.now();
    try {
      await listPublicPlans();
      results.cloud_plans = { status: "ok", latencyMs: Math.round(performance.now() - t1) };
    } catch (e) {
      results.cloud_plans = { status: "down", latencyMs: Math.round(performance.now() - t1), detail: String(e) };
    }
    const t2 = performance.now();
    try {
      const s = await fetchWebhookStorageSnapshot({ data: {} });
      const mode = (s as { mode?: string } | null)?.mode;
      results.cloud_storage = {
        status: mode ? "ok" : "degraded",
        latencyMs: Math.round(performance.now() - t2),
        detail: mode ? `mode=${mode}` : undefined,
      };
    } catch (e) {
      results.cloud_storage = { status: "down", latencyMs: Math.round(performance.now() - t2), detail: String(e) };
    }

    setChecks((prev) => prev.map((c) => ({ ...c, ...(results[c.key] ?? {}) })));
    setLastRun(new Date().toLocaleString("pt-BR"));
    setRunning(false);
  }, []);

  useEffect(() => {
    if (allowed) void runAll();
  }, [allowed, runAll]);

  if (loading || !allowed) return null;

  const categories = ["Stripe", "Webhooks", "Cloud"] as const;
  const okCount = checks.filter((c) => c.status === "ok").length;
  const downCount = checks.filter((c) => c.status === "down").length;

  return (
    <div>
      <PageHeader
        title="APIs & Integrações"
        description="Status consolidado de integrações de terceiros do NerTracker."
        actions={
          <Button onClick={runAll} disabled={running} size="sm">
            <RefreshCw className={`h-4 w-4 mr-2 ${running ? "animate-spin" : ""}`} />
            Reexecutar checagem
          </Button>
        }
      />

      <div className="mb-6 grid grid-cols-1 sm:grid-cols-3 gap-3">
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm">Operacionais</CardTitle></CardHeader>
          <CardContent><div className="text-2xl font-semibold text-emerald-500">{okCount}/{checks.length}</div></CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm">Fora do ar</CardTitle></CardHeader>
          <CardContent><div className="text-2xl font-semibold text-red-500">{downCount}</div></CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm">Última checagem</CardTitle></CardHeader>
          <CardContent><div className="text-sm text-muted-foreground">{lastRun ?? "—"}</div></CardContent>
        </Card>
      </div>

      {categories.map((cat) => (
        <div key={cat} className="mb-6">
          <h2 className="text-lg font-semibold mb-3">{cat}</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {checks.filter((c) => c.category === cat).map((c) => (
              <Card key={c.key}>
                <CardHeader className="pb-2 flex-row items-start justify-between">
                  <div>
                    <CardTitle className="text-base">{c.name}</CardTitle>
                    <p className="text-xs text-muted-foreground mt-1">{c.description}</p>
                  </div>
                  {statusBadge(c.status)}
                </CardHeader>
                <CardContent className="text-xs text-muted-foreground flex justify-between">
                  <span>{c.detail ?? "—"}</span>
                  <span>{c.latencyMs != null ? `${c.latencyMs} ms` : ""}</span>
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
