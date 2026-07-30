/**
 * Alertas automáticos de falha de exportação + auditoria de retomadas.
 *
 * Mostra os thresholds configurados (truncamento, 429, falhas de streaming),
 * permite ajustá-los, lista os alertas disparados por perfil/canal e exibe a
 * auditoria específica das retomadas (cursor/checkpoint e linhas retomadas).
 */
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { AlarmClock, History, Loader2, RefreshCw, Save, Siren } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  acknowledgeExportFailureAlert,
  getExportAlertThresholds,
  listExportFailureAlerts,
  listExportResumeAudit,
  runExportAlertScan,
  updateExportAlertThresholds,
} from "@/lib/export-controls.functions";
import { buildTimelineDeepLink } from "@/lib/alert-timeline-deeplink";


type Thresholds = {
  id: string;
  truncated_pct: number;
  rate_limited_pct: number;
  streaming_failures: number;
  window_minutes: number;
  min_volume: number;
  cooldown_minutes: number;
  enabled: boolean;
};

type Alert = {
  id: string;
  metric: string;
  profile: string;
  channel: string;
  severity: string;
  observed: number;
  threshold: number;
  sample_size: number | null;
  delivered: boolean | null;
  acknowledged_at: string | null;
  created_at: string;
  details?: { timelineLinks?: Array<{ correlationId: string | null; href: string }> } | null;
};

type Resume = {
  id: string;
  export_key: string;
  reason: string;
  previous_status: string | null;
  outcome: string | null;
  resumed_rows: number;
  resumed_bytes: number;
  rows_added: number;
  cursor_created_at: string | null;
  cursor_id: string | null;
  cursor_table: string | null;
  created_at: string;
};

