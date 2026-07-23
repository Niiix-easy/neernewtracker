/**
 * /admin/planos-promocionais — janelas comemorativas do plano gratuito.
 *
 * Admin agenda intervalos (início/fim + motivo) durante os quais um plano
 * gratuito reaparece em /planos. Fora da janela, apenas planos pagos são
 * listados. Todas as mutações passam por `admin_sensitive_audit`.
 */
import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { CalendarIcon, Loader2, Plus, Trash2 } from "lucide-react";
import { format } from "date-fns";
import { PageHeader } from "@/components/page-parts";
import { useRequireRole } from "@/lib/require-role";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  listAllWindows, upsertWindow, deleteWindow,
} from "@/lib/promotional-windows.functions";
import { listAllPlans } from "@/lib/subscription-plans.functions";

export const Route = createFileRoute("/_authenticated/admin/planos-promocionais")({
  head: () => ({
    meta: [
      { title: "Planos promocionais — Admin — NerTracker" },
      { name: "description", content: "Ative o plano gratuito em datas comemorativas com janelas de tempo." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: Page,
});

type WindowRow = Awaited<ReturnType<typeof listAllWindows>>[number];

function Page() {
  const { allowed, loading: checking } = useRequireRole("admin");
  const [rows, setRows] = useState<WindowRow[]>([]);
  const [plans, setPlans] = useState<{ slug: string; name: string; price_cents: number }[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<WindowRow | null>(null);
  const [planSlug, setPlanSlug] = useState("");
  const [startsAt, setStartsAt] = useState<Date | undefined>();
  const [endsAt, setEndsAt] = useState<Date | undefined>();
  const [reason, setReason] = useState("");
  const [active, setActive] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [ws, ps] = await Promise.all([listAllWindows(), listAllPlans()]);
      setRows(ws);
      setPlans(ps.map((p: any) => ({ slug: p.slug, name: p.name, price_cents: p.price_cents })));
    } catch (e) {
      toast.error("Falha ao carregar", { description: (e as Error).message });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { if (allowed) void load(); }, [allowed, load]);

  const resetForm = () => {
    setEditing(null);
    setPlanSlug("");
    setStartsAt(undefined);
    setEndsAt(undefined);
    setReason("");
    setActive(true);
  };

  const openNew = () => { resetForm(); setOpen(true); };
  const openEdit = (r: WindowRow) => {
    setEditing(r);
    setPlanSlug(r.plan_slug);
    setStartsAt(new Date(r.starts_at));
    setEndsAt(new Date(r.ends_at));
    setReason(r.reason);
    setActive(r.active);
    setOpen(true);
  };

  const save = async () => {
    if (!planSlug || !startsAt || !endsAt || !reason.trim()) {
      toast.error("Preencha todos os campos");
      return;
    }
    if (endsAt <= startsAt) {
      toast.error("Fim deve ser posterior ao início");
      return;
    }
    setBusy("save");
    try {
      await upsertWindow({
        data: {
          id: editing?.id,
          plan_slug: planSlug,
          starts_at: startsAt.toISOString(),
          ends_at: endsAt.toISOString(),
          reason: reason.trim(),
          active,
        },
      });
      toast.success(editing ? "Janela atualizada" : "Janela criada");
      setOpen(false);
      resetForm();
      await load();
    } catch (e) {
      toast.error("Erro", { description: (e as Error).message });
    } finally {
      setBusy(null);
    }
  };

  const remove = async (r: WindowRow) => {
    if (!confirm(`Excluir janela ${r.reason}?`)) return;
    setBusy(r.id);
    try {
      await deleteWindow({ data: { id: r.id } });
      toast.success("Janela excluída");
      await load();
    } catch (e) {
      toast.error("Erro", { description: (e as Error).message });
    } finally {
      setBusy(null);
    }
  };

  const statusBadge = (s: string) => {
    const map: Record<string, { label: string; variant: "default" | "secondary" | "destructive" | "outline" }> = {
      active: { label: "Ativa", variant: "default" },
      scheduled: { label: "Agendada", variant: "secondary" },
      expired: { label: "Expirada", variant: "outline" },
      disabled: { label: "Desativada", variant: "destructive" },
    };
    const m = map[s] ?? { label: s, variant: "outline" as const };
    return <Badge variant={m.variant}>{m.label}</Badge>;
  };

  if (checking || !allowed) return null;

  return (
    <div>
      <PageHeader
        title="Planos promocionais"
        description="Ative o plano gratuito em datas comemorativas. Fora das janelas, apenas planos pagos aparecem em /planos."
        actions={
          <Button onClick={openNew}>
            <Plus className="mr-2 h-4 w-4" /> Nova janela
          </Button>
        }
      />

      <Card>
        <CardHeader><CardTitle className="text-base">Janelas cadastradas</CardTitle></CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Plano</TableHead>
                <TableHead>Motivo</TableHead>
                <TableHead>Início</TableHead>
                <TableHead>Fim</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Ações</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow><TableCell colSpan={6} className="py-8 text-center"><Loader2 className="mx-auto h-4 w-4 animate-spin" /></TableCell></TableRow>
              ) : rows.length === 0 ? (
                <TableRow><TableCell colSpan={6} className="py-8 text-center text-muted-foreground">Nenhuma janela — clique em "Nova janela" para agendar uma campanha.</TableCell></TableRow>
              ) : rows.map((r) => (
                <TableRow key={r.id} className="cursor-pointer" onClick={() => openEdit(r)}>
                  <TableCell className="font-mono text-xs">{r.plan_slug}</TableCell>
                  <TableCell>{r.reason}</TableCell>
                  <TableCell className="text-xs">{new Date(r.starts_at).toLocaleString("pt-BR")}</TableCell>
                  <TableCell className="text-xs">{new Date(r.ends_at).toLocaleString("pt-BR")}</TableCell>
                  <TableCell>{statusBadge((r as any).derived_status)}</TableCell>
                  <TableCell className="text-right">
                    <Button
                      size="sm" variant="ghost"
                      disabled={busy === r.id}
                      onClick={(e) => { e.stopPropagation(); void remove(r); }}
                    >
                      <Trash2 className="h-4 w-4 text-destructive" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) resetForm(); }}>
        <DialogContent>
          <DialogHeader><DialogTitle>{editing ? "Editar janela" : "Nova janela promocional"}</DialogTitle></DialogHeader>
          <div className="space-y-4">
            <div>
              <Label>Slug do plano</Label>
              <select
                className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm"
                value={planSlug}
                onChange={(e) => setPlanSlug(e.target.value)}
              >
                <option value="">Selecione</option>
                {plans.map((p) => (
                  <option key={p.slug} value={p.slug}>
                    {p.name} ({p.slug}){p.price_cents === 0 ? " · gratuito" : ""}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-xs text-muted-foreground">
                Dica: crie um plano com preço 0 e slug ex. "free-natal" para reutilizar em várias campanhas.
              </p>
            </div>
            <div className="grid gap-3 md:grid-cols-2">
              <div>
                <Label>Início</Label>
                <Popover>
                  <PopoverTrigger asChild>
                    <Button variant="outline" className={cn("mt-1 w-full justify-start", !startsAt && "text-muted-foreground")}>
                      <CalendarIcon className="mr-2 h-4 w-4" />
                      {startsAt ? format(startsAt, "dd/MM/yyyy HH:mm") : "Escolher"}
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-auto p-0" align="start">
                    <Calendar mode="single" selected={startsAt} onSelect={setStartsAt} className="pointer-events-auto p-3" />
                  </PopoverContent>
                </Popover>
              </div>
              <div>
                <Label>Fim</Label>
                <Popover>
                  <PopoverTrigger asChild>
                    <Button variant="outline" className={cn("mt-1 w-full justify-start", !endsAt && "text-muted-foreground")}>
                      <CalendarIcon className="mr-2 h-4 w-4" />
                      {endsAt ? format(endsAt, "dd/MM/yyyy HH:mm") : "Escolher"}
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-auto p-0" align="start">
                    <Calendar mode="single" selected={endsAt} onSelect={setEndsAt} className="pointer-events-auto p-3" />
                  </PopoverContent>
                </Popover>
              </div>
            </div>
            <div>
              <Label>Motivo / campanha</Label>
              <Input
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Ex: Black Friday 2026, Natal, Dia do Cliente"
              />
            </div>
            <div className="flex items-center gap-2">
              <Switch checked={active} onCheckedChange={setActive} id="active" />
              <Label htmlFor="active" className="cursor-pointer">Ativa</Label>
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)}>Cancelar</Button>
            <Button onClick={save} disabled={busy === "save"}>
              {busy === "save" && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Salvar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
