import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { ArrowLeft, Plus, RefreshCw, Save, Trash2, Wrench } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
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
import { listMarketplaceIntegrationStatus } from "@/lib/marketplace-status.functions";
import {
  listMaintenanceWindows,
  upsertMaintenanceWindow,
  deleteMaintenanceWindow,
} from "@/lib/marketplace-controls.functions";

export const Route = createFileRoute("/_authenticated/admin/marketplace-maintenance")({
  head: () => ({
    meta: [
      { title: "Janelas de manutenção · NerTracker" },
      { name: "description", content: "Suprima alertas e retentativas automáticas por intervalo programado, por conexão." },
    ],
  }),
  component: Page,
});

type Form = {
  id?: string;
  connectionId: string;
  startsAt: string;
  endsAt: string;
  reason: string;
  suppressAlerts: boolean;
  suppressRetries: boolean;
};

function toLocalInput(iso: string) {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function Page() {
  const role = useRequireRole("admin", { mode: "deny" });
  const listWindowsFn = useServerFn(listMaintenanceWindows);
  const upsertFn = useServerFn(upsertMaintenanceWindow);
  const deleteFn = useServerFn(deleteMaintenanceWindow);
  const listConnsFn = useServerFn(listMarketplaceIntegrationStatus);
  const [form, setForm] = useState<Form | null>(null);
  const [saving, setSaving] = useState(false);
  const [activeOnly, setActiveOnly] = useState(false);

  const conns = useQuery({
    queryKey: ["admin", "mm-conns"],
    queryFn: () => listConnsFn(),
    enabled: role.allowed,
  });
  const query = useQuery({
    queryKey: ["admin", "maintenance-windows", activeOnly],
    queryFn: () => listWindowsFn({ data: { activeOnly } }),
    enabled: role.allowed,
  });

  const rows = query.data ?? [];
  const connections = useMemo(() => (conns.data?.rows ?? []).map((r) => ({
    id: r.connectionId,
    label: `${r.platform} · ${r.account_label}`,
  })), [conns.data]);

  if (!role.allowed) return <AccessDeniedCard />;

  const openNew = () => {
    const now = new Date();
    const end = new Date(now.getTime() + 60 * 60 * 1000);
    setForm({
      connectionId: connections[0]?.id ?? "",
      startsAt: toLocalInput(now.toISOString()),
      endsAt: toLocalInput(end.toISOString()),
      reason: "",
      suppressAlerts: true,
      suppressRetries: true,
    });
  };

  const openEdit = (r: any) =>
    setForm({
      id: r.id,
      connectionId: r.connection_id,
      startsAt: toLocalInput(r.starts_at),
      endsAt: toLocalInput(r.ends_at),
      reason: r.reason ?? "",
      suppressAlerts: !!r.suppress_alerts,
      suppressRetries: !!r.suppress_retries,
    });

  const save = async () => {
    if (!form) return;
    if (!form.connectionId) {
      toast.error("Selecione a integração.");
      return;
    }
    setSaving(true);
    try {
      await upsertFn({
        data: {
          id: form.id,
          connectionId: form.connectionId,
          startsAt: new Date(form.startsAt).toISOString(),
          endsAt: new Date(form.endsAt).toISOString(),
          reason: form.reason || undefined,
          suppressAlerts: form.suppressAlerts,
          suppressRetries: form.suppressRetries,
        },
      });
      toast.success("Janela de manutenção salva.");
      setForm(null);
      query.refetch();
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Falha ao salvar";
      toast.error(msg === "end_before_start" ? "Fim deve ser após o início." : msg);
    } finally {
      setSaving(false);
    }
  };

  const remove = async (id: string) => {
    if (!confirm("Remover esta janela de manutenção?")) return;
    try {
      await deleteFn({ data: { id } });
      toast.success("Janela removida.");
      query.refetch();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao remover");
    }
  };

  const nowMs = Date.now();

  return (
    <div className="space-y-4 p-4 md:p-6">
      <PageHeader
        title="Janelas de manutenção por marketplace"
        description="Suprima alertas e/ou retentativas automáticas em intervalos programados. Cada mudança é registrada em auditoria."
      />

      <div className="flex flex-wrap items-center gap-2">
        <Button asChild variant="outline" size="sm">
          <Link to="/admin/marketplace-status">
            <ArrowLeft className="mr-2 h-4 w-4" /> Voltar ao status
          </Link>
        </Button>
        <Button variant="outline" size="sm" onClick={() => query.refetch()} disabled={query.isFetching}>
          <RefreshCw className={"mr-2 h-4 w-4 " + (query.isFetching ? "animate-spin" : "")} />
          Atualizar
        </Button>
        <div className="flex items-center gap-2 rounded-md border px-2 py-1 text-sm">
          <Switch checked={activeOnly} onCheckedChange={setActiveOnly} />
          <span>Somente ativas</span>
        </div>
        <div className="flex-1" />
        <Button size="sm" onClick={openNew}>
          <Plus className="mr-2 h-4 w-4" /> Nova janela
        </Button>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Wrench className="h-4 w-4" /> Janelas ({rows.length})
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Integração</TableHead>
                  <TableHead>Início</TableHead>
                  <TableHead>Fim</TableHead>
                  <TableHead>Motivo</TableHead>
                  <TableHead>Alertas</TableHead>
                  <TableHead>Retries</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Ações</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r: any) => {
                  const start = new Date(r.starts_at).getTime();
                  const end = new Date(r.ends_at).getTime();
                  const isActive = start <= nowMs && nowMs <= end;
                  const isFuture = start > nowMs;
                  const plat = r.marketplace_connections?.platform ?? "—";
                  const label = r.marketplace_connections?.account_label ?? "";
                  return (
                    <TableRow key={r.id}>
                      <TableCell className="font-medium">{plat}<span className="ml-1 text-xs text-muted-foreground">{label}</span></TableCell>
                      <TableCell className="text-xs">{new Date(r.starts_at).toLocaleString("pt-BR")}</TableCell>
                      <TableCell className="text-xs">{new Date(r.ends_at).toLocaleString("pt-BR")}</TableCell>
                      <TableCell className="max-w-[280px] truncate text-xs text-muted-foreground">{r.reason ?? ""}</TableCell>
                      <TableCell>{r.suppress_alerts ? "suprimidos" : "normais"}</TableCell>
                      <TableCell>{r.suppress_retries ? "suprimidos" : "normais"}</TableCell>
                      <TableCell>
                        {isActive ? (
                          <Badge className="bg-amber-500/15 text-amber-700 dark:text-amber-400">ativa</Badge>
                        ) : isFuture ? (
                          <Badge variant="outline">agendada</Badge>
                        ) : (
                          <Badge variant="secondary">encerrada</Badge>
                        )}
                      </TableCell>
                      <TableCell className="text-right space-x-1">
                        <Button variant="ghost" size="sm" onClick={() => openEdit(r)}>Editar</Button>
                        <Button variant="ghost" size="sm" onClick={() => remove(r.id)}>
                          <Trash2 className="h-3 w-3" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
                {rows.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={8} className="text-center text-sm text-muted-foreground">
                      Nenhuma janela {activeOnly ? "ativa" : "cadastrada"}.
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
            <DialogTitle>{form?.id ? "Editar janela" : "Nova janela de manutenção"}</DialogTitle>
          </DialogHeader>
          {form && (
            <div className="grid grid-cols-2 gap-3">
              <div className="col-span-2">
                <Label>Integração</Label>
                <Select value={form.connectionId} onValueChange={(v) => setForm({ ...form, connectionId: v })}>
                  <SelectTrigger><SelectValue placeholder="Selecione uma integração…" /></SelectTrigger>
                  <SelectContent>
                    {connections.map((c) => <SelectItem key={c.id} value={c.id}>{c.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>Início</Label>
                <Input
                  type="datetime-local"
                  value={form.startsAt}
                  onChange={(e) => setForm({ ...form, startsAt: e.target.value })}
                />
              </div>
              <div>
                <Label>Fim</Label>
                <Input
                  type="datetime-local"
                  value={form.endsAt}
                  onChange={(e) => setForm({ ...form, endsAt: e.target.value })}
                />
              </div>
              <div className="col-span-2">
                <Label>Motivo (opcional)</Label>
                <Textarea
                  placeholder="Ex.: manutenção anunciada pelo provedor"
                  value={form.reason}
                  onChange={(e) => setForm({ ...form, reason: e.target.value })}
                />
              </div>
              <div className="col-span-2 flex items-center justify-between rounded-md border p-2">
                <span className="text-sm">Suprimir alertas</span>
                <Switch checked={form.suppressAlerts} onCheckedChange={(v) => setForm({ ...form, suppressAlerts: v })} />
              </div>
              <div className="col-span-2 flex items-center justify-between rounded-md border p-2">
                <span className="text-sm">Suprimir retentativas automáticas</span>
                <Switch checked={form.suppressRetries} onCheckedChange={(v) => setForm({ ...form, suppressRetries: v })} />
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
    </div>
  );
}
