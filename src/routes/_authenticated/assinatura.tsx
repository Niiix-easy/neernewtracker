import { createFileRoute, useSearch } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Check, Download, ExternalLink, Loader2 } from "lucide-react";
import { listPublicPlans } from "@/lib/subscription-plans.functions";
import {
  createPortalSession,
  getMySubscription,
  getMySubscriptionEvents,
} from "@/lib/payments.functions";
import { getStripeEnvironment } from "@/lib/stripe";
import { toast } from "sonner";
import { toCsv, type CsvColumn } from "@/lib/csv";
import { StripeEmbeddedCheckout } from "@/components/stripe-embedded-checkout";
import { PaymentTestModeBanner } from "@/components/payment-test-mode-banner";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

type Search = { checkout?: string };

export const Route = createFileRoute("/_authenticated/assinatura")({
  head: () => ({ meta: [{ title: "Minha assinatura — NerTracker" }] }),
  validateSearch: (s: Record<string, unknown>): Search => ({
    checkout: typeof s.checkout === "string" ? s.checkout : undefined,
  }),
  component: AssinaturaPage,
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
  stripe_price_id?: string | null;
};

type Sub = {
  plan_slug: string | null;
  status: string;
  current_period_end: string | null;
  cancel_at_period_end: boolean;
  stripe_price_id: string | null;
} | null;

type Ev = {
  id: string;
  event_type: string;
  status: string | null;
  plan_slug: string | null;
  amount_cents: number | null;
  currency: string | null;
  reason: string | null;
  created_at: string;
};

function AssinaturaPage() {
  const search = useSearch({ from: "/_authenticated/assinatura" });
  const listFn = useServerFn(listPublicPlans);
  const subFn = useServerFn(getMySubscription);
  const eventsFn = useServerFn(getMySubscriptionEvents);
  const portalFn = useServerFn(createPortalSession);

  const [plans, setPlans] = useState<Plan[]>([]);
  const [sub, setSub] = useState<Sub>(null);
  const [events, setEvents] = useState<Ev[]>([]);
  const [loading, setLoading] = useState(true);
  const [checkoutPriceId, setCheckoutPriceId] = useState<string | null>(null);
  const [filterType, setFilterType] = useState<string>("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

  const reload = async () => {
    try {
      const [p, s, e] = await Promise.all([
        listFn() as Promise<Plan[]>,
        subFn() as Promise<Sub>,
        eventsFn({ data: {} }) as Promise<Ev[]>,
      ]);
      setPlans(p);
      setSub(s);
      setEvents(e);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (search.checkout === "success") {
      toast.success("Pagamento concluído! Sua assinatura está sendo processada.");
      setCheckoutPriceId(null);
      // Refresh after a moment to catch webhook processing
      const t = setTimeout(() => void reload(), 2500);
      return () => clearTimeout(t);
    }
  }, [search.checkout]);

  const fmt = (cents: number, cur: string) =>
    cents === 0
      ? "Grátis"
      : new Intl.NumberFormat("pt-BR", { style: "currency", currency: cur }).format(cents / 100);

  const currentPlanName = useMemo(() => {
    if (!sub?.plan_slug) return "Free";
    return plans.find((p) => p.slug === sub.plan_slug)?.name ?? sub.plan_slug;
  }, [sub, plans]);

  const filteredEvents = useMemo(() => {
    return events.filter((e) => {
      if (filterType !== "all" && e.event_type !== filterType) return false;
      if (from && e.created_at < from) return false;
      if (to && e.created_at > to) return false;
      return true;
    });
  }, [events, filterType, from, to]);

  const eventColumns: CsvColumn<Ev>[] = [
    { key: "date", header: "Data", value: (r) => r.created_at },
    { key: "type", header: "Tipo", value: (r) => r.event_type },
    { key: "status", header: "Status", value: (r) => r.status ?? "" },
    { key: "plan", header: "Plano", value: (r) => r.plan_slug ?? "" },
    {
      key: "amount",
      header: "Valor",
      value: (r) => (r.amount_cents != null ? (r.amount_cents / 100).toFixed(2) : ""),
    },
    { key: "currency", header: "Moeda", value: (r) => r.currency ?? "" },
    { key: "reason", header: "Motivo", value: (r) => r.reason ?? "" },
  ];

  const exportCsv = () => {
    const csv = toCsv(filteredEvents, eventColumns);
    downloadBlob(new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" }), "minha-assinatura.csv");
  };
  const exportJson = () => {
    downloadBlob(
      new Blob([JSON.stringify(filteredEvents, null, 2)], { type: "application/json" }),
      "minha-assinatura.json",
    );
  };

  const openPortal = async () => {
    try {
      const r = await portalFn({
        data: { environment: getStripeEnvironment(), returnUrl: window.location.href },
      });
      if ("error" in r) throw new Error(r.error);
      window.open(r.url, "_blank", "noopener,noreferrer");
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const eventTypes = useMemo(() => {
    const set = new Set(events.map((e) => e.event_type));
    return Array.from(set);
  }, [events]);

  return (
    <div>
      <PaymentTestModeBanner />
      <PageHeader
        title="Minha assinatura"
        description="Gerencie seu plano, veja pagamentos e histórico de eventos."
      />

      <Card className="mb-6">
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle>Plano atual</CardTitle>
          <Badge variant={sub?.status === "active" ? "default" : "secondary"}>
            {sub?.status ?? "inactive"}
          </Badge>
        </CardHeader>
        <CardContent className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div>
            <div className="text-2xl font-semibold">{currentPlanName}</div>
            <div className="text-sm text-muted-foreground">
              {sub?.current_period_end
                ? `Próxima cobrança: ${new Date(sub.current_period_end).toLocaleDateString("pt-BR")}`
                : "Sem cobrança agendada"}
              {sub?.cancel_at_period_end ? " · cancela ao fim do período" : ""}
            </div>
          </div>
          {sub?.stripe_price_id && (
            <Button variant="outline" onClick={openPortal}>
              <ExternalLink className="mr-2 h-4 w-4" />
              Gerenciar assinatura
            </Button>
          )}
        </CardContent>
      </Card>

      {loading ? (
        <div className="text-sm text-muted-foreground">Carregando…</div>
      ) : (
        <div className="mb-8 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {plans.map((p) => (
            <Card key={p.id} className={p.highlight ? "border-primary/60" : ""}>
              <CardContent className="p-6">
                <div className="flex items-center justify-between">
                  <div className="text-lg font-semibold">{p.name}</div>
                  {p.highlight && <Badge>Popular</Badge>}
                </div>
                <div className="mt-2 text-3xl font-bold">
                  {fmt(p.price_cents, p.currency)}
                  {p.price_cents > 0 && (
                    <span className="text-sm text-muted-foreground">
                      /{p.interval === "year" ? "ano" : "mês"}
                    </span>
                  )}
                </div>
                {p.description && (
                  <p className="mt-2 text-sm text-muted-foreground">{p.description}</p>
                )}
                <ul className="mt-4 space-y-2 text-sm">
                  {(Array.isArray(p.features) ? (p.features as string[]) : []).map((f, i) => (
                    <li key={i} className="flex items-center gap-2">
                      <Check className="h-4 w-4 text-primary" />
                      {f}
                    </li>
                  ))}
                </ul>
                <Button
                  className="mt-6 w-full"
                  variant={p.highlight ? "default" : "outline"}
                  disabled={!p.stripe_price_id || sub?.plan_slug === p.slug}
                  onClick={() => p.stripe_price_id && setCheckoutPriceId(p.stripe_price_id)}
                >
                  {!p.stripe_price_id
                    ? "Contate-nos"
                    : sub?.plan_slug === p.slug
                      ? "Plano atual"
                      : `Assinar ${p.name}`}
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Histórico de eventos</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="mb-4 flex flex-wrap items-end gap-3">
            <div className="w-52">
              <Label className="text-xs">Tipo</Label>
              <Select value={filterType} onValueChange={setFilterType}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todos</SelectItem>
                  {eventTypes.map((t) => (
                    <SelectItem key={t} value={t}>{t}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="text-xs">De</Label>
              <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
            </div>
            <div>
              <Label className="text-xs">Até</Label>
              <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
            </div>
            <Button variant="outline" onClick={exportCsv} disabled={!filteredEvents.length}>
              <Download className="mr-2 h-4 w-4" /> CSV
            </Button>
            <Button variant="outline" onClick={exportJson} disabled={!filteredEvents.length}>
              <Download className="mr-2 h-4 w-4" /> JSON
            </Button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-xs uppercase text-muted-foreground">
                  <th className="py-2">Data</th>
                  <th>Tipo</th>
                  <th>Status</th>
                  <th>Plano</th>
                  <th>Valor</th>
                  <th>Motivo</th>
                </tr>
              </thead>
              <tbody>
                {filteredEvents.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-6 text-center text-muted-foreground">
                      Nenhum evento
                    </td>
                  </tr>
                ) : (
                  filteredEvents.map((e) => (
                    <tr key={e.id} className="border-b">
                      <td className="py-2">{new Date(e.created_at).toLocaleString("pt-BR")}</td>
                      <td>{e.event_type}</td>
                      <td>{e.status ?? "—"}</td>
                      <td>{e.plan_slug ?? "—"}</td>
                      <td>
                        {e.amount_cents != null
                          ? new Intl.NumberFormat("pt-BR", {
                              style: "currency",
                              currency: (e.currency ?? "BRL").toUpperCase(),
                            }).format(e.amount_cents / 100)
                          : "—"}
                      </td>
                      <td className="max-w-xs truncate">{e.reason ?? "—"}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      <Dialog open={!!checkoutPriceId} onOpenChange={(o) => !o && setCheckoutPriceId(null)}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>Finalizar assinatura</DialogTitle>
          </DialogHeader>
          {checkoutPriceId && (
            <div className="max-h-[70vh] overflow-y-auto">
              <StripeEmbeddedCheckout priceId={checkoutPriceId} />
            </div>
          )}
        </DialogContent>
      </Dialog>

      {!import.meta.env.VITE_PAYMENTS_CLIENT_TOKEN && (
        <p className="mt-4 flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="h-3 w-3 animate-spin" /> Pagamentos aguardando configuração.
        </p>
      )}
    </div>
  );
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
