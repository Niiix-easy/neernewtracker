import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Gauge, Loader2, Save, Send } from "lucide-react";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { useRequireRole } from "@/lib/require-role";
import {
  METRIC_LABEL,
  type ThresholdProfileRow,
  type TestAlertInput,
} from "@/lib/alert-threshold-profiles";
import {
  listAlertThresholdProfiles,
  testAlertThresholdProfile,
  upsertAlertThresholdProfile,
} from "@/lib/alert-threshold-profiles.functions";

export const Route = createFileRoute("/_authenticated/admin/alert-thresholds")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Limites de alerta por perfil e canal — Admin" },
      {
        name: "description",
        content:
          "Configure limites de rate limiting (429), truncamento e falhas de streaming por perfil e canal, com teste imediato do alerta.",
      },
      { property: "og:title", content: "Limites de alerta por perfil e canal" },
      {
        property: "og:description",
        content: "Thresholds de 429, truncamento e streaming com disparo de teste.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: Page,
});

const METRICS = Object.keys(METRIC_LABEL) as TestAlertInput["metric"][];

function Page() {
  const { allowed, loading } = useRequireRole("admin");
  const [rows, setRows] = useState<ThresholdProfileRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [metric, setMetric] = useState<TestAlertInput["metric"]>(METRICS[0]);

  const load = useCallback(async () => {
    setBusy(true);
    try {
      setRows(await listAlertThresholdProfiles());
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao carregar limites");
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    if (allowed) void load();
  }, [allowed, load]);

  function patch(i: number, p: Partial<ThresholdProfileRow>) {
    setRows((s) => s.map((r, idx) => (idx === i ? { ...r, ...p } : r)));
  }

  async function save(row: ThresholdProfileRow) {
    setBusy(true);
    try {
      await upsertAlertThresholdProfile({
        data: {
          id: row.id ?? null,
          profile: row.profile,
          channel: row.channel,
          rate_limited_pct: Number(row.rate_limited_pct),
          truncated_pct: Number(row.truncated_pct),
          streaming_failures: Number(row.streaming_failures),
          window_minutes: Number(row.window_minutes),
          min_volume: Number(row.min_volume),
          enabled: row.enabled,
        },
      });
      toast.success(`Limites salvos (${row.profile}/${row.channel}).`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao salvar");
    } finally {
      setBusy(false);
    }
  }

  async function test(row: ThresholdProfileRow) {
    setBusy(true);
    try {
      const res = await testAlertThresholdProfile({
        data: { profile: row.profile, channel: row.channel, metric },
      });
      toast.success(
        `Alerta de teste enviado (${res.dispatched.length} canal(is)) — ${res.correlationId}`,
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha no disparo de teste");
    } finally {
      setBusy(false);
    }
  }

  if (loading || !allowed) return null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Limites de alerta por perfil e canal"
        description="Rate limiting (429), truncamento e falhas de streaming — configuráveis por perfil de exportação e canal de entrega, com teste imediato."
      />

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <Gauge className="h-4 w-4" /> Métrica usada no teste imediato
          </CardTitle>
        </CardHeader>
        <CardContent className="max-w-sm">
          <Select value={metric} onValueChange={(v) => setMetric(v as TestAlertInput["metric"])}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              {METRICS.map((m) => (
                <SelectItem key={m} value={m}>{METRIC_LABEL[m]}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </CardContent>
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        {rows.map((row, i) => (
          <Card key={`${row.profile}-${row.channel}`} data-testid="threshold-profile-card">
            <CardHeader className="pb-2">
              <CardTitle className="flex flex-wrap items-center gap-2 text-base">
                <Badge variant="secondary">perfil: {row.profile}</Badge>
                <Badge variant="outline">canal: {row.channel}</Badge>
                <Badge variant={row.enabled ? "secondary" : "outline"} className="ml-auto">
                  {row.enabled ? "ativo" : "desativado"}
                </Badge>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="space-y-1">
                  <Label className="text-xs">% 429 (rate limited)</Label>
                  <Input
                    type="number" step={0.5}
                    value={String(row.rate_limited_pct)}
                    onChange={(e) => patch(i, { rate_limited_pct: Number(e.target.value) })}
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">% truncados</Label>
                  <Input
                    type="number" step={0.5}
                    value={String(row.truncated_pct)}
                    onChange={(e) => patch(i, { truncated_pct: Number(e.target.value) })}
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Falhas de streaming</Label>
                  <Input
                    type="number"
                    value={String(row.streaming_failures)}
                    onChange={(e) => patch(i, { streaming_failures: Number(e.target.value) })}
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Janela (min)</Label>
                  <Input
                    type="number"
                    value={String(row.window_minutes)}
                    onChange={(e) => patch(i, { window_minutes: Number(e.target.value) })}
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Volume mínimo</Label>
                  <Input
                    type="number"
                    value={String(row.min_volume)}
                    onChange={(e) => patch(i, { min_volume: Number(e.target.value) })}
                  />
                </div>
                <div className="flex items-end gap-2">
                  <Switch
                    checked={row.enabled}
                    onCheckedChange={(v) => patch(i, { enabled: v })}
                  />
                  <span className="text-sm">Habilitado</span>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={() => void save(row)} disabled={busy}>
                  {busy ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Save className="mr-1 h-4 w-4" />}
                  Salvar
                </Button>
                <Button size="sm" variant="outline" onClick={() => void test(row)} disabled={busy}>
                  <Send className="mr-1 h-4 w-4" /> Testar alerta agora
                </Button>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
