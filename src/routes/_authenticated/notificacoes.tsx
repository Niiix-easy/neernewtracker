import { createFileRoute } from "@tanstack/react-router";
import { PageHeader, MockNotice } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";

export const Route = createFileRoute("/_authenticated/notificacoes")({
  head: () => ({ meta: [{ title: "Notificações — NeerTracker" }] }),
  component: NotificacoesPage,
});

const eventos = [
  { key: "salePending", label: "Venda pendente", desc: "Notificar quando uma venda for criada mas ainda não paga." },
  { key: "saleApproved", label: "Venda aprovada", desc: "Notificar quando o pagamento é confirmado." },
];

const resumos = [
  { key: "d8", label: "Resumo diário 08h" },
  { key: "d12", label: "Resumo diário 12h" },
  { key: "d18", label: "Resumo diário 18h" },
  { key: "d23", label: "Resumo diário 23h" },
];

function NotificacoesPage() {
  return (
    <div>
      <PageHeader title="Notificações" description="Escolha o que receber e em que horário." />
      <MockNotice />
      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Eventos de venda</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            {eventos.map((e) => (
              <div key={e.key} className="flex items-start justify-between gap-4">
                <div>
                  <Label>{e.label}</Label>
                  <p className="text-xs text-muted-foreground">{e.desc}</p>
                </div>
                <Switch defaultChecked={e.key === "saleApproved"} />
              </div>
            ))}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Resumos diários</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            {resumos.map((r) => (
              <div key={r.key} className="flex items-center justify-between">
                <Label>{r.label}</Label>
                <Switch />
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
