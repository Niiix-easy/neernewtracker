import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useRef, useState, type ReactNode } from "react";
import Autoplay from "embla-carousel-autoplay";
import {
  Carousel,
  CarouselContent,
  CarouselItem,
  CarouselNext,
  CarouselPrevious,
} from "@/components/ui/carousel";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Activity,
  BarChart3,
  Bot,
  ShieldCheck,
  Target,
  Webhook,
  Zap,
  Check,
  ArrowRight,
  TrendingUp,
  Sparkles,
  Users,
  Clock,
  DollarSign,
  MousePointerClick,
  LineChart,
  Layers,
  Rocket,
  Star,
} from "lucide-react";
import { normalizeInviteToken, normalizeReferralCode } from "@/lib/referrals";
import { PwaInstallButton } from "@/components/pwa-install-button";
import { ThemeToggle } from "@/components/theme-toggle";
import dashboardPreview from "@/assets/dashboard-preview.jpg";
import neroLogo from "@/assets/nero-logo.png.asset.json";

/* ─── carrossel reutilizável ─── */
function AutoCarousel({
  children,
  itemClassName = "md:basis-1/2 lg:basis-1/3",
  delay = 4200,
}: {
  children: ReactNode[];
  itemClassName?: string;
  delay?: number;
}) {
  const plugin = useRef(
    Autoplay({ delay, stopOnInteraction: true, stopOnMouseEnter: true }),
  );
  return (
    <Carousel
      opts={{ align: "start", loop: true }}
      plugins={[plugin.current]}
      className="relative"
    >
      <CarouselContent className="-ml-3">
        {children.map((child, i) => (
          <CarouselItem key={i} className={`pl-3 ${itemClassName}`}>
            {child}
          </CarouselItem>
        ))}
      </CarouselContent>
      <CarouselPrevious className="hidden md:flex -left-4 border-primary/30 bg-background/80 backdrop-blur" />
      <CarouselNext className="hidden md:flex -right-4 border-primary/30 bg-background/80 backdrop-blur" />
    </Carousel>
  );
}

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "NerTracker — Rastreie UTM, atribuição e ROAS em tempo real" },
      {
        name: "description",
        content:
          "Descubra o ROAS real de cada campanha. UTM tracking, atribuição multi-modelo, webhooks de Hotmart, Kiwify, Stripe e Mercado Pago e IA no mesmo painel. Grátis pra começar.",
      },
      { property: "og:title", content: "NerTracker — ROAS real das suas campanhas" },
      { property: "og:description", content: "UTM tracking + atribuição + IA. Sem planilha. Comece grátis." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  /** `?ref=CODIGO` habilita o cadastro: a entrada é somente por convite. */
  validateSearch: (s: Record<string, unknown>): { ref?: string; inv?: string } => {
    const ref = normalizeReferralCode(s.ref as string | undefined);
    const inv = normalizeInviteToken(s.inv as string | undefined);
    return { ...(ref ? { ref } : {}), ...(inv ? { inv } : {}) };
  },
  component: LandingPage,
});

/* ─── utilities ─── */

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

function LiveStat({
  label,
  value,
  prefix = "",
  suffix = "",
  delta,
  icon: Icon,
}: {
  label: string;
  value: number;
  prefix?: string;
  suffix?: string;
  delta?: string;
  icon?: typeof DollarSign;
}) {
  const n = useCountUp(value);
  return (
    <div className="group rounded-xl border border-primary/10 bg-card/60 p-4 transition hover:border-primary/40 hover:bg-card/80">
      <div className="flex items-center justify-between">
        <span className="text-xs uppercase tracking-wider text-muted-foreground">{label}</span>
        {Icon && (
          <div className="grid h-7 w-7 place-items-center rounded-md bg-primary/10 text-primary">
            <Icon className="h-3.5 w-3.5" />
          </div>
        )}
      </div>
      <div className="mt-2 text-2xl font-bold tabular-nums text-foreground">
        {prefix}
        {n.toLocaleString("pt-BR")}
        {suffix}
      </div>
      {delta && (
        <div className="mt-1 flex items-center gap-1 text-xs text-primary">
          <TrendingUp className="h-3 w-3" />
          {delta}
        </div>
      )}
    </div>
  );
}

