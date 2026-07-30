import { useEffect, useMemo, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { ArrowLeft, Bell, RefreshCw, Save, Search, Send } from "lucide-react";
import { SortableHead, TablePager } from "@/components/admin/TablePager";
import { applyTableView, nextSort, normalizePageSize, type SortDir } from "@/lib/table-view";

import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useRequireRole, AccessDeniedCard } from "@/lib/require-role";
import { RetentionAlertSimulateCard } from "@/components/admin/RetentionAlertSimulateCard";
import { RetentionAlertRetryCard } from "@/components/admin/RetentionAlertRetryCard";
import { RetentionAlertAuditCard } from "@/components/admin/RetentionAlertAuditCard";
import { RealtimeBadge } from "@/components/admin/RealtimeBadge";
import { useRealtimeTable } from "@/hooks/use-realtime-table";

import {
  getRetentionAlertSettings,
  listRetentionAlertDispatches,
  saveRetentionAlertSettings,
  sendRetentionAlertTest,
} from "@/lib/retention-alerts.functions";
import { recordRetentionAlertAudit } from "@/lib/retention-alert-audit.functions";
import {
  DEFAULT_RETENTION_ALERT_SETTINGS,
  RETENTION_ALERT_SEVERITIES,
  severityLabel,
  type RetentionAlertSettings,
  type RetentionSeverity,
} from "@/lib/retention-alert-policy";

export const Route = createFileRoute("/_authenticated/admin/retention-alerts")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Alertas do cleanup de retenção — Admin" },
      {
        name: "description",
        content:
          "Configure severidade, limiar e agrupamento dos alertas do cron de retenção e envie para Slack ou notificação interna.",
      },
      { property: "og:title", content: "Alertas do cleanup de retenção" },
      {
        property: "og:description",
        content: "Severidade, limiar, cooldown, canais e histórico de envios dos alertas de retenção.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: Page,
});

