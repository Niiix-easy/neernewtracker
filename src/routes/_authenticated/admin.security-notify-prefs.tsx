/**
 * MÓDULO INDEPENDENTE — Preferências de notificação do re-scan de segurança.
 * Cada administrador ajusta canal (Slack / e-mail / interna), severidade
 * mínima, frequência, fuso e janelas de silêncio dos alertas futuros.
 */
import { useEffect, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { ArrowLeft, BellRing, RefreshCw, Save, Send, TestTube } from "lucide-react";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
import { useRequireRole, AccessDeniedCard } from "@/lib/require-role";
import {
  getRescanNotifyPrefs,
  previewRescanNotification,
  saveRescanNotifyPrefs,
  sendRescanNotifyTest,
} from "@/lib/security-rescan-prefs.functions";
import {
  DEFAULT_RESCAN_PREFS,
  FREQUENCY_LABELS,
  RESCAN_FREQUENCIES,
  RESCAN_SEVERITIES,
  SEVERITY_LABELS,
  WEEKDAY_LABELS,
  type RescanFrequency,
  type RescanNotifyPrefs,
  type RescanSeverity,
} from "@/lib/security-rescan-prefs";

export const Route = createFileRoute("/_authenticated/admin/security-notify-prefs")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Preferências de alertas do re-scan — Admin" },
      {
        name: "description",
        content:
          "Escolha canal, severidade mínima, frequência e janelas de silêncio para os alertas de novos achados de segurança.",
      },
      { property: "og:title", content: "Preferências de alertas do re-scan" },
      {
        property: "og:description",
        content: "Slack, e-mail ou notificação interna, com frequência e silêncio por fuso horário.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: Page,
});

const TIMEZONES = [
  "America/Sao_Paulo",
  "America/Manaus",
  "America/New_York",
  "Europe/Lisbon",
  "UTC",
];

