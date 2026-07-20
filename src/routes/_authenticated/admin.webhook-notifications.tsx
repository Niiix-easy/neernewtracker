import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Plus, Trash2, Send, PlayCircle, ExternalLink } from "lucide-react";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { useRequireRole } from "@/lib/require-role";
import {
  listAlertRules, upsertAlertRule, deleteAlertRule,
  fetchNotificationConfig, updateNotificationConfig,
  runNotificationEvaluation, sendNotificationTest, sendSlackUrlTest,
  type AlertRuleRow, type NotifyConfig,
} from "@/lib/webhook-alerts.functions";


const KINDS = ["hmac_invalid", "persist_error", "duplicate", "rate_limited"] as const;
const SEVERITIES = ["info", "warning", "critical"] as const;

export const Route = createFileRoute("/_authenticated/admin/webhook-notifications")({
  component: Page,
  head: () => ({
    meta: [
      { title: "Notificações de Webhooks · Admin · NerTracker" },
      { name: "description", content: "Regras de alerta por provider/IP com severidade, notificações Slack e email." },
    ],
  }),
});

type RuleDraft = Omit<AlertRuleRow, "id" | "created_at" | "updated_at"> & { id?: string };
const emptyDraft: RuleDraft = {
  kind: "hmac_invalid", provider: null, ip: null,
  threshold: 5, window_min: 15, severity: "warning",
  enabled: true, notify_slack: true, notify_email: true,
};

function severityBadge(s: string) {
  const map: Record<string, "default" | "secondary" | "destructive"> = {
    info: "secondary", warning: "default", critical: "destructive",
  };
  return <Badge variant={map[s] ?? "secondary"}>{s.toUpperCase()}</Badge>;
}

