import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Check, Gift, Loader2 } from "lucide-react";
import { listPublicPlans } from "@/lib/subscription-plans.functions";

export const Route = createFileRoute("/planos")({
  head: () => ({
    meta: [
      { title: "Planos — NerTracker" },
      { name: "description", content: "Compare os planos pagos e aproveite ofertas de datas comemorativas." },
      { property: "og:title", content: "Planos — NerTracker" },
      { property: "og:description", content: "Planos pagos com upgrades sazonais em datas comemorativas." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: PublicPlansPage,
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
  __promo_window?: {
    id: string;
    plan_slug: string;
    starts_at: string;
    ends_at: string;
    public_label: string | null;
  } | null;
};

function CountdownBadge({ endsAt }: { endsAt: string }) {
  const end = new Date(endsAt).getTime();
  const now = Date.now();
  const ms = Math.max(0, end - now);
  const days = Math.floor(ms / 86_400_000);
  const hours = Math.floor((ms % 86_400_000) / 3_600_000);
  return (
    <Badge variant="secondary" className="gap-1">
      <Gift className="h-3 w-3" />
      {days > 0 ? `${days}d ${hours}h` : `${hours}h`} restantes
    </Badge>
  );
}

function PublicPlansPage() {
  const listFn = useServerFn(listPublicPlans);
  const { data, isLoading } = useQuery({
    queryKey: ["public-plans"],
    queryFn: () => listFn() as Promise<Plan[]>,
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
  });

  const fmt = (cents: number, cur: string) =>
    new Intl.NumberFormat("pt-BR", { style: "currency", currency: cur }).format(cents / 100);

  const plans = data ?? [];
  const hasPromo = plans.some((p) => p.__promo_window);

  return (
    <div className="mx-auto max-w-6xl px-4 py-16">
      <header className="mb-10 text-center">
        <h1 className="text-4xl font-bold tracking-tight">Planos</h1>
        <p className="mt-3 text-muted-foreground">
          Escolha o plano que se adapta ao seu volume de vendas.
        </p>
        {hasPromo && (
          <p className="mt-3 text-sm text-primary">
            🎉 Oferta especial ativa em data comemorativa — plano gratuito disponível por tempo limitado.
          </p>
        )}
      </header>

      {isLoading ? (
        <div className="flex justify-center py-20">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      ) : plans.length === 0 ? (
        <p className="text-center text-muted-foreground">Nenhum plano disponível no momento.</p>
      ) : (
        <div className="grid gap-6 md:grid-cols-3">
          {plans.map((p) => {
            const promo = p.__promo_window;
            return (
              <Card
                key={p.id}
                className={
                  promo
                    ? "border-primary shadow-lg ring-2 ring-primary/40"
                    : p.highlight
                      ? "border-primary shadow-lg"
                      : ""
                }
              >
                <CardHeader>
                  <div className="flex items-center justify-between">
                    <CardTitle>{p.name}</CardTitle>
                    {promo ? (
                      <Badge className="bg-primary">Grátis por tempo limitado</Badge>
                    ) : p.highlight ? (
                      <Badge>Mais popular</Badge>
                    ) : null}
                  </div>
                  {promo && (
                    <div className="flex flex-col gap-1 pt-2">
                      <p className="text-xs font-medium text-primary">
                        🎁 {promo.public_label ?? "Promoção ativa"}
                      </p>
                      <CountdownBadge endsAt={promo.ends_at} />
                    </div>
                  )}
                  {p.description && !promo && (
                    <p className="text-sm text-muted-foreground">{p.description}</p>
                  )}
                </CardHeader>
                <CardContent className="space-y-4">
                  <div>
                    <span className="text-4xl font-bold">
                      {promo ? "Grátis" : fmt(p.price_cents, p.currency)}
                    </span>
                    {!promo && (
                      <span className="text-muted-foreground">
                        /{p.interval === "year" ? "ano" : "mês"}
                      </span>
                    )}
                  </div>
                  <ul className="space-y-2 text-sm">
                    {(Array.isArray(p.features) ? (p.features as string[]) : []).map((f, i) => (
                      <li key={i} className="flex items-start gap-2">
                        <Check className="mt-0.5 h-4 w-4 flex-shrink-0 text-primary" />
                        <span>{f}</span>
                      </li>
                    ))}
                  </ul>
                  <Button asChild className="w-full" variant={promo || p.highlight ? "default" : "outline"}>
                    <Link to="/auth">{promo ? "Ativar agora" : "Começar"}</Link>
                  </Button>
                  {!promo && (
                    <Button asChild className="w-full" variant="secondary">
                      <Link to="/planos/pix" search={{ plan: p.slug }}>Pagar por PIX</Link>
                    </Button>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
