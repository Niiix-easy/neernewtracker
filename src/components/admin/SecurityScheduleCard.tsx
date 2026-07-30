import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  DEFAULT_SCHEDULE,
  describeSchedule,
  FREQUENCY_LABELS,
  validateSchedule,
  type ScheduleConfig,
} from "@/lib/security-scan-schedule";
import { getScanSchedule, saveScanSchedule } from "@/lib/security-scan-ops.functions";

export function SecurityScheduleCard({ enabled }: { enabled: boolean }) {
  const load = useServerFn(getScanSchedule);
  const save = useServerFn(saveScanSchedule);
  const [cfg, setCfg] = useState<ScheduleConfig>(DEFAULT_SCHEDULE);
  const [nextRun, setNextRun] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    load({ data: {} })
      .then((r: any) => {
        setCfg({ ...DEFAULT_SCHEDULE, ...r.schedule });
        setNextRun(r.schedule?.next_run_at ?? null);
      })
      .catch(() => undefined);
  }, [enabled, load]);

  const errors = validateSchedule(cfg);

  async function submit() {
    if (errors.length) {
      toast.error(errors[0]);
      return;
    }
    setBusy(true);
    try {
      const res: any = await save({
        data: {
          enabled: cfg.enabled,
          frequency: cfg.frequency,
          window_start_hour: cfg.window_start_hour,
          window_end_hour: cfg.window_end_hour,
          timezone: cfg.timezone,
          notify_slack: cfg.notify_slack,
          notify_webhook: cfg.notify_webhook,
          notify_internal: cfg.notify_internal,
          webhook_url: cfg.webhook_url ?? null,
        },
      });
      setNextRun(res.next_run_at ?? null);
      toast.success("Agendamento salvo", { description: `Correlation: ${res.correlationId}` });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao salvar agendamento");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Scans agendados</CardTitle>
        <CardDescription>{describeSchedule(cfg)}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-center justify-between rounded-md border p-3">
          <Label htmlFor="sched-enabled">Ativar execução automática</Label>
          <Switch
            id="sched-enabled"
            checked={cfg.enabled}
            onCheckedChange={(v) => setCfg((c) => ({ ...c, enabled: v }))}
          />
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <Label>Frequência</Label>
            <Select
              value={cfg.frequency}
              onValueChange={(v) => setCfg((c) => ({ ...c, frequency: v as ScheduleConfig["frequency"] }))}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(FREQUENCY_LABELS).map(([value, label]) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="sched-tz">Fuso horário</Label>
            <Input
              id="sched-tz"
              value={cfg.timezone}
              onChange={(e) => setCfg((c) => ({ ...c, timezone: e.target.value }))}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="sched-start">Janela — início (hora)</Label>
            <Input
              id="sched-start"
              type="number"
              min={0}
              max={23}
              value={cfg.window_start_hour}
              onChange={(e) => setCfg((c) => ({ ...c, window_start_hour: Number(e.target.value) }))}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="sched-end">Janela — fim (hora)</Label>
            <Input
              id="sched-end"
              type="number"
              min={0}
              max={23}
              value={cfg.window_end_hour}
              onChange={(e) => setCfg((c) => ({ ...c, window_end_hour: Number(e.target.value) }))}
            />
          </div>
        </div>

        <div className="space-y-2 rounded-md border p-3">
          <p className="text-sm font-medium">Notificações</p>
          {[
            { key: "notify_internal" as const, label: "Notificação interna para admins" },
            { key: "notify_slack" as const, label: "Slack (usa o webhook de segurança configurado)" },
            { key: "notify_webhook" as const, label: "Webhook HTTP próprio" },
          ].map((row) => (
            <div key={row.key} className="flex items-center justify-between">
              <Label htmlFor={row.key} className="text-sm font-normal">
                {row.label}
              </Label>
              <Switch
                id={row.key}
                checked={!!cfg[row.key]}
                onCheckedChange={(v) => setCfg((c) => ({ ...c, [row.key]: v }))}
              />
            </div>
          ))}
          {cfg.notify_webhook && (
            <Input
              placeholder="https://exemplo.com/hooks/seguranca"
              value={cfg.webhook_url ?? ""}
              onChange={(e) => setCfg((c) => ({ ...c, webhook_url: e.target.value }))}
            />
          )}
        </div>

        {errors.length > 0 && <p className="text-sm text-destructive">{errors[0]}</p>}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm text-muted-foreground">
            {nextRun ? `Próxima execução: ${new Date(nextRun).toLocaleString("pt-BR")}` : "Sem execução agendada."}
          </span>
          <Button onClick={submit} disabled={busy || errors.length > 0}>
            {busy ? "Salvando…" : "Salvar agendamento"}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
