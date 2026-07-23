/**
 * Tutorial guiado da plataforma NerTracker.
 *
 * Wizard multi-etapas que apresenta o produto e leva o usuário aos caminhos
 * críticos: conectar marketplace, monitorar vendas, configurar notificações,
 * assinar plano, explorar o admin. Pode ser retomado a qualquer momento em
 * `/onboarding` e é acessível pelo header/sidebar após a conclusão.
 */
import { useMemo, useState } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import {
  ArrowRight, CheckCircle2, PlayCircle, Rocket, ShoppingBag, Bell,
  BarChart3, ShieldCheck, Sparkles, X,
} from "lucide-react";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  completeOnboarding, markStep, markStepDone, resetOnboarding,
  skipOnboarding, useOnboarding,
} from "@/lib/onboarding";


export const Route = createFileRoute("/_authenticated/onboarding")({
  head: () => ({
    meta: [
      { title: "Tutorial — NerTracker" },
      {
        name: "description",
        content:
          "Aprenda em 6 passos como o NerTracker centraliza vendas, notificações e finanças dos seus marketplaces.",
      },
    ],
  }),
  component: OnboardingPage,
});

type Step = {
  id: string;
  icon: typeof Rocket;
  title: string;
  intro: string;
  bullets: string[];
  cta?: { label: string; to: string };
};

const STEPS: Step[] = [
  {
    id: "welcome",
    icon: Rocket,
    title: "Bem-vindo ao NerTracker",
    intro:
      "O NerTracker unifica seus canais de venda em um só painel: vendas, entregas, notificações, finanças e conformidade — tudo com auditoria e trilha de exportação.",
    bullets: [
      "Painéis em tempo real de vendas por marketplace",
      "Automação de alertas e reenvio de notificações",
      "Trilha de auditoria completa com exportações CSV/JSON/PDF",
      "Suporte a LGPD, PWA offline e integração com Stripe",
    ],
  },
  {
    id: "connect",
    icon: ShoppingBag,
    title: "Conecte seus marketplaces",
    intro:
      "Ligue Mercado Livre, Shopee e outros canais. Após conectar, o NerTracker sincroniza pedidos, produtos e status em background com retentativa automática.",
    bullets: [
      "Vá em Integrações → escolha um canal e autorize",
      "As credenciais ficam criptografadas — nunca em código",
      "A sincronização inicial roda em segundo plano; acompanhe em Marketplaces",
    ],
    cta: { label: "Ir para Integrações", to: "/integracoes" },
  },
  {
    id: "sales",
    icon: BarChart3,
    title: "Acompanhe vendas e lucro",
    intro:
      "Em Vendas você vê pedidos consolidados, taxas por canal e lucro líquido. Alertas automáticos avisam quedas de performance e o assistente projeta demanda usando IA.",
    bullets: [
      "Vendas · Vendas MP · Relatórios financeiros",
      "Alertas de vendas com regras personalizáveis",
      "Assistente IA com previsão de demanda (Gemini)",
    ],
    cta: { label: "Abrir Vendas", to: "/vendas" },
  },
  {
    id: "notifications",
    icon: Bell,
    title: "Configure notificações",
    intro:
      "Escolha canais (e-mail, webhook), janela de silêncio e templates. As entregas ficam auditadas — falhas são reenviadas com backoff exponencial e visíveis em tempo real.",
    bullets: [
      "Preferências por usuário com timezone e horário de silêncio",
      "Preview de templates antes de disparar",
      "Monitor de entregas em /notificacoes",
    ],
    cta: { label: "Ir para Notificações", to: "/notificacoes" },
  },
  {
    id: "subscription",
    icon: ShieldCheck,
    title: "Escolha um plano",
    intro:
      "O NerTracker é pago; datas comemorativas podem liberar janelas gratuitas configuradas pelo admin. Gerencie sua assinatura, pagamentos e timeline em Assinatura.",
    bullets: [
      "Checkout seguro via Stripe (embed)",
      "Timeline com mudanças de plano, invoices e refunds",
      "Janelas promocionais aparecem automaticamente em /planos",
    ],
    cta: { label: "Ver planos", to: "/planos" },
  },
  {
    id: "ready",
    icon: Sparkles,
    title: "Pronto para começar",
    intro:
      "Você pode revisitar este tutorial a qualquer momento em /onboarding. Comece pelo resumo — é o dashboard principal, com atalhos para cada módulo.",
    bullets: [
      "Resumo — visão geral e KPIs",
      "Configurações — perfil, timezone, API key",
      "Privacidade — solicitações LGPD",
      "Admin — auditoria, exports, thresholds (apenas administradores)",
    ],
    cta: { label: "Ir para o Resumo", to: "/resumo" },
  },
];

