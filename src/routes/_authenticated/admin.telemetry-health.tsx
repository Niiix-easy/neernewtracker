/**
 * /admin/telemetry-health — saúde de Sentry/Logtail com alertas.
 * Mostra falhas na janela, último erro, tempo desde o último sucesso e
 * dispara alerta visual quando o provedor está indisponível por > X min.
 */
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, RefreshCw } from "lucide-react";
import { PageHeader, MetricCard } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useRequireRole } from "@/lib/require-role";
import {
  getTelemetryHealth, listTelemetryDeliveries, type TelemetryProviderHealth,
} from "@/lib/telemetry-health.functions";

export const Route = createFileRoute("/_authenticated/admin/telemetry-health")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Saúde da Telemetria · Admin · NerTracker" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: Page,
});

function Page() {
  const { allowed, loading } = useRequireRole("admin");
  const [windowMinutes, setWindowMinutes] = useState(60);
  const [alertMinutes, setAlertMinutes] = useState(15);
  const [health, setHealth] = useState<TelemetryProviderHealth[]>([]);
  const [deliveries, setDeliveries] = useState<Awaited<ReturnType<typeof listTelemetryDeliveries>>>([]);
  const [refreshing, setRefreshing] = useState(false);

  const reload = useMemo(
    () => async () => {
      setRefreshing(true);
      try {
        const [h, d] = await Promise.all([
          getTelemetryHealth({ data: { windowMinutes, alertMinutes } }),
          listTelemetryDeliveries({ data: { limit: 100 } }),
        ]);
        setHealth(h.providers);
        setDeliveries(d);
      } finally {
        setRefreshing(false);
      }
    },
    [windowMinutes, alertMinutes],
  );

  useEffect(() => {
    if (!allowed) return;
    void reload();
    const t = setInterval(() => void reload(), 30_000);
    return () => clearInterval(t);
  }, [allowed, reload]);

  if (loading || !allowed) return null;

  const anyAlert = health.some((p) => p.alert);

  return (
    <div>
      <PageHeader
        title="Saúde da Telemetria"
        description="Monitoramento de entregas Sentry/Logtail com alertas de indisponibilidade prolongada."
        actions={
          <Button variant="outline" size="sm" onClick={() => void reload()} disabled={refreshing}>
            <RefreshCw className={`h-4 w-4 mr-2 ${refreshing ? "animate-spin" : ""}`} /> Atualizar
          </Button>
        }
      />

      {anyAlert && (
        <div
          data-testid="telemetry-alert-banner"
          className="mb-4 rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 flex items-start gap-2"
        >
          <AlertTriangle className="h-5 w-5 text-red-500 mt-0.5" />
          <div className="text-sm">
            <div className="font-semibold text-red-500">Provedor de telemetria indisponível</div>
            <div className="text-red-600 dark:text-red-400">
              Um ou mais provedores estão falhando há mais de {alertMinutes} min. Verifique o painel abaixo.
            </div>
          </div>
        </div>
      )}

      <Card className="mb-4">
        <CardContent className="grid gap-3 p-4 md:grid-cols-4">
          <div>
            <Label className="text-xs">Janela (min)</Label>
            <Input
              type="number" min={1} max={1440}
              value={windowMinutes}
              onChange={(e) => setWindowMinutes(Math.max(1, Number(e.target.value) || 60))}
            />
          </div>
          <div>
            <Label className="text-xs">Alerta se sem sucesso por (min)</Label>
            <Input
              type="number" min={1} max={1440}
              value={alertMinutes}
              onChange={(e) => setAlertMinutes(Math.max(1, Number(e.target.value) || 15))}
            />
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-4 md:grid-cols-2 mb-4">
        {health.map((p) => (
          <Card key={p.provider} data-testid={`provider-${p.provider}`} data-alert={p.alert ? "1" : "0"}>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-base capitalize">{p.provider}</CardTitle>
              {p.alert ? (
                <Badge variant="destructive"><AlertTriangle className="h-3 w-3 mr-1" /> Alerta</Badge>
              ) : (
                <Badge className="bg-emerald-600"><CheckCircle2 className="h-3 w-3 mr-1" /> OK</Badge>
              )}
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              <div className="grid grid-cols-3 gap-2">
                <MetricCard label="Total" value={String(p.total)} />
                <MetricCard label="Sucessos" value={String(p.successes)} />
                <MetricCard label="Falhas" value={String(p.failures)} />
              </div>
              <div className="text-xs text-muted-foreground">
                Taxa de sucesso: {(p.successRate * 100).toFixed(1)}%
              </div>
              <div className="text-xs">
                <span className="text-muted-foreground">Falhas consecutivas:</span>{" "}
                <span className={p.consecutiveFailures > 0 ? "text-red-500 font-semibold" : ""}>
                  {p.consecutiveFailures}
                </span>
              </div>
              <div className="text-xs">
                <span className="text-muted-foreground">Último evento:</span>{" "}
                {p.lastEventAt ? new Date(p.lastEventAt).toLocaleString("pt-BR") : "—"}
              </div>
              <div className="text-xs">
                <span className="text-muted-foreground">Última falha:</span>{" "}
                {p.lastFailureAt ? new Date(p.lastFailureAt).toLocaleString("pt-BR") : "—"}
              </div>
              {p.lastError && (
                <div className="text-xs">
                  <span className="text-muted-foreground">Último erro:</span>{" "}
                  <code className="text-red-500">{p.lastError}</code>
                  {p.lastStatus ? <span className="ml-1 opacity-60">(HTTP {p.lastStatus})</span> : null}
                </div>
              )}
              <div className="text-xs">
                <span className="text-muted-foreground">Min desde último sucesso:</span>{" "}
                {p.minutesSinceLastSuccess ?? "—"}
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card>
        <CardHeader><CardTitle className="text-base">Entregas recentes</CardTitle></CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Quando</TableHead>
                <TableHead>Provedor</TableHead>
                <TableHead>Evento</TableHead>
                <TableHead>OK</TableHead>
                <TableHead>Tentativas</TableHead>
                <TableHead>HTTP</TableHead>
                <TableHead>Erro</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {deliveries.length === 0 ? (
                <TableRow><TableCell colSpan={7} className="text-center py-6 text-sm text-muted-foreground">Sem entregas registradas.</TableCell></TableRow>
              ) : deliveries.map((d) => (
                <TableRow key={d.id}>
                  <TableCell className="text-xs whitespace-nowrap">{new Date(d.created_at).toLocaleString("pt-BR")}</TableCell>
                  <TableCell className="text-xs capitalize">{d.provider}</TableCell>
                  <TableCell className="text-xs">{d.event_name ?? "—"}</TableCell>
                  <TableCell>
                    {d.ok
                      ? <Badge className="bg-emerald-600">ok</Badge>
                      : <Badge variant="destructive">falha</Badge>}
                  </TableCell>
                  <TableCell className="text-xs">{d.attempts}</TableCell>
                  <TableCell className="text-xs">{d.last_status ?? "—"}</TableCell>
                  <TableCell className="text-xs text-red-500">{d.last_error ?? "—"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
