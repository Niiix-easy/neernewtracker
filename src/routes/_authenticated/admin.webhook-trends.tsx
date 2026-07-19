import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  ResponsiveContainer, LineChart, Line, XAxis, YAxis, Tooltip, Legend, CartesianGrid,
} from "recharts";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { useRequireRole } from "@/lib/require-role";
import { fetchWebhookTrends } from "@/lib/webhook-observability.functions";
import { replayByCorrelationId } from "@/lib/webhook-observability.functions";

const PROVIDERS = ["", "hotmart", "kiwify", "stripe", "mercadopago", "generic"];

function toLocal(iso: string) {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export const Route = createFileRoute("/_authenticated/admin/webhook-trends")({
  component: Page,
  head: () => ({
    meta: [
      { title: "Tendências de Webhooks · Admin · NeerTracker" },
      { name: "description", content: "Gráficos de recebimento, duplicidade, rate-limit e falhas HMAC por período." },
    ],
  }),
});

function Page() {
  const allowed = useRequireRole("admin");
  const now = useMemo(() => new Date(), []);
  const [from, setFrom] = useState(toLocal(new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString()));
  const [to, setTo] = useState(toLocal(now.toISOString()));
  const [provider, setProvider] = useState("");
  const [bucket, setBucket] = useState(15);
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<Awaited<ReturnType<typeof fetchWebhookTrends>> | null>(null);
  const [corr, setCorr] = useState("");
  const [replaying, setReplaying] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await fetchWebhookTrends({
        data: {
          from: new Date(from).toISOString(),
          to: new Date(to).toISOString(),
          provider: provider || undefined,
          bucketMinutes: bucket,
        },
      });
      setData(r);
    } catch (e) {
      toast.error("Falha ao carregar", { description: (e as Error).message });
    } finally {
      setLoading(false);
    }
  }, [from, to, provider, bucket]);

  useEffect(() => { if (allowed) void load(); }, [allowed, load]);

  const onReplay = async () => {
    if (!corr.trim()) return;
    setReplaying(true);
    try {
      const r = await replayByCorrelationId({ data: { correlationId: corr.trim() } });
      if (!r.ok) toast.error("Replay falhou", { description: r.error });
      else if (r.status === "success") toast.success("Replay processado");
      else if (r.status === "duplicated") toast.info("Já processado (duplicata)");
      else toast.error("Replay falhou", { description: r.error });
    } catch (e) {
      toast.error("Erro no replay", { description: (e as Error).message });
    } finally {
      setReplaying(false);
    }
  };

  if (!allowed) return null;

  const chartData = (data?.buckets ?? []).map((b) => ({
    ts: new Date(b.ts).toLocaleString("pt-BR", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" }),
    Recebidos: b.received,
    Processados: b.processed,
    Duplicados: b.duplicate,
    RateLimit: b.rate_limited,
    HMAC: b.hmac_invalid,
    Persistência: b.persist_error,
  }));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Tendências de Webhooks"
        description="Séries temporais de ingestão, duplicidade, bloqueios de rate-limit e falhas HMAC."
      />

      <Card>
        <CardHeader><CardTitle>Filtros</CardTitle></CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-5">
          <div className="space-y-1"><Label>De</Label>
            <Input type="datetime-local" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div className="space-y-1"><Label>Até</Label>
            <Input type="datetime-local" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
          <div className="space-y-1"><Label>Provider</Label>
            <Select value={provider || "all"} onValueChange={(v) => setProvider(v === "all" ? "" : v)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos</SelectItem>
                {PROVIDERS.filter(Boolean).map((p) => <SelectItem key={p} value={p}>{p}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1"><Label>Bucket (min)</Label>
            <Input type="number" min={1} max={1440} value={bucket}
              onChange={(e) => setBucket(Math.max(1, Number(e.target.value) || 15))} />
          </div>
          <div className="flex items-end">
            <Button onClick={load} disabled={loading} className="w-full">
              {loading ? "Carregando…" : "Aplicar"}
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Gráfico</CardTitle></CardHeader>
        <CardContent>
          {chartData.length === 0 ? (
            <p className="text-sm text-muted-foreground text-center py-8">Sem eventos no período.</p>
          ) : (
            <div className="h-80">
              <ResponsiveContainer>
                <LineChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" opacity={0.3} />
                  <XAxis dataKey="ts" tick={{ fontSize: 10 }} />
                  <YAxis allowDecimals={false} />
                  <Tooltip />
                  <Legend />
                  <Line type="monotone" dataKey="Recebidos" stroke="#3b82f6" />
                  <Line type="monotone" dataKey="Processados" stroke="#10b981" />
                  <Line type="monotone" dataKey="Duplicados" stroke="#f59e0b" />
                  <Line type="monotone" dataKey="RateLimit" stroke="#ef4444" />
                  <Line type="monotone" dataKey="HMAC" stroke="#a855f7" />
                  <Line type="monotone" dataKey="Persistência" stroke="#6b7280" />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Replay manual por correlationId</CardTitle></CardHeader>
        <CardContent className="flex gap-2">
          <Input placeholder="correlationId (idempotency key)" value={corr}
            onChange={(e) => setCorr(e.target.value)} />
          <Button onClick={onReplay} disabled={replaying || !corr.trim()}>
            {replaying ? "Reprocessando…" : "Replay"}
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
