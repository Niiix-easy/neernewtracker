import { createFileRoute } from "@tanstack/react-router";
import { PageHeader, MockNotice } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Check } from "lucide-react";

export const Route = createFileRoute("/_authenticated/assinatura")({
  head: () => ({ meta: [{ title: "Assinatura — NeerTracker" }] }),
  component: AssinaturaPage,
});

function AssinaturaPage() {
  return (
    <div>
      <PageHeader title="Assinatura" description="Gerencie seu plano do NeerTracker." />
      <MockNotice />
      <Card className="mb-6">
        <CardHeader><CardTitle>Plano atual</CardTitle></CardHeader>
        <CardContent className="flex items-center justify-between">
          <div>
            <div className="text-2xl font-semibold">Free</div>
            <div className="text-sm text-muted-foreground">Renova em —</div>
          </div>
          <Badge variant="secondary">Ativo</Badge>
        </CardContent>
      </Card>
      <div className="grid gap-4 md:grid-cols-2">
        {[
          { name: "Free", price: "R$ 0", features: ["1 projeto", "10k eventos/mês", "1 provedor IA"] },
          { name: "Pro", price: "R$ 97", features: ["Projetos ilimitados", "Eventos ilimitados", "10 provedores IA"], highlight: true },
        ].map((p) => (
          <Card key={p.name} className={p.highlight ? "border-primary/60" : ""}>
            <CardContent className="p-6">
              <div className="text-lg font-semibold">{p.name}</div>
              <div className="mt-2 text-3xl font-bold">{p.price}<span className="text-sm text-muted-foreground">/mês</span></div>
              <ul className="mt-4 space-y-2 text-sm">
                {p.features.map((f) => (
                  <li key={f} className="flex items-center gap-2"><Check className="h-4 w-4 text-primary" />{f}</li>
                ))}
              </ul>
              <Button className="mt-6 w-full" variant={p.highlight ? "default" : "outline"}>
                {p.highlight ? "Assinar Pro" : "Plano atual"}
              </Button>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