function Page() {
  const allowed = useRequireRole("admin");
  const [config, setConfig] = useState<NotifyConfig | null>(null);
  const [rules, setRules] = useState<AlertRuleRow[]>([]);
  const [emailInput, setEmailInput] = useState("");
  const [savingConfig, setSavingConfig] = useState(false);
  const [running, setRunning] = useState(false);
  const [testing, setTesting] = useState(false);
  const [validatingSlack, setValidatingSlack] = useState(false);

  const [draft, setDraft] = useState<RuleDraft>(emptyDraft);
  const [dialogOpen, setDialogOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      const [cfg, rs] = await Promise.all([fetchNotificationConfig(), listAlertRules()]);
      setConfig(cfg);
      setRules(rs);
    } catch (e) {
      toast.error("Falha ao carregar", { description: (e as Error).message });
    }
  }, []);

  useEffect(() => { if (allowed) void load(); }, [allowed, load]);

  if (!allowed || !config) return null;

  const saveConfig = async () => {
    setSavingConfig(true);
    try {
      await updateNotificationConfig({ data: {
        notifications_enabled: config.notifications_enabled,
        slack_webhook_url: config.slack_webhook_url || null,
        email_recipients: config.email_recipients,
        min_severity: config.min_severity,
        notification_cooldown_min: config.notification_cooldown_min,
      } });
      toast.success("Configurações salvas");
    } catch (e) {
      toast.error("Falha ao salvar", { description: (e as Error).message });
    } finally {
      setSavingConfig(false);
    }
  };

  const addEmail = () => {
    const v = emailInput.trim();
    if (!v || !/^\S+@\S+\.\S+$/.test(v)) { toast.error("Email inválido"); return; }
    if (config.email_recipients.includes(v)) { toast.info("Email já está na lista"); return; }
    setConfig({ ...config, email_recipients: [...config.email_recipients, v] });
    setEmailInput("");
  };
  const removeEmail = (e: string) => setConfig({ ...config, email_recipients: config.email_recipients.filter((x) => x !== e) });

  const saveRule = async () => {
    try {
      await upsertAlertRule({ data: draft });
      toast.success(draft.id ? "Regra atualizada" : "Regra criada");
      setDialogOpen(false);
      setDraft(emptyDraft);
      await load();
    } catch (e) {
      toast.error("Falha ao salvar", { description: (e as Error).message });
    }
  };

  const removeRule = async (id: string) => {
    if (!confirm("Remover esta regra?")) return;
    try {
      await deleteAlertRule({ data: { id } });
      toast.success("Regra removida");
      await load();
    } catch (e) {
      toast.error("Falha", { description: (e as Error).message });
    }
  };

  const editRule = (r: AlertRuleRow) => {
    setDraft({ ...r });
    setDialogOpen(true);
  };

  const runEval = async () => {
    setRunning(true);
    try {
      const r = await runNotificationEvaluation();
      toast.success("Avaliação concluída", {
        description: `Regras disparadas: ${r.triggered} · enviadas: ${r.sent} · ignoradas: ${r.skipped} · falhas: ${r.failed}`,
      });
    } catch (e) {
      toast.error("Falha na avaliação", { description: (e as Error).message });
    } finally { setRunning(false); }
  };

  const runTest = async () => {
    setTesting(true);
    try {
      const r = await sendNotificationTest();
      const parts: string[] = [];
      if (r.slack) parts.push(`Slack: ${r.slack.ok ? "OK" : `falha (${r.slack.error})`}`);
      if (r.email) parts.push(`Email: ${r.email.ok ? "OK" : `falha (${r.email.error})`}`);
      if (parts.length === 0) toast.info("Nenhum canal configurado");
      else toast.success("Teste enviado", { description: parts.join(" · ") });
    } catch (e) {
      toast.error("Falha no teste", { description: (e as Error).message });
    } finally { setTesting(false); }
  };

  const runSlackUrlTest = async () => {
    const url = (config.slack_webhook_url || "").trim();
    if (!url) { toast.error("Informe a URL do Slack primeiro"); return; }
    setValidatingSlack(true);
    try {
      const r = await sendSlackUrlTest({ data: { url } });
      if (r.ok) toast.success("Slack OK", { description: "Payload de amostra enviado com sucesso." });
      else toast.error("Slack falhou", { description: r.error ?? "erro desconhecido" });
    } catch (e) {
      toast.error("Falha ao testar URL", { description: (e as Error).message });
    } finally { setValidatingSlack(false); }
  };


  return (
    <div className="space-y-6">
      <PageHeader
        title="Notificações de Webhooks"
        description="Regras de alerta com severidade, canais Slack/Email e cooldown para prevenir ruído."
      />

      <Card>
        <CardHeader>
          <CardTitle>Canais de notificação</CardTitle>
          <CardDescription>
            Slack via Incoming Webhook. Email via Lovable Emails (requer domínio de envio configurado).
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center gap-3">
            <Switch checked={config.notifications_enabled} onCheckedChange={(v) => setConfig({ ...config, notifications_enabled: v })} />
            <Label>Notificações habilitadas</Label>
          </div>

          <div className="space-y-1">
            <Label>Slack Webhook URL</Label>
            <div className="flex gap-2">
              <Input placeholder="https://hooks.slack.com/services/..." value={config.slack_webhook_url}
                onChange={(e) => setConfig({ ...config, slack_webhook_url: e.target.value })} />
              <Button type="button" variant="outline" onClick={runSlackUrlTest} disabled={validatingSlack}>
                <Send className="h-4 w-4 mr-1" />{validatingSlack ? "Testando…" : "Testar URL"}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              Valida e envia payload de amostra para a URL informada (não precisa salvar antes). Slack → Apps → Incoming Webhooks <ExternalLink className="inline h-3 w-3" />
            </p>
          </div>


          <div className="space-y-1">
            <Label>Destinatários de email</Label>
            <div className="flex gap-2">
              <Input placeholder="alerta@empresa.com" value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addEmail(); } }} />
              <Button type="button" onClick={addEmail} variant="outline"><Plus className="h-4 w-4" /></Button>
            </div>
            <div className="flex flex-wrap gap-1 pt-2">
              {config.email_recipients.map((e) => (
                <Badge key={e} variant="secondary" className="gap-1">
                  {e}
                  <button onClick={() => removeEmail(e)} className="ml-1 hover:text-destructive">×</button>
                </Badge>
              ))}
              {config.email_recipients.length === 0 && (
                <p className="text-xs text-muted-foreground">Nenhum destinatário. Email não será enviado.</p>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              Envio requer domínio de email configurado em Lovable Cloud → Emails.
            </p>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-1">
              <Label>Severidade mínima</Label>
              <Select value={config.min_severity} onValueChange={(v) => setConfig({ ...config, min_severity: v as "info" | "warning" | "critical" })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {SEVERITIES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label>Cooldown entre disparos (min)</Label>
              <Input type="number" min={1} max={1440} value={config.notification_cooldown_min}
                onChange={(e) => setConfig({ ...config, notification_cooldown_min: Math.max(1, Number(e.target.value) || 10) })} />
            </div>
          </div>

          <div className="flex flex-wrap gap-2 pt-2">
            <Button onClick={saveConfig} disabled={savingConfig}>{savingConfig ? "Salvando…" : "Salvar canais"}</Button>
            <Button variant="outline" onClick={runTest} disabled={testing}>
              <Send className="h-4 w-4 mr-2" />{testing ? "Enviando…" : "Enviar teste"}
            </Button>
            <Button variant="outline" onClick={runEval} disabled={running}>
              <PlayCircle className="h-4 w-4 mr-2" />{running ? "Avaliando…" : "Avaliar regras agora"}
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle>Regras de alerta</CardTitle>
            <CardDescription>Limiares e severidades por tipo, provider e IP. Cada regra escolhe seus canais.</CardDescription>
          </div>
          <Dialog open={dialogOpen} onOpenChange={(o) => { setDialogOpen(o); if (!o) setDraft(emptyDraft); }}>
            <DialogTrigger asChild>
              <Button size="sm"><Plus className="h-4 w-4 mr-1" />Nova regra</Button>
            </DialogTrigger>
            <DialogContent className="max-w-lg">
              <DialogHeader>
                <DialogTitle>{draft.id ? "Editar regra" : "Nova regra de alerta"}</DialogTitle>
                <DialogDescription>Filtros vazios (provider/IP) aplicam-se a todos.</DialogDescription>
              </DialogHeader>
              <div className="grid gap-3 py-2">
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label>Tipo de falha</Label>
                    <Select value={draft.kind} onValueChange={(v) => setDraft({ ...draft, kind: v })}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>{KINDS.map((k) => <SelectItem key={k} value={k}>{k}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1">
                    <Label>Severidade</Label>
                    <Select value={draft.severity} onValueChange={(v) => setDraft({ ...draft, severity: v })}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>{SEVERITIES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label>Provider (opcional)</Label>
                    <Input placeholder="hotmart, stripe…" value={draft.provider ?? ""}
                      onChange={(e) => setDraft({ ...draft, provider: e.target.value || null })} />
                  </div>
                  <div className="space-y-1">
                    <Label>IP (opcional)</Label>
                    <Input placeholder="10.0.0.1" value={draft.ip ?? ""}
                      onChange={(e) => setDraft({ ...draft, ip: e.target.value || null })} />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label>Limiar (contagem)</Label>
                    <Input type="number" min={1} max={10000} value={draft.threshold}
                      onChange={(e) => setDraft({ ...draft, threshold: Math.max(1, Number(e.target.value) || 5) })} />
                  </div>
                  <div className="space-y-1">
                    <Label>Janela (min)</Label>
                    <Input type="number" min={1} max={1440} value={draft.window_min}
                      onChange={(e) => setDraft({ ...draft, window_min: Math.max(1, Number(e.target.value) || 15) })} />
                  </div>
                </div>
                <div className="flex flex-wrap gap-4 pt-2">
                  <label className="flex items-center gap-2 text-sm"><Switch checked={draft.enabled} onCheckedChange={(v) => setDraft({ ...draft, enabled: v })} /> Habilitada</label>
                  <label className="flex items-center gap-2 text-sm"><Switch checked={draft.notify_slack} onCheckedChange={(v) => setDraft({ ...draft, notify_slack: v })} /> Slack</label>
                  <label className="flex items-center gap-2 text-sm"><Switch checked={draft.notify_email} onCheckedChange={(v) => setDraft({ ...draft, notify_email: v })} /> Email</label>
                </div>
              </div>
              <DialogFooter>
                <Button variant="ghost" onClick={() => setDialogOpen(false)}>Cancelar</Button>
                <Button onClick={saveRule}>{draft.id ? "Atualizar" : "Criar"}</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Tipo</TableHead>
                <TableHead>Sev.</TableHead>
                <TableHead>Provider</TableHead>
                <TableHead>IP</TableHead>
                <TableHead className="text-right">Limiar</TableHead>
                <TableHead className="text-right">Janela</TableHead>
                <TableHead>Canais</TableHead>
                <TableHead>Ativa</TableHead>
                <TableHead className="w-[100px]">Ações</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rules.length === 0 ? (
                <TableRow><TableCell colSpan={9} className="text-center text-muted-foreground">Nenhuma regra. Clique em "Nova regra" para começar.</TableCell></TableRow>
              ) : rules.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="font-mono text-xs">{r.kind}</TableCell>
                  <TableCell>{severityBadge(r.severity)}</TableCell>
                  <TableCell>{r.provider ?? <span className="text-muted-foreground">todos</span>}</TableCell>
                  <TableCell className="font-mono text-xs">{r.ip ?? <span className="text-muted-foreground">todos</span>}</TableCell>
                  <TableCell className="text-right">{r.threshold}</TableCell>
                  <TableCell className="text-right">{r.window_min}min</TableCell>
                  <TableCell className="text-xs">
                    {r.notify_slack && <Badge variant="outline" className="mr-1">Slack</Badge>}
                    {r.notify_email && <Badge variant="outline">Email</Badge>}
                  </TableCell>
                  <TableCell>{r.enabled ? <Badge>ON</Badge> : <Badge variant="secondary">OFF</Badge>}</TableCell>
                  <TableCell>
                    <div className="flex gap-1">
                      <Button size="sm" variant="ghost" onClick={() => editRule(r)}>Editar</Button>
                      <Button size="sm" variant="ghost" onClick={() => removeRule(r.id)}><Trash2 className="h-3 w-3 text-destructive" /></Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
