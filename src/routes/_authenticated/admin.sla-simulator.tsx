/**
 * MÓDULO INDEPENDENTE — Admin: simulador de SLA.
 * Escolha uma janela e veja quais alertas seriam gerados e por quê, antes de
 * aplicar qualquer alteração de perfil. Nada é gravado.
 */
import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { FlaskConical, Loader2, PlayCircle } from "lucide-react";
import { toast } from "sonner";
import { AccessDeniedCard, useRequirePermission } from "@/lib/require-role";
import { rollupKindLabel } from "@/lib/sla-profiles";
import { defaultWindow, validateWindow, type SimulationResult } from "@/lib/sla-simulator";
import { simulateSlaAlerts } from "@/lib/sla-simulator.functions";
import { OpsExportButtons } from "@/components/admin/OpsExportButtons";

export const Route = createFileRoute("/_authenticated/admin/sla-simulator")({
  head: () => ({
    meta: [
      { title: "Simulador de SLA — Admin NerTracker" },
      {
        name: "description",
        content: "Simule uma janela de datas e veja quais alertas de SLA seriam gerados e por qual condição, sem alterar perfis.",
      },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: SlaSimulatorPage,
});

type Row = SimulationResult["profiles"][number];

function SlaSimulatorPage() {
  const { allowed, loading, can } = useRequirePermission("sla.simulate");
  const runSim = useServerFn(simulateSlaAlerts);

  const initial = useMemo(() => defaultWindow(), []);
  const [from, setFrom] = useState(initial.from);
  const [to, setTo] = useState(initial.to);
  const [includeInactive, setIncludeInactive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<SimulationResult | null>(null);

  const run = useCallback(async () => {
    const invalid = validateWindow({ from, to });
    if (invalid) {
      toast.error(invalid);
      return;
    }
    setBusy(true);
    try {
      const res = await runSim({ data: { from, to, profileId: null, includeInactive } });
      if (res.error) {
        toast.error(res.error);
        return;
      }
      setResult(res.result);
      toast.success(
        `${res.result?.wouldAlertCount ?? 0} alerta(s) seriam gerados a partir de ${res.result?.totalRuns ?? 0} execução(ões).`,
      );
    } finally {
      setBusy(false);
    }
  }, [from, to, includeInactive, runSim]);

  useEffect(() => {
    if (allowed) void run();
    // Executa só na primeira liberação da rota.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allowed]);

  const columns = useMemo(
    () => [
      { key: "profile", label: "Perfil", value: (r: Row) => r.profileName },
      { key: "kind", label: "Tipo", value: (r: Row) => rollupKindLabel(r.rollupKind) },
      { key: "runs", label: "Execuções", value: (r: Row) => r.runs },
      { key: "delay", label: "Atraso médio (h)", value: (r: Row) => r.avgDelayHours },
      { key: "delay_limit", label: "Limite de atraso (h)", value: (r: Row) => r.thresholdDelayHours },
      { key: "failure", label: "Falhas (%)", value: (r: Row) => r.failureRatePct },
      { key: "failure_limit", label: "Limite de falhas (%)", value: (r: Row) => r.thresholdFailureRatePct },
      { key: "compliance", label: "Conformidade (%)", value: (r: Row) => r.slaCompliancePct },
      { key: "would_alert", label: "Geraria alerta", value: (r: Row) => (r.wouldAlert ? "sim" : "não") },
      { key: "severity", label: "Gravidade", value: (r: Row) => r.draft?.severity ?? "" },
      { key: "reason", label: "Motivo", value: (r: Row) => r.reason },
    ],
    [],
  );

  if (loading) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }
  if (!allowed) {
    return <AccessDeniedCard description="A simulação de SLA é liberada para operadores e administradores." />;
  }

  const rows = result?.profiles ?? [];

  return (
    <div className="space-y-6 p-4 md:p-6">
      <PageHeader
        title="Simulador de SLA"
        description="Dry-run: nenhuma alteração é gravada — apenas mostra o que aconteceria com os limites atuais."
      />

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <FlaskConical className="h-4 w-4" /> Janela da simulação
          </CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-4">
          <div className="space-y-1">
            <Label htmlFor="sim-from">De</Label>
            <Input id="sim-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="sim-to">Até</Label>
            <Input id="sim-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
          <div className="flex items-center gap-2 pt-6">
            <Switch id="inactive" checked={includeInactive} onCheckedChange={setIncludeInactive} />
            <Label htmlFor="inactive">Incluir perfis inativos</Label>
          </div>
          <div className="flex items-end gap-2">
            <Button onClick={() => void run()} disabled={busy}>
              {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <PlayCircle className="mr-2 h-4 w-4" />}
              Simular
            </Button>
            <Button asChild variant="ghost" size="sm">
              <Link to="/admin/sla-config">Ajustar perfis</Link>
            </Button>
          </div>
        </CardContent>
      </Card>

      {result && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Resultado</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-3">
              <Metric label="Execuções na janela" value={String(result.totalRuns)} />
              <Metric label="Alertas que seriam gerados" value={String(result.wouldAlertCount)} />
              <Metric label="Críticos" value={String(result.criticalCount)} />
            </div>
            {can("export.run") && (
              <OpsExportButtons rows={rows} name="sla-simulacao" columns={columns} />
            )}
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Perfil</TableHead>
                    <TableHead className="text-right">Execuções</TableHead>
                    <TableHead className="text-right">Atraso (h)</TableHead>
                    <TableHead className="text-right">Falhas (%)</TableHead>
                    <TableHead>Geraria alerta</TableHead>
                    <TableHead>Motivo</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={6} className="text-center text-sm text-muted-foreground">
                        Nenhum perfil avaliado nesta janela.
                      </TableCell>
                    </TableRow>
                  )}
                  {rows.map((r) => (
                    <TableRow key={r.profileId}>
                      <TableCell className="text-sm">
                        {r.profileName}
                        <div className="text-xs text-muted-foreground">{rollupKindLabel(r.rollupKind)}</div>
                      </TableCell>
                      <TableCell className="text-right text-xs">{r.runs}</TableCell>
                      <TableCell className="text-right text-xs">
                        {r.avgDelayHours ?? "—"} / {r.thresholdDelayHours}
                      </TableCell>
                      <TableCell className="text-right text-xs">
                        {r.failureRatePct} / {r.thresholdFailureRatePct}
                      </TableCell>
                      <TableCell>
                        {r.wouldAlert ? (
                          <Badge variant={r.draft?.severity === "critical" ? "destructive" : "default"}>
                            {r.draft?.severity ?? "warning"}
                          </Badge>
                        ) : (
                          <Badge variant="outline">não</Badge>
                        )}
                      </TableCell>
                      <TableCell className="max-w-[340px] text-xs text-muted-foreground">{r.reason}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border p-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-xl font-semibold">{value}</div>
    </div>
  );
}
