import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { getMyReferral } from "@/lib/referrals.functions";
import {
  describeSignupBlock,
  describeSignupReason,
  INVITE_TTL_MS,
  REFERRAL_CYCLE_DAYS,
  REFERRAL_GOAL,
  REFERRED_ACCESS_MS,
} from "@/lib/referrals";

export const Route = createFileRoute("/_authenticated/afiliados-ciclos")({
  head: () => ({
    meta: [
      { title: "Convites e ciclos — NerTracker" },
      {
        name: "description",
        content:
          "Painel de convites e ciclos de indicação: cota de 10 em 30 dias, expiração do link e motivos de bloqueio.",
      },
    ],
  }),
  component: CiclosPage,
});

type Data = Awaited<ReturnType<typeof getMyReferral>>;

function dt(v: string | number | null | undefined): string {
  if (v == null) return "—";
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleString("pt-BR");
}

/** Motivo pelo qual novos convites/indicações estão bloqueados agora. */
function blockReason(data: Data | null, now: number): string | null {
  if (!data) return null;
  if (data.progress.currentCount >= REFERRAL_GOAL) {
    return `Cota de ${REFERRAL_GOAL} indicações atingida no ciclo — resgate a assinatura para iniciar um novo ciclo.`;
  }
  const active = (data.invites ?? []).find(
    (i) => !i.used_at && new Date(i.expires_at).getTime() > now,
  );
  if (!active) {
    return "Nenhum convite ativo: o último link expirou (TTL de 24 horas) ou já foi utilizado. Gere um novo link.";
  }
  return null;
}

function CiclosPage() {
  const [data, setData] = useState<Data | null>(null);
  const [loading, setLoading] = useState(true);
  const now = Date.now();

  useEffect(() => {
    (async () => {
      try {
        setData(await getMyReferral());
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Falha ao carregar ciclos.");
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const count = data?.progress.currentCount ?? 0;
  const pct = Math.min(100, Math.round((count / REFERRAL_GOAL) * 100));
  const block = blockReason(data, now);

  return (
    <div>
      <PageHeader
        title="Convites e ciclos"
        description={`Cota de ${REFERRAL_GOAL} indicações por janela de ${REFERRAL_CYCLE_DAYS} dias (não cumulativa). Link de convite expira em ${INVITE_TTL_MS / 3_600_000}h e concede ${REFERRED_ACCESS_MS / 60_000} minutos de acesso somente leitura.`}
      />

      {block ? (
        <Card className="mb-4 border-amber-500/40">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Motivo do bloqueio atual</CardTitle>
          </CardHeader>
          <CardContent className="text-sm text-muted-foreground">{block}</CardContent>
        </Card>
      ) : null}

      <div className="mb-4 grid gap-4 md:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Ciclo atual</CardDescription>
            <CardTitle className="text-3xl">
              {count}/{REFERRAL_GOAL}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <Progress value={pct} className="h-2" />
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Janela</CardDescription>
            <CardTitle className="text-3xl">{REFERRAL_CYCLE_DAYS}d</CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            {data?.progress.current ? `Termina em ${dt(data.progress.current.endsAt)}` : "Sem ciclo aberto"}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Ciclos fechados</CardDescription>
            <CardTitle className="text-3xl">{data?.progress.cycles.length ?? 0}</CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            {data?.progress.earnedRewards ?? 0} premiado(s)
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Convites emitidos</CardDescription>
            <CardTitle className="text-3xl">{data?.invites.length ?? 0}</CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">TTL de 24 horas, uso único</CardContent>
        </Card>
      </div>

      <Card className="mb-4">
        <CardHeader>
          <CardTitle className="text-base">Convites</CardTitle>
          <CardDescription>Cada link é de uso único e expira em 24 horas.</CardDescription>
        </CardHeader>
        <CardContent>
          {loading ? (
            <p className="text-sm text-muted-foreground">Carregando…</p>
          ) : (data?.invites.length ?? 0) === 0 ? (
            <p className="text-sm text-muted-foreground">Nenhum convite emitido ainda.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Token</TableHead>
                  <TableHead>Emitido</TableHead>
                  <TableHead>Expira</TableHead>
                  <TableHead>Situação</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data!.invites.map((i) => {
                  const expired = new Date(i.expires_at).getTime() <= now;
                  const status = i.used_at ? "Utilizado" : expired ? "Expirado (TTL 24h)" : "Ativo";
                  return (
                    <TableRow key={i.token}>
                      <TableCell className="font-mono text-xs">{i.token.slice(0, 10)}…</TableCell>
                      <TableCell className="text-xs">{dt(i.issued_at)}</TableCell>
                      <TableCell className="text-xs">{dt(i.expires_at)}</TableCell>
                      <TableCell>
                        <Badge variant={i.used_at ? "secondary" : expired ? "destructive" : "default"}>
                          {status}
                        </Badge>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Indicações do período</CardTitle>
          <CardDescription>
            Para cada indicação não contabilizada, mostramos a regra exata do bloqueio (cota, TTL
            expirado ou token já usado) e o correlation_id correspondente.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {(data?.signups.length ?? 0) === 0 ? (
            <p className="text-sm text-muted-foreground">Nenhuma indicação registrada.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Data</TableHead>
                  <TableHead>Validada em</TableHead>
                  <TableHead>Conta na cota</TableHead>
                  <TableHead>Regra / motivo</TableHead>
                  <TableHead>Correlation ID</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data!.signups.map((s) => {
                  const detail = describeSignupBlock(s, { quotaReached: count >= REFERRAL_GOAL });
                  return (
                    <TableRow key={s.id}>
                      <TableCell className="text-xs">{dt(s.created_at)}</TableCell>
                      <TableCell className="text-xs">{dt(s.validated_at)}</TableCell>
                      <TableCell>
                        <Badge variant={s.counted === false ? "destructive" : "default"}>
                          {s.counted === false ? "Não" : "Sim"}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-xs">
                        {s.counted === false ? (
                          <details>
                            <summary className="cursor-pointer">
                              <Badge variant="outline" className="mr-2">
                                {detail.ruleLabel}
                              </Badge>
                              {describeSignupReason(s.reason)}
                            </summary>
                            <p className="mt-2 max-w-[420px] text-muted-foreground">
                              {detail.explanation}
                            </p>
                          </details>
                        ) : (
                          "—"
                        )}
                      </TableCell>
                      <TableCell className="font-mono text-xs">{detail.correlationId}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

    </div>
  );
}