function Page() {
  const role = useRequireRole("admin", { mode: "deny" });
  const getFn = useServerFn(getRetentionAlertSettings);
  const saveFn = useServerFn(saveRetentionAlertSettings);
  const testFn = useServerFn(sendRetentionAlertTest);
  const listFn = useServerFn(listRetentionAlertDispatches);

  const [form, setForm] = useState<RetentionAlertSettings>(DEFAULT_RETENTION_ALERT_SETTINGS);

  const settingsQuery = useQuery({
    queryKey: ["admin", "retention-alert-settings"],
    queryFn: () => getFn({}),
    enabled: role.allowed,
  });

  const dispatchesQuery = useQuery({
    queryKey: ["admin", "retention-alert-dispatches"],
    queryFn: () => listFn({ data: { limit: 100, onlySuppressed: false } }),
    enabled: role.allowed,
  });

  useEffect(() => {
    if (settingsQuery.data?.settings) setForm(settingsQuery.data.settings);
  }, [settingsQuery.data]);

  const save = useMutation({
    mutationFn: () =>
      saveFn({
        data: {
          enabled: form.enabled,
          slack_webhook_url: form.slack_webhook_url,
          email_to: form.email_to,
          internal_enabled: form.internal_enabled,
          min_severity: form.min_severity,
          cooldown_minutes: form.cooldown_minutes,
          group_window_minutes: form.group_window_minutes,
          failure_threshold: form.failure_threshold,
          admin_base_url: form.admin_base_url,
        },
      }),
    onSuccess: () => {
      void recordRetentionAlertAudit({
        data: {
          action: "settings_saved",
          channel: form.slack_webhook_url ? "slack" : form.internal_enabled ? "internal" : null,
          details: `severidade mínima ${form.min_severity}, limiar ${form.failure_threshold}`,
          payload: {},
        },
      });
      toast.success("Configuração de alertas salva.");
      void settingsQuery.refetch();
    },
    onError: (e: unknown) => toast.error(e instanceof Error ? e.message : "Falha ao salvar."),
  });

  const test = useMutation({
    mutationFn: () => testFn({}),
    onSuccess: (res) => {
      void recordRetentionAlertAudit({
        data: {
          action: "alert_test_send",
          channel: res.channels.map((c) => c.channel).join(",") || null,
          details: res.sent ? "teste entregue" : `teste sem entrega (${res.reason ?? "sem canal"})`,
          payload: {},
        },
      });
      if (!res.sent) toast.warning(`Nenhum canal entregou o teste (${res.reason ?? "sem canal ativo"}).`);
      else toast.success(`Alerta de teste enviado (${res.channels.map((c) => c.channel).join(", ")}).`);
      void dispatchesQuery.refetch();
    },
    onError: (e: unknown) => toast.error(e instanceof Error ? e.message : "Falha no teste."),
  });

  const rows = dispatchesQuery.data?.rows ?? [];

  const { status: liveStatus } = useRealtimeTable(
    ["retention_alert_dispatches", "retention_alert_retry_queue"],
    () => void dispatchesQuery.refetch(),
  );



  const [dispatchSearch, setDispatchSearch] = useState("");
  const [dispatchSort, setDispatchSort] = useState<{ key: string | null; dir: SortDir }>({
    key: "created_at",
    dir: "desc",
  });
  const [dispatchPage, setDispatchPage] = useState(1);
  const [dispatchPageSize, setDispatchPageSize] = useState(25);

  const dispatchView = useMemo(
    () =>
      applyTableView(rows as unknown as Array<(typeof rows)[number] & Record<string, unknown>>, {
        search: dispatchSearch,
        searchFields: ["correlation_id", "channel", "severity", "error", "error_summary", "suppressed_reason"],
        sortKey: dispatchSort.key ?? undefined,
        sortDir: dispatchSort.dir,
        page: dispatchPage,
        pageSize: dispatchPageSize,
      }),
    [rows, dispatchSearch, dispatchSort, dispatchPage, dispatchPageSize],
  );

  const onDispatchSort = (key: string) => {
    setDispatchSort((s) => nextSort(s, key));
    setDispatchPage(1);
  };

  if (!role.allowed) return <AccessDeniedCard />;



  return (
    <div className="space-y-4">
      <PageHeader
        title="Alertas do cleanup de retenção"
        description="Severidade e limiar configuráveis, agrupamento por janela e envio para Slack ou notificação interna."
      />

      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" asChild>
          <Link to="/admin/retention-runs">
            <ArrowLeft className="mr-1 h-3.5 w-3.5" /> Histórico de execuções
          </Link>
        </Button>
        <Button variant="outline" size="sm" asChild>
          <Link to="/admin/security-notify-prefs">
            <Bell className="mr-1 h-3.5 w-3.5" /> Minhas preferências de alerta
          </Link>
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            void settingsQuery.refetch();
            void dispatchesQuery.refetch();
          }}
        >
          <RefreshCw className="mr-1 h-3.5 w-3.5" /> Atualizar
        </Button>
        <Button size="sm" variant="secondary" onClick={() => test.mutate()} disabled={test.isPending}>
          <Send className="mr-1 h-3.5 w-3.5" /> {test.isPending ? "Enviando…" : "Enviar teste"}
        </Button>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Bell className="h-4 w-4" /> Configuração
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center justify-between rounded-md border p-3">
            <div>
              <p className="text-sm font-medium">Alertas ativos</p>
              <p className="text-xs text-muted-foreground">
                Quando desligado, nenhuma falha do cron gera envio.
              </p>
            </div>
            <Switch
              checked={form.enabled}
              onCheckedChange={(v) => setForm((f) => ({ ...f, enabled: v }))}
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="slack">Webhook do Slack</Label>
              <Input
                id="slack"
                placeholder="https://hooks.slack.com/services/..."
                value={form.slack_webhook_url ?? ""}
                onChange={(e) => setForm((f) => ({ ...f, slack_webhook_url: e.target.value }))}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="email">E-mail de destino (via fila interna)</Label>
              <Input
                id="email"
                placeholder="ops@empresa.com"
                value={form.email_to ?? ""}
                onChange={(e) => setForm((f) => ({ ...f, email_to: e.target.value }))}
              />
            </div>
            <div className="space-y-1.5">
              <Label>Severidade mínima</Label>
              <Select
                value={form.min_severity}
                onValueChange={(v) =>
                  setForm((f) => ({ ...f, min_severity: v as RetentionSeverity }))
                }
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {RETENTION_ALERT_SEVERITIES.map((s) => (
                    <SelectItem key={s} value={s}>
                      {severityLabel(s)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="threshold">Limiar de falhas na janela</Label>
              <Input
                id="threshold"
                type="number"
                min={1}
                max={50}
                value={form.failure_threshold}
                onChange={(e) =>
                  setForm((f) => ({ ...f, failure_threshold: Number(e.target.value) || 1 }))
                }
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="window">Janela de agrupamento (min)</Label>
              <Input
                id="window"
                type="number"
                min={5}
                max={1440}
                value={form.group_window_minutes}
                onChange={(e) =>
                  setForm((f) => ({ ...f, group_window_minutes: Number(e.target.value) || 60 }))
                }
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cooldown">Cooldown por grupo (min)</Label>
              <Input
                id="cooldown"
                type="number"
                min={0}
                max={1440}
                value={form.cooldown_minutes}
                onChange={(e) =>
                  setForm((f) => ({ ...f, cooldown_minutes: Number(e.target.value) || 0 }))
                }
              />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="base">URL base do Admin (deep link nos alertas)</Label>
              <Input
                id="base"
                placeholder="https://nertracker.lovable.app"
                value={form.admin_base_url ?? ""}
                onChange={(e) => setForm((f) => ({ ...f, admin_base_url: e.target.value }))}
              />
            </div>
          </div>

          <div className="flex items-center justify-between rounded-md border p-3">
            <div>
              <p className="text-sm font-medium">Notificação interna</p>
              <p className="text-xs text-muted-foreground">
                Enfileira o alerta para todos os administradores no app.
              </p>
            </div>
            <Switch
              checked={form.internal_enabled}
              onCheckedChange={(v) => setForm((f) => ({ ...f, internal_enabled: v }))}
            />
          </div>

          <Button onClick={() => save.mutate()} disabled={save.isPending}>
            <Save className="mr-2 h-4 w-4" /> {save.isPending ? "Salvando…" : "Salvar configuração"}
          </Button>
        </CardContent>
      </Card>

      <RetentionAlertSimulateCard />

      <RetentionAlertRetryCard />

      <RetentionAlertAuditCard />





      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-base">
            <span>Histórico de envios ({dispatchView.filtered})</span>
            <RealtimeBadge status={liveStatus} />
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="relative max-w-sm">
            <Search className="absolute left-2 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
            <Input
              aria-label="Buscar no histórico de envios"
              placeholder="Buscar por correlation id, canal, erro…"
              className="pl-7"
              value={dispatchSearch}
              onChange={(e) => {
                setDispatchSearch(e.target.value);
                setDispatchPage(1);
              }}
            />
          </div>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <SortableHead label="Quando" columnKey="created_at" sort={dispatchSort} onSort={onDispatchSort} />
                  <SortableHead label="Severidade" columnKey="severity" sort={dispatchSort} onSort={onDispatchSort} />
                  <SortableHead label="Canal" columnKey="channel" sort={dispatchSort} onSort={onDispatchSort} />
                  <SortableHead
                    label="Ocorrências"
                    columnKey="occurrences"
                    sort={dispatchSort}
                    onSort={onDispatchSort}
                    className="text-right"
                  />
                  <SortableHead
                    label="Correlation ID"
                    columnKey="correlation_id"
                    sort={dispatchSort}
                    onSort={onDispatchSort}
                  />
                  <SortableHead label="Resultado" columnKey="ok" sort={dispatchSort} onSort={onDispatchSort} />
                  <TableHead>Erro resumido</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {dispatchView.rows.map((d) => (
                  <TableRow key={d.id}>
                    <TableCell className="text-xs">
                      {new Date(d.created_at).toLocaleString("pt-BR")}
                    </TableCell>
                    <TableCell>
                      <Badge variant={d.severity === "critical" ? "destructive" : "secondary"}>
                        {severityLabel(d.severity as RetentionSeverity)}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs">{d.channel}</TableCell>
                    <TableCell className="text-right text-xs">{d.occurrences}</TableCell>
                    <TableCell className="font-mono text-[11px]">{d.correlation_id}</TableCell>
                    <TableCell className="text-xs">
                      {d.suppressed_reason ? (
                        <Badge variant="outline">suprimido: {d.suppressed_reason}</Badge>
                      ) : (
                        <Badge variant={d.ok ? "default" : "destructive"}>{d.ok ? "enviado" : "falhou"}</Badge>
                      )}
                    </TableCell>
                    <TableCell className="max-w-[260px] truncate text-xs text-muted-foreground">
                      {d.error ?? d.error_summary ?? "—"}
                    </TableCell>
                  </TableRow>
                ))}
                {!dispatchView.rows.length && (
                  <TableRow>
                    <TableCell colSpan={7} className="py-8 text-center text-sm text-muted-foreground">
                      Nenhum alerta registrado ainda.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
          <TablePager
            view={dispatchView}
            onPage={setDispatchPage}
            onPageSize={(s) => {
              setDispatchPageSize(normalizePageSize(s));
              setDispatchPage(1);
            }}
          />
        </CardContent>
      </Card>

    </div>
  );
}
