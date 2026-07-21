import { createFileRoute } from "@tanstack/react-router";
import { useState, useEffect } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useNotifications } from "@/lib/notifications";
import {
  getMyNotificationPrefs,
  saveMyNotificationPrefs,
  listMyAlertTemplates,
  saveAlertTemplate,
} from "@/lib/notification-prefs.functions";
import { DeliveriesMonitorPanel, SilencePreviewPanel } from "@/components/notifications/deliveries-monitor";

export const Route = createFileRoute("/_authenticated/notificacoes")({
  head: () => ({ meta: [{ title: "Notificações — NerTracker" }] }),
  component: NotificacoesPage,
});

const CHANNELS = ["slack", "email", "push"] as const;
const DEFAULT_BODIES: Record<string, string> = {
  slack:
    "🔻 *Queda em {{platform}}* ({{window_days}}d)\nQueda {{drop_pct}}% (limite {{threshold_pct}}%)\nAtual {{current_money}} vs {{previous_money}}\n{{top_products_block}}",
  email:
    "Sua regra detectou queda de {{drop_pct}}% em {{platform}} ({{window_days}}d).\nAtual: {{current_money}} · Anterior: {{previous_money}}\n\n{{top_products_block}}",
  push: "{{platform}}: {{drop_pct}}% abaixo do período anterior.",
};

