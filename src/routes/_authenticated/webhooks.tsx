import { createFileRoute } from "@tanstack/react-router";
import { PageHeader, MockNotice } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";

export const Route = createFileRoute("/_authenticated/webhooks")({
  head: () => ({ meta: [{ title: "Webhooks — NeerTracker" }] }),
  component: WebhooksPage,
});

const providers = [
  { id: "hotmart", label: "Hotmart", url: "/api/public/webhooks/hotmart/{apiKey}", configured: true },
  { id: "kiwify", label: "Kiwify", url: "/api/public/webhooks/kiwify/{apiKey}", configured: true },
  { id: "stripe", label: "Stripe", url: "/api/public/webhooks/stripe/{apiKey}", configured: false },
  { id: "mercadopago", label: "Mercado Pago", url: "/api/public/webhooks/mercadopago/{apiKey}", configured: false },
];

function WebhooksPage() {
  return (
    <div>
      <PageHeader title="Webhooks" description="Configure segredos de validação para cada provedor de pagamento." />
      <MockNotice />
      <div className="grid gap-4">
        {providers.map((p) => (
          <Card key={p.id}>
            <CardHeader className="flex flex-row items-center justify-between space-y-0">
              <CardTitle className="text-base">{p.label}</CardTitle>
              <Badge className={p.configured ? "bg-primary/15 text-primary" : "bg-muted text-muted-foreground"}>
                {p.configured ? "configurado" : "pendente"}
              </Badge>
            </CardHeader>
            <CardContent className="space-y-3">
              <div>
                <Label className="text-xs">URL do webhook (cole no painel do provedor)</Label>
                <div className="mt-1 rounded-md border border-border/60 bg-muted/40 px-3 py-2 font-mono text-xs">
                  {p.url}
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor={`${p.id}-secret`}>Segredo de assinatura</Label>
                <div className="flex gap-2">
                  <Input id={`${p.id}-secret`} type="password" placeholder="••••••••••••" />
                  <Button variant="outline">Salvar</Button>
                </div>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
