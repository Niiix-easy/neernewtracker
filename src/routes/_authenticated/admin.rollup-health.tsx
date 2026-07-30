/**
 * MÓDULO INDEPENDENTE — Admin: saúde do rollup diário de campanhas.
 * Alertas de falha/atraso com detalhe do erro, limites configuráveis e
 * reenfileiramento (manual ou automático quando habilitado).
 */
import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Loader2, RefreshCw, Play, AlertTriangle, CheckCircle2 } from "lucide-react";
import { toast } from "sonner";
import { useRequireRole } from "@/lib/require-role";
import { rollupHealthLabel, type RollupHealth, type RollupHealthSettings } from "@/lib/rollup-health";
import {
  getRollupHealth,
  saveRollupHealthSettings,
  requeueRollup,
  type RollupAlertRow,
} from "@/lib/rollup-health.functions";

export const Route = createFileRoute("/_authenticated/admin/rollup-health")({
  head: () => ({
    meta: [
      { title: "Saúde do rollup — Admin NerTracker" },
      { name: "description", content: "Alertas de falha e atraso no recálculo diário das métricas de campanha." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: RollupHealthPage,
});

function statusVariant(s: RollupHealth["status"]) {
  if (s === "ok") return "secondary" as const;
  if (s === "failure") return "destructive" as const;
  return "outline" as const;
}

function RollupHealthPage() {
  const { allowed, loading } = useRequireRole("admin");
  const fetchHealth = useServerFn(getRollupHealth);
  const saveSettings = useServerFn(saveRollupHealthSettings);
  const requeue = useServerFn(requeueRollup);

  const [health, setHealth] = useState<RollupHealth | null>(null);
  const [settings, setSettings] = useState<RollupHealthSettings>({
    max_delay_hours: 26,
    auto_requeue: true,
    requeue_window_days: 7,
  });
  const [alerts, setAlerts] = useState<RollupAlertRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [autoDone, setAutoDone] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    try {
      const res = await fetchHealth();
      if (res.error) toast.error(res.error);
      setHealth(res.health);
      setSettings(res.settings);
      setAlerts(res.alerts);
      return res;
    } finally {
      setBusy(false);
    }
  }, [fetchHealth]);

  useEffect(() => {
    if (allowed) void load();
  }, [allowed, load]);

  // Reenfileiramento automático (uma vez por sessão de tela) quando ligado.
  useEffect(() => {
    if (!health || autoDone || !settings.auto_requeue) return;
    if (health.status !== "failure" && health.status !== "delay") return;
    const openAlert = alerts.find((a) => !a.resolved_at && !a.requeued);
    if (!openAlert) return;
    setAutoDone(true);
    void (async () => {
      const res = await requeue({ data: { alertId: openAlert.id } });
      if (res.error) toast.error(`Reenfileiramento automático falhou: ${res.error}`);
      else toast.success(`Rollup reenfileirado automaticamente (${res.rowsUpserted} linha(s)).`);
      await load();
    })();
  }, [health, alerts, settings.auto_requeue, autoDone, requeue, load]);

  const manualRequeue = async (alertId?: string) => {
    setBusy(true);
    try {
      const res = await requeue({ data: alertId ? { alertId } : {} });
      if (res.error) toast.error(res.error);
      else toast.success(`Rollup reexecutado (${res.rowsUpserted} linha(s)).`);
      await load();
    } finally {
      setBusy(false);
    }
  };

  const persist = async (next: RollupHealthSettings) => {
    setSettings(next);
    const res = await saveSettings({ data: next });
    if (res.error) toast.error(res.error);
    else toast.success("Limites atualizados.");
  };

  if (loading) return <Loader2 className="h-5 w-5 animate-spin" />;
  if (!allowed) return null;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Saúde do rollup diário"
        description="Detecta falhas e atrasos no recálculo automático de campaign_metrics, mostra o erro completo e permite reenfileirar."
      />

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle className="text-base">Estado atual</CardTitle>
          <Button size="sm" variant="outline" onClick={() => void load()} disabled={busy}>
            {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
            Atualizar
          </Button>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <Badge variant={statusVariant(health?.status ?? "unknown")}>
              {health?.status === "ok" ? (
                <CheckCircle2 className="mr-1 h-3 w-3" />
              ) : (
                <AlertTriangle className="mr-1 h-3 w-3" />
              )}
              {rollupHealthLabel(health?.status ?? "unknown")}
            </Badge>
            <span className="text-sm text-muted-foreground">
              Último sucesso:{" "}
              {health?.lastSuccessAt ? new Date(health.lastSuccessAt).toLocaleString("pt-BR") : "—"}
              {health?.delayHours !== null && health?.delayHours !== undefined ? ` (há ${health.delayHours}h)` : ""}
            </span>
            <Button size="sm" onClick={() => void manualRequeue()} disabled={busy}>
              <Play className="mr-2 h-4 w-4" /> Reenfileirar agora
            </Button>
          </div>
          {health?.detail && (
            <pre className="max-h-40 overflow-auto rounded-md bg-muted p-3 text-xs">{health.detail}</pre>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Limites e reenfileiramento</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-wrap items-end gap-4">
          <div className="space-y-1">
            <Label htmlFor="delay">Atraso máximo (horas)</Label>
            <Input
              id="delay"
              type="number"
              min={1}
              max={240}
              className="w-28"
              value={settings.max_delay_hours}
              onChange={(e) =>
                setSettings({ ...settings, max_delay_hours: Math.max(1, Number(e.target.value) || 1) })
              }
              onBlur={() => void persist(settings)}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="win">Janela do reenfileiramento (dias)</Label>
            <Input
              id="win"
              type="number"
              min={1}
              max={180}
              className="w-28"
              value={settings.requeue_window_days}
              onChange={(e) =>
                setSettings({ ...settings, requeue_window_days: Math.max(1, Number(e.target.value) || 1) })
              }
              onBlur={() => void persist(settings)}
            />
          </div>
          <div className="flex items-center gap-2 pb-2">
            <Switch
              id="auto"
              checked={settings.auto_requeue}
              onCheckedChange={(v) => void persist({ ...settings, auto_requeue: v })}
            />
            <Label htmlFor="auto">Reenfileirar automaticamente</Label>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Alertas</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Quando</TableHead>
                <TableHead>Tipo</TableHead>
                <TableHead>Detalhe</TableHead>
                <TableHead>Atraso</TableHead>
                <TableHead>Reenfileirado</TableHead>
                <TableHead className="text-right">Ação</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {alerts.length === 0 && (
                <TableRow>
                  <TableCell colSpan={6} className="py-8 text-center text-sm text-muted-foreground">
                    Nenhum alerta registrado.
                  </TableCell>
                </TableRow>
              )}
              {alerts.map((a) => (
                <TableRow key={a.id} className={a.resolved_at ? "opacity-60" : ""}>
                  <TableCell className="text-xs">{new Date(a.created_at).toLocaleString("pt-BR")}</TableCell>
                  <TableCell>
                    <Badge variant={a.kind === "failure" ? "destructive" : "outline"}>{a.kind}</Badge>
                  </TableCell>
                  <TableCell className="max-w-[380px] truncate text-xs" title={a.detail ?? ""}>
                    {a.detail ?? "—"}
                  </TableCell>
                  <TableCell className="text-xs">{a.delay_hours != null ? `${a.delay_hours}h` : "—"}</TableCell>
                  <TableCell className="text-xs">
                    {a.requeued ? (a.requeue_result ?? "sim") : "não"}
                  </TableCell>
                  <TableCell className="text-right">
                    <Button size="sm" variant="outline" onClick={() => void manualRequeue(a.id)} disabled={busy}>
                      Reenfileirar
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
