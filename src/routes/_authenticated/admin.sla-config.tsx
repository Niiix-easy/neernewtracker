/**
 * MÓDULO INDEPENDENTE — Admin: configurações de SLA por tipo de rollup e janela.
 * Permite criar perfis por origem/campanha com validação de limites e
 * atualização em tempo real da lista.
 */
import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Loader2, Plus, RefreshCw, Save, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { useRequireRole } from "@/lib/require-role";
import { supabase } from "@/integrations/supabase/client";
import {
  ROLLUP_KINDS,
  emptyProfileInput,
  rollupKindLabel,
  scopeLabel,
  validateProfile,
  type SlaProfile,
  type SlaProfileInput,
} from "@/lib/sla-profiles";
import { buildSnapshot } from "@/lib/sla-profile-versions";
import { SlaProfileVersionsDialog } from "@/components/admin/SlaProfileVersionsDialog";
import { deleteSlaProfile, listSlaProfiles, saveSlaProfile, toggleSlaProfile } from "@/lib/sla-profiles.functions";

export const Route = createFileRoute("/_authenticated/admin/sla-config")({
  head: () => ({
    meta: [
      { title: "Configurações de SLA — Admin NerTracker" },
      {
        name: "description",
        content: "Defina limites de atraso e de falhas por tipo de rollup, origem e campanha, com validação e tempo real.",
      },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: SlaConfigPage,
});

function SlaConfigPage() {
  const { allowed, loading } = useRequireRole("admin");
  const fetchProfiles = useServerFn(listSlaProfiles);
  const persist = useServerFn(saveSlaProfile);
  const remove = useServerFn(deleteSlaProfile);
  const toggle = useServerFn(toggleSlaProfile);

  const [rows, setRows] = useState<SlaProfile[]>([]);
  const [busy, setBusy] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<SlaProfileInput>(emptyProfileInput());
  const [live, setLive] = useState(false);
  const [versionsFor, setVersionsFor] = useState<SlaProfile | null>(null);

  const load = useCallback(async () => {
    setBusy(true);
    try {
      const res = await fetchProfiles({});
      if (res.error) toast.error(res.error);
      setRows(res.rows);
    } finally {
      setBusy(false);
    }
  }, [fetchProfiles]);

  useEffect(() => {
    if (allowed) void load();
  }, [allowed, load]);

  // Tempo real: qualquer alteração na tabela recarrega a lista.
  useEffect(() => {
    if (!allowed) return;
    const channel = supabase
      .channel("sla-profiles-live")
      .on("postgres_changes", { event: "*", schema: "public", table: "rollup_sla_profiles" }, () => {
        void load();
      })
      .subscribe((status) => setLive(status === "SUBSCRIBED"));
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [allowed, load]);

  const otherNames = useMemo(
    () => rows.filter((r) => r.id !== editingId).map((r) => r.name),
    [rows, editingId],
  );
  const validation = useMemo(() => validateProfile(form, otherNames), [form, otherNames]);

  const set = <K extends keyof SlaProfileInput>(key: K, value: SlaProfileInput[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  const startEdit = (p: SlaProfile) => {
    setEditingId(p.id);
    setForm(buildSnapshot(p));
  };

  const cancelEdit = () => {
    setEditingId(null);
    setForm(emptyProfileInput());
  };

  const save = async () => {
    if (!validation.valid) {
      toast.error(Object.values(validation.errors)[0]);
      return;
    }
    setBusy(true);
    try {
      const res = await persist({ data: { id: editingId, input: form } });
      if (!res.ok) {
        toast.error(res.error ?? "Não foi possível salvar o perfil.");
        return;
      }
      toast.success(editingId ? "Perfil atualizado." : "Perfil criado.");
      cancelEdit();
      await load();
    } finally {
      setBusy(false);
    }
  };

  const err = (k: string) => validation.errors[k];

  if (loading) return <div className="p-8 text-sm text-muted-foreground">Carregando…</div>;
  if (!allowed) return null;

  return (
    <div className="space-y-6 p-4 md:p-8">
      <PageHeader
        title="Configurações de SLA"
        description="Limites de atraso e de falhas por tipo de rollup, origem e campanha."
      />

      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={live ? "default" : "secondary"}>{live ? "Tempo real ativo" : "Atualização manual"}</Badge>
        <Button variant="outline" size="sm" onClick={() => void load()} disabled={busy}>
          {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
          Atualizar
        </Button>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{editingId ? "Editar perfil" : "Novo perfil de SLA"}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 md:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="sla-name">Nome</Label>
              <Input id="sla-name" value={form.name} onChange={(e) => set("name", e.target.value)} placeholder="Rollup diário — geral" />
              {err("name") && <p className="text-xs text-destructive">{err("name")}</p>}
            </div>
            <div className="space-y-1.5">
              <Label>Tipo de rollup</Label>
              <Select value={form.rollup_kind} onValueChange={(v) => set("rollup_kind", v)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ROLLUP_KINDS.map((k) => (
                    <SelectItem key={k} value={k}>
                      {rollupKindLabel(k)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="sla-window">Janela (dias)</Label>
              <Input
                id="sla-window"
                type="number"
                min={1}
                max={90}
                value={form.window_days}
                onChange={(e) => set("window_days", Number(e.target.value))}
              />
              {err("window_days") && <p className="text-xs text-destructive">{err("window_days")}</p>}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="sla-source">Origem (opcional)</Label>
              <Input
                id="sla-source"
                value={form.scope_source ?? ""}
                onChange={(e) => set("scope_source", e.target.value || null)}
                placeholder="Todas as origens"
              />
              {err("scope_source") && <p className="text-xs text-destructive">{err("scope_source")}</p>}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="sla-campaign">Campanha (opcional)</Label>
              <Input
                id="sla-campaign"
                value={form.scope_campaign ?? ""}
                onChange={(e) => set("scope_campaign", e.target.value || null)}
                placeholder="Todas as campanhas"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="sla-hour">Horário-alvo (UTC)</Label>
              <Input
                id="sla-hour"
                type="number"
                min={0}
                max={23}
                value={form.target_hour_utc}
                onChange={(e) => set("target_hour_utc", Number(e.target.value))}
              />
              {err("target_hour_utc") && <p className="text-xs text-destructive">{err("target_hour_utc")}</p>}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="sla-delay">Atraso tolerado (horas)</Label>
              <Input
                id="sla-delay"
                type="number"
                step="0.5"
                min={0.5}
                max={48}
                value={form.max_delay_hours}
                onChange={(e) => set("max_delay_hours", Number(e.target.value))}
              />
              {err("max_delay_hours") && <p className="text-xs text-destructive">{err("max_delay_hours")}</p>}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="sla-rate">Taxa de falhas aceitável (%)</Label>
              <Input
                id="sla-rate"
                type="number"
                min={0}
                max={100}
                value={form.max_failure_rate_pct}
                onChange={(e) => set("max_failure_rate_pct", Number(e.target.value))}
              />
              {err("max_failure_rate_pct") && <p className="text-xs text-destructive">{err("max_failure_rate_pct")}</p>}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="sla-cooldown">Intervalo entre avisos (min)</Label>
              <Input
                id="sla-cooldown"
                type="number"
                min={0}
                max={1440}
                value={form.cooldown_minutes}
                onChange={(e) => set("cooldown_minutes", Number(e.target.value))}
              />
              {err("cooldown_minutes") && <p className="text-xs text-destructive">{err("cooldown_minutes")}</p>}
            </div>
          </div>

          <div className="space-y-3 rounded-md border p-3">
            <p className="text-sm font-medium">Destinos das notificações deste perfil</p>
            <div className="flex flex-wrap gap-4">
              {(["internal", "email", "slack", "webhook"] as const).map((ch) => (
                <label key={ch} className="flex items-center gap-2 text-sm">
                  <Switch
                    id={`sla-ch-${ch}`}
                    checked={form.notify_channels.includes(ch)}
                    onCheckedChange={(v) =>
                      set(
                        "notify_channels",
                        v ? [...form.notify_channels, ch] : form.notify_channels.filter((c) => c !== ch),
                      )
                    }
                  />
                  {ch === "internal" ? "Interno" : ch === "email" ? "E-mail" : ch === "slack" ? "Slack" : "Webhook"}
                </label>
              ))}
            </div>
            <div className="grid gap-4 md:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor="sla-email">E-mail de destino</Label>
                <Input
                  id="sla-email"
                  type="email"
                  value={form.notify_email ?? ""}
                  onChange={(e) => set("notify_email", e.target.value || null)}
                  placeholder="ops@empresa.com"
                />
                {err("notify_email") && <p className="text-xs text-destructive">{err("notify_email")}</p>}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="sla-slack">Webhook do Slack</Label>
                <Input
                  id="sla-slack"
                  value={form.notify_slack_webhook ?? ""}
                  onChange={(e) => set("notify_slack_webhook", e.target.value || null)}
                  placeholder="https://hooks.slack.com/services/..."
                />
                {err("notify_slack_webhook") && (
                  <p className="text-xs text-destructive">{err("notify_slack_webhook")}</p>
                )}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="sla-webhook">Webhook genérico</Label>
                <Input
                  id="sla-webhook"
                  value={form.notify_webhook_url ?? ""}
                  onChange={(e) => set("notify_webhook_url", e.target.value || null)}
                  placeholder="https://exemplo.com/alertas"
                />
                {err("notify_webhook_url") && <p className="text-xs text-destructive">{err("notify_webhook_url")}</p>}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-6">
            <div className="flex items-center gap-2">
              <Switch id="sla-alerts" checked={form.alerts_enabled} onCheckedChange={(v) => set("alerts_enabled", v)} />
              <Label htmlFor="sla-alerts">Gerar alertas</Label>
            </div>
            <div className="flex items-center gap-2">
              <Switch id="sla-active" checked={form.active} onCheckedChange={(v) => set("active", v)} />
              <Label htmlFor="sla-active">Perfil ativo</Label>
            </div>
          </div>

          <div className="flex gap-2">
            <Button onClick={() => void save()} disabled={busy || !validation.valid}>
              {editingId ? <Save className="mr-2 h-4 w-4" /> : <Plus className="mr-2 h-4 w-4" />}
              {editingId ? "Salvar alterações" : "Criar perfil"}
            </Button>
            {editingId && (
              <Button variant="ghost" onClick={cancelEdit}>
                <X className="mr-2 h-4 w-4" />
                Cancelar
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Perfis cadastrados ({rows.length})</CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Nome</TableHead>
                <TableHead>Tipo</TableHead>
                <TableHead>Escopo</TableHead>
                <TableHead className="text-right">Janela</TableHead>
                <TableHead className="text-right">Atraso máx.</TableHead>
                <TableHead className="text-right">Falhas máx.</TableHead>
                <TableHead>Situação</TableHead>
                <TableHead className="text-right">Ações</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={8} className="text-center text-sm text-muted-foreground">
                    Nenhum perfil cadastrado ainda.
                  </TableCell>
                </TableRow>
              )}
              {rows.map((p) => (
                <TableRow key={p.id}>
                  <TableCell className="font-medium">{p.name}</TableCell>
                  <TableCell>{rollupKindLabel(p.rollup_kind)}</TableCell>
                  <TableCell className="text-sm text-muted-foreground">{scopeLabel(p)}</TableCell>
                  <TableCell className="text-right tabular-nums">{p.window_days} d</TableCell>
                  <TableCell className="text-right tabular-nums">{Number(p.max_delay_hours)} h</TableCell>
                  <TableCell className="text-right tabular-nums">{Number(p.max_failure_rate_pct)}%</TableCell>
                  <TableCell>
                    <div className="flex flex-wrap gap-1">
                      <Badge variant={p.active ? "default" : "secondary"}>{p.active ? "Ativo" : "Inativo"}</Badge>
                      {p.alerts_enabled && <Badge variant="outline">Avisos ligados</Badge>}
                    </div>
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-1">
                      <Button variant="ghost" size="sm" onClick={() => startEdit(p)}>
                        Editar
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        data-testid="open-versions"
                        onClick={() => setVersionsFor(p)}
                      >
                        Versões (v{p.version ?? 1})
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={async () => {
                          const res = await toggle({ data: { id: p.id, active: !p.active } });
                          if (!res.ok) toast.error(res.error ?? "Falha ao alterar situação.");
                          await load();
                        }}
                      >
                        {p.active ? "Desativar" : "Ativar"}
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={async () => {
                          const res = await remove({ data: { id: p.id } });
                          if (!res.ok) toast.error(res.error ?? "Falha ao excluir.");
                          else toast.success("Perfil excluído.");
                          await load();
                        }}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <SlaProfileVersionsDialog
        profile={versionsFor}
        onClose={() => setVersionsFor(null)}
        onRestored={load}
      />
    </div>
  );
}
