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
      { name: "description", content: "Escolha o plano ideal para suas campanhas e comece a rastrear seu ROAS real." },
      { property: "og:title", content: "Planos — NerTracker" },
      { property: "og:description", content: "Assine o NerTracker para acesso total a métricas de ROAS e IA." },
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
  features: string[];
  highlight: boolean;
  active: boolean;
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

  return (
    <div className="mx-auto max-w-6xl px-4 py-16">
      <header className="mb-10 text-center">
        <h1 className="text-4xl font-bold tracking-tight">Planos</h1>
        <p className="mt-3 text-muted-foreground">
          Escolha o plano que se adapta ao seu volume de vendas. O cadastro é gratuito, mas o uso exige assinatura ativa.
        </p>
      </header>

      {isLoading ? (
        <div className="flex justify-center py-20">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      ) : plans.length === 0 ? (
        <p className="text-center text-muted-foreground">Nenhum plano disponível no momento.</p>
      ) : (
        <div className="grid gap-6 md:grid-cols-2 max-w-4xl mx-auto">
          {plans.map((p) => {
            return (
              <Card
                key={p.id}
                className={
                  p.highlight
                    ? "border-primary shadow-lg ring-2 ring-primary/40"
                    : ""
                }
              >
                <CardHeader>
                  <div className="flex items-center justify-between">
                    <CardTitle>{p.name}</CardTitle>
                    {p.highlight && (
                      <Badge>Mais recomendado</Badge>
                    )}
                  </div>
                  {p.description && (
                    <p className="text-sm text-muted-foreground">{p.description}</p>
                  )}
                </CardHeader>
                <CardContent className="space-y-4">
                  <div>
                    <span className="text-4xl font-bold">
                      {fmt(p.price_cents, p.currency)}
                    </span>
                    <span className="text-muted-foreground">
                      /{p.interval === "year" ? "ano" : "mês"}
                    </span>
                  </div>
                  <ul className="space-y-2 text-sm">
                    {p.features.map((f, i) => (
                      <li key={i} className="flex items-start gap-2">
                        <Check className="mt-0.5 h-4 w-4 flex-shrink-0 text-primary" />
                        <span>{f}</span>
                      </li>
                    ))}
                  </ul>
                  <Button asChild className="w-full" variant={p.highlight ? "default" : "outline"}>
                    <Link to="/auth" search={{ tab: "signup" }}>Assinar agora</Link>
                  </Button>
                  <Button asChild className="w-full" variant="secondary">
                    <Link to="/planos/pix" search={{ plan: p.slug }}>Pagar por PIX</Link>
                  </Button>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