function Page() {
  const role = useRequireRole("admin", { mode: "deny" });
  const getFn = useServerFn(getRescanNotifyPrefs);
  const saveFn = useServerFn(saveRescanNotifyPrefs);
  const testFn = useServerFn(sendRescanNotifyTest);
  const previewFn = useServerFn(previewRescanNotification);

  const [form, setForm] = useState<RescanNotifyPrefs>(DEFAULT_RESCAN_PREFS);
  const [previewSeverity, setPreviewSeverity] = useState<RescanSeverity>("warn");

  const prefsQuery = useQuery({
    queryKey: ["admin", "rescan-notify-prefs"],
    queryFn: () => getFn({}),
    enabled: role.allowed,
  });

  useEffect(() => {
    if (prefsQuery.data?.prefs) setForm(prefsQuery.data.prefs);
  }, [prefsQuery.data]);

  const save = useMutation({
    mutationFn: () =>
      saveFn({
        data: {
          slack_enabled: form.slack_enabled,
          slack_webhook_url: form.slack_webhook_url,
          email_enabled: form.email_enabled,
          email_address: form.email_address,
          internal_enabled: form.internal_enabled,
          min_severity: form.min_severity,
          frequency: form.frequency,
          quiet_hours_start: form.quiet_hours_start,
          quiet_hours_end: form.quiet_hours_end,
          quiet_days: form.quiet_days,
          timezone: form.timezone,
        },
      }),
    onSuccess: (res) => {
      toast.success("Preferências salvas.");
      toast.message(res.summary);
      void prefsQuery.refetch();
    },
    onError: (e: unknown) => toast.error(e instanceof Error ? e.message : "Falha ao salvar."),
  });

  const test = useMutation({
    mutationFn: () => testFn({}),
    onSuccess: (res) => {
      if (!res.sent) toast.warning(`Nada enviado (${res.reason ?? "canais falharam"}).`);
      else toast.success(`Teste enviado — correlation id ${res.correlationId}`);
    },
    onError: (e: unknown) => toast.error(e instanceof Error ? e.message : "Falha no teste."),
  });

  const preview = useMutation({
    mutationFn: () => previewFn({ data: { severity: previewSeverity, findings: 1 } }),
    onSuccess: (res) => {
      if (res.decision.send) toast.success("Um achado assim seria notificado agora.");
      else
        toast.warning(
          `Não seria notificado: ${res.decision.reason}${
            res.decision.nextEligibleAt
              ? ` · liberado em ${new Date(res.decision.nextEligibleAt).toLocaleString("pt-BR")}`
              : ""
          }`,
        );
    },
    onError: (e: unknown) => toast.error(e instanceof Error ? e.message : "Falha na prévia."),
  });

  if (!role.allowed) return <AccessDeniedCard />;

  const toggleDay = (day: number) =>
    setForm((f) => ({
      ...f,
      quiet_days: f.quiet_days.includes(day)
        ? f.quiet_days.filter((d) => d !== day)
        : [...f.quiet_days, day].sort((a, b) => a - b),
    }));

  const hourValue = (v: number | null) => (v === null ? "__none__" : String(v));
  const parseHour = (v: string) => (v === "__none__" ? null : Number(v));

  return (
    <div className="space-y-4">
      <PageHeader
        title="Alertas do re-scan de segurança"
        description="Escolha por onde receber, a partir de qual severidade, com que frequência e em quais horários ficar em silêncio."
      />

      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" asChild>
          <Link to="/admin/security-exceptions">
            <ArrowLeft className="mr-1 h-3.5 w-3.5" /> Exceções de segurança
          </Link>
        </Button>
        <Button variant="outline" size="sm" onClick={() => void prefsQuery.refetch()}>
          <RefreshCw className="mr-1 h-3.5 w-3.5" /> Atualizar
        </Button>
        <Button variant="secondary" size="sm" onClick={() => test.mutate()} disabled={test.isPending}>
          <Send className="mr-1 h-3.5 w-3.5" /> {test.isPending ? "Enviando…" : "Enviar teste"}
        </Button>
      </div>

      {prefsQuery.data?.summary && (
        <p className="rounded-md border bg-muted/40 p-3 text-xs text-muted-foreground">
          Configuração salva: {prefsQuery.data.summary}
        </p>
      )}

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <BellRing className="h-4 w-4" /> Canais
          </CardTitle>
          <CardDescription>Um alerta é enviado por todos os canais ativos com destino válido.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center justify-between rounded-md border p-3">
            <div>
              <p className="text-sm font-medium">Slack</p>
              <p className="text-xs text-muted-foreground">Mensagem imediata no webhook informado.</p>
            </div>
            <Switch
              checked={form.slack_enabled}
              onCheckedChange={(v) => setForm((f) => ({ ...f, slack_enabled: v }))}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="slack-url">Webhook do Slack</Label>
            <Input
              id="slack-url"
              placeholder="https://hooks.slack.com/services/..."
              value={form.slack_webhook_url ?? ""}
              onChange={(e) => setForm((f) => ({ ...f, slack_webhook_url: e.target.value }))}
            />
          </div>

          <div className="flex items-center justify-between rounded-md border p-3">
            <div>
              <p className="text-sm font-medium">E-mail (via fila interna)</p>
              <p className="text-xs text-muted-foreground">O envio passa pela fila de notificações do app.</p>
            </div>
            <Switch
              checked={form.email_enabled}
              onCheckedChange={(v) => setForm((f) => ({ ...f, email_enabled: v }))}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="email-addr">E-mail de destino</Label>
            <Input
              id="email-addr"
              placeholder="seguranca@empresa.com"
              value={form.email_address ?? ""}
              onChange={(e) => setForm((f) => ({ ...f, email_address: e.target.value }))}
            />
          </div>

          <div className="flex items-center justify-between rounded-md border p-3">
            <div>
              <p className="text-sm font-medium">Notificação interna</p>
              <p className="text-xs text-muted-foreground">Aparece no sino de notificações do painel.</p>
            </div>
            <Switch
              checked={form.internal_enabled}
              onCheckedChange={(v) => setForm((f) => ({ ...f, internal_enabled: v }))}
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Severidade, frequência e silêncio</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>Severidade mínima</Label>
              <Select
                value={form.min_severity}
                onValueChange={(v) => setForm((f) => ({ ...f, min_severity: v as RescanSeverity }))}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {RESCAN_SEVERITIES.map((s) => (
                    <SelectItem key={s} value={s}>
                      {SEVERITY_LABELS[s]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Frequência</Label>
              <Select
                value={form.frequency}
                onValueChange={(v) => setForm((f) => ({ ...f, frequency: v as RescanFrequency }))}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {RESCAN_FREQUENCIES.map((s) => (
                    <SelectItem key={s} value={s}>
                      {FREQUENCY_LABELS[s]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Silêncio a partir de</Label>
              <Select
                value={hourValue(form.quiet_hours_start)}
                onValueChange={(v) => setForm((f) => ({ ...f, quiet_hours_start: parseHour(v) }))}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">Sem silêncio</SelectItem>
                  {Array.from({ length: 24 }, (_, h) => (
                    <SelectItem key={h} value={String(h)}>
                      {String(h).padStart(2, "0")}:00
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Silêncio até</Label>
              <Select
                value={hourValue(form.quiet_hours_end)}
                onValueChange={(v) => setForm((f) => ({ ...f, quiet_hours_end: parseHour(v) }))}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">Sem silêncio</SelectItem>
                  {Array.from({ length: 24 }, (_, h) => (
                    <SelectItem key={h} value={String(h)}>
                      {String(h).padStart(2, "0")}:00
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label>Fuso horário</Label>
              <Select value={form.timezone} onValueChange={(v) => setForm((f) => ({ ...f, timezone: v }))}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {TIMEZONES.map((tz) => (
                    <SelectItem key={tz} value={tz}>
                      {tz}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="space-y-2">
            <Label className="text-xs">Dias sem alertas</Label>
            <div className="flex flex-wrap gap-2">
              {WEEKDAY_LABELS.map((label, day) => (
                <Button
                  key={label}
                  type="button"
                  size="sm"
                  variant={form.quiet_days.includes(day) ? "default" : "outline"}
                  onClick={() => toggleDay(day)}
                >
                  {label}
                </Button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-end gap-2 rounded-md border p-3">
            <div className="space-y-1.5">
              <Label className="text-xs">Simular achado com severidade</Label>
              <Select value={previewSeverity} onValueChange={(v) => setPreviewSeverity(v as RescanSeverity)}>
                <SelectTrigger className="w-[180px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {RESCAN_SEVERITIES.map((s) => (
                    <SelectItem key={s} value={s}>
                      {SEVERITY_LABELS[s]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Button variant="outline" size="sm" onClick={() => preview.mutate()} disabled={preview.isPending}>
              <TestTube className="mr-1 h-3.5 w-3.5" /> Testar regra
            </Button>
            {form.last_notified_at && (
              <Badge variant="outline" className="text-[10px]">
                último envio: {new Date(form.last_notified_at).toLocaleString("pt-BR")}
              </Badge>
            )}
          </div>

          <Button onClick={() => save.mutate()} disabled={save.isPending}>
            <Save className="mr-2 h-4 w-4" /> {save.isPending ? "Salvando…" : "Salvar preferências"}
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