function NotificacoesPage() {
  const qc = useQueryClient();
  const { permission, supportsBrowserPush, requestBrowserPermission, notify } = useNotifications();

  const getPrefs = useServerFn(getMyNotificationPrefs);
  const savePrefs = useServerFn(saveMyNotificationPrefs);
  const listTpl = useServerFn(listMyAlertTemplates);
  const saveTpl = useServerFn(saveAlertTemplate);

  const prefsQ = useQuery({ queryKey: ["notif-prefs"], queryFn: () => getPrefs() });
  const tplsQ = useQuery({ queryKey: ["alert-tpls"], queryFn: () => listTpl() });

  const [form, setForm] = useState({
    email_enabled: true,
    push_enabled: false,
    slack_enabled: true,
    email_address: "",
    max_per_day: 20,
    min_gap_minutes: 60,
    quiet_hours_start: null as number | null,
    quiet_hours_end: null as number | null,
    quiet_days: [] as number[],
    timezone: "America/Sao_Paulo",
  });

  useEffect(() => {
    if (prefsQ.data) {
      const p: any = prefsQ.data;
      setForm({
        email_enabled: p.email_enabled ?? true,
        push_enabled: p.push_enabled ?? false,
        slack_enabled: p.slack_enabled ?? true,
        email_address: p.email_address ?? "",
        max_per_day: p.max_per_day ?? 20,
        min_gap_minutes: p.min_gap_minutes ?? 60,
        quiet_hours_start: p.quiet_hours_start,
        quiet_hours_end: p.quiet_hours_end,
        quiet_days: Array.isArray(p.quiet_days) ? p.quiet_days : [],
        timezone: p.timezone ?? "America/Sao_Paulo",
      });
    }
  }, [prefsQ.data]);

  const savePrefsM = useMutation({
    mutationFn: (d: any) => savePrefs({ data: d }),
    onSuccess: () => {
      toast.success("Preferências salvas");
      qc.invalidateQueries({ queryKey: ["notif-prefs"] });
    },
    onError: (e: any) => toast.error(e.message),
  });

  const saveTplM = useMutation({
    mutationFn: (d: any) => saveTpl({ data: d }),
    onSuccess: () => {
      toast.success("Template salvo");
      qc.invalidateQueries({ queryKey: ["alert-tpls"] });
    },
    onError: (e: any) => toast.error(e.message),
  });

  const permBadge =
    permission === "granted"
      ? { label: "concedida", cls: "bg-primary/15 text-primary" }
      : permission === "denied"
        ? { label: "negada", cls: "bg-destructive/15 text-destructive" }
        : permission === "default"
          ? { label: "pendente", cls: "bg-yellow-500/15 text-yellow-500" }
          : { label: "indisponível", cls: "bg-muted text-muted-foreground" };

  const tplByChannel = new Map<string, any>((tplsQ.data ?? []).map((t: any) => [t.channel, t]));

  return (
    <div>
      <PageHeader title="Notificações" description="Preferências, templates e permissões do navegador." />

      <Tabs defaultValue="prefs" className="space-y-4">
        <TabsList>
          <TabsTrigger value="prefs">Preferências</TabsTrigger>
          <TabsTrigger value="templates">Templates</TabsTrigger>
          <TabsTrigger value="deliveries">Entregas</TabsTrigger>
          <TabsTrigger value="silence">Silêncio</TabsTrigger>
          <TabsTrigger value="browser">Navegador</TabsTrigger>
        </TabsList>

        <TabsContent value="prefs">
          <Card>
            <CardHeader><CardTitle className="text-base">Canais e limites</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-3 md:grid-cols-3">
                <div className="flex items-center justify-between rounded border p-3">
                  <Label>Slack</Label>
                  <Switch
                    checked={form.slack_enabled}
                    onCheckedChange={(v) => setForm({ ...form, slack_enabled: v })}
                  />
                </div>
                <div className="flex items-center justify-between rounded border p-3">
                  <Label>E-mail</Label>
                  <Switch
                    checked={form.email_enabled}
                    onCheckedChange={(v) => setForm({ ...form, email_enabled: v })}
                  />
                </div>
                <div className="flex items-center justify-between rounded border p-3">
                  <Label>Push (navegador)</Label>
                  <Switch
                    checked={form.push_enabled}
                    onCheckedChange={(v) => setForm({ ...form, push_enabled: v })}
                  />
                </div>
              </div>

              <div className="grid gap-3 md:grid-cols-2">
                <div>
                  <Label>E-mail de destino</Label>
                  <Input
                    type="email"
                    placeholder="voce@dominio.com"
                    value={form.email_address ?? ""}
                    onChange={(e) => setForm({ ...form, email_address: e.target.value })}
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <Label>Máx. por dia</Label>
                    <Input
                      type="number"
                      min={1}
                      max={500}
                      value={form.max_per_day}
                      onChange={(e) => setForm({ ...form, max_per_day: Number(e.target.value) })}
                    />
                  </div>
                  <div>
                    <Label>Intervalo mín. (min)</Label>
                    <Input
                      type="number"
                      min={0}
                      max={10080}
                      value={form.min_gap_minutes}
                      onChange={(e) => setForm({ ...form, min_gap_minutes: Number(e.target.value) })}
                    />
                  </div>
                </div>
              </div>

              <div className="grid gap-3 md:grid-cols-2">
                <div>
                  <Label>Silêncio — início (0-23h)</Label>
                  <Input
                    type="number" min={0} max={23}
                    value={form.quiet_hours_start ?? ""}
                    onChange={(e) => setForm({ ...form, quiet_hours_start: e.target.value === "" ? null : Number(e.target.value) })}
                  />
                </div>
                <div>
                  <Label>Silêncio — fim (0-23h)</Label>
                  <Input
                    type="number" min={0} max={23}
                    value={form.quiet_hours_end ?? ""}
                    onChange={(e) => setForm({ ...form, quiet_hours_end: e.target.value === "" ? null : Number(e.target.value) })}
                  />
                </div>
              </div>

              <div className="grid gap-3 md:grid-cols-2">
                <div>
                  <Label>Fuso horário</Label>
                  <Input
                    placeholder="America/Sao_Paulo"
                    value={form.timezone}
                    onChange={(e) => setForm({ ...form, timezone: e.target.value })}
                  />
                </div>
                <div>
                  <Label>Dias de silêncio (semana)</Label>
                  <div className="flex flex-wrap gap-1 pt-2">
                    {["Dom","Seg","Ter","Qua","Qui","Sex","Sáb"].map((lbl, i) => {
                      const active = form.quiet_days.includes(i);
                      return (
                        <Button
                          key={i} type="button" size="sm"
                          variant={active ? "default" : "outline"}
                          onClick={() => setForm({
                            ...form,
                            quiet_days: active
                              ? form.quiet_days.filter((d) => d !== i)
                              : [...form.quiet_days, i].sort(),
                          })}
                        >{lbl}</Button>
                      );
                    })}
                  </div>
                </div>
              </div>

              <Button
                disabled={savePrefsM.isPending}
                onClick={() =>
                  savePrefsM.mutate({
                    ...form,
                    email_address: form.email_address || null,
                  })
                }
              >
                Salvar preferências
              </Button>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="templates">
          <div className="grid gap-4 lg:grid-cols-3">
            {CHANNELS.map((ch) => {
              const existing = tplByChannel.get(ch);
              return (
                <TemplateEditor
                  key={ch}
                  channel={ch}
                  initialSubject={existing?.subject ?? ""}
                  initialBody={existing?.body_template ?? DEFAULT_BODIES[ch]}
                  onSave={(subject, body) =>
                    saveTplM.mutate({
                      id: existing?.id,
                      kind: "sales_drop",
                      channel: ch,
                      subject: subject || null,
                      body_template: body,
                    })
                  }
                />
              );
            })}
          </div>
          <Card className="mt-4">
            <CardHeader><CardTitle className="text-sm">Variáveis disponíveis</CardTitle></CardHeader>
            <CardContent className="flex flex-wrap gap-2 text-xs">
              {[
                "platform","window_days","drop_pct","threshold_pct",
                "current_money","previous_money","top_products_block",
              ].map((v) => (
                <Badge key={v} variant="outline">{`{{${v}}}`}</Badge>
              ))}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="deliveries">
          <DeliveriesMonitorPanel />
        </TabsContent>

        <TabsContent value="silence">
          <SilencePreviewPanel />
        </TabsContent>

        <TabsContent value="browser">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center justify-between text-base">
                <span>Notificações do navegador</span>
                <Badge className={permBadge.cls}>{permBadge.label}</Badge>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm text-muted-foreground">
              <p>Com a aba em segundo plano, o navegador mostra as notificações do sino em bolha nativa.</p>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  onClick={async () => {
                    const r = await requestBrowserPermission();
                    if (r === "granted") toast.success("Ativadas.");
                    else if (r === "denied") toast.error("Permissão negada.");
                  }}
                  disabled={!supportsBrowserPush || permission === "granted"}
                >
                  {permission === "granted" ? "Ativas" : "Ativar navegador"}
                </Button>
                <Button size="sm" variant="outline" onClick={() =>
                  notify({ level: "success", title: "Teste", body: "Notificação de teste ✔", href: "/notificacoes" })
                }>
                  Enviar teste
                </Button>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}

function TemplateEditor({
  channel, initialSubject, initialBody, onSave,
}: {
  channel: string;
  initialSubject: string;
  initialBody: string;
  onSave: (subject: string, body: string) => void;
}) {
  const [subject, setSubject] = useState(initialSubject);
  const [body, setBody] = useState(initialBody);
  const [showPreview, setShowPreview] = useState(false);
  useEffect(() => { setSubject(initialSubject); setBody(initialBody); }, [initialSubject, initialBody]);

  const sampleVars: Record<string, string> = {
    platform: "shopify",
    window_days: "7",
    drop_pct: "32.5",
    threshold_pct: "20",
    current_money: "R$ 4.230,00",
    previous_money: "R$ 6.270,00",
    top_products_block: "Top produtos:\n1. Camiseta preta — 12\n2. Caneca NerTracker — 9\n3. Adesivo pack — 7",
  };
  const render = (tpl: string) =>
    tpl.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k) => sampleVars[k] ?? `{{${k}}}`);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm capitalize">{channel}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        {channel !== "slack" && (
          <div>
            <Label>Assunto</Label>
            <Input value={subject} onChange={(e) => setSubject(e.target.value)} />
          </div>
        )}
        <div>
          <Label>Corpo</Label>
          <Textarea rows={8} value={body} onChange={(e) => setBody(e.target.value)} />
        </div>
        <div className="flex gap-2">
          <Button size="sm" onClick={() => onSave(subject, body)}>Salvar</Button>
          <Button size="sm" variant="outline" onClick={() => setShowPreview((v) => !v)}>
            {showPreview ? "Ocultar prévia" : "Ver prévia"}
          </Button>
        </div>
        {showPreview && (
          <div className="rounded border bg-muted/40 p-3 text-xs">
            {channel !== "slack" && subject && (
              <div className="mb-2 font-semibold">{render(subject)}</div>
            )}
            <pre className="whitespace-pre-wrap font-sans">{render(body)}</pre>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
