import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { ArrowLeft, Plus, RefreshCw, Save, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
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
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useRequireRole, AccessDeniedCard } from "@/lib/require-role";
import {
  listMarketplaceAlertConfigs,
  upsertMarketplaceAlertConfig,
  deleteMarketplaceAlertConfig,
  sendTestMarketplaceAlert,
  previewTestMarketplaceAlert,
} from "@/lib/marketplace-controls.functions";

export const Route = createFileRoute("/_authenticated/admin/marketplace-alert-configs")({
  head: () => ({
    meta: [
      { title: "Alertas de marketplace · NerTracker" },
      { name: "description", content: "Configure thresholds e destinatários dos alertas de sync por plataforma e categoria." },
    ],
  }),
  component: Page,
});

const PLATFORMS = ["mercadolivre", "shopee", "shopify", "hotmart", "eduzz", "kiwify", "nuvemshop", "woocommerce"];
const CATEGORIES = ["any", "auth", "rate_limit", "timeout", "validation", "network", "other"] as const;
const SEVERITIES = ["info", "warn", "error", "critical"] as const;

type Form = {
  id?: string;
  platform: string;
  category: (typeof CATEGORIES)[number];
  threshold_24h: number;
  min_severity: (typeof SEVERITIES)[number];
  slack_webhook_url: string;
  email_to: string;
  enabled: boolean;
};

const emptyForm: Form = {
  platform: PLATFORMS[0],
  category: "any",
  threshold_24h: 5,
  min_severity: "warn",
  slack_webhook_url: "",
  email_to: "",
  enabled: true,
};

