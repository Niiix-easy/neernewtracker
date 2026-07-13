import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { PageHeader, MockNotice } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Loader2 } from "lucide-react";
import type { WebhookLog } from "@/lib/webhook-store";

export const Route = createFileRoute("/_authenticated/webhooks")({
  head: () => ({ meta: [{ title: "Webhooks — NeerTracker" }] }),
  component: WebhooksPage,
});

const providers = [
  { id: "hotmart", label: "Hotmart" },
  { id: "kiwify", label: "Kiwify" },
  { id: "stripe", label: "Stripe" },
  { id: "mercadopago", label: "Mercado Pago" },
];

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

  async function test(kind: "valid" | "invalid" | "duplicate") {
    setSending(true);
    try {
      const body = JSON.stringify({
        event: "sale.approved",
        provider: provider.id,
        amount: 197,
        at: new Date().toISOString(),
      });
      const useSecret = kind === "invalid" ? "wrong-secret" : secret;
      const signature = `sha256=${await hmacHex(useSecret, body)}`;
      const idem = kind === "duplicate" ? "test-dup-key" : crypto.randomUUID();
      const send = async () =>
        fetch(`/api/public/webhooks/${provider.id}`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-signature": signature,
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
            No dev, o servidor usa <code className="font-mono">dev-mock-secret</code>. Em produção,
            defina <code className="font-mono">WEBHOOK_SECRET_{provider.id.toUpperCase()}</code>.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={sending} onClick={() => test("valid")}>
            {sending && <Loader2 className="mr-2 h-3 w-3 animate-spin" />}
            Enviar teste válido
          </Button>
          <Button size="sm" variant="outline" disabled={sending} onClick={() => test("invalid")}>
            Testar HMAC inválido
          </Button>
          <Button size="sm" variant="outline" disabled={sending} onClick={() => test("duplicate")}>
            Testar idempotência
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function WebhooksPage() {
  const [logs, setLogs] = useState<Record<string, WebhookLog[]>>({});
  const [loading, setLoading] = useState(false);

  async function fetchLogs() {
    setLoading(true);
    try {
      const results = await Promise.all(
        providers.map(async (p) => {
          const res = await fetch(`/api/public/webhooks/${p.id}`, {
            headers: { "x-admin-token": "dev-admin-token" },
          });
          if (!res.ok) return [p.id, [] as WebhookLog[]] as const;
          const data = await res.json();
          return [p.id, data.logs as WebhookLog[]] as const;
        }),
      );
      setLogs(Object.fromEntries(results));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    fetchLogs();
  }, []);

  const flatLogs = providers
    .flatMap((p) => logs[p.id] ?? [])
    .sort((a, b) => (a.receivedAt < b.receivedAt ? 1 : -1))
    .slice(0, 50);

  return (
    <div>
      <PageHeader
        title="Webhooks"
        description="Endpoints públicos com HMAC-SHA256, idempotência e logs estruturados."
      />
      <MockNotice />

      <div className="mb-6 grid gap-4 md:grid-cols-2">
        {providers.map((p) => (
          <WebhookProviderCard key={p.id} provider={p} onSent={fetchLogs} />
        ))}
      </div>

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
    </div>
  );
}