function OnboardingPage() {
  const state = useOnboarding();
  const navigate = useNavigate();
  const [step, setStep] = useState<number>(
    state.completed ? 0 : Math.max(0, state.currentStep ?? 0),
  );
  const total = STEPS.length;
  const current = STEPS[Math.min(step, total - 1)];
  const Icon = current.icon;
  const isLast = step >= total - 1;
  const done = new Set(state.stepsDone);
  const doneCount = STEPS.filter((s) => done.has(s.id)).length;
  const progress = useMemo(
    () => Math.round((doneCount / total) * 100),
    [doneCount, total],
  );

  function next() {
    markStepDone(current.id);
    const n = Math.min(step + 1, total - 1);
    setStep(n);
    markStep(n);
    if (n === total - 1) {
      // marca também o último ao chegar
      markStepDone(STEPS[total - 1].id);
      completeOnboarding();
    }
  }
  function prev() {
    const p = Math.max(step - 1, 0);
    setStep(p);
    markStep(p);
  }
  function skip() {
    skipOnboarding();
    void navigate({ to: "/resumo" });
  }
  function goTo(idx: number) {
    setStep(idx);
    markStep(idx);
  }

  return (
    <div data-testid="onboarding-wizard">
      <PageHeader
        title="Tutorial da plataforma"
        description="Um passo a passo pelo NerTracker — leva ~3 minutos."
        actions={
          <div className="flex items-center gap-2">
            {state.completed ? (
              <Badge variant="secondary" data-testid="onboarding-completed-badge">
                <CheckCircle2 className="h-3 w-3 mr-1" /> Concluído
              </Badge>
            ) : null}
            {state.skipped ? (
              <Badge variant="outline" data-testid="onboarding-skipped-badge">
                Pulado
              </Badge>
            ) : null}
            <Button
              variant="ghost" size="sm" onClick={skip}
              data-testid="onboarding-skip"
              aria-label="Pular tutorial e ir para o Resumo"
              title="Pular tutorial (Esc)"
              onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); skip(); } }}
            >
              <X className="h-4 w-4 mr-1" aria-hidden="true" /> Pular tutorial
            </Button>

          </div>
        }
      />

      <div
        className="mb-2 h-2 w-full rounded-full bg-muted overflow-hidden"
        role="progressbar"
        aria-valuenow={progress}
        aria-valuemin={0}
        aria-valuemax={100}
        data-testid="onboarding-progress"
        data-progress={progress}
      >
        <div
          className="h-full bg-primary transition-all"
          style={{ width: `${progress}%` }}
        />
      </div>
      <div className="mb-4 text-xs text-muted-foreground" data-testid="onboarding-progress-label">
        {doneCount} de {total} passos concluídos
      </div>

      {/* Checklist visual — roving tabindex + arrow keys (a11y) */}
      <ol
        className="mb-4 grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-2"
        data-testid="onboarding-checklist"
        role="tablist"
        aria-label={`Progresso do tutorial: ${doneCount} de ${total} passos concluídos`}
        onKeyDown={(e) => {
          const key = e.key;
          if (!["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp", "Home", "End"].includes(key)) return;
          e.preventDefault();
          const buttons = Array.from(
            e.currentTarget.querySelectorAll<HTMLButtonElement>('[data-testid^="onboarding-check-"]'),
          );
          const activeIdx = buttons.findIndex((b) => b === document.activeElement);
          const cur = activeIdx >= 0 ? activeIdx : step;
          let nextIdx = cur;
          if (key === "ArrowRight" || key === "ArrowDown") nextIdx = (cur + 1) % buttons.length;
          else if (key === "ArrowLeft" || key === "ArrowUp") nextIdx = (cur - 1 + buttons.length) % buttons.length;
          else if (key === "Home") nextIdx = 0;
          else if (key === "End") nextIdx = buttons.length - 1;
          buttons[nextIdx]?.focus();
        }}
      >
        {STEPS.map((s, i) => {
          const isDone = done.has(s.id);
          const isCurrent = i === step;
          return (
            <li key={s.id} role="presentation">
              <button
                type="button"
                onClick={() => goTo(i)}
                data-testid={`onboarding-check-${s.id}`}
                data-done={isDone ? "true" : "false"}
                data-current={isCurrent ? "true" : "false"}
                role="tab"
                aria-selected={isCurrent}
                aria-current={isCurrent ? "step" : undefined}
                aria-label={`Passo ${i + 1} de ${total}: ${s.title}${isDone ? " (concluído)" : ""}${isCurrent ? " (atual)" : ""}`}
                tabIndex={isCurrent ? 0 : -1}
                className={
                  "w-full text-left rounded-md border p-2 text-xs transition-colors " +
                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 " +
                  (isCurrent ? "border-primary bg-primary/5 " : "hover:bg-accent ") +
                  (isDone ? "opacity-100" : "opacity-90")
                }
              >
                <div className="flex items-center gap-2">
                  {isDone ? (
                    <CheckCircle2 className="h-4 w-4 text-primary shrink-0" aria-hidden="true" />
                  ) : (
                    <span
                      className="h-4 w-4 rounded-full border border-muted-foreground/40 shrink-0 inline-block"
                      aria-hidden="true"
                    />
                  )}
                  <span className="font-medium truncate">{s.title}</span>
                </div>
              </button>
            </li>
          );
        })}

      </ol>

      <Card data-testid="onboarding-step" data-step={current.id} data-step-index={step}>
        <CardContent className="p-6 md:p-8">
          <div className="flex items-start gap-4">
            <div className="rounded-full bg-primary/10 p-3 text-primary shrink-0">
              <Icon className="h-6 w-6" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-xs text-muted-foreground mb-1">
                Passo {step + 1} de {total}
              </div>
              <h2 className="text-xl font-semibold" data-testid="onboarding-step-title">
                {current.title}
              </h2>
              <p className="mt-2 text-sm text-muted-foreground">
                {current.intro}
              </p>
              <ul className="mt-4 space-y-2 text-sm">
                {current.bullets.map((b) => (
                  <li key={b} className="flex items-start gap-2">
                    <CheckCircle2 className="h-4 w-4 text-primary shrink-0 mt-0.5" />
                    <span>{b}</span>
                  </li>
                ))}
              </ul>
              {current.cta ? (
                <div className="mt-5">
                  <Button asChild variant="outline" size="sm">
                    <Link to={current.cta.to} data-testid="onboarding-step-cta">
                      <PlayCircle className="h-4 w-4 mr-2" /> {current.cta.label}
                    </Link>
                  </Button>
                </div>
              ) : null}
            </div>
          </div>

          <div className="mt-8 flex items-center justify-between gap-2">
            <Button
              variant="outline" size="sm"
              disabled={step === 0}
              onClick={prev}
              data-testid="onboarding-prev"
            >
              Voltar
            </Button>
            <div className="flex items-center gap-2">
              {!isLast ? (
                <Button
                  size="sm" onClick={next} data-testid="onboarding-next"
                >
                  Continuar <ArrowRight className="h-4 w-4 ml-1" />
                </Button>
              ) : (
                <>
                  <Button
                    variant="outline" size="sm"
                    onClick={() => { resetOnboarding(); setStep(0); }}
                    data-testid="onboarding-restart"
                  >
                    Recomeçar
                  </Button>
                  <Button
                    size="sm"
                    data-testid="onboarding-finish"
                    onClick={() => {
                      markStepDone(STEPS[total - 1].id);
                      completeOnboarding();
                      void navigate({ to: "/resumo" });
                    }}
                  >
                    Ir para o Resumo <ArrowRight className="h-4 w-4 ml-1" />
                  </Button>
                </>
              )}
            </div>
          </div>
        </CardContent>
      </Card>

      <div className="mt-6 grid gap-3 md:grid-cols-3 text-sm">
        <QuickLink to="/integracoes" title="Integrações" desc="Conecte marketplaces" />
        <QuickLink to="/notificacoes" title="Notificações" desc="Configure alertas" />
        <QuickLink to="/planos" title="Planos" desc="Assine ou upgrade" />
      </div>
    </div>
  );
}


function QuickLink({ to, title, desc }: { to: string; title: string; desc: string }) {
  return (
    <Link
      to={to}
      className="block rounded-md border p-3 hover:bg-accent transition-colors"
      data-testid={`onboarding-quicklink-${to.slice(1)}`}
    >
      <div className="font-medium">{title}</div>
      <div className="text-xs text-muted-foreground">{desc}</div>
    </Link>
  );
}