function Page() {
  const role = useRequireRole("admin", { mode: "deny" });
  const listFn = useServerFn(listMarketplaceAlertConfigs);
  const upsertFn = useServerFn(upsertMarketplaceAlertConfig);
  const deleteFn = useServerFn(deleteMarketplaceAlertConfig);
  const testFn = useServerFn(sendTestMarketplaceAlert);
  const previewFn = useServerFn(previewTestMarketplaceAlert);
  const [form, setForm] = useState<Form | null>(null);
  const [saving, setSaving] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [preview, setPreview] = useState<null | {
    configId: string;
    note: string;
    subject: string;
    body: string;
    stamp: string;
    targets: Array<{ channel: "slack" | "email"; target: string; payload: string }>;
    platform: string;
    category: string;
  }>(null);
  const [previewLoadingId, setPreviewLoadingId] = useState<string | null>(null);

  const query = useQuery({
    queryKey: ["admin", "marketplace-alert-configs"],
    queryFn: () => listFn(),
    enabled: role.allowed,
  });

  if (!role.allowed) return <AccessDeniedCard />;

  const openNew = () => setForm({ ...emptyForm });
  const openEdit = (row: any) =>
    setForm({
      id: row.id,
      platform: row.platform,
      category: row.category,
      threshold_24h: row.threshold_24h,
      min_severity: row.min_severity,
      slack_webhook_url: row.slack_webhook_url ?? "",
      email_to: row.email_to ?? "",
      enabled: !!row.enabled,
    });

  const save = async () => {
    if (!form) return;
    if (!form.slack_webhook_url && !form.email_to) {
      toast.error("Informe ao menos um destinatário (Slack ou e-mail).");
      return;
    }
    setSaving(true);
    try {
      await upsertFn({
        data: {
          id: form.id,
          platform: form.platform,
          category: form.category,
          threshold_24h: Number(form.threshold_24h) || 0,
          min_severity: form.min_severity,
          slack_webhook_url: form.slack_webhook_url || null,
          email_to: form.email_to || null,
          enabled: form.enabled,
        },
      });
      toast.success("Configuração salva.");
      setForm(null);
      query.refetch();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao salvar");
    } finally {
      setSaving(false);
    }
  };

  const remove = async (id: string) => {
    if (!confirm("Remover esta configuração de alerta?")) return;
    try {
      await deleteFn({ data: { id } });
      toast.success("Removido.");
      query.refetch();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao remover");
    }
  };

  const openPreview = async (id: string) => {
    setPreviewLoadingId(id);
    try {
      const out = await previewFn({ data: { configId: id, note: "Teste manual pela UI admin" } });
      setPreview({
        configId: id,
        note: "Teste manual pela UI admin",
        subject: out.subject,
        body: out.body,
        stamp: out.stamp,
        targets: out.targets,
        platform: out.config.platform,
        category: out.config.category,
      });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao gerar preview");
    } finally {
      setPreviewLoadingId(null);
    }
  };

  const runTest = async () => {
    if (!preview) return;
    setTestingId(preview.configId);
    try {
      const out = await testFn({ data: { configId: preview.configId, note: preview.note } });
      const summary = (out.results ?? [])
        .map((r) => `${r.channel}: ${r.ok ? "OK" : "FALHOU"} (${r.message})`)
        .join(" · ");
      if (out.ok) toast.success(`Alerta de teste enviado — ${summary}`);
      else toast.error(`Falha no teste — ${summary}`);
      setPreview(null);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao testar");
    } finally {
      setTestingId(null);
    }
  };

  const rows = query.data ?? [];

  return (
    <div className="space-y-4 p-4 md:p-6">
      <PageHeader
        title="Alertas de sync por marketplace"
        description="Threshold e destinatários por plataforma e categoria de erro (auth, rate_limit, timeout, validation, network, other)."
      />
      <div className="flex flex-wrap gap-2">
        <Button asChild variant="outline" size="sm">
          <Link to="/admin/marketplace-status">
            <ArrowLeft className="mr-2 h-4 w-4" /> Voltar ao status
          </Link>
        </Button>
        <Button variant="outline" size="sm" onClick={() => query.refetch()} disabled={query.isFetching}>
          <RefreshCw className={"mr-2 h-4 w-4 " + (query.isFetching ? "animate-spin" : "")} />
          Atualizar
        </Button>
        <Button size="sm" onClick={openNew}>
          <Plus className="mr-2 h-4 w-4" /> Nova regra
        </Button>
      </div>

      <Card>
        <CardHeader><CardTitle className="text-base">Regras ({rows.length})</CardTitle></CardHeader>
        <CardContent>
          <div className="rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Plataforma</TableHead>
                  <TableHead>Categoria</TableHead>
                  <TableHead>Threshold 24h</TableHead>
                  <TableHead>Severidade</TableHead>
                  <TableHead>Destinatários</TableHead>
                  <TableHead>Ativa</TableHead>
                  <TableHead className="text-right">Ações</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r: any) => (
                  <TableRow key={r.id}>
                    <TableCell className="font-medium">{r.platform}</TableCell>
                    <TableCell>{r.category}</TableCell>
                    <TableCell>{r.threshold_24h}</TableCell>
                    <TableCell>{r.min_severity}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {r.slack_webhook_url ? "Slack " : ""}{r.email_to ? `• ${r.email_to}` : ""}
                    </TableCell>
                    <TableCell>{r.enabled ? "sim" : "não"}</TableCell>
                    <TableCell className="text-right space-x-1">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={testingId === r.id || previewLoadingId === r.id}
                        onClick={() => openPreview(r.id)}
                      >
                        {testingId === r.id
                          ? "Enviando…"
                          : previewLoadingId === r.id
                            ? "Gerando…"
                            : "Testar"}
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => openEdit(r)}>Editar</Button>
                      <Button variant="ghost" size="sm" onClick={() => remove(r.id)}>
                        <Trash2 className="h-3 w-3" />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
                {rows.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={7} className="text-center text-sm text-muted-foreground">
                      Nenhuma regra configurada.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      <Dialog open={!!form} onOpenChange={(o) => !o && setForm(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{form?.id ? "Editar regra" : "Nova regra"}</DialogTitle>
          </DialogHeader>
          {form && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Plataforma</Label>
                <Select value={form.platform} onValueChange={(v) => setForm({ ...form, platform: v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {PLATFORMS.map((p) => <SelectItem key={p} value={p}>{p}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>Categoria</Label>
                <Select
                  value={form.category}
                  onValueChange={(v) => setForm({ ...form, category: v as Form["category"] })}
                >
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {CATEGORIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>Threshold 24h</Label>
                <Input
                  type="number"
                  min={0}
                  value={form.threshold_24h}
                  onChange={(e) => setForm({ ...form, threshold_24h: Number(e.target.value) })}
                />
              </div>
              <div>
                <Label>Severidade mínima</Label>
                <Select
                  value={form.min_severity}
                  onValueChange={(v) => setForm({ ...form, min_severity: v as Form["min_severity"] })}
                >
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {SEVERITIES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="col-span-2">
                <Label>Slack webhook URL</Label>
                <Input
                  placeholder="https://hooks.slack.com/services/..."
                  value={form.slack_webhook_url}
                  onChange={(e) => setForm({ ...form, slack_webhook_url: e.target.value })}
                />
              </div>
              <div className="col-span-2">
                <Label>E-mail</Label>
                <Input
                  type="email"
                  placeholder="ops@empresa.com"
                  value={form.email_to}
                  onChange={(e) => setForm({ ...form, email_to: e.target.value })}
                />
              </div>
              <div className="col-span-2 flex items-center justify-between rounded-md border p-2">
                <span className="text-sm">Regra ativa</span>
                <Switch checked={form.enabled} onCheckedChange={(v) => setForm({ ...form, enabled: v })} />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setForm(null)}>Cancelar</Button>
            <Button onClick={save} disabled={saving}>
              <Save className="mr-2 h-4 w-4" />
              Salvar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!preview} onOpenChange={(o) => !o && setPreview(null)}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>
              Preview do alerta — {preview?.platform}/{preview?.category}
            </DialogTitle>
          </DialogHeader>
          {preview && (
            <div className="space-y-3">
              <div className="rounded-md border p-3">
                <div className="text-xs font-semibold uppercase text-muted-foreground">Assunto</div>
                <div className="mt-1 text-sm">{preview.subject}</div>
              </div>
              <div className="rounded-md border p-3">
                <div className="text-xs font-semibold uppercase text-muted-foreground">Mensagem</div>
                <pre className="mt-1 whitespace-pre-wrap text-sm">{preview.body}</pre>
              </div>
              <div>
                <Label>Nota (opcional)</Label>
                <Input
                  value={preview.note}
                  onChange={(e) => setPreview({ ...preview, note: e.target.value })}
                  maxLength={300}
                />
              </div>
              <div className="space-y-2">
                <div className="text-xs font-semibold uppercase text-muted-foreground">Destinos</div>
                {preview.targets.length === 0 && (
                  <div className="text-sm text-muted-foreground">
                    Nenhum destinatário configurado — cadastre Slack ou e-mail antes de testar.
                  </div>
                )}
                {preview.targets.map((t, i) => (
                  <div key={i} className="rounded-md border p-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold uppercase">{t.channel}</span>
                      <span className="font-mono text-xs text-muted-foreground">{t.target}</span>
                    </div>
                    <pre className="mt-1 overflow-x-auto rounded bg-muted p-2 text-xs">{t.payload}</pre>
                  </div>
                ))}
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setPreview(null)}>
              Cancelar
            </Button>
            <Button
              onClick={runTest}
              disabled={
                !!testingId || !preview || preview.targets.length === 0
              }
            >
              {testingId ? "Enviando…" : "Confirmar e enviar"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

