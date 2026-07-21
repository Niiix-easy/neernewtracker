/**
 * /alertas-vendas — Regras de queda por marketplace + histórico de avaliações
 * (Fase 3). Suporta notificações Slack/email e mostra as últimas avaliações
 * feitas pelo cron ou manualmente.
 */
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { AlertTriangle, Plus, Play, Trash2, TrendingDown, History, Mail, Slack } from "lucide-react";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  listSalesAlertRules, saveSalesAlertRule, deleteSalesAlertRule,
  evaluateSalesDrops, listAlertEvaluations,
} from "@/lib/marketplace-analytics.functions";
import { toast } from "sonner";

export const Route = createFileRoute("/_authenticated/alertas-vendas")({
  head: () => ({ meta: [{ title: "Alertas de vendas — NerTracker" }] }),
  component: AlertasVendasPage,
});

const PLATFORMS = ["shopify", "woocommerce", "nuvemshop", "hotmart", "kiwify", "eduzz", "mercadolivre", "shopee"];
const fmt = (v: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(v);

function AlertasVendasPage() {
  const qc = useQueryClient();
  const listFn = useServerFn(listSalesAlertRules);
  const saveFn = useServerFn(saveSalesAlertRule);
  const delFn = useServerFn(deleteSalesAlertRule);
  const evalFn = useServerFn(evaluateSalesDrops);
  const evalsFn = useServerFn(listAlertEvaluations);

  const { data: rules = [] } = useQuery({ queryKey: ["sales-rules"], queryFn: () => listFn() });
  const [historyDays, setHistoryDays] = useState(30);
  const [onlyAlerts, setOnlyAlerts] = useState(false);
  const { data: history = [], refetch: refetchHistory } = useQuery({
    queryKey: ["sales-evals", historyDays, onlyAlerts],
    queryFn: () => evalsFn({ data: { days: historyDays, onlyAlerts, limit: 200 } }),
  });

  const [platform, setPlatform] = useState("shopify");
  const [threshold, setThreshold] = useState(30);
  const [windowDays, setWindowDays] = useState(7);
  const [cooldownMin, setCooldownMin] = useState(360);
  const [intervalMin, setIntervalMin] = useState(1440);
  const [notifySlack, setNotifySlack] = useState(true);
  const [notifyEmail, setNotifyEmail] = useState(false);
  const [emailTo, setEmailTo] = useState("");

  const save = useMutation({
    mutationFn: (input: any) => saveFn({ data: input }),
    onSuccess: () => {
      toast.success("Regra salva");
      qc.invalidateQueries({ queryKey: ["sales-rules"] });
    },
    onError: (e: any) => toast.error(e.message),
  });

  const remove = useMutation({
    mutationFn: (id: string) => delFn({ data: { id } }),
    onSuccess: () => {
      toast.success("Regra removida");
      qc.invalidateQueries({ queryKey: ["sales-rules"] });
    },
  });

  const evaluate = useMutation({
    mutationFn: () => evalFn({ data: { source: "manual" } }),
    onSuccess: (r: any) => {
      const alerts = r?.filter?.((x: any) => x.alert).length ?? 0;
      toast.success(`Avaliação concluída — ${alerts} alerta(s)`);
      refetchHistory();
    },
    onError: (e: any) => toast.error(e.message),
  });

  const testRule = useMutation({
    mutationFn: (ruleId: string) => evalFn({ data: { source: "manual", dryRun: true, ruleId } }),
    onSuccess: (r: any) => {
      const first = r?.[0];
      if (!first) return toast.info("Sem dados para avaliar.");
      toast[first.alert ? "warning" : "success"](
        `Simulação: ${first.drop_pct}% (limite ${first.threshold_pct}%) — ${first.alert ? "acionaria" : "não acionaria"}`,
      );
    },
    onError: (e: any) => toast.error(e.message),
  });


  return (
    <div>
      <PageHeader
        title="Alertas de queda de vendas"
        description="Configure limiares por marketplace, ative notificações e veja o histórico das avaliações executadas pelo cron ou manualmente."
        actions={
          <Button size="sm" onClick={() => evaluate.mutate()} disabled={evaluate.isPending}>
            <Play className="mr-2 h-4 w-4" /> {evaluate.isPending ? "Avaliando…" : "Executar avaliação"}
          </Button>
        }
      />

      <div className="mb-6 grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Plus className="h-4 w-4" /> Nova regra
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div>
              <Label>Marketplace</Label>
              <Select value={platform} onValueChange={setPlatform}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {PLATFORMS.map((p) => (
                    <SelectItem key={p} value={p} className="capitalize">{p}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <Label>Limiar (%)</Label>
                <Input type="number" min={1} max={100} value={threshold}
                  onChange={(e) => setThreshold(Number(e.target.value))} />
              </div>
              <div>
                <Label>Janela (dias)</Label>
                <Input type="number" min={1} max={60} value={windowDays}
                  onChange={(e) => setWindowDays(Number(e.target.value))} />
              </div>
              <div>
                <Label>Cooldown (min)</Label>
                <Input type="number" min={0} max={10080} value={cooldownMin}
                  onChange={(e) => setCooldownMin(Number(e.target.value))} />
              </div>
            </div>
            <div>
              <Label>Intervalo entre execuções (min) — cadência da regra</Label>
              <Input type="number" min={15} max={43200} value={intervalMin}
                onChange={(e) => setIntervalMin(Number(e.target.value))} />
              <p className="mt-1 text-xs text-muted-foreground">
                Ex.: 60 = de hora em hora · 1440 = diário · 10080 = semanal.
              </p>
            </div>

            <div className="rounded border p-3 space-y-2">
              <div className="flex items-center justify-between">
                <Label className="flex items-center gap-2"><Slack className="h-4 w-4" /> Notificar por Slack</Label>
                <Switch checked={notifySlack} onCheckedChange={setNotifySlack} />
              </div>
              <div className="flex items-center justify-between">
                <Label className="flex items-center gap-2"><Mail className="h-4 w-4" /> Notificar por email</Label>
                <Switch checked={notifyEmail} onCheckedChange={setNotifyEmail} />
              </div>
              {notifyEmail && (
                <Input placeholder="destino@dominio.com" type="email" value={emailTo}
                  onChange={(e) => setEmailTo(e.target.value)} />
              )}
              <p className="text-xs text-muted-foreground">
                Slack usa o webhook configurado em <b>/admin/alert-destinations</b> (chave <code>marketplace_sales</code>).
              </p>
            </div>
            <Button className="w-full" disabled={save.isPending}
              onClick={() => save.mutate({
                platform, threshold_pct: threshold, window_days: windowDays,
                enabled: true, notify_slack: notifySlack, notify_email: notifyEmail,
                email_to: emailTo || null, min_notify_interval_minutes: cooldownMin,
                check_interval_minutes: intervalMin,
              })}>
              Salvar regra
            </Button>

          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <AlertTriangle className="h-4 w-4 text-yellow-500" /> Como funciona
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm text-muted-foreground">
            <p>Um cron diário (09:00) avalia todas as regras ativas comparando a janela atual com a anterior de mesmo tamanho.</p>
            <p>Se a queda &ge; limiar, dispara Slack/email (respeitando o cooldown) e registra o evento no histórico abaixo.</p>
            <p>Você também pode disparar manualmente pelo botão <b>Executar avaliação</b>.</p>
          </CardContent>
        </Card>
      </div>

      <Card className="mb-6">
        <CardHeader><CardTitle className="text-base">Regras configuradas</CardTitle></CardHeader>
        <CardContent className="p-0">
          {rules.length === 0 ? (
            <p className="p-8 text-center text-sm text-muted-foreground">Nenhuma regra ainda.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Marketplace</TableHead>
                  <TableHead className="text-right">Limiar</TableHead>
                  <TableHead className="text-right">Janela</TableHead>
                  <TableHead className="text-right">Cadência</TableHead>
                  <TableHead>Canais</TableHead>
                  <TableHead>Ativa</TableHead>
                  <TableHead>Próx. execução</TableHead>
                  <TableHead>Último alerta</TableHead>
                  <TableHead className="text-right">Ações</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rules.map((r: any) => (
                  <TableRow key={r.id}>
                    <TableCell className="font-medium capitalize">{r.platform}</TableCell>
                    <TableCell className="text-right">{Number(r.threshold_pct)}%</TableCell>
                    <TableCell className="text-right">{r.window_days}d</TableCell>
                    <TableCell className="text-right text-xs">{r.check_interval_minutes ?? 1440}min</TableCell>
                    <TableCell className="text-xs">
                      {r.notify_slack && <Badge variant="outline" className="mr-1">Slack</Badge>}
                      {r.notify_email && <Badge variant="outline">Email</Badge>}
                    </TableCell>
                    <TableCell>
                      <Switch checked={r.enabled} onCheckedChange={(v) => save.mutate({ ...r, enabled: v })} />
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {r.next_run_at ? new Date(r.next_run_at).toLocaleString("pt-BR") : "—"}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {r.last_notified_at ? new Date(r.last_notified_at).toLocaleString("pt-BR") : "nunca"}
                      {r.last_drop_pct ? ` (${Number(r.last_drop_pct).toFixed(1)}%)` : ""}
                    </TableCell>
                    <TableCell className="text-right space-x-1">
                      <Button size="sm" variant="outline"
                        disabled={testRule.isPending}
                        onClick={() => testRule.mutate(r.id)}>
                        Testar
                      </Button>
                      <Button size="icon" variant="ghost" onClick={() => remove.mutate(r.id)}>
                        <Trash2 className="h-4 w-4 text-destructive" />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>


      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <History className="h-4 w-4" /> Histórico recente
              <a href="/alertas-vendas/historico" className="ml-3 text-xs text-primary underline">
                ver histórico completo →
              </a>
            </CardTitle>

            <div className="flex items-center gap-2">
              {[7, 30, 90].map((d) => (
                <Button key={d} size="sm" variant={historyDays === d ? "default" : "outline"}
                  onClick={() => setHistoryDays(d)}>{d}d</Button>
              ))}
              <div className="ml-3 flex items-center gap-2 text-sm">
                <Switch checked={onlyAlerts} onCheckedChange={setOnlyAlerts} />
                <span>Só alertas</span>
              </div>
            </div>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {history.length === 0 ? (
            <p className="p-8 text-center text-sm text-muted-foreground">
              Nenhuma avaliação no período. Execute manualmente ou aguarde o cron diário.
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Quando</TableHead>
                  <TableHead>Marketplace</TableHead>
                  <TableHead>Origem</TableHead>
                  <TableHead className="text-right">Janela</TableHead>
                  <TableHead className="text-right">Anterior</TableHead>
                  <TableHead className="text-right">Atual</TableHead>
                  <TableHead className="text-right">Queda</TableHead>
                  <TableHead>Alerta</TableHead>
                  <TableHead>Canais</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {history.map((e: any) => (
                  <TableRow key={e.id}>
                    <TableCell className="text-xs">{new Date(e.evaluated_at).toLocaleString("pt-BR")}</TableCell>
                    <TableCell className="capitalize">{e.platform}</TableCell>
                    <TableCell className="text-xs">
                      <Badge variant="outline">{e.source}</Badge>
                    </TableCell>
                    <TableCell className="text-right">{e.window_days}d</TableCell>
                    <TableCell className="text-right">{fmt(Number(e.previous_gross))}</TableCell>
                    <TableCell className="text-right">{fmt(Number(e.current_gross))}</TableCell>
                    <TableCell className="text-right font-semibold">{Number(e.drop_pct).toFixed(1)}%</TableCell>
                    <TableCell>
                      {e.alert ? (
                        <Badge className="bg-destructive/15 text-destructive">
                          <TrendingDown className="mr-1 h-3 w-3" /> Sim
                        </Badge>
                      ) : (<Badge variant="secondary">OK</Badge>)}
                    </TableCell>
                    <TableCell className="text-xs">
                      {(e.notification_channels ?? []).length === 0
                        ? "—"
                        : (e.notification_channels ?? []).map((c: string) => (
                            <Badge key={c} variant="outline" className="mr-1">{c}</Badge>
                          ))}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
