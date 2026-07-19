import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { PageHeader, MetricCard } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useRequireRole } from "@/lib/require-role";
import { fetchWebhookStorageSnapshot } from "@/lib/webhook-storage.functions";

type Snapshot = Awaited<ReturnType<typeof fetchWebhookStorageSnapshot>>;

const PROVIDERS = ["", "hotmart", "kiwify", "stripe", "mercadopago", "generic"];

function toLocalDatetime(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export const Route = createFileRoute("/_authenticated/admin/webhook-storage")({
  component: WebhookStoragePage,
  head: () => ({
    meta: [
      { title: "Webhook Storage · Admin · NeerTracker" },
      { name: "description", content: "Painel de idempotência e rate-limit persistidos para webhooks." },
    ],
  }),
});

function WebhookStoragePage() {
  const allowed = useRequireRole("admin");
  const now = useMemo(() => new Date(), []);
  const [from, setFrom] = useState(toLocalDatetime(new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString()));
  const [to, setTo] = useState(toLocalDatetime(now.toISOString()));
  const [provider, setProvider] = useState<string>("");
  const [loading, setLoading] = useState(false);
  const [snap, setSnap] = useState<Snapshot | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchWebhookStorageSnapshot({
        data: {
          from: new Date(from).toISOString(),
          to: new Date(to).toISOString(),
          provider: provider || undefined,
        },
      });
      setSnap(res);
    } catch (e) {
      toast.error("Falha ao carregar snapshot", { description: (e as Error).message });
    } finally {
      setLoading(false);
    }
  }, [from, to, provider]);

  useEffect(() => {
    if (allowed) void load();
  }, [allowed, load]);

  if (!allowed) return null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Storage de Webhooks"
        description="Idempotência e rate-limit persistidos entre workers via Lovable Cloud."
      />

      <Card>
        <CardHeader>
          <CardTitle>Filtros</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-4">
          <div className="space-y-1">
            <Label htmlFor="from">De</Label>
            <Input id="from" type="datetime-local" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="to">Até</Label>
            <Input id="to" type="datetime-local" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label>Provider</Label>
            <Select value={provider || "all"} onValueChange={(v) => setProvider(v === "all" ? "" : v)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos</SelectItem>
                {PROVIDERS.filter(Boolean).map((p) => (
                  <SelectItem key={p} value={p}>{p}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-end">
            <Button onClick={load} disabled={loading} className="w-full">
              {loading ? "Carregando…" : "Aplicar"}
            </Button>
          </div>
        </CardContent>
      </Card>

      {snap && (
        <>
          <div className="flex items-center gap-2">
            <Badge variant={snap.mode === "cloud" ? "default" : "secondary"}>
              modo: {snap.mode}
            </Badge>
            {snap.mode === "memory" && (
              <span className="text-sm text-muted-foreground">
                Rodando em modo demo (memória) — dados não persistem entre workers.
              </span>
            )}
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <MetricCard title="Idempotência (janela)" value={String(snap.idempotency.total)} description="Chaves processadas com TTL 24h" />
            <MetricCard title="Rate-limit hits (janela)" value={String(snap.rateLimits.total)} description="Total de requisições contabilizadas" />
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <Card>
              <CardHeader><CardTitle>Idempotência por provider</CardTitle></CardHeader>
              <CardContent>
                <Table>
                  <TableHeader>
                    <TableRow><TableHead>Provider</TableHead><TableHead className="text-right">Chaves</TableHead></TableRow>
                  </TableHeader>
                  <TableBody>
                    {snap.idempotency.byProvider.length === 0 ? (
                      <TableRow><TableCell colSpan={2} className="text-center text-muted-foreground">Sem dados no período</TableCell></TableRow>
                    ) : snap.idempotency.byProvider.map((r) => (
                      <TableRow key={r.provider}><TableCell>{r.provider}</TableCell><TableCell className="text-right">{r.count}</TableCell></TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>

            <Card>
              <CardHeader><CardTitle>Rate-limit por provider · IP</CardTitle></CardHeader>
              <CardContent>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Provider</TableHead><TableHead>IP</TableHead><TableHead className="text-right">Hits</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {snap.rateLimits.byProviderIp.length === 0 ? (
                      <TableRow><TableCell colSpan={3} className="text-center text-muted-foreground">Sem dados no período</TableCell></TableRow>
                    ) : snap.rateLimits.byProviderIp.map((r) => (
                      <TableRow key={`${r.provider}|${r.ip}`}>
                        <TableCell>{r.provider}</TableCell>
                        <TableCell className="font-mono text-xs">{r.ip}</TableCell>
                        <TableCell className="text-right">{r.count}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader><CardTitle>Idempotência — recentes</CardTitle></CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Provider</TableHead><TableHead>Chave</TableHead>
                    <TableHead>Processado em</TableHead><TableHead>Expira em</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {snap.idempotency.recent.length === 0 ? (
                    <TableRow><TableCell colSpan={4} className="text-center text-muted-foreground">Sem chaves</TableCell></TableRow>
                  ) : snap.idempotency.recent.map((r) => (
                    <TableRow key={`${r.provider}|${r.idempotency_key}`}>
                      <TableCell>{r.provider}</TableCell>
                      <TableCell className="font-mono text-xs">{r.idempotency_key.slice(0, 40)}</TableCell>
                      <TableCell>{new Date(r.processed_at).toLocaleString("pt-BR")}</TableCell>
                      <TableCell>{new Date(r.expires_at).toLocaleString("pt-BR")}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Rate-limit — hits recentes</CardTitle></CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Provider</TableHead><TableHead>IP</TableHead><TableHead>Momento</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {snap.rateLimits.recent.length === 0 ? (
                    <TableRow><TableCell colSpan={3} className="text-center text-muted-foreground">Sem hits</TableCell></TableRow>
                  ) : snap.rateLimits.recent.map((r, i) => (
                    <TableRow key={i}>
                      <TableCell>{r.provider}</TableCell>
                      <TableCell className="font-mono text-xs">{r.ip}</TableCell>
                      <TableCell>{new Date(r.hit_at).toLocaleString("pt-BR")}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
