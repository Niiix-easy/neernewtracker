import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { toast } from "sonner";
import { Pencil, Plus, Trash2, Loader2 } from "lucide-react";
import { useRequireRole } from "@/lib/require-role";
import {
  listAllPlans,
  upsertPlan,
  togglePlanActive,
  deletePlan,
} from "@/lib/subscription-plans.functions";

export const Route = createFileRoute("/_authenticated/admin/planos")({
  head: () => ({ meta: [{ title: "Admin — Planos" }] }),
  component: AdminPlanosPage,
});

type Plan = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  price_cents: number;
  currency: string;
  interval: string;
  features: unknown;
  highlight: boolean;
  active: boolean;
  sort_order: number;
};

const empty = {
  id: undefined as string | undefined,
  slug: "",
  name: "",
  description: "",
  price_cents: 0,
  currency: "BRL",
  interval: "month" as "month" | "year",
  features: "" as string,
  highlight: false,
  active: true,
  sort_order: 0,
};

function AdminPlanosPage() {
  const { allowed, loading: gateLoading } = useRequireRole("admin");
  const router = useRouter();
  const listFn = useServerFn(listAllPlans);
  const upsertFn = useServerFn(upsertPlan);
  const toggleFn = useServerFn(togglePlanActive);
  const deleteFn = useServerFn(deletePlan);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(empty);

  const reload = async () => {
    setLoading(true);
    try {
      const data = (await listFn()) as Plan[];
      setPlans(data);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (allowed) void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allowed]);

  if (gateLoading || !allowed) return <div className="flex min-h-[40vh] items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;


  const openNew = () => {
    setForm(empty);
    setOpen(true);
  };

  const openEdit = (p: Plan) => {
    setForm({
      id: p.id,
      slug: p.slug,
      name: p.name,
      description: p.description ?? "",
      price_cents: p.price_cents,
      currency: p.currency,
      interval: (p.interval as "month" | "year") ?? "month",
      features: Array.isArray(p.features) ? (p.features as string[]).join("\n") : "",
      highlight: p.highlight,
      active: p.active,
      sort_order: p.sort_order,
    });
    setOpen(true);
  };

  const submit = async () => {
    try {
      await upsertFn({
        data: {
          id: form.id,
          slug: form.slug.trim(),
          name: form.name.trim(),
          description: form.description.trim() || null,
          price_cents: Math.round(Number(form.price_cents) || 0),
          currency: form.currency.toUpperCase(),
          interval: form.interval,
          features: form.features
            .split("\n")
            .map((l) => l.trim())
            .filter(Boolean),
          highlight: form.highlight,
          active: form.active,
          sort_order: Number(form.sort_order) || 0,
        },
      });
      toast.success("Plano salvo");
      setOpen(false);
      await reload();
      router.invalidate();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const toggle = async (p: Plan) => {
    try {
      await toggleFn({ data: { id: p.id, active: !p.active } });
      await reload();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const remove = async (p: Plan) => {
    if (!confirm(`Excluir plano ${p.name}?`)) return;
    try {
      await deleteFn({ data: { id: p.id } });
      toast.success("Plano excluído");
      await reload();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const fmt = (cents: number, cur: string) =>
    new Intl.NumberFormat("pt-BR", { style: "currency", currency: cur }).format(cents / 100);

  return (
    <div>
      <PageHeader
        title="Planos & Mensalidades"
        description="Ative, edite e crie os planos exibidos aos usuários."
      />

      <div className="mb-4 flex justify-end">
        <Button onClick={openNew}>
          <Plus className="mr-2 h-4 w-4" /> Novo plano
        </Button>
      </div>

      {loading ? (
        <div className="text-sm text-muted-foreground">Carregando…</div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {plans.map((p) => (
            <Card key={p.id} className={p.highlight ? "border-primary/60" : ""}>
              <CardHeader className="flex flex-row items-start justify-between gap-2">
                <div>
                  <CardTitle className="flex items-center gap-2">
                    {p.name}
                    {p.highlight && <Badge>Destaque</Badge>}
                  </CardTitle>
                  <div className="mt-1 text-xs text-muted-foreground">{p.slug}</div>
                </div>
                <Badge variant={p.active ? "default" : "secondary"}>
                  {p.active ? "Ativo" : "Inativo"}
                </Badge>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="text-2xl font-bold">
                  {fmt(p.price_cents, p.currency)}
                  <span className="text-sm font-normal text-muted-foreground">
                    /{p.interval === "year" ? "ano" : "mês"}
                  </span>
                </div>
                {p.description && (
                  <p className="text-sm text-muted-foreground">{p.description}</p>
                )}
                <ul className="space-y-1 text-sm">
                  {(Array.isArray(p.features) ? (p.features as string[]) : []).map((f, i) => (
                    <li key={i}>• {f}</li>
                  ))}
                </ul>
                <div className="flex items-center justify-between border-t pt-3">
                  <div className="flex items-center gap-2">
                    <Switch checked={p.active} onCheckedChange={() => toggle(p)} />
                    <span className="text-sm">Ativo</span>
                  </div>
                  <div className="flex gap-2">
                    <Button size="sm" variant="outline" onClick={() => openEdit(p)}>
                      <Pencil className="h-4 w-4" />
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => remove(p)}>
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{form.id ? "Editar plano" : "Novo plano"}</DialogTitle>
          </DialogHeader>
          <div className="grid gap-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Slug</Label>
                <Input
                  value={form.slug}
                  onChange={(e) => setForm({ ...form, slug: e.target.value })}
                  placeholder="pro"
                />
              </div>
              <div>
                <Label>Nome</Label>
                <Input
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="Pro"
                />
              </div>
            </div>
            <div>
              <Label>Descrição</Label>
              <Input
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
              />
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <Label>Preço (centavos)</Label>
                <Input
                  type="number"
                  value={form.price_cents}
                  onChange={(e) =>
                    setForm({ ...form, price_cents: Number(e.target.value) })
                  }
                />
              </div>
              <div>
                <Label>Moeda</Label>
                <Input
                  value={form.currency}
                  onChange={(e) => setForm({ ...form, currency: e.target.value })}
                  maxLength={3}
                />
              </div>
              <div>
                <Label>Intervalo</Label>
                <select
                  className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                  value={form.interval}
                  onChange={(e) =>
                    setForm({ ...form, interval: e.target.value as "month" | "year" })
                  }
                >
                  <option value="month">Mensal</option>
                  <option value="year">Anual</option>
                </select>
              </div>
            </div>
            <div>
              <Label>Features (uma por linha)</Label>
              <Textarea
                rows={5}
                value={form.features}
                onChange={(e) => setForm({ ...form, features: e.target.value })}
              />
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <Label>Ordem</Label>
                <Input
                  type="number"
                  value={form.sort_order}
                  onChange={(e) => setForm({ ...form, sort_order: Number(e.target.value) })}
                />
              </div>
              <div className="flex items-end gap-2">
                <Switch
                  checked={form.highlight}
                  onCheckedChange={(v) => setForm({ ...form, highlight: v })}
                />
                <span className="text-sm">Destaque</span>
              </div>
              <div className="flex items-end gap-2">
                <Switch
                  checked={form.active}
                  onCheckedChange={(v) => setForm({ ...form, active: v })}
                />
                <span className="text-sm">Ativo</span>
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              Cancelar
            </Button>
            <Button onClick={submit}>Salvar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
