/**
 * MÓDULO INDEPENDENTE — Admin: página de status único da operação.
 * Indicadores agregados (SLA, falhas, próximas tentativas, jobs pendentes)
 * com links diretos para os detalhes de cada item.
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
import { ArrowRight, Loader2, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { useRequireRole } from "@/lib/require-role";
import {
  buildOpsIndicators,
  healthLabel,
  opsHeadline,
  overallOpsHealth,
  type OpsHealth,
  type OpsStatusInput,
} from "@/lib/ops-status";
import { getOpsStatus } from "@/lib/ops-status.functions";

export const Route = createFileRoute("/_authenticated/admin/ops-status")({
  head: () => ({
    meta: [
      { title: "Status da operação — Admin NerTracker" },
      {
        name: "description",
        content: "Painel único com SLA, falhas, próximas tentativas e jobs pendentes, com links para os detalhes.",
      },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: OpsStatusPage,
});

function healthClasses(h: OpsHealth): string {
  switch (h) {
    case "critical":
      return "border-destructive bg-destructive/5";
    case "attention":
      return "border-amber-500/60 bg-amber-500/5";
    case "ok":
      return "border-emerald-500/50 bg-emerald-500/5";
    default:
      return "";
  }
}

function OpsStatusPage() {
  const { allowed, loading } = useRequireRole("admin");
  const fetchStatus = useServerFn(getOpsStatus);

  const [days, setDays] = useState(14);
  const [status, setStatus] = useState<OpsStatusInput | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    try {
      const res = await fetchStatus({ data: { days } });
      if (res.error) toast.error(res.error);
      setStatus(res.status);
    } finally {
      setBusy(false);
    }
  }, [fetchStatus, days]);

  useEffect(() => {
    if (allowed) void load();
  }, [allowed, load]);

  // Atualização periódica leve para manter o painel vivo.
  useEffect(() => {
    if (!allowed) return;
    const t = setInterval(() => void load(), 60_000);
    return () => clearInterval(t);
  }, [allowed, load]);

  const indicators = useMemo(() => (status ? buildOpsIndicators(status) : []), [status]);
  const health = useMemo(() => (indicators.length ? overallOpsHealth(indicators) : "unknown"), [indicators]);

  if (loading) return <div className="p-8 text-sm text-muted-foreground">Carregando…</div>;
  if (!allowed) return null;

  return (
    <div className="space-y-6 p-4 md:p-8">
      <PageHeader
        title="Status da operação"
        description="Visão única de SLA, falhas, próximas tentativas e jobs pendentes."
      />

      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="ops-days">Janela (dias)</Label>
          <Input
            id="ops-days"
            type="number"
            min={1}
            max={90}
            className="w-28"
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
          />
        </div>
        <Button variant="outline" size="sm" onClick={() => void load()} disabled={busy}>
          {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
          Atualizar
        </Button>
      </div>

      <Card className={healthClasses(health)}>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-3 text-base">
            Situação geral
            <Badge variant={health === "critical" ? "destructive" : health === "ok" ? "default" : "secondary"}>
              {healthLabel(health)}
            </Badge>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">{status ? opsHeadline(health, status) : "Sem dados."}</p>
          {status?.lastFixAt && (
            <p className="mt-2 text-xs text-muted-foreground">
              Última correção manual em {new Date(status.lastFixAt).toLocaleString("pt-BR")} ·{" "}
              <Link to="/admin/recon-fix-audit" className="underline">
                ver auditoria
              </Link>
            </p>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {indicators.map((ind) => (
          <Card key={ind.id} className={healthClasses(ind.health)}>
            <CardContent className="space-y-2 p-4">
              <div className="flex items-start justify-between gap-2">
                <p className="text-sm text-muted-foreground">{ind.label}</p>
                <Badge variant={ind.health === "critical" ? "destructive" : "secondary"}>{healthLabel(ind.health)}</Badge>
              </div>
              <p className="text-3xl font-semibold tabular-nums">{ind.value}</p>
              <p className="text-xs text-muted-foreground">{ind.hint}</p>
              <Button variant="ghost" size="sm" asChild className="px-0">
                <Link to={ind.href}>
                  Ver detalhes <ArrowRight className="ml-1 h-4 w-4" />
                </Link>
              </Button>
            </CardContent>
          </Card>
        ))}
        {indicators.length === 0 && (
          <Card>
            <CardContent className="p-6 text-sm text-muted-foreground">
              Ainda não há dados suficientes para montar o painel.
            </CardContent>
          </Card>
        )}
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Atalhos</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" asChild>
            <Link to="/admin/sla-config">Configurações de SLA</Link>
          </Button>
          <Button variant="outline" size="sm" asChild>
            <Link to="/admin/sla-alerts">Alertas de SLA</Link>
          </Button>
          <Button variant="outline" size="sm" asChild>
            <Link to="/admin/rollup-notify-log">Histórico de envios</Link>
          </Button>
          <Button variant="outline" size="sm" asChild>
            <Link to="/admin/retry-log">Trilha de retentativas</Link>
          </Button>
          <Button variant="outline" size="sm" asChild>
            <Link to="/admin/recon-daily">Reconciliação diária</Link>
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
