import { createFileRoute } from "@tanstack/react-router";
import { toast } from "sonner";
import { PageHeader, MockNotice } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useNotifications } from "@/lib/notifications";

export const Route = createFileRoute("/_authenticated/notificacoes")({
  head: () => ({ meta: [{ title: "Notificações — NeerTracker" }] }),
  component: NotificacoesPage,
});

const eventos = [
  { key: "salePending", label: "Venda pendente", desc: "Notificar quando uma venda for criada mas ainda não paga." },
  { key: "saleApproved", label: "Venda aprovada", desc: "Notificar quando o pagamento é confirmado." },
  { key: "webhookError", label: "Falha em webhook", desc: "Notificar quando um webhook cair no dead letter." },
  { key: "roasDrop", label: "Queda de ROAS", desc: "Notificar quando o ROAS cair mais de 30% no dia." },
];

const resumos = [
  { key: "d8", label: "Resumo diário 08h" },
  { key: "d12", label: "Resumo diário 12h" },
  { key: "d18", label: "Resumo diário 18h" },
  { key: "d23", label: "Resumo diário 23h" },
];

function NotificacoesPage() {
  const { permission, supportsBrowserPush, requestBrowserPermission, notify } =
    useNotifications();

  async function handleEnableBrowser() {
    const result = await requestBrowserPermission();
    if (result === "granted") toast.success("Notificações do navegador ativadas.");
    else if (result === "denied") toast.error("Permissão negada pelo navegador.");
    else if (result === "unsupported") toast.error("Este navegador não suporta notificações.");
  }

  function sendDemo() {
    notify({
      level: "success",
      title: "Nova venda aprovada",
      body: "Pedido #4213 · R$ 297,00 · Meta Ads / meta-conversao",
      href: "/vendas",
    });
    toast.success("Notificação de teste enviada ao sino.");
  }

  const permBadge =
    permission === "granted"
      ? { label: "concedida", cls: "bg-primary/15 text-primary" }
      : permission === "denied"
        ? { label: "negada", cls: "bg-destructive/15 text-destructive" }
        : permission === "default"
          ? { label: "pendente", cls: "bg-yellow-500/15 text-yellow-500" }
          : { label: "indisponível", cls: "bg-muted text-muted-foreground" };

  return (
    <div>
      <PageHeader title="Notificações" description="Escolha o que receber e em que horário." />
      <MockNotice />

      <Card className="mb-6">
        <CardHeader>
          <CardTitle className="flex items-center justify-between text-base">
            <span>Notificações do navegador</span>
            <Badge className={permBadge.cls}>{permBadge.label}</Badge>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm text-muted-foreground">
          <p>
            Quando a aba estiver em segundo plano, o navegador exibe as
            notificações do sino em uma bolha nativa. Push em background exige
            servidor — será liberado assim que o Lovable Cloud for ativado.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              onClick={handleEnableBrowser}
              disabled={!supportsBrowserPush || permission === "granted"}
            >
              {permission === "granted" ? "Ativas" : "Ativar notificações do navegador"}
            </Button>
            <Button size="sm" variant="outline" onClick={sendDemo}>
              Enviar notificação de teste
            </Button>
          </div>
        </CardContent>
      </Card>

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
