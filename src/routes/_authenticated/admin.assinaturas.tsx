/**
 * /admin/assinaturas — gestão de assinaturas de usuários.
 *
 * Permite ao admin:
 *  - Listar user_subscriptions com filtro por email/status
 *  - Agendar cancelamento ao final do período
 *  - Reativar (desfazer cancelamento agendado)
 *  - Cancelar imediatamente
 *  - Trocar de plano (via stripe_price_id)
 *
 * Todas as ações usam `adminUpdateUserSubscription` e são auditadas em
 * admin_sensitive_audit (visível em /admin/audit-sensitive).
 */
import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { PageHeader } from "@/components/page-parts";
import { useRequireRole } from "@/lib/require-role";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  adminListUserSubscriptions,
  adminUpdateUserSubscription,
} from "@/lib/payments.functions";
import { listPublicPlans } from "@/lib/subscription-plans.functions";
import { getStripeEnvironment } from "@/lib/stripe";

export const Route = createFileRoute("/_authenticated/admin/assinaturas")({
  head: () => ({
    meta: [
      { title: "Assinaturas — Admin — NerTracker" },
      { name: "description", content: "Gerenciar assinaturas de usuários." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: Page,
});

type Row = Awaited<ReturnType<typeof adminListUserSubscriptions>>["items"][number];

function Page() {
  const { allowed, loading: checking } = useRequireRole("admin");
  const [email, setEmail] = useState("");
  const [status, setStatus] = useState<string>("all");
  const [rows, setRows] = useState<Row[]>([]);
  const [users, setUsers] = useState<Record<string, { email: string | null }>>({});
  const [loading, setLoading] = useState(false);
  const [plans, setPlans] = useState<{ slug: string; name: string; stripe_price_id: string | null }[]>([]);
  const [editRow, setEditRow] = useState<Row | null>(null);
  const [newPriceId, setNewPriceId] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await adminListUserSubscriptions({
        data: {
          email: email.trim() || undefined,
          status: status !== "all" ? status : undefined,
          limit: 200,
        },
      });
      setRows(r.items);
      setUsers(r.users);
    } catch (e) {
      toast.error("Falha ao carregar", { description: (e as Error).message });
    } finally {
      setLoading(false);
    }
  }, [email, status]);

  useEffect(() => {
    if (allowed) void load();
  }, [allowed, load]);

  useEffect(() => {
    if (!allowed) return;
    void listPublicPlans()
      .then((ps) =>
        setPlans(ps.map((p) => ({ slug: p.slug, name: p.name, stripe_price_id: p.stripe_price_id ?? null }))),
      )
      .catch(() => setPlans([]));
  }, [allowed]);

  const runAction = async (
    row: Row,
    action: "cancel_at_period_end" | "reactivate" | "cancel_now" | "change_plan",
    priceId?: string,
  ) => {
    const label = row.user_id ?? "?";
    setBusy(`${row.id}:${action}`);
    try {
      await adminUpdateUserSubscription({
        data: {
          userId: row.user_id!,
          action,
          newPriceId: priceId,
          environment: (row.environment as "sandbox" | "live") ?? getStripeEnvironment(),
        },
      });
      toast.success("Ação aplicada", { description: `${action} · usuário ${label.slice(0, 8)}` });
      setEditRow(null);
      setNewPriceId("");
      await load();
    } catch (e) {
      toast.error("Falha", { description: (e as Error).message });
    } finally {
      setBusy(null);
    }
  };

  if (checking || !allowed) return null;

  return (
    <div>
      <PageHeader
        title="Assinaturas — Admin"
        description="Gerencie planos, cancelamentos e trocas de qualquer usuário. Ações são auditadas em /admin/audit-sensitive."
        actions={
          <Link to="/admin/audit-sensitive" className="text-xs text-primary underline">
            Ver auditoria
          </Link>
        }
      />

      <Card className="mb-4">
        <CardHeader>
          <CardTitle className="text-base">Filtros</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3 md:grid-cols-4">
          <div>
            <Label className="text-xs">Email do usuário</Label>
            <Input
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="usuario@exemplo.com"
            />
          </div>
          <div>
            <Label className="text-xs">Status</Label>
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos</SelectItem>
                <SelectItem value="active">Ativa</SelectItem>
                <SelectItem value="trialing">Trial</SelectItem>
                <SelectItem value="past_due">Em atraso</SelectItem>
                <SelectItem value="canceled">Cancelada</SelectItem>
                <SelectItem value="incomplete">Incompleta</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-end">
            <Button onClick={load} disabled={loading}>
              {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Buscar
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Usuário</TableHead>
                <TableHead>Plano</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Próx. período</TableHead>
                <TableHead>Cancela ao fim?</TableHead>
                <TableHead>Ambiente</TableHead>
                <TableHead className="text-right">Ações</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} className="py-8 text-center text-muted-foreground">
                    Nenhuma assinatura
                  </TableCell>
                </TableRow>
              ) : (
                rows.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="max-w-[220px] truncate">
                      {(r.user_id && users[r.user_id]?.email) || r.user_id?.slice(0, 8) || "—"}
                    </TableCell>
                    <TableCell>{r.plan_slug ?? "—"}</TableCell>
                    <TableCell>
                      <Badge variant={r.status === "active" ? "default" : "secondary"}>
                        {r.status}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs">
                      {r.current_period_end
                        ? new Date(r.current_period_end).toLocaleDateString("pt-BR")
                        : "—"}
                    </TableCell>
                    <TableCell>{r.cancel_at_period_end ? "Sim" : "Não"}</TableCell>
                    <TableCell>{r.environment ?? "—"}</TableCell>
                    <TableCell className="text-right">
                      <div className="flex flex-wrap justify-end gap-1">
                        {!r.cancel_at_period_end && r.status !== "canceled" && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={!!busy}
                            onClick={() => void runAction(r, "cancel_at_period_end")}
                          >
                            Cancelar ao fim
                          </Button>
                        )}
                        {r.cancel_at_period_end && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={!!busy}
                            onClick={() => void runAction(r, "reactivate")}
                          >
                            Reativar
                          </Button>
                        )}
                        {r.status !== "canceled" && (
                          <Button
                            size="sm"
                            variant="destructive"
                            disabled={!!busy}
                            onClick={() => {
                              if (confirm(`Cancelar imediatamente a assinatura de ${users[r.user_id!]?.email ?? r.user_id}?`))
                                void runAction(r, "cancel_now");
                            }}
                          >
                            Cancelar agora
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={!!busy}
                          onClick={() => {
                            setEditRow(r);
                            setNewPriceId(r.stripe_price_id ?? "");
                          }}
                        >
                          Trocar plano
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog open={!!editRow} onOpenChange={(o) => !o && setEditRow(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Trocar plano</DialogTitle>
            <DialogDescription>
              A troca aplica prorata no Stripe (create_prorations) e atualiza o registro.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <Label className="text-xs">Selecionar plano</Label>
              <Select
                value={newPriceId}
                onValueChange={setNewPriceId}
              >
                <SelectTrigger><SelectValue placeholder="Escolha um plano" /></SelectTrigger>
                <SelectContent>
                  {plans
                    .filter((p) => p.stripe_price_id)
                    .map((p) => (
                      <SelectItem key={p.stripe_price_id!} value={p.stripe_price_id!}>
                        {p.name} ({p.slug})
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="text-xs">Ou informe um Stripe Price ID</Label>
              <Input
                value={newPriceId}
                onChange={(e) => setNewPriceId(e.target.value)}
                placeholder="price_..."
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setEditRow(null)}>Cancelar</Button>
            <Button
              disabled={!newPriceId || !!busy}
              onClick={() => editRow && void runAction(editRow, "change_plan", newPriceId)}
            >
              {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Aplicar troca
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