/* ─── page ─── */

function LandingPage() {
  useEffect(() => {
    if (typeof window === "undefined") return;
    const p = new URLSearchParams(window.location.search);
    const ref = p.get("ref");
    if (ref) {
      try {
        localStorage.setItem("nertracker.ref", JSON.stringify({ code: ref, at: Date.now() }));
      } catch { /* quota */ }
    }
  }, []);
  return (
    <div className="min-h-screen bg-background text-foreground overflow-x-hidden">
      <BackgroundFX />
      <SiteHeader />
      <Hero />
      <TrustLogos />
      <ProblemSection />
      <Features />
      <DashboardShowcase />
      <HowItWorks />
      <Integrations />
      <Testimonials />
      <Pricing />
      <FAQ />
      <FinalCta />
      <SiteFooter />
    </div>
  );
}

function BackgroundFX() {
  return (
    <>
      <div
        className="pointer-events-none fixed inset-0 -z-10 opacity-70"
        style={{
          background:
            "radial-gradient(800px circle at 15% 10%, oklch(0.72 0.19 155 / 0.14), transparent 45%), radial-gradient(700px circle at 85% 30%, oklch(0.72 0.19 155 / 0.10), transparent 45%)",
        }}
      />
      <div
        className="pointer-events-none fixed inset-0 -z-10 opacity-[0.06]"
        style={{
          backgroundImage:
            "linear-gradient(oklch(0.72 0.19 155) 1px, transparent 1px), linear-gradient(90deg, oklch(0.72 0.19 155) 1px, transparent 1px)",
          backgroundSize: "48px 48px",
        }}
      />
    </>
  );
}