export function ExportFailureAlertsCard() {
  const [th, setTh] = useState<Thresholds | null>(null);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [resumes, setResumes] = useState<Resume[]>([]);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    setBusy(true);
    try {
      const [t, a, r] = await Promise.all([
        getExportAlertThresholds(),
        listExportFailureAlerts({ data: { limit: 30 } }),
        listExportResumeAudit({ data: { limit: 30 } }),
      ]);
      setTh((t as Thresholds) ?? null);
      setAlerts(a as Alert[]);
      setResumes(r as Resume[]);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao carregar alertas de export");
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function save() {
    if (!th) return;
    setBusy(true);
    try {
      await updateExportAlertThresholds({ data: th });
      toast.success("Thresholds atualizados.");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao salvar thresholds");
    } finally {
      setBusy(false);
    }
  }

  async function scan() {
    setBusy(true);
    try {
      const res = await runExportAlertScan();
      toast.success(`Varredura concluída: ${res.alerts} alerta(s) em ${res.evaluated} avaliação(ões).`);
      await refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha na varredura");
    } finally {
      setBusy(false);
    }
  }

  const num = (k: keyof Thresholds, label: string, step = 1) => (
    <div className="space-y-1">
      <Label className="text-xs">{label}</Label>
      <Input
        type="number"
        step={step}
        value={String(th?.[k] ?? "")}
        onChange={(e) => setTh((s) => (s ? { ...s, [k]: Number(e.target.value) } : s))}
      />
    </div>
  );

  return (
    <Card data-testid="export-failure-alerts-card">
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2 text-base">
          <Siren className="h-4 w-4" /> Alertas de falha de exportação
          <Badge variant={th?.enabled ? "secondary" : "outline"}>
            {th?.enabled ? "ativo" : "desativado"}
          </Badge>
          <Button size="sm" variant="ghost" className="ml-auto" onClick={() => void refresh()}>
            <RefreshCw className="h-4 w-4" />
          </Button>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {th && (
          <>
            <div className="grid gap-3 sm:grid-cols-3">
              {num("truncated_pct", "% truncados", 0.5)}
              {num("rate_limited_pct", "% rate limited (429)", 0.5)}
              {num("streaming_failures", "Falhas de streaming")}
              {num("window_minutes", "Janela (min)")}
              {num("min_volume", "Volume mínimo")}
              {num("cooldown_minutes", "Cooldown (min)")}
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2">
                <Switch
                  checked={th.enabled}
                  onCheckedChange={(v) => setTh({ ...th, enabled: v })}
                />
                <span className="text-sm">Alertas automáticos habilitados</span>
              </div>
              <Button size="sm" onClick={() => void save()} disabled={busy}>
                {busy ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <Save className="h-4 w-4 mr-1" />}
                Salvar
              </Button>
              <Button size="sm" variant="outline" onClick={() => void scan()} disabled={busy}>
                <AlarmClock className="h-4 w-4 mr-1" /> Rodar varredura agora
              </Button>
            </div>
          </>
        )}

        <div className="space-y-2">
          <p className="text-sm font-medium">Alertas disparados</p>
          {alerts.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nenhum alerta no período.</p>
          ) : (
            alerts.map((a) => (
              <div key={a.id} className="rounded border p-3 text-xs space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={a.severity === "critical" ? "destructive" : "outline"}>
                    {a.severity}
                  </Badge>
                  <span className="font-mono">{a.metric}</span>
                  <Badge variant="secondary">perfil: {a.profile}</Badge>
                  <Badge variant="outline">{a.channel}</Badge>
                  <span className="text-muted-foreground">
                    {a.observed} / limite {a.threshold} ({a.sample_size ?? 0} amostras)
                  </span>
                  <span className="ml-auto text-muted-foreground">
                    {new Date(a.created_at).toLocaleString()}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {(a.details?.timelineLinks ?? []).slice(0, 4).map((l) => (
                    <a
                      key={l.href}
                      href={buildTimelineDeepLink({
                        correlationId: l.correlationId,
                        reason: a.metric,
                        channel: a.channel,
                      })}
                      className="font-mono text-xs text-primary underline underline-offset-2"
                      title="Abrir a timeline filtrada por esta correlação e motivo"
                    >
                      {l.correlationId ? l.correlationId.slice(0, 18) : "ver canal"}
                    </a>
                  ))}
                  <a
                    href={buildTimelineDeepLink({ reason: a.metric, channel: a.channel })}
                    className="text-xs text-primary underline underline-offset-2"
                    title="Abrir a timeline filtrada pelo motivo do evento"
                  >
                    timeline por motivo
                  </a>

                  <Badge variant={a.delivered ? "secondary" : "destructive"}>
                    {a.delivered ? "entregue" : "não entregue"}
                  </Badge>
                  {!a.acknowledged_at && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={async () => {
                        await acknowledgeExportFailureAlert({ data: { id: a.id } });
                        await refresh();
                      }}
                    >
                      Marcar como visto
                    </Button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>

        <div className="space-y-2">
          <p className="flex items-center gap-2 text-sm font-medium">
            <History className="h-4 w-4" /> Auditoria de retomadas
          </p>
          {resumes.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nenhuma retomada registrada.</p>
          ) : (
            resumes.map((r) => (
              <div key={r.id} className="rounded border p-3 text-xs space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="outline">{r.reason}</Badge>
                  <Badge variant={r.outcome === "completed" ? "secondary" : "destructive"}>
                    {r.outcome ?? "running"}
                  </Badge>
                  <span className="text-muted-foreground">
                    retomado em {r.resumed_rows.toLocaleString()} linhas · +{r.rows_added.toLocaleString()} novas
                  </span>
                  <span className="ml-auto text-muted-foreground">
                    {new Date(r.created_at).toLocaleString()}
                  </span>
                </div>
                <p className="font-mono text-muted-foreground break-all">
                  cursor: {r.cursor_table ?? "-"} @ {r.cursor_created_at ?? "-"} / {r.cursor_id ?? "-"}
                </p>
                <p className="text-muted-foreground break-all">export_key: {r.export_key}</p>
              </div>
            ))
          )}
        </div>
      </CardContent>
    </Card>
  );
}
