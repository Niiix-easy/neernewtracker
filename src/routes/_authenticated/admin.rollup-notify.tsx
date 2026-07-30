/**
 * MÓDULO INDEPENDENTE — Admin: notificações do rollup diário.
 * Configura Slack, webhook e notificação interna; envia teste imediato e
 * dispara avisos dos alertas abertos com link de reenfileiramento.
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
import { Loader2, RefreshCw, Save, Send, Bell } from "lucide-react";
import { toast } from "sonner";
import { useRequireRole } from "@/lib/require-role";
import { DEFAULT_ROLLUP_NOTIFY_SETTINGS, type RollupNotifySettings } from "@/lib/rollup-notify";
import {
  getRollupNotifySettings,
  notifyOpenRollupAlerts,
  saveRollupNotifySettings,
  sendRollupNotifyTest,
  type RollupNotificationRow,
} from "@/lib/rollup-notify.functions";

export const Route = createFileRoute("/_authenticated/admin/rollup-notify")({
  head: () => ({
    meta: [
      { title: "Notificações do rollup — Admin NerTracker" },
      {
        name: "description",
        content: "Avisos automáticos por Slack, webhook e notificação interna quando o rollup diário falha ou atrasa.",
      },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: RollupNotifyPage,
});

function RollupNotifyPage() {
  const { allowed, loading } = useRequireRole("admin");
  const fetchSettings = useServerFn(getRollupNotifySettings);
  const save = useServerFn(saveRollupNotifySettings);
  const test = useServerFn(sendRollupNotifyTest);
  const notifyNow = useServerFn(notifyOpenRollupAlerts);

  const [settings, setSettings] = useState<RollupNotifySettings>(DEFAULT_ROLLUP_NOTIFY_SETTINGS);
  const [log, setLog] = useState<RollupNotificationRow[]>([]);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    try {
      const res = await fetchSettings();
      if (res.error) toast.error(res.error);
      setSettings(res.settings);
      setLog(res.log);
    } finally {
      setBusy(false);
    }
  }, [fetchSettings]);

  useEffect(() => {
    if (allowed) void load();
  }, [allowed, load]);

  if (loading || !allowed) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  const onSave = async () => {
    setBusy(true);
    try {
      const res = await save({
        data: {
          enabled: settings.enabled,
          slack_webhook_url: settings.slack_webhook_url || null,
          webhook_url: settings.webhook_url || null,
          internal_enabled: settings.internal_enabled,
          cooldown_minutes: settings.cooldown_minutes,
          admin_base_url: settings.admin_base_url || null,
          max_retries: settings.max_retries,
          base_backoff_seconds: settings.base_backoff_seconds,
        },
      });
      if (res.error) toast.error(res.error);
      else toast.success("Configuração salva");
      void load();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6 p-4 md:p-8">
      <PageHeader
        title="Notificações do rollup"
        description="Avisa automaticamente quando o rollup diário atrasa ou falha, com o erro e link para reenfileirar."
      />

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Configuração</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-2">
          <div className="flex items-center justify-between rounded-md border p-3">
            <Label htmlFor="enabled">Notificações ativas</Label>
            <Switch
              id="enabled"
              checked={settings.enabled}
              onCheckedChange={(v) => setSettings((s) => ({ ...s, enabled: v }))}
            />
          </div>
          <div className="flex items-center justify-between rounded-md border p-3">
            <Label htmlFor="internal">Notificação interna no Admin</Label>
            <Switch
              id="internal"
              checked={settings.internal_enabled}
              onCheckedChange={(v) => setSettings((s) => ({ ...s, internal_enabled: v }))}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="slack">Webhook do Slack</Label>
            <Input
              id="slack"
              placeholder="https://hooks.slack.com/services/..."
              value={settings.slack_webhook_url ?? ""}
              onChange={(e) => setSettings((s) => ({ ...s, slack_webhook_url: e.target.value }))}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="webhook">Webhook genérico (e-mail interno/integração)</Label>
            <Input
              id="webhook"
              placeholder="https://..."
              value={settings.webhook_url ?? ""}
              onChange={(e) => setSettings((s) => ({ ...s, webhook_url: e.target.value }))}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="base">URL base do Admin (para o link de reenfileirar)</Label>
            <Input
              id="base"
              placeholder="https://nertracker.lovable.app"
              value={settings.admin_base_url ?? ""}
              onChange={(e) => setSettings((s) => ({ ...s, admin_base_url: e.target.value }))}
            />
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div className="space-y-1">
              <Label htmlFor="cooldown">Cooldown (min)</Label>
              <Input
                id="cooldown"
                type="number"
                min={0}
                max={1440}
                value={settings.cooldown_minutes}
                onChange={(e) => setSettings((s) => ({ ...s, cooldown_minutes: Number(e.target.value) || 0 }))}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="retries">Máx. tentativas</Label>
              <Input
                id="retries"
                type="number"
                min={0}
                max={10}
                value={settings.max_retries}
                onChange={(e) => setSettings((s) => ({ ...s, max_retries: Number(e.target.value) || 0 }))}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="backoff">Backoff base (s)</Label>
              <Input
                id="backoff"
                type="number"
                min={5}
                max={3600}
                value={settings.base_backoff_seconds}
                onChange={(e) => setSettings((s) => ({ ...s, base_backoff_seconds: Number(e.target.value) || 60 }))}
              />
            </div>
          </div>
          <div className="flex flex-wrap items-end gap-2 md:col-span-2">
            <Button onClick={() => void onSave()} disabled={busy}>
              <Save className="mr-2 h-4 w-4" /> Salvar
            </Button>
            <Button
              variant="outline"
              disabled={busy}
              onClick={async () => {
                const res = await test();
                toast.success(`Teste enviado: ${res.sent} ok, ${res.failed} falha(s)`);
                void load();
              }}
            >
              <Send className="mr-2 h-4 w-4" /> Enviar teste
            </Button>
            <Button
              variant="outline"
              disabled={busy}
              onClick={async () => {
                const res = await notifyNow();
                if (res.error) toast.error(res.error);
                else toast.success(`${res.notified} aviso(s), ${res.skipped} em cooldown, ${res.failed} falha(s)`);
                void load();
              }}
            >
              <Bell className="mr-2 h-4 w-4" /> Notificar alertas abertos
            </Button>
            <Button variant="ghost" onClick={() => void load()} disabled={busy}>
              <RefreshCw className={`mr-2 h-4 w-4 ${busy ? "animate-spin" : ""}`} /> Atualizar
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Avisos enviados</CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Quando</TableHead>
                <TableHead>Tipo</TableHead>
                <TableHead>Canal</TableHead>
                <TableHead>Situação</TableHead>
                <TableHead>Detalhe</TableHead>
                <TableHead>Link</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {log.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="whitespace-nowrap text-xs">
                    {new Date(r.created_at).toLocaleString("pt-BR")}
                  </TableCell>
                  <TableCell className="text-xs">{r.kind}</TableCell>
                  <TableCell className="text-xs">{r.channel}</TableCell>
                  <TableCell>
                    <Badge variant={r.status === "sent" ? "secondary" : "destructive"}>{r.status}</Badge>
                  </TableCell>
                  <TableCell className="max-w-[280px] truncate text-xs" title={r.error ?? r.detail ?? ""}>
                    {r.error ?? r.detail ?? "—"}
                  </TableCell>
                  <TableCell className="text-xs">
                    {r.requeue_link ? (
                      <a className="underline" href={r.requeue_link}>
                        reenfileirar
                      </a>
                    ) : (
                      "—"
                    )}
                  </TableCell>
                </TableRow>
              ))}
              {log.length === 0 && (
                <TableRow>
                  <TableCell colSpan={6} className="py-8 text-center text-sm text-muted-foreground">
                    Nenhum aviso enviado ainda.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
