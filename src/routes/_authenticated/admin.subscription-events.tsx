/**
 * /admin/subscription-events — visualização admin de eventos de assinatura
 * (Stripe + retries de notificação). Filtros por usuário (email), tipo e período.
 * "Ver na assinatura do usuário" abre link direto para timeline (a página
 * /assinatura mostra o histórico do próprio usuário; aqui é filtrado pelo admin).
 */
import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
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
import { listAdminSubscriptionEvents } from "@/lib/payments.functions";

export const Route = createFileRoute("/_authenticated/admin/subscription-events")({
  head: () => ({
    meta: [
      { title: "Eventos de assinatura — Admin — NerTracker" },
      { name: "description", content: "Visualização admin de subscription_events." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: SubscriptionEventsAdminPage,
});

type Row = Awaited<ReturnType<typeof listAdminSubscriptionEvents>>["items"][number];

const EVENT_TYPES = [
  "all", "checkout.session.completed",
  "customer.subscription.created", "customer.subscription.updated", "customer.subscription.deleted",
  "invoice.payment_failed", "notification_retry",
];

function SubscriptionEventsAdminPage() {
  const { allowed, loading: checking } = useRequireRole("admin");
  const [email, setEmail] = useState("");
  const [eventType, setEventType] = useState<string>("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [rows, setRows] = useState<Row[]>([]);
  const [users, setUsers] = useState<Record<string, { email: string | null }>>({});
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await listAdminSubscriptionEvents({
        data: {
          email: email.trim() || undefined,
          eventType: eventType !== "all" ? eventType : undefined,
          from: from ? new Date(`${from}T00:00:00`).toISOString() : undefined,
          to: to ? new Date(`${to}T23:59:59`).toISOString() : undefined,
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
  }, [email, eventType, from, to]);

  useEffect(() => {
    if (allowed) void load();
  }, [allowed, load]);

  const grouped = useMemo(() => {
    const g: Record<string, number> = {};
    for (const r of rows) g[r.event_type] = (g[r.event_type] ?? 0) + 1;
    return g;
  }, [rows]);

  if (checking || !allowed) {
    return (
      <div className="flex items-center justify-center py-24">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Eventos de assinatura"
        description="Consulta admin de subscription_events por usuário, tipo e período."
      />

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Filtros</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid gap-3 md:grid-cols-5">
            <div className="space-y-1">
              <Label>Email do usuário</Label>
              <Input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="user@dominio.com" />
            </div>
            <div className="space-y-1">
              <Label>Tipo</Label>
              <Select value={eventType} onValueChange={setEventType}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {EVENT_TYPES.map((t) => (
                    <SelectItem key={t} value={t}>{t === "all" ? "Todos" : t}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label>De</Label>
              <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label>Até</Label>
              <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
            </div>
            <div className="flex items-end">
              <Button onClick={() => void load()} disabled={loading}>
                {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                Aplicar
              </Button>
            </div>
          </div>
          {Object.keys(grouped).length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2 text-xs">
              {Object.entries(grouped).map(([k, v]) => (
                <Badge key={k} variant="outline">{k}: {v}</Badge>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex-row items-center justify-between">
          <CardTitle className="text-base">Resultados ({rows.length})</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Quando</TableHead>
                <TableHead>Usuário</TableHead>
                <TableHead>Tipo</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Plano</TableHead>
                <TableHead>Motivo</TableHead>
                <TableHead className="w-[110px]">Timeline</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={7} className="py-8 text-center text-sm text-muted-foreground">
                    {loading ? "Carregando..." : "Nenhum evento encontrado com os filtros atuais."}
                  </TableCell>
                </TableRow>
              )}
              {rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="whitespace-nowrap text-xs">
                    {new Date(r.created_at).toLocaleString("pt-BR")}
                  </TableCell>
                  <TableCell className="text-xs">
                    <div className="font-mono">{(r.user_id && users[r.user_id]?.email) ?? (r.user_id ?? "").slice(0, 8)}</div>
                  </TableCell>
                  <TableCell><Badge variant="outline">{r.event_type}</Badge></TableCell>
                  <TableCell className="text-xs">{r.status ?? "—"}</TableCell>
                  <TableCell className="text-xs">{r.plan_slug ?? "—"}</TableCell>
                  <TableCell className="max-w-[420px] truncate text-xs" title={r.reason ?? ""}>
                    {r.reason ?? "—"}
                  </TableCell>
                  <TableCell className="text-xs">
                    {r.user_id ? (
                      <Link
                        to="/assinatura/timeline"
                        search={{ userId: r.user_id }}
                        className="text-primary underline-offset-2 hover:underline"
                      >
                        Ver timeline
                      </Link>
                    ) : (
                      "—"
                    )}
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
