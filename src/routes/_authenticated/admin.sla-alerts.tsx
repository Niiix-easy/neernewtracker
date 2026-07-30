/**
 * MÓDULO INDEPENDENTE — Admin: alertas de SLA.
 * Lista as violações registradas, mostra a condição que disparou cada alerta,
 * permite reconhecer e reavaliar os perfis sob demanda.
 */
import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { AlertTriangle, CheckCircle2, Loader2, PlayCircle, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { useRequirePermission } from "@/lib/require-role";
import { alertLifecycle, lifecycleLabel, summarizeSlaAlerts, triggerLabel, type SlaAlertRow } from "@/lib/sla-alerts";
import { SlaAlertActionDialog } from "@/components/admin/SlaAlertActionDialog";
import { dispatchSlaAlertNotifications } from "@/lib/sla-notify.functions";
import { rollupKindLabel } from "@/lib/sla-profiles";
import { evaluateSlaBreaches, listSlaAlerts } from "@/lib/sla-alerts.functions";
import { OpsExportButtons } from "@/components/admin/OpsExportButtons";

export const Route = createFileRoute("/_authenticated/admin/sla-alerts")({
  head: () => ({
    meta: [
      { title: "Alertas de SLA — Admin NerTracker" },
      {
        name: "description",
        content: "Violações de atraso médio e taxa de falhas do rollup, com a condição que disparou cada alerta.",
      },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: SlaAlertsPage,
});

function SlaAlertsPage() {
  const { allowed, loading, can } = useRequirePermission("admin.view", { mode: "redirect" });
  const fetchAlerts = useServerFn(listSlaAlerts);
  const notify = useServerFn(dispatchSlaAlertNotifications);
  const evaluate = useServerFn(evaluateSlaBreaches);

  const [rows, setRows] = useState<SlaAlertRow[]>([]);
  const [onlyOpen, setOnlyOpen] = useState(true);
  const [busy, setBusy] = useState(false);
  const [evaluating, setEvaluating] = useState(false);
  const [dialog, setDialog] = useState<{ alert: SlaAlertRow; action: "ack" | "resolve" } | null>(null);

  const load = useCallback(async () => {
    setBusy(true);
    try {
      const res = await fetchAlerts({ data: { limit: 200, onlyOpen } });
      if (res.error) toast.error(res.error);
      setRows(res.rows);
    } finally {
      setBusy(false);
    }
  }, [fetchAlerts, onlyOpen]);

  useEffect(() => {
    if (allowed) void load();
  }, [allowed, load]);

  const summary = useMemo(() => summarizeSlaAlerts(rows), [rows]);

  const columns = useMemo(
    () => [
      { key: "created_at", label: "Registrado em", value: (r: SlaAlertRow) => r.created_at },
      { key: "profile_name", label: "Perfil", value: (r: SlaAlertRow) => r.profile_name },
      { key: "rollup_kind", label: "Tipo", value: (r: SlaAlertRow) => rollupKindLabel(r.rollup_kind) },
      { key: "trigger", label: "Disparo", value: (r: SlaAlertRow) => triggerLabel(r.trigger) },
      { key: "severity", label: "Gravidade", value: (r: SlaAlertRow) => r.severity },
      { key: "condition", label: "Condição", value: (r: SlaAlertRow) => r.condition },
      { key: "observed_delay_hours", label: "Atraso observado (h)", value: (r: SlaAlertRow) => r.observed_delay_hours },
      { key: "threshold_delay_hours", label: "Limite de atraso (h)", value: (r: SlaAlertRow) => r.threshold_delay_hours },
      { key: "observed_failure_rate_pct", label: "Falhas observadas (%)", value: (r: SlaAlertRow) => r.observed_failure_rate_pct },
      { key: "threshold_failure_rate_pct", label: "Limite de falhas (%)", value: (r: SlaAlertRow) => r.threshold_failure_rate_pct },
      { key: "state", label: "Situação", value: (r: SlaAlertRow) => lifecycleLabel(alertLifecycle(r)) },
      { key: "ack_note", label: "Observação do reconhecimento", value: (r: SlaAlertRow) => r.ack_note },
      { key: "resolved_at", label: "Resolvido em", value: (r: SlaAlertRow) => r.resolved_at },
      { key: "resolution_note", label: "Motivo da correção", value: (r: SlaAlertRow) => r.resolution_note },
    ],
    [],
  );

  if (loading) return <div className="p-8 text-sm text-muted-foreground">Carregando…</div>;
  if (!allowed) return null;

  return (
    <div className="space-y-6 p-4 md:p-8">
      <PageHeader
        title="Alertas de SLA"
        description="Registros de atraso médio ou taxa de falhas acima dos limites configurados."
      />

      <div className="flex flex-wrap items-center gap-3">
        <Button variant="outline" size="sm" onClick={() => void load()} disabled={busy}>
          {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
          Atualizar
        </Button>
        <Button
          size="sm"
          disabled={evaluating || !can("ops.execute")}
          onClick={async () => {
            setEvaluating(true);
            try {
              const res = await evaluate({});
              if (res.error) toast.error(res.error);
              else
                toast.success(
                  `${res.evaluated} perfil(is) avaliado(s): ${res.created} alerta(s) novo(s), ${res.skipped} em intervalo de espera.`,
                );
              await load();
            } finally {
              setEvaluating(false);
            }
          }}
        >
          {evaluating ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <PlayCircle className="mr-2 h-4 w-4" />}
          Avaliar agora
        </Button>
        <div className="flex items-center gap-2">
          <Switch id="only-open" checked={onlyOpen} onCheckedChange={setOnlyOpen} />
          <Label htmlFor="only-open">Somente em aberto</Label>
        </div>
        <Button variant="ghost" size="sm" asChild>
          <Link to="/admin/sla-config">Configurar limites</Link>
        </Button>
      </div>

      <div className="grid gap-3 sm:grid-cols-4">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Total listado</p>
            <p className="text-2xl font-semibold tabular-nums">{summary.total}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Em aberto</p>
            <p className="text-2xl font-semibold tabular-nums">{summary.open}</p>
          </CardContent>
        </Card>
        <Card className={summary.critical > 0 ? "border-destructive" : undefined}>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Críticos</p>
            <p className="text-2xl font-semibold tabular-nums">{summary.critical}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Último registro</p>
            <p className="text-sm font-medium">
              {summary.lastAt ? new Date(summary.lastAt).toLocaleString("pt-BR") : "—"}
            </p>
          </CardContent>
        </Card>
      </div>

      <OpsExportButtons rows={rows} name="alertas-sla" columns={columns} />

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Histórico</CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Quando</TableHead>
                <TableHead>Perfil</TableHead>
                <TableHead>Disparo</TableHead>
                <TableHead>Condição</TableHead>
                <TableHead>Gravidade</TableHead>
                <TableHead className="text-right">Ação</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={6} className="text-center text-sm text-muted-foreground">
                    Nenhum alerta registrado.
                  </TableCell>
                </TableRow>
              )}
              {rows.map((r) => (
                <TableRow key={r.id} className={!r.acknowledged && r.severity === "critical" ? "bg-destructive/5" : undefined}>
                  <TableCell className="whitespace-nowrap text-sm">
                    {new Date(r.created_at).toLocaleString("pt-BR")}
                  </TableCell>
                  <TableCell>
                    <p className="font-medium">{r.profile_name}</p>
                    <p className="text-xs text-muted-foreground">{rollupKindLabel(r.rollup_kind)}</p>
                  </TableCell>
                  <TableCell>{triggerLabel(r.trigger)}</TableCell>
                  <TableCell className="max-w-md text-sm">{r.condition}</TableCell>
                  <TableCell>
                    <Badge variant={r.severity === "critical" ? "destructive" : "secondary"}>
                      {r.severity === "critical" ? (
                        <AlertTriangle className="mr-1 h-3 w-3" />
                      ) : null}
                      {r.severity === "critical" ? "Crítico" : "Atenção"}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex flex-col items-end gap-1">
                      <Badge variant={r.resolved ? "default" : r.acknowledged ? "secondary" : "outline"}>
                        {r.resolved && <CheckCircle2 className="mr-1 h-3 w-3" />}
                        {lifecycleLabel(alertLifecycle(r))}
                      </Badge>
                      {(r.ack_note || r.resolution_note) && (
                        <p className="max-w-[16rem] text-right text-xs text-muted-foreground">
                          {r.resolution_note ?? r.ack_note}
                        </p>
                      )}
                      {r.resolved_at && (
                        <p className="text-[11px] text-muted-foreground">
                          {new Date(r.resolved_at).toLocaleString("pt-BR")}
                        </p>
                      )}
                      <div className="flex gap-1">
                        {!r.acknowledged && can("sla.ack") && (
                          <Button
                            size="sm"
                            variant="outline"
                            data-testid="ack-alert"
                            onClick={() => setDialog({ alert: r, action: "ack" })}
                          >
                            Reconhecer
                          </Button>
                        )}
                        {!r.resolved && can("sla.resolve") && (
                          <Button
                            size="sm"
                            data-testid="resolve-alert"
                            onClick={() => setDialog({ alert: r, action: "resolve" })}
                          >
                            Resolver
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="ghost"
                          title="Enviar aos destinos configurados no perfil"
                          onClick={async () => {
                            const res = await notify({ data: { alertId: r.id } });
                            if (res.error) toast.error(res.error);
                            else toast.success(`${res.sent} envio(s) concluído(s), ${res.failed} falha(s).`);
                          }}
                        >
                          Notificar
                        </Button>
                      </div>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      <SlaAlertActionDialog
        alert={dialog?.alert ?? null}
        action={dialog?.action ?? "ack"}
        onClose={() => setDialog(null)}
        onDone={load}
      />
    </div>
  );
}
