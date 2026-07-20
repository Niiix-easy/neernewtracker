import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Check } from "lucide-react";
import { listPublicPlans } from "@/lib/subscription-plans.functions";
import { toast } from "sonner";

export const Route = createFileRoute("/_authenticated/assinatura")({
  head: () => ({ meta: [{ title: "Assinatura — NerTracker" }] }),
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
};

function AssinaturaPage() {
  const listFn = useServerFn(listPublicPlans);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      try {
        const data = (await listFn()) as Plan[];
        setPlans(data);
      } catch (e) {
        toast.error((e as Error).message);
      } finally {
        setLoading(false);
      }
    })();
  }, [listFn]);

  const fmt = (cents: number, cur: string) =>
    cents === 0
      ? "Grátis"
      : new Intl.NumberFormat("pt-BR", { style: "currency", currency: cur }).format(
          cents / 100,
        );

  return (
    <div>
      <PageHeader title="Assinatura" description="Escolha o plano ideal para você." />
      <Card className="mb-6">
        <CardHeader>
          <CardTitle>Plano atual</CardTitle>
        </CardHeader>
        <CardContent className="flex items-center justify-between">
          <div>
            <div className="text-2xl font-semibold">Free</div>
            <div className="text-sm text-muted-foreground">Assinatura gerenciada pelo admin</div>
          </div>
          <Badge variant="secondary">Ativo</Badge>
        </CardContent>
      </Card>

      {loading ? (
        <div className="text-sm text-muted-foreground">Carregando planos…</div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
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
                >
                  {p.price_cents === 0 ? "Começar grátis" : `Assinar ${p.name}`}
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
