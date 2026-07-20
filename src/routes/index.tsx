import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Activity,
  BarChart3,
  Bot,
  CreditCard,
  ShieldCheck,
  Target,
  Webhook,
  Zap,
  Check,
  ArrowRight,
} from "lucide-react";
import { PwaInstallButton } from "@/components/pwa-install-button";

function useCountUp(target: number, duration = 1400) {
  const [value, setValue] = useState(0);
  useEffect(() => {
    let raf = 0;
    const start = performance.now();
    const tick = (t: number) => {
      const p = Math.min(1, (t - start) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      setValue(Math.round(target * eased));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, duration]);
  return value;
}

function LiveStat({ label, value, prefix = "", suffix = "" }: { label: string; value: number; prefix?: string; suffix?: string }) {
  const n = useCountUp(value);
  return (
    <div className="rounded-lg border border-border/60 bg-card p-4 transition-transform hover:-translate-y-0.5">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-1 text-2xl font-semibold tabular-nums">
        {prefix}
        {n.toLocaleString("pt-BR")}
        {suffix}
      </div>
    </div>
  );
}

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "NerTracker — Rastreie UTM, atribuição e ROAS em tempo real" },
      {
        name: "description",
        content:
          "Meça o retorno real das suas campanhas com UTM, atribuição first/last-click, webhooks de pagamento e assistente de IA. Comece grátis.",
      },
    ],
  }),
  component: LandingPage,
});

function LandingPage() {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <SiteHeader />
      <Hero />
      <Features />
      <Integrations />
      <Pricing />
      <FinalCta />
      <SiteFooter />
    </div>
  );
}

function SiteHeader() {
  return (
    <header className="sticky top-0 z-40 border-b border-border/60 bg-background/80 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-6">
        <Link to="/" className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-md bg-primary text-primary-foreground font-bold">
            N
          </div>
          <span className="font-semibold tracking-tight">NerTracker</span>
        </Link>
        <nav className="hidden items-center gap-6 text-sm text-muted-foreground md:flex">
          <a href="#features" className="hover:text-foreground">Recursos</a>
          <a href="#integracoes" className="hover:text-foreground">Integrações</a>
          <a href="#pricing" className="hover:text-foreground">Planos</a>
        </nav>
        <div className="flex items-center gap-2">
          <PwaInstallButton />
          <Button asChild variant="ghost" size="sm">
            <Link to="/auth">Entrar</Link>
          </Button>
          <Button asChild size="sm">
            <Link to="/auth" search={{ tab: "signup" } as never}>
              Criar conta grátis
            </Link>
          </Button>
        </div>
      </div>
    </header>
  );
}

