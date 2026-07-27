import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Copy, Gift, Share2, Timer, Trophy, Users } from "lucide-react";
import { PageHeader } from "@/components/page-parts";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Badge } from "@/components/ui/badge";
import { getMyReferral, claimReferralReward } from "@/lib/referrals.functions";
import { buildInviteUrl, REFERRAL_CYCLE_DAYS, REFERRAL_GOAL } from "@/lib/referrals";

export const Route = createFileRoute("/_authenticated/afiliados")({
  head: () => ({
    meta: [
      { title: "Afiliado — NerTracker" },
      { name: "description", content: "Indique pelo seu link e ganhe assinaturas a cada 10 indicações em 30 dias." },
      { property: "og:title", content: "Programa de Afiliados — NerTracker" },
      { property: "og:description", content: "10 indicações em 30 dias = 1 assinatura. O ciclo não é cumulativo." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: AfiliadosPage,
});

type ReferralData = Awaited<ReturnType<typeof getMyReferral>>;

function fmt(d: number | string | null | undefined): string {
  if (d == null) return "—";
  const dt = new Date(d);
  return Number.isNaN(dt.getTime()) ? "—" : dt.toLocaleDateString("pt-BR");
}

function AfiliadosPage() {
  const [data, setData] = useState<ReferralData | null>(null);
  const [loading, setLoading] = useState(true);
  const [claiming, setClaiming] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      setData(await getMyReferral({ data: {} } as never));
    } catch (err) {
      toast.error(`Falha ao carregar afiliados: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, []);

  const link = useMemo(() => {
    if (!data?.code || typeof window === "undefined") return "";
    return buildInviteUrl(window.location.origin, data.code);
  }, [data?.code]);

  const current = data?.progress.current ?? null;
  const count = data?.progress.currentCount ?? 0;
  const pct = Math.min(100, Math.round((count / REFERRAL_GOAL) * 100));
  const daysLeft = current
    ? Math.max(0, Math.ceil((current.endsAt - Date.now()) / (24 * 60 * 60 * 1000)))
    : REFERRAL_CYCLE_DAYS;

  const copy = async () => {
    if (!link) return;
    await navigator.clipboard.writeText(link);
    toast.success("Link de afiliado copiado!");
  };

  const share = async () => {
    if (!link) return;
    const text = `Entra no NerTracker pelo meu convite: ${link}`;
    if (navigator.share) {
      try { await navigator.share({ title: "NerTracker", text, url: link }); } catch { /* cancelado */ }
    } else { await copy(); }
  };

  const claim = async () => {
    setClaiming(true);
    try {
      const res = await claimReferralReward({ data: {} } as never);
      if (res.granted) {
        toast.success(`Assinatura liberada até ${fmt(res.periodEnd)}!`);
        await load();
      } else {
        toast.info("Nenhuma recompensa disponível no momento.");
      }
    } catch (err) {
      toast.error(`Falha ao resgatar: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setClaiming(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="Afiliado"
        description={`Indique pelo seu link: a cada ${REFERRAL_GOAL} novos usuários em ${REFERRAL_CYCLE_DAYS} dias você ganha 1 assinatura. O ciclo não é cumulativo — se a meta não for batida na janela, o contador zera.`}
      />

      <Card className="mb-4">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Users className="h-5 w-5 text-primary" /> Seu link de afiliado
          </CardTitle>
          <CardDescription>
            O cadastro no NerTracker é apenas por convite — quem entrar por este link conta como sua indicação.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center gap-2">
          <Input readOnly value={link} className="min-w-[260px] flex-1 font-mono text-xs" data-testid="affiliate-link" />
          <Button variant="outline" onClick={() => void copy()} data-testid="affiliate-copy">
            <Copy className="mr-2 h-4 w-4" /> Copiar
          </Button>
          <Button onClick={() => void share()} data-testid="affiliate-share">
            <Share2 className="mr-2 h-4 w-4" /> Compartilhar
          </Button>
        </CardContent>
      </Card>

      <div className="mb-4 grid gap-4 md:grid-cols-3">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-1"><Trophy className="h-3.5 w-3.5" /> Ciclo atual</CardDescription>
            <CardTitle className="text-3xl" data-testid="affiliate-count">{count}/{REFERRAL_GOAL}</CardTitle>
          </CardHeader>
          <CardContent>
            <Progress value={pct} className="h-2" />
            <p className="mt-2 text-xs text-muted-foreground">
              Faltam {Math.max(0, REFERRAL_GOAL - count)} indicações para a próxima assinatura.
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-1"><Timer className="h-3.5 w-3.5" /> Prazo do ciclo</CardDescription>
            <CardTitle className="text-3xl">{daysLeft}d</CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            {current
              ? `Janela até ${fmt(current.endsAt)} — sem 10 indicações, o contador zera.`
              : `Nenhum ciclo aberto: a próxima indicação inicia uma janela de ${REFERRAL_CYCLE_DAYS} dias.`}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-1"><Gift className="h-3.5 w-3.5" /> Assinaturas ganhas</CardDescription>
            <CardTitle className="text-3xl">{data?.rewards.length ?? 0}</CardTitle>
          </CardHeader>
          <CardContent>
            <Button
              size="sm"
              disabled={!data?.claimable || claiming}
              onClick={() => void claim()}
              data-testid="affiliate-claim"
            >
              {claiming ? "Resgatando…" : data?.claimable ? `Resgatar ${data.claimable} assinatura(s)` : "Nada a resgatar"}
            </Button>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Histórico de ciclos</CardTitle>
          <CardDescription>Total de indicações válidas: {data?.progress.totalSignups ?? 0}</CardDescription>
        </CardHeader>
        <CardContent>
          {loading && <p className="text-sm text-muted-foreground">Carregando…</p>}
          {!loading && (data?.progress.cycles.length ?? 0) === 0 && (
            <p className="text-sm text-muted-foreground">Nenhum ciclo fechado ainda.</p>
          )}
          <ul className="space-y-2">
            {(data?.progress.cycles ?? []).slice().reverse().map((c, i) => (
              <li key={`${c.startedAt}-${i}`} className="flex flex-wrap items-center justify-between gap-2 rounded border p-2 text-sm">
                <span>{fmt(c.startedAt)} → {fmt(c.endsAt)}</span>
                <span className="text-muted-foreground">{c.count}/{REFERRAL_GOAL} indicações</span>
                <Badge variant={c.status === "rewarded" ? "default" : "secondary"}>
                  {c.status === "rewarded" ? "Assinatura ganha" : "Expirado (zerou)"}
                </Badge>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}
