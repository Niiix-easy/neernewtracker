import { createFileRoute } from "@tanstack/react-router";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { KeyRound, ShieldCheck, Webhook, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/_authenticated/admin/stripe-setup")({
  head: () => ({
    meta: [
      { title: "Configurar Stripe LIVE — NerTracker" },
      { name: "description", content: "Passo a passo para colocar a chave Stripe em produção com segurança." },
    ],
  }),
  component: StripeSetupPage,
});

function StripeSetupPage() {
  return (
    <div className="container max-w-3xl py-8 space-y-6">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <KeyRound className="h-6 w-6 text-primary" /> Configurar Stripe LIVE
        </h1>
        <p className="text-muted-foreground mt-1">
          Onde colocar <code>STRIPE_LIVE_API_KEY</code> e <code>PAYMENTS_LIVE_WEBHOOK_SECRET</code> para
          liberar o gate de <b>production</b>.
        </p>
      </div>

      <Alert>
        <ShieldCheck className="h-4 w-4" />
        <AlertTitle>Nunca cole as chaves em código, chat ou logs</AlertTitle>
        <AlertDescription>
          As chaves são armazenadas com segurança no Lovable (runtime) e no GitHub (workflow).
          O gate de produção falha automaticamente com instruções detalhadas se qualquer uma faltar.
        </AlertDescription>
      </Alert>

      <Card>
        <CardHeader>
          <CardTitle>1. Runtime da aplicação (Lovable)</CardTitle>
          <CardDescription>
            Usado pelo backend em tempo real — server functions, webhook e monitor de duplicatas.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <ol className="list-decimal ml-5 space-y-1">
            <li>Abra <b>Project Settings → Secrets</b> no Lovable.</li>
            <li>
              Adicione <code>STRIPE_LIVE_API_KEY</code> com o valor <code>sk_live_...</code> obtido em{" "}
              <a className="text-primary underline inline-flex items-center gap-1"
                 href="https://dashboard.stripe.com/apikeys" target="_blank" rel="noreferrer">
                Stripe → API keys <ExternalLink className="h-3 w-3" />
              </a>.
            </li>
            <li>
              Adicione <code>PAYMENTS_LIVE_WEBHOOK_SECRET</code> com o <code>whsec_...</code> do endpoint em{" "}
              <a className="text-primary underline inline-flex items-center gap-1"
                 href="https://dashboard.stripe.com/webhooks" target="_blank" rel="noreferrer">
                Stripe → Webhooks <ExternalLink className="h-3 w-3" />
              </a>.
            </li>
          </ol>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>2. GitHub Actions (gate production)</CardTitle>
          <CardDescription>
            Necessário para desbloquear o job <code>manual-approval</code> quando <b>environment = production</b>.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <ol className="list-decimal ml-5 space-y-1">
            <li>Vá em <b>Repository → Settings → Environments → production</b>.</li>
            <li>Em <b>Environment secrets</b>, adicione as duas chaves com os mesmos valores acima.</li>
            <li>Rode o workflow <b>Security</b> em <code>workflow_dispatch</code> com <code>environment=production</code>.</li>
            <li>
              Se algo faltar, o passo <b>Stripe LIVE gate</b> falha com o passo a passo já pronto no
              <i> Job Summary</i>.
            </li>
          </ol>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Webhook className="h-5 w-5" /> 3. Verificação
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <ul className="list-disc ml-5 space-y-1">
            <li>Envie um evento de teste em <b>Stripe → Webhooks → Send test webhook</b>.</li>
            <li>Confira o header <code>x-correlation-id</code> na resposta.</li>
            <li>Abra <code>/admin/webhook-events</code> para ver a entrega registrada.</li>
            <li>
              Runbook detalhado é gerado automaticamente como artifact do workflow (
              <code>stripe-webhook-runbook-&lt;run_id&gt;</code>).
            </li>
          </ul>
          <div className="flex gap-2 pt-2">
            <Button asChild variant="outline" size="sm">
              <a href="https://dashboard.stripe.com/apikeys" target="_blank" rel="noreferrer">
                Stripe API keys <ExternalLink className="h-3 w-3 ml-1" />
              </a>
            </Button>
            <Button asChild variant="outline" size="sm">
              <a href="https://dashboard.stripe.com/webhooks" target="_blank" rel="noreferrer">
                Stripe Webhooks <ExternalLink className="h-3 w-3 ml-1" />
              </a>
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