function Hero() {
  return (
    <section className="relative overflow-hidden">
      <div
        className="pointer-events-none absolute inset-0 opacity-40"
        style={{
          background:
            "radial-gradient(600px circle at 20% 10%, oklch(0.72 0.19 155 / 0.25), transparent 40%), radial-gradient(600px circle at 80% 20%, oklch(0.65 0.22 295 / 0.2), transparent 40%)",
        }}
      />
      <div className="relative mx-auto max-w-6xl px-6 py-24 md:py-32">
        <div className="mx-auto max-w-3xl text-center">
          <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-border/60 bg-card/40 px-3 py-1 text-xs text-muted-foreground">
            <span className="h-2 w-2 rounded-full bg-primary" />
            Rastreamento, atribuição e IA no mesmo painel
          </div>
          <h1 className="text-4xl font-bold tracking-tight md:text-6xl">
            O ROAS real das suas <span className="text-primary">campanhas</span>,
            sem planilha.
          </h1>
          <p className="mt-6 text-lg text-muted-foreground">
            Rastreie cliques via UTM, atribua conversões automaticamente com
            webhooks de Hotmart, Kiwify, Stripe e Mercado Pago, e converse com
            um assistente de IA para entender o que está funcionando.
          </p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <Button asChild size="lg">
              <Link to="/auth" search={{ tab: "signup" } as never}>
                Criar conta grátis
                <ArrowRight className="ml-2 h-4 w-4" />
              </Link>
            </Button>
            <Button asChild size="lg" variant="outline">
              <Link to="/auth">Entrar no painel</Link>
            </Button>
          </div>
          <p className="mt-4 text-xs text-muted-foreground">
            Sem cartão. Cancele quando quiser.
          </p>
        </div>

        <div className="mt-16 rounded-2xl border border-border/60 bg-card/40 p-2 shadow-2xl backdrop-blur">
          <div className="rounded-xl bg-background/60 p-6">
            <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
              {[
                { label: "Receita hoje", value: "R$ 41.230" },
                { label: "Gasto hoje", value: "R$ 8.570" },
                { label: "ROAS", value: "4,8x" },
                { label: "Conversões", value: "312" },
              ].map((s) => (
                <div key={s.label} className="rounded-lg border border-border/60 bg-card p-4">
                  <div className="text-xs text-muted-foreground">{s.label}</div>
                  <div className="mt-1 text-2xl font-semibold">{s.value}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

const featureList = [
  { icon: Target, title: "UTM tracking automático", desc: "Pixel leve captura clique + visitor ID e amarra à conversão." },
  { icon: Webhook, title: "Webhooks assinados", desc: "Hotmart, Kiwify, Stripe e Mercado Pago com HMAC + idempotência." },
  { icon: BarChart3, title: "Atribuição multi-modelo", desc: "Last-click ou first-click configurável por projeto." },
  { icon: Bot, title: "Assistente com 10 provedores", desc: "OpenAI, Anthropic, Gemini, Groq, DeepSeek e mais. Chaves cifradas." },
  { icon: Activity, title: "Dashboard em tempo real", desc: "ROAS, receita e gasto por campanha, plataforma e período." },
  { icon: ShieldCheck, title: "Segurança por padrão", desc: "RLS por projeto, AES-256-GCM em segredos, roles isoladas." },
];

function Features() {
  return (
    <section id="features" className="border-t border-border/60 py-24">
      <div className="mx-auto max-w-6xl px-6">
        <div className="mx-auto max-w-2xl text-center">
          <h2 className="text-3xl font-bold tracking-tight md:text-4xl">
            Tudo que você precisa pra medir de verdade
          </h2>
          <p className="mt-3 text-muted-foreground">
            Do clique à conversão, do gasto ao lucro — sem planilha, sem gambiarra.
          </p>
        </div>
        <div className="mt-12 grid gap-4 md:grid-cols-3">
          {featureList.map((f) => (
            <Card key={f.title} className="border-border/60">
              <CardContent className="p-6">
                <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-md bg-primary/10 text-primary">
                  <f.icon className="h-5 w-5" />
                </div>
                <div className="font-semibold">{f.title}</div>
                <div className="mt-2 text-sm text-muted-foreground">{f.desc}</div>
              </CardContent>
            </Card>
          ))}
        </div>
      </div>
    </section>
  );
}

function Integrations() {
  const items = ["Hotmart", "Kiwify", "Stripe", "Mercado Pago", "Meta Ads", "Google Ads", "TikTok Ads", "Kwai", "Taboola"];
  return (
    <section id="integracoes" className="border-t border-border/60 bg-card/30 py-24">
      <div className="mx-auto max-w-6xl px-6 text-center">
        <h2 className="text-3xl font-bold tracking-tight md:text-4xl">
          Conecta onde você já vende
        </h2>
        <p className="mx-auto mt-3 max-w-xl text-muted-foreground">
          Webhooks nativos das plataformas mais usadas do Brasil e do mundo.
        </p>
        <div className="mx-auto mt-10 flex max-w-4xl flex-wrap items-center justify-center gap-3">
          {items.map((i) => (
            <div
              key={i}
              className="rounded-lg border border-border/60 bg-card px-4 py-2 text-sm font-medium"
            >
              {i}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function Pricing() {
  const plans = [
    {
      name: "Free",
      price: "R$ 0",
      desc: "Pra começar a medir hoje.",
      features: ["1 projeto", "Até 10k eventos/mês", "1 provedor de IA", "Suporte comunidade"],
      cta: "Começar grátis",
    },
    {
      name: "Pro",
      price: "R$ 97",
      desc: "Pra quem escala anúncios.",
      features: ["Projetos ilimitados", "Eventos ilimitados", "10 provedores de IA", "Webhooks assinados", "Suporte prioritário"],
      cta: "Assinar Pro",
      highlight: true,
    },
  ];
  return (
    <section id="pricing" className="border-t border-border/60 py-24">
      <div className="mx-auto max-w-6xl px-6">
        <div className="mx-auto max-w-2xl text-center">
          <h2 className="text-3xl font-bold tracking-tight md:text-4xl">
            Planos simples
          </h2>
          <p className="mt-3 text-muted-foreground">Sem pegadinha. Cancele quando quiser.</p>
        </div>
        <div className="mx-auto mt-12 grid max-w-3xl gap-4 md:grid-cols-2">
          {plans.map((p) => (
            <Card
              key={p.name}
              className={p.highlight ? "border-primary/60 ring-1 ring-primary/40" : "border-border/60"}
            >
              <CardContent className="p-8">
                <div className="flex items-baseline justify-between">
                  <div className="text-lg font-semibold">{p.name}</div>
                  {p.highlight && (
                    <span className="rounded-full bg-primary/15 px-2 py-0.5 text-xs text-primary">
                      Mais popular
                    </span>
                  )}
                </div>
                <div className="mt-4 flex items-baseline gap-1">
                  <span className="text-4xl font-bold">{p.price}</span>
                  <span className="text-muted-foreground">/mês</span>
                </div>
                <p className="mt-2 text-sm text-muted-foreground">{p.desc}</p>
                <ul className="mt-6 space-y-2 text-sm">
                  {p.features.map((f) => (
                    <li key={f} className="flex items-center gap-2">
                      <Check className="h-4 w-4 text-primary" /> {f}
                    </li>
                  ))}
                </ul>
                <Button asChild className="mt-6 w-full" variant={p.highlight ? "default" : "outline"}>
                  <Link to="/auth" search={{ tab: "signup" } as never}>
                    {p.cta}
                  </Link>
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      </div>
    </section>
  );
}

function FinalCta() {
  return (
    <section className="border-t border-border/60 py-24">
      <div className="mx-auto max-w-3xl px-6 text-center">
        <Zap className="mx-auto h-10 w-10 text-primary" />
        <h2 className="mt-4 text-3xl font-bold tracking-tight md:text-4xl">
          Pare de adivinhar. Comece a medir.
        </h2>
        <p className="mt-3 text-muted-foreground">
          Instale o pixel em 30 segundos e veja o ROAS real de cada campanha.
        </p>
        <div className="mt-8 flex justify-center gap-3">
          <Button asChild size="lg">
            <Link to="/auth" search={{ tab: "signup" } as never}>
              Criar conta grátis
            </Link>
          </Button>
        </div>
      </div>
    </section>
  );
}

function SiteFooter() {
  return (
    <footer className="border-t border-border/60 py-10">
      <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-4 px-6 text-sm text-muted-foreground md:flex-row">
        <div className="flex items-center gap-2">
          <CreditCard className="h-4 w-4" />
          <span>© {new Date().getFullYear()} NerTracker. Todos os direitos reservados.</span>
        </div>
        <div className="flex gap-4">
          <a href="#features" className="hover:text-foreground">Recursos</a>
          <a href="#pricing" className="hover:text-foreground">Planos</a>
          <Link to="/lgpd" className="hover:text-foreground">Privacidade / LGPD</Link>
          <Link to="/auth" className="hover:text-foreground">Entrar</Link>
        </div>
      </div>
    </footer>
  );
}
