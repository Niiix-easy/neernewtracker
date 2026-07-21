import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  KeyRound,
  ShieldCheck,
  Webhook,
  ExternalLink,
  CheckCircle2,
  XCircle,
  Loader2,
  Play,
  AlertTriangle,
} from "lucide-react";
import { useRequireRole } from "@/lib/require-role";
import {
  validateStripeLiveCredentials,
  testWebhookValidation,
  testWebhookScenarios,
  getStripeLiveConfigStatus,
} from "@/lib/monitor-admin.functions";

export const Route = createFileRoute("/_authenticated/admin/stripe-setup")({
  head: () => ({
    meta: [
      { title: "Configurar Stripe LIVE — NerTracker" },
      { name: "description", content: "Passo a passo para colocar a chave Stripe em produção com segurança." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: StripeSetupPage,
});

type ValidationResult = {
  apiKey: { ok: boolean; message: string };
  webhookSecret: { ok: boolean; message: string };
} | null;

type WebhookTestResult = {
  status: number;
  correlationId: string;
  ok: boolean;
  message: string;
  body?: string;
} | null;

type ScenarioRow = {
  scenario: "valid" | "invalid_signature" | "duplicate";
  correlationId: string;
  status: number;
  expected: number;
  ok: boolean;
  message: string;
};
type ScenariosResult = { results: ScenarioRow[] } | null;

function StripeSetupPage() {
  useRequireRole("admin");
  const validate = useServerFn(validateStripeLiveCredentials);
  const runTest = useServerFn(testWebhookValidation);
  const runScenarios = useServerFn(testWebhookScenarios);
  const getStatus = useServerFn(getStripeLiveConfigStatus);
  const statusQ = useQuery({
    queryKey: ["stripe-live-config-status"],
    queryFn: () => getStatus(),
    refetchOnWindowFocus: true,
  });
  const liveReady = !!statusQ.data?.liveReady;


  const [apiKey, setApiKey] = useState("");
  const [webhookSecret, setWebhookSecret] = useState("");
  const [validating, setValidating] = useState(false);
  const [result, setResult] = useState<ValidationResult>(null);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<WebhookTestResult>(null);
  const [scenarios, setScenarios] = useState<ScenariosResult>(null);
  const [scenariosLoading, setScenariosLoading] = useState(false);


  async function onValidate() {
    if (!apiKey && !webhookSecret) {
      toast.error("Cole ao menos uma das duas chaves para validar.");
      return;
    }
    setValidating(true);
    setResult(null);
    try {
      const r = await validate({
        data: { apiKey: apiKey || undefined, webhookSecret: webhookSecret || undefined },
      });
      setResult(r);
      const allOk = (!apiKey || r.apiKey.ok) && (!webhookSecret || r.webhookSecret.ok);
      allOk ? toast.success("Validação concluída") : toast.warning("Problemas na validação — veja abaixo");
    } catch (e) {
      toast.error(String((e as Error)?.message ?? e));
    } finally {
      setValidating(false);
    }
  }

  async function onClearForm() {
    setApiKey("");
    setWebhookSecret("");
    setResult(null);
  }

  async function onTestWebhook() {
    setTesting(true);
    setTestResult(null);
    try {
      const r = await runTest();
      setTestResult(r);
      if (r.ok) toast.success(`200 — ${r.correlationId}`);
      else if (r.status === 401) toast.error(`401 — token inválido (${r.correlationId})`);
      else toast.warning(`${r.status || "erro"} — ${r.message}`);
    } catch (e) {
      toast.error(String((e as Error)?.message ?? e));
    } finally {
      setTesting(false);
    }
  }

  async function onRunScenarios() {
    setScenariosLoading(true);
    setScenarios(null);
    try {
      const r = await runScenarios();
      setScenarios(r);
      const failed = r.results.filter((x) => !x.ok).length;
      failed === 0
        ? toast.success("Todos os 3 cenários bateram com o HTTP esperado")
        : toast.warning(`${failed}/${r.results.length} cenários fora do esperado`);
    } catch (e) {
      toast.error(String((e as Error)?.message ?? e));
    } finally {
      setScenariosLoading(false);
    }
  }


  function StatusRow({ label, r }: { label: string; r: { ok: boolean; message: string } }) {
    return (
      <div className="flex items-start gap-2 text-sm">
        {r.ok ? (
          <CheckCircle2 className="h-4 w-4 text-emerald-500 mt-0.5" />
        ) : (
          <XCircle className="h-4 w-4 text-destructive mt-0.5" />
        )}
        <div>
          <b>{label}:</b> {r.message}
        </div>
      </div>
    );
  }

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

      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            {liveReady ? (
              <><CheckCircle2 className="h-5 w-5 text-emerald-500" /> Credenciais LIVE configuradas</>
            ) : (
              <><AlertTriangle className="h-5 w-5 text-amber-500" /> Credenciais LIVE ausentes ou inválidas</>
            )}
          </CardTitle>
          <CardDescription>
            Status detectado no runtime desta aplicação. Testes reais no ambiente <b>live</b> só devem ser
            executados quando os dois campos abaixo estiverem ✔.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          {statusQ.isLoading && <div className="text-muted-foreground">Verificando…</div>}
          {statusQ.data && (
            <>
              <div className="flex items-center gap-2">
                {statusQ.data.apiKey.present && statusQ.data.apiKey.formatOk
                  ? <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                  : <XCircle className="h-4 w-4 text-destructive" />}
                <code>STRIPE_LIVE_API_KEY</code>
                <Badge variant={statusQ.data.apiKey.present ? "default" : "destructive"}>
                  {statusQ.data.apiKey.present ? "presente" : "ausente"}
                </Badge>
                {statusQ.data.apiKey.present && !statusQ.data.apiKey.formatOk && (
                  <Badge variant="destructive">formato inválido</Badge>
                )}
                {statusQ.data.apiKey.preview && (
                  <span className="font-mono text-xs text-muted-foreground">{statusQ.data.apiKey.preview}</span>
                )}
              </div>
              <div className="flex items-center gap-2">
                {statusQ.data.webhookSecret.present && statusQ.data.webhookSecret.formatOk
                  ? <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                  : <XCircle className="h-4 w-4 text-destructive" />}
                <code>PAYMENTS_LIVE_WEBHOOK_SECRET</code>
                <Badge variant={statusQ.data.webhookSecret.present ? "default" : "destructive"}>
                  {statusQ.data.webhookSecret.present ? "presente" : "ausente"}
                </Badge>
                {statusQ.data.webhookSecret.present && !statusQ.data.webhookSecret.formatOk && (
                  <Badge variant="destructive">formato inválido</Badge>
                )}
                {statusQ.data.webhookSecret.preview && (
                  <span className="font-mono text-xs text-muted-foreground">{statusQ.data.webhookSecret.preview}</span>
                )}
              </div>
              <div className="flex items-center gap-2 pt-1">
                <span className="text-muted-foreground">Sandbox:</span>
                <Badge variant={statusQ.data.sandbox.apiKey ? "default" : "secondary"}>
                  API key {statusQ.data.sandbox.apiKey ? "✔" : "✖"}
                </Badge>
                <Badge variant={statusQ.data.sandbox.webhookSecret ? "default" : "secondary"}>
                  Webhook secret {statusQ.data.sandbox.webhookSecret ? "✔" : "✖"}
                </Badge>
                <Button
                  size="sm"
                  variant="ghost"
                  className="ml-auto"
                  onClick={() => statusQ.refetch()}
                  disabled={statusQ.isFetching}
                >
                  {statusQ.isFetching ? <Loader2 className="h-3 w-3 animate-spin mr-1" /> : null}
                  Rechecar
                </Button>
              </div>
              {!liveReady && (
                <Alert variant="destructive" className="mt-2">
                  <AlertTriangle className="h-4 w-4" />
                  <AlertTitle>Testes reais bloqueados</AlertTitle>
                  <AlertDescription>
                    Configure ambos os secrets em <b>Project Settings → Secrets</b> antes de disparar
                    testes ou eventos contra o ambiente live. Os testes abaixo continuam funcionando
                    contra o webhook mock e o sandbox.
                  </AlertDescription>
                </Alert>
              )}
            </>
          )}
        </CardContent>
      </Card>


      <Alert>
        <ShieldCheck className="h-4 w-4" />
        <AlertTitle>Nunca cole as chaves em código, chat ou logs</AlertTitle>
        <AlertDescription>
          O formulário abaixo <b>valida</b> as chaves mas <b>não as armazena</b>. Para persistir, cole em{" "}
          <b>Project Settings → Secrets</b> (runtime) e em <b>Repo → Environments → production</b> (CI).
        </AlertDescription>
      </Alert>

      <Card>
        <CardHeader>
          <CardTitle>Formulário seguro — validar antes de salvar</CardTitle>
          <CardDescription>
            Cole aqui, clique <b>Validar</b>, confira o resultado, então copie os valores para o secrets manager.
            Nada é persistido no banco.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div>
            <Label>STRIPE_LIVE_API_KEY (<code>sk_live_...</code>)</Label>
            <Input
              type="password"
              autoComplete="off"
              spellCheck={false}
              placeholder="sk_live_..."
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value.trim())}
            />
            <p className="text-xs text-muted-foreground mt-1">
              A validação faz uma requisição <code>GET /v1/balance</code> na Stripe usando a chave.
            </p>
          </div>
          <div>
            <Label>PAYMENTS_LIVE_WEBHOOK_SECRET (<code>whsec_...</code>)</Label>
            <Input
              type="password"
              autoComplete="off"
              spellCheck={false}
              placeholder="whsec_..."
              value={webhookSecret}
              onChange={(e) => setWebhookSecret(e.target.value.trim())}
            />
            <p className="text-xs text-muted-foreground mt-1">
              Validamos apenas o formato — o valor real é conferido no primeiro evento entregue.
            </p>
          </div>
          <div className="flex gap-2">
            <Button onClick={onValidate} disabled={validating}>
              {validating ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <ShieldCheck className="h-4 w-4 mr-2" />}
              Validar
            </Button>
            <Button variant="outline" onClick={onClearForm} disabled={validating}>
              Limpar
            </Button>
          </div>
          {result && (
            <div className="rounded-md border p-3 space-y-2 bg-muted/40">
              <StatusRow label="API key" r={result.apiKey} />
              <StatusRow label="Webhook secret" r={result.webhookSecret} />
              <p className="text-xs text-muted-foreground pt-1">
                Depois de <b>ok</b>: cole os valores em <b>Project Settings → Secrets</b> (runtime) e
                em <b>Repo → Environments → production → Environment secrets</b> (CI).
              </p>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Play className="h-5 w-5" /> Testar endpoint do webhook agora
          </CardTitle>
          <CardDescription>
            Dispara um evento sintético para <code>/api/public/payments/webhook-mock</code> e mostra o
            status (200/401) com o <code>correlation_id</code> gerado.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <Button variant="outline" onClick={onTestWebhook} disabled={testing}>
            {testing ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Play className="h-4 w-4 mr-2" />}
            Disparar teste
          </Button>
          {testResult && (
            <div className="rounded-md border p-3 space-y-1 text-sm bg-muted/40">
              <div className="flex items-center gap-2">
                <Badge variant={testResult.ok ? "default" : testResult.status === 401 ? "destructive" : "secondary"}>
                  HTTP {testResult.status || "erro"}
                </Badge>
                <code className="font-mono text-xs break-all">{testResult.correlationId}</code>
              </div>
              <div>{testResult.message}</div>
              {testResult.body && (
                <pre className="text-xs bg-background rounded p-2 overflow-x-auto">{testResult.body}</pre>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Play className="h-5 w-5" /> Testar 3 cenários no endpoint sandbox
          </CardTitle>
          <CardDescription>
            Dispara três chamadas assinadas com <code>PAYMENTS_SANDBOX_WEBHOOK_SECRET</code> contra{" "}
            <code>/api/public/payments/webhook?env=sandbox</code>. Mostra o HTTP esperado, o recebido e o
            <code>correlation_id</code> gerado em cada caso.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-2 text-sm md:grid-cols-3">
            <div className="border rounded p-3">
              <div className="font-medium">✔ Assinatura válida</div>
              <div className="text-xs text-muted-foreground mt-1">Payload assinado corretamente. Esperado <b>HTTP 200</b>.</div>
            </div>
            <div className="border rounded p-3">
              <div className="font-medium">✖ Assinatura inválida</div>
              <div className="text-xs text-muted-foreground mt-1">HMAC adulterado. Esperado <b>HTTP 400</b>.</div>
            </div>
            <div className="border rounded p-3">
              <div className="font-medium">♻️ Payload duplicado</div>
              <div className="text-xs text-muted-foreground mt-1">Reenvia o mesmo <code>event.id</code>. Esperado <b>HTTP 200</b> com <code>duplicate:true</code>.</div>
            </div>
          </div>

          <Button variant="outline" onClick={onRunScenarios} disabled={scenariosLoading}>
            {scenariosLoading ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Play className="h-4 w-4 mr-2" />}
            Executar os 3 cenários
          </Button>

          {scenarios && (
            <div className="rounded-md border divide-y">
              {scenarios.results.map((r, i) => {
                const label = r.scenario === "valid"
                  ? "Assinatura válida"
                  : r.scenario === "invalid_signature"
                    ? "Assinatura inválida"
                    : "Payload duplicado";
                return (
                  <div key={i} className="p-3 space-y-1 text-sm">
                    <div className="flex items-center gap-2 flex-wrap">
                      {r.ok
                        ? <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                        : <XCircle className="h-4 w-4 text-destructive" />}
                      <b>{label}</b>
                      <Badge variant="outline">esperado HTTP {r.expected}</Badge>
                      <Badge variant={r.ok ? "default" : "destructive"}>recebido HTTP {r.status || "erro"}</Badge>
                      <code className="font-mono text-xs break-all ml-auto">{r.correlationId}</code>
                    </div>
                    <div className="text-xs text-muted-foreground">{r.message}</div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>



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
            <Webhook className="h-5 w-5" /> 3. Verificação em produção
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <ul className="list-disc ml-5 space-y-1">
            <li>Envie um evento de teste em <b>Stripe → Webhooks → Send test webhook</b>.</li>
            <li>Confira o header <code>x-correlation-id</code> na resposta.</li>
            <li>Abra <code>/admin/stripe-deliveries</code> para ver a entrega registrada.</li>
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