function SiteHeader() {
  return (
    <header className="sticky top-0 z-40 border-b border-border/60 bg-background/70 backdrop-blur-xl">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-6">
        <Link to="/" className="flex items-center gap-2">
          <img src={neroLogo.url} alt="NerTracker" className="h-9 w-auto drop-shadow-[0_0_18px_oklch(0.72_0.19_155/0.6)]" />
          <span className="text-[10px] uppercase tracking-widest text-primary hidden sm:inline">
            Real ROAS
          </span>
        </Link>
        <nav className="hidden items-center gap-7 text-sm text-muted-foreground md:flex">
          <a href="#features" className="transition hover:text-foreground">Recursos</a>
          <a href="#dashboard" className="transition hover:text-foreground">Dashboard</a>
          <a href="#integracoes" className="transition hover:text-foreground">Integrações</a>
          <a href="#pricing" className="transition hover:text-foreground">Planos</a>
          <a href="#faq" className="transition hover:text-foreground">FAQ</a>
        </nav>
        <div className="flex items-center gap-2">
          <Button asChild variant="ghost" size="sm">
            <Link to="/auth" search={{ tab: "signin" } as any}>Entrar</Link>
          </Button>
          <PwaInstallButton />
          <ThemeToggle />
          <Button asChild size="sm" className="shadow-[0_0_20px_oklch(0.72_0.19_155/0.4)]">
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
  const { ref: inviteRef, inv: inviteToken } = Route.useSearch();
  return (
    <section className="relative">
      <div className="relative mx-auto max-w-6xl px-6 pt-20 pb-16 md:pt-28 md:pb-24">
        <div className="mx-auto max-w-3xl text-center">
          <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-primary/30 bg-primary/5 px-3 py-1 text-xs font-medium text-primary">
            <span className="relative flex h-2 w-2">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary opacity-75" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-primary" />
            </span>
            Novo: Assistente IA com 10 provedores
          </div>
          <h1 className="text-4xl font-black tracking-tight md:text-6xl lg:text-7xl">
            O <span className="text-primary drop-shadow-[0_0_24px_oklch(0.72_0.19_155/0.5)]">ROAS real</span>
            <br />
            das suas campanhas.
          </h1>
          <p className="mx-auto mt-6 max-w-2xl text-lg text-muted-foreground md:text-xl">
            Pare de adivinhar. Rastreie <b className="text-foreground">cada clique</b>, atribua{" "}
            <b className="text-foreground">cada venda</b> e conecte Hotmart, Kiwify, Stripe e Mercado Pago
            em minutos.
          </p>
          <div className="mt-9 flex flex-wrap items-center justify-center gap-3">
            {inviteRef ? (
              <Button
                asChild
                size="lg"
                className="h-12 px-6 text-base font-semibold shadow-[0_0_32px_oklch(0.72_0.19_155/0.5)]"
              >
                <Link to="/auth" search={{ tab: "signup", ref: inviteRef, inv: inviteToken } as never}>
                  Começar grátis
                  <ArrowRight className="ml-2 h-4 w-4" />
                </Link>
              </Button>
            ) : (
              <Button
                asChild
                size="lg"
                variant="secondary"
                className="h-12 px-6 text-base font-semibold"
              >
                <Link to="/afiliados">
                  Entrar por convite
                  <ArrowRight className="ml-2 h-4 w-4" />
                </Link>
              </Button>
            )}
            <Button asChild size="lg" variant="outline" className="h-12 px-6 border-primary/30">
              <Link to="/auth" search={{ tab: "signin" } as any}>Já tenho conta</Link>
            </Button>
          </div>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-4 text-xs text-muted-foreground">
            <span className="flex items-center gap-1.5">
              <Check className="h-3.5 w-3.5 text-primary" />
              Sem cartão
            </span>
            <span className="flex items-center gap-1.5">
              <Check className="h-3.5 w-3.5 text-primary" />
              Setup em 5 min
            </span>
            <span className="flex items-center gap-1.5">
              <Check className="h-3.5 w-3.5 text-primary" />
              Cancele quando quiser
            </span>
          </div>
        </div>

        {/* Live dashboard preview */}
        <div className="relative mt-16 md:mt-20">
          <div className="absolute -inset-4 rounded-3xl bg-gradient-to-b from-primary/20 to-transparent blur-2xl" />
          <div className="relative rounded-2xl border border-primary/20 bg-card/50 p-2 shadow-[0_0_80px_oklch(0.72_0.19_155/0.25)] backdrop-blur">
            <div className="rounded-xl bg-[oklch(0.13_0.02_265)] p-4 md:p-6">
              <div className="mb-4 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div className="h-2.5 w-2.5 rounded-full bg-primary" />
                  <span className="text-xs font-medium text-muted-foreground">
                    Ao vivo · últimos 30 dias
                  </span>
                </div>
                <Badge className="bg-primary/15 text-primary hover:bg-primary/20">DEMO</Badge>
              </div>
              <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                <LiveStat label="Receita" value={41230} prefix="R$ " delta="+24%" icon={DollarSign} />
                <LiveStat label="Gasto" value={8570} prefix="R$ " delta="-5%" icon={LineChart} />
                <LiveStat label="Conversões" value={312} delta="+16%" icon={MousePointerClick} />
                <LiveStat label="ROAS" value={5} suffix="x" delta="+18%" icon={TrendingUp} />
              </div>
              <div className="mt-6 overflow-hidden rounded-lg border border-primary/10">
                <img
                  src={dashboardPreview}
                  alt="Prévia do dashboard NerTracker: ROAS, receita, gasto e campanhas com atribuição multi-modelo"
                  width={1600}
                  height={1008}
                  className="w-full"
                />
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

function TrustLogos() {
  const brands = ["Hotmart", "Kiwify", "Stripe", "Mercado Pago", "Meta", "Google Ads", "TikTok", "Eduzz", "PagSeguro", "TikTok Ads"];
  return (
    <section className="border-y border-border/40 bg-card/20 py-10">
      <div className="mx-auto max-w-6xl px-6">
        <p className="mb-6 text-center text-xs uppercase tracking-widest text-muted-foreground">
          Integrado com plataformas usadas por +10.000 infoprodutores
        </p>
        <AutoCarousel
          delay={2200}
          itemClassName="basis-1/2 sm:basis-1/3 md:basis-1/4 lg:basis-1/6"
        >
          {brands.map((b) => (
            <div
              key={b}
              className="flex h-14 items-center justify-center rounded-lg border border-border/50 bg-card/40 text-sm font-semibold text-muted-foreground transition hover:border-primary/40 hover:text-foreground"
            >
              {b}
            </div>
          ))}
        </AutoCarousel>
      </div>
    </section>
  );
}

function ProblemSection() {
  const items = [
    { bad: "Planilha manual toda segunda", good: "Dashboard atualizado a cada segundo" },
    { bad: "Não sei qual criativo vendeu", good: "Cada venda amarrada ao UTM de origem" },
    { bad: "Meta diz X, Hotmart diz Y", good: "Fonte única da verdade por atribuição" },
    { bad: "Assinatura de webhook quebrada", good: "HMAC validado + idempotência automática" },
    { bad: "Relatório sai atrasado", good: "ROAS em tempo real, sem sync" },
  ];
  return (
    <section className="py-20 md:py-28">
      <div className="mx-auto max-w-5xl px-6">
        <div className="text-center">
          <span className="text-xs font-bold uppercase tracking-widest text-primary">O problema</span>
          <h2 className="mt-3 text-3xl font-bold md:text-5xl">
            Você gasta R$ 10k/mês em anúncios,
            <br />
            <span className="text-primary">mas não sabe o que funciona.</span>
          </h2>
        </div>
        <div className="mt-14">
          <AutoCarousel itemClassName="md:basis-1/2">
            {items.map((i) => (
              <div
                key={i.bad}
                className="h-full grid grid-cols-1 gap-3 rounded-xl border border-border/60 bg-card/40 p-5 md:grid-cols-2"
              >
                <div className="flex items-start gap-3 text-muted-foreground line-through decoration-destructive/60">
                  <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-destructive/15 text-destructive">
                    ✕
                  </span>
                  <span className="text-sm">{i.bad}</span>
                </div>
                <div className="flex items-start gap-3">
                  <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-primary/20 text-primary">
                    <Check className="h-3 w-3" />
                  </span>
                  <span className="text-sm font-medium">{i.good}</span>
                </div>
              </div>
            ))}
          </AutoCarousel>
        </div>
      </div>
    </section>
  );
}

const featureList = [
  { icon: Target, title: "UTM tracking automático", desc: "Pixel leve (2KB) captura clique, visitor ID e device, amarrando à conversão final." },
  { icon: Webhook, title: "Webhooks assinados", desc: "Hotmart, Kiwify, Stripe e Mercado Pago com HMAC, idempotência por event id e replays auditáveis." },
  { icon: BarChart3, title: "Atribuição multi-modelo", desc: "Last-click, first-click ou linear — configurável por projeto sem tocar em código." },
  { icon: Bot, title: "Assistente com 10 IAs", desc: "OpenAI, Anthropic, Gemini, Groq, DeepSeek e mais. Chaves cifradas com AES-256-GCM." },
  { icon: Activity, title: "Dashboard em tempo real", desc: "ROAS, receita e gasto por campanha, plataforma e período — sem espera de sync." },
  { icon: ShieldCheck, title: "LGPD nativa", desc: "Solicitação de dados, expurgo e auditoria completa por request." },
];

function Features() {
  return (
    <section id="features" className="border-t border-border/60 bg-card/10 py-24">
      <div className="mx-auto max-w-6xl px-6">
        <div className="mx-auto max-w-2xl text-center">
          <span className="text-xs font-bold uppercase tracking-widest text-primary">Recursos</span>
          <h2 className="mt-3 text-3xl font-bold tracking-tight md:text-5xl">
            Tudo pra medir de verdade
          </h2>
          <p className="mt-4 text-muted-foreground">
            Do clique à conversão. Do gasto ao lucro. Sem planilha, sem gambiarra.
          </p>
        </div>
        <div className="mt-14">
          <AutoCarousel itemClassName="md:basis-1/2 lg:basis-1/3">
            {featureList.map((f) => (
              <Card
                key={f.title}
                className="group relative h-full overflow-hidden border-border/60 transition hover:border-primary/40"
              >
                <div className="pointer-events-none absolute -right-8 -top-8 h-24 w-24 rounded-full bg-primary/10 blur-2xl opacity-50 transition-opacity group-hover:opacity-100" />
                <CardContent className="relative p-6">
                  <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-lg bg-primary/15 text-primary">
                    <f.icon className="h-5 w-5" />
                  </div>
                  <div className="text-base font-semibold">{f.title}</div>
                  <div className="mt-2 text-sm text-muted-foreground">{f.desc}</div>
                </CardContent>
              </Card>
            ))}
          </AutoCarousel>
        </div>
      </div>
    </section>
  );
}

function DashboardShowcase() {
  return (
    <section id="dashboard" className="border-t border-border/60 py-24">
      <div className="mx-auto grid max-w-6xl gap-10 px-6 lg:grid-cols-2 lg:items-center">
        <div>
          <span className="text-xs font-bold uppercase tracking-widest text-primary">Dashboard</span>
          <h2 className="mt-3 text-3xl font-bold tracking-tight md:text-5xl">
            Números claros.
            <br />
            <span className="text-primary">Decisão em 1 minuto.</span>
          </h2>
          <p className="mt-5 text-muted-foreground">
            Um painel só, com os KPIs que importam: ROAS por campanha, custo por lead, ticket
            médio, LTV e a curva de receita ao vivo. Filtros por data, plataforma e criativo.
          </p>
          <ul className="mt-6 space-y-3 text-sm">
            {[
              "Comparação automática vs. período anterior",
              "Drill-down do canal ao criativo",
              "Alertas quando o ROAS cai abaixo do limite",
              "Export CSV/JSON com um clique",
            ].map((li) => (
              <li key={li} className="flex items-center gap-3">
                <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-primary/15 text-primary">
                  <Check className="h-3.5 w-3.5" />
                </span>
                <span>{li}</span>
              </li>
            ))}
          </ul>
          <div className="mt-8">
            <Button asChild size="lg" className="shadow-[0_0_24px_oklch(0.72_0.19_155/0.4)]">
              <Link to="/auth" search={{ tab: "signup" } as never}>
                Ver meu dashboard <ArrowRight className="ml-2 h-4 w-4" />
              </Link>
            </Button>
          </div>
        </div>
        <div className="relative">
          <div className="absolute -inset-6 rounded-3xl bg-primary/15 blur-3xl" />
          <div className="relative overflow-hidden rounded-xl border border-primary/20 shadow-[0_0_60px_oklch(0.72_0.19_155/0.25)]">
            <img
              src={dashboardPreview}
              alt="Dashboard NerTracker com métricas de ROAS"
              width={1600}
              height={1008}
              loading="lazy"
              className="w-full"
            />
          </div>
        </div>
      </div>
    </section>
  );
}

function HowItWorks() {
  const steps = [
    { n: "01", icon: Rocket, title: "Cria sua conta", desc: "1 minuto. Sem cartão, sem burocracia." },
    { n: "02", icon: Layers, title: "Cola o pixel", desc: "1 linha de <script> no seu checkout ou landing." },
    { n: "03", icon: Webhook, title: "Conecta webhook", desc: "Copia a URL, cola no Hotmart / Stripe / Kiwify." },
    { n: "04", icon: Sparkles, title: "Vê o ROAS real", desc: "Dashboard atualiza automaticamente a cada venda." },
  ];
  return (
    <section className="border-t border-border/60 bg-card/10 py-24">
      <div className="mx-auto max-w-6xl px-6">
        <div className="mx-auto max-w-2xl text-center">
          <span className="text-xs font-bold uppercase tracking-widest text-primary">Como funciona</span>
          <h2 className="mt-3 text-3xl font-bold tracking-tight md:text-5xl">
            Do zero ao ROAS em <span className="text-primary">4 passos</span>
          </h2>
        </div>
        <div className="mt-14">
          <AutoCarousel itemClassName="md:basis-1/2 lg:basis-1/4" delay={4200}>
            {steps.map((s) => (
              <div
                key={s.n}
                className="relative h-full rounded-xl border border-border/60 bg-card/40 p-6 transition hover:border-primary/40"
              >
                <div className="mb-3 text-xs font-mono font-bold text-primary/60">{s.n}</div>
                <div className="mb-3 grid h-10 w-10 place-items-center rounded-lg bg-primary/15 text-primary">
                  <s.icon className="h-5 w-5" />
                </div>
                <div className="text-base font-semibold">{s.title}</div>
                <div className="mt-1.5 text-sm text-muted-foreground">{s.desc}</div>
              </div>
            ))}
          </AutoCarousel>
        </div>
      </div>
    </section>
  );
}

function Integrations() {
  const groups = [
    { title: "Pagamento", items: ["Hotmart", "Kiwify", "Stripe", "Mercado Pago", "Eduzz", "PagSeguro"] },
    { title: "Anúncios", items: ["Meta Ads", "Google Ads", "TikTok Ads", "Kwai", "Taboola", "Outbrain"] },
    { title: "IA", items: ["OpenAI", "Anthropic", "Gemini", "Groq", "DeepSeek", "Mistral"] },
  ];
  return (
    <section id="integracoes" className="border-t border-border/60 py-24">
      <div className="mx-auto max-w-6xl px-6">
        <div className="mx-auto max-w-2xl text-center">
          <span className="text-xs font-bold uppercase tracking-widest text-primary">Integrações</span>
          <h2 className="mt-3 text-3xl font-bold tracking-tight md:text-5xl">
            Conecta onde você já vende
          </h2>
          <p className="mt-4 text-muted-foreground">
            Webhooks nativos, sem Zapier, sem código.
          </p>
        </div>
        <div className="mt-14">
          <AutoCarousel itemClassName="md:basis-1/2 lg:basis-1/3">
            {groups.map((g) => (
              <div key={g.title} className="h-full rounded-xl border border-border/60 bg-card/40 p-6">
                <div className="mb-4 text-xs font-bold uppercase tracking-widest text-primary">
                  {g.title}
                </div>
                <ul className="space-y-2">
                  {g.items.map((i) => (
                    <li key={i} className="flex items-center gap-2 text-sm">
                      <Check className="h-3.5 w-3.5 text-primary" />
                      {i}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </AutoCarousel>
        </div>
      </div>
    </section>
  );
}

function Testimonials() {
  const items = [
    {
      quote:
        "Depois do NerTracker parei de usar 3 planilhas. O ROAS por criativo mostrou que 20% do gasto valia 80% da receita.",
      author: "Camila R.",
      role: "Infoprodutora — R$ 400k/mês",
    },
    {
      quote:
        "Coloquei o pixel em 5 min e o webhook do Hotmart em 2. Nunca mais discuti atribuição com meu gestor de tráfego.",
      author: "Diego M.",
      role: "Media Buyer",
    },
    {
      quote:
        "O assistente com IA sugere quais campanhas cortar antes da reunião de segunda. Vale o preço só por isso.",
      author: "Larissa S.",
      role: "Head of Growth",
    },
  ];
  return (
    <section className="border-t border-border/60 bg-card/10 py-24">
      <div className="mx-auto max-w-6xl px-6">
        <div className="mx-auto max-w-2xl text-center">
          <span className="text-xs font-bold uppercase tracking-widest text-primary">Prova</span>
          <h2 className="mt-3 text-3xl font-bold tracking-tight md:text-5xl">
            Times que já param de adivinhar
          </h2>
        </div>
        <div className="mt-14">
          <AutoCarousel itemClassName="md:basis-1/2 lg:basis-1/3">
            {items.map((t) => (
              <Card key={t.author} className="h-full border-border/60 bg-card/60">
                <CardContent className="p-6">
                  <div className="mb-3 flex gap-0.5 text-primary">
                    {Array.from({ length: 5 }).map((_, i) => (
                      <Star key={i} className="h-4 w-4 fill-primary" />
                    ))}
                  </div>
                  <p className="text-sm leading-relaxed">"{t.quote}"</p>
                  <div className="mt-4 flex items-center gap-3 border-t border-border/60 pt-4">
                    <div className="grid h-9 w-9 place-items-center rounded-full bg-primary/15 text-primary font-bold">
                      {t.author[0]}
                    </div>
                    <div>
                      <div className="text-sm font-semibold">{t.author}</div>
                      <div className="text-xs text-muted-foreground">{t.role}</div>
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))}
          </AutoCarousel>
        </div>
      </div>
    </section>
  );
}

function Pricing() {
  const { ref: inviteRef, inv: inviteToken } = Route.useSearch();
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
      features: [
        "Projetos ilimitados",
        "Eventos ilimitados",
        "10 provedores de IA",
        "Webhooks assinados",
        "Retenção de 24 meses",
        "Suporte prioritário",
      ],
      cta: "Assinar Pro",
      highlight: true,
    },
  ];
  return (
    <section id="pricing" className="border-t border-border/60 py-24">
      <div className="mx-auto max-w-6xl px-6">
        <div className="mx-auto max-w-2xl text-center">
          <span className="text-xs font-bold uppercase tracking-widest text-primary">Preços</span>
          <h2 className="mt-3 text-3xl font-bold tracking-tight md:text-5xl">
            Planos simples e honestos
          </h2>
          <p className="mt-4 text-muted-foreground">
            Sem letra miúda. Cancele quando quiser.
          </p>
        </div>
        <div className="mx-auto mt-14 grid max-w-3xl gap-4 md:grid-cols-2">
          {plans.map((p) => (
            <Card
              key={p.name}
              className={
                p.highlight
                  ? "relative border-primary/60 bg-card/70 shadow-[0_0_40px_oklch(0.72_0.19_155/0.25)]"
                  : "border-border/60 bg-card/40"
              }
            >
              {p.highlight && (
                <span className="absolute -top-3 left-1/2 -translate-x-1/2 rounded-full bg-primary px-3 py-1 text-xs font-bold text-primary-foreground shadow-[0_0_16px_oklch(0.72_0.19_155/0.6)]">
                  MAIS POPULAR
                </span>
              )}
              <CardContent className="p-8">
                <div className="text-lg font-semibold">{p.name}</div>
                <div className="mt-4 flex items-baseline gap-1">
                  <span className="text-5xl font-black tracking-tight">{p.price}</span>
                  <span className="text-muted-foreground">/mês</span>
                </div>
                <p className="mt-2 text-sm text-muted-foreground">{p.desc}</p>
                <ul className="mt-6 space-y-3 text-sm">
                  {p.features.map((f) => (
                    <li key={f} className="flex items-center gap-3">
                      <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-primary/15 text-primary">
                        <Check className="h-3 w-3" />
                      </span>
                      {f}
                    </li>
                  ))}
                </ul>
                <Button
                  asChild
                  className={
                    "mt-8 w-full h-11 " +
                    (p.highlight ? "shadow-[0_0_24px_oklch(0.72_0.19_155/0.4)]" : "")
                  }
                  variant={p.highlight ? "default" : "outline"}
                >
                  <Link
                    to="/auth"
                    search={
                      (inviteRef ? { tab: "signup", ref: inviteRef, inv: inviteToken } : { tab: "signin" }) as never
                    }
                  >
                    {inviteRef ? p.cta : "Entrar"}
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

function FAQ() {
  const items = [
    {
      q: "Preciso saber programar pra instalar?",
      a: "Não. É 1 linha de <script> no seu checkout ou landing. Se usa Hotmart, Kiwify ou Stripe, é só copiar/colar a URL do webhook.",
    },
    {
      q: "Meus dados ficam onde?",
      a: "No Brasil, em infraestrutura Supabase (Cloud). Você pode solicitar export ou expurgo LGPD direto no painel.",
    },
    {
      q: "Funciona pra tráfego pago no Meta e Google?",
      a: "Sim. Basta usar UTMs padrão nos anúncios — a atribuição do clique à venda é automática.",
    },
    {
      q: "Posso cancelar quando quiser?",
      a: "Pode. O Pro é mensal, sem fidelidade. Free continua funcionando pra sempre.",
    },
  ];
  return (
    <section id="faq" className="border-t border-border/60 bg-card/10 py-24">
      <div className="mx-auto max-w-5xl px-6">
        <div className="text-center">
          <span className="text-xs font-bold uppercase tracking-widest text-primary">FAQ</span>
          <h2 className="mt-3 text-3xl font-bold tracking-tight md:text-5xl">
            Perguntas frequentes
          </h2>
        </div>
        <div className="mt-12">
          <AutoCarousel itemClassName="md:basis-1/2" delay={5200}>
            {items.map((i) => (
              <div
                key={i.q}
                className="flex h-full flex-col rounded-xl border border-border/60 bg-card/40 p-6 transition hover:border-primary/40"
              >
                <div className="flex items-start justify-between gap-4 font-semibold">
                  <span>{i.q}</span>
                  <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-primary/15 text-primary">
                    ?
                  </span>
                </div>
                <p className="mt-3 text-sm text-muted-foreground">{i.a}</p>
              </div>
            ))}
          </AutoCarousel>
        </div>
      </div>
    </section>
  );
}

function FinalCta() {
  return (
    <section className="border-t border-border/60 py-24">
      <div className="mx-auto max-w-4xl px-6">
        <div className="relative overflow-hidden rounded-3xl border border-primary/30 bg-gradient-to-br from-primary/10 to-transparent p-10 text-center md:p-16">
          <div className="absolute -inset-24 -z-10 rounded-full bg-primary/20 blur-3xl" />
          <Zap className="mx-auto h-12 w-12 text-primary" />
          <h2 className="mt-6 text-3xl font-bold tracking-tight md:text-5xl">
            Pare de adivinhar.
            <br />
            <span className="text-primary">Comece a medir.</span>
          </h2>
          <p className="mx-auto mt-4 max-w-xl text-muted-foreground">
            Instale o pixel em 30 segundos. Veja o ROAS real de cada campanha ainda hoje.
          </p>
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            <Button asChild size="lg" className="h-12 px-8 shadow-[0_0_32px_oklch(0.72_0.19_155/0.5)]">
              <Link to="/auth" search={{ tab: "signup" } as never}>
                Criar conta grátis
                <ArrowRight className="ml-2 h-4 w-4" />
              </Link>
            </Button>
            <Button asChild size="lg" variant="outline" className="h-12 px-8 border-primary/30">
              <Link to="/auth" search={{ tab: "signin" } as any}>Entrar</Link>
            </Button>
          </div>
          <div className="mt-6 flex flex-wrap justify-center gap-6 text-xs text-muted-foreground">
            <span className="flex items-center gap-1.5">
              <Users className="h-3.5 w-3.5 text-primary" /> +10.000 usuários
            </span>
            <span className="flex items-center gap-1.5">
              <Clock className="h-3.5 w-3.5 text-primary" /> Setup em 5 min
            </span>
            <span className="flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5 text-primary" /> LGPD nativa
            </span>
          </div>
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
          <div className="flex h-6 w-6 items-center justify-center rounded bg-primary text-primary-foreground text-xs font-black">
            N
          </div>
          <span>© {new Date().getFullYear()} NerTracker · Todos os direitos reservados.</span>
        </div>
        <div className="flex flex-wrap justify-center gap-x-5 gap-y-2">
          <a href="#features" className="hover:text-foreground">Recursos</a>
          <a href="#pricing" className="hover:text-foreground">Planos</a>
          <a href="#faq" className="hover:text-foreground">FAQ</a>
          <Link to="/lgpd" className="hover:text-foreground">Privacidade / LGPD</Link>
          <Link to="/auth" search={{ tab: "signin" } as any} className="hover:text-foreground">Entrar</Link>
        </div>
      </div>
    </footer>
  );
}
