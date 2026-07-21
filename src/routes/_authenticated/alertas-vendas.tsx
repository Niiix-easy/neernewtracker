/**
 * /alertas-vendas — Configuração e avaliação de alertas de queda (Fase 2).
 *
 * O usuário define regras por marketplace/conexão com limiar % e janela em
 * dias. A avaliação compara a janela atual vs a janela anterior e sinaliza
 * quando a queda supera o limiar.
 */
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { AlertTriangle, Plus, Play, Trash2, TrendingDown } from "lucide-react";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  listSalesAlertRules,
  saveSalesAlertRule,
  deleteSalesAlertRule,
  evaluateSalesDrops,
} from "@/lib/marketplace-analytics.functions";
import { toast } from "sonner";

export const Route = createFileRoute("/_authenticated/alertas-vendas")({
  head: () => ({ meta: [{ title: "Alertas de vendas — NerTracker" }] }),
  component: AlertasVendasPage,
});

const PLATFORMS = [
  "shopify",
  "woocommerce",
  "nuvemshop",
  "hotmart",
  "kiwify",
  "eduzz",
  "mercadolivre",
  "shopee",
];

const fmt = (v: number) =>
  new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(v);

function AlertasVendasPage() {
  const qc = useQueryClient();
  const listFn = useServerFn(listSalesAlertRules);
  const saveFn = useServerFn(saveSalesAlertRule);
  const delFn = useServerFn(deleteSalesAlertRule);
  const evalFn = useServerFn(evaluateSalesDrops);

  const { data: rules = [] } = useQuery({ queryKey: ["sales-rules"], queryFn: () => listFn() });
  const { data: evalResult, refetch: runEval, isFetching: evaluating } = useQuery({
    queryKey: ["sales-eval"],
    queryFn: () => evalFn(),
    enabled: false,
  });

  const [platform, setPlatform] = useState("shopify");
  const [threshold, setThreshold] = useState(30);
  const [window, setWindow] = useState(7);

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

  return (
    <div>
      <PageHeader
        title="Alertas de queda de vendas"
        description="Defina limiares de queda por marketplace e execute a avaliação para ver quais estão em alerta."
        actions={
          <Button size="sm" onClick={() => runEval()} disabled={evaluating}>
            <Play className="mr-2 h-4 w-4" /> {evaluating ? "Avaliando…" : "Executar avaliação"}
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
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PLATFORMS.map((p) => (
                    <SelectItem key={p} value={p} className="capitalize">
                      {p}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Limiar de queda (%)</Label>
                <Input
                  type="number"
                  min={1}
                  max={100}
                  value={threshold}
                  onChange={(e) => setThreshold(Number(e.target.value))}
                />
              </div>
              <div>
                <Label>Janela (dias)</Label>
                <Input
                  type="number"
                  min={1}
                  max={60}
                  value={window}
                  onChange={(e) => setWindow(Number(e.target.value))}
                />
              </div>
            </div>
            <Button
              className="w-full"
              onClick={() =>
                save.mutate({ platform, threshold_pct: threshold, window_days: window, enabled: true })
              }
              disabled={save.isPending}
            >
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
            <p>
              A avaliação compara o <b>faturamento bruto</b> da janela atual (ex: últimos 7 dias)
              com a janela anterior de mesmo tamanho.
            </p>
            <p>
              Se a queda for maior ou igual ao limiar configurado, a regra entra em{" "}
              <Badge className="bg-destructive/15 text-destructive">alerta</Badge> e o horário é
              registrado em <code className="text-xs">last_notified_at</code>.
            </p>
            <p>
              Um cron diário pode chamar <code className="text-xs">evaluateSalesDrops</code> para
              disparar notificações automáticas.
            </p>
          </CardContent>
        </Card>
      </div>

      <Card className="mb-6">
        <CardHeader>
          <CardTitle className="text-base">Regras configuradas</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {rules.length === 0 ? (
            <p className="p-8 text-center text-sm text-muted-foreground">
              Nenhuma regra ainda. Crie a primeira acima.
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Marketplace</TableHead>
                  <TableHead className="text-right">Limiar</TableHead>
                  <TableHead className="text-right">Janela</TableHead>
                  <TableHead>Ativa</TableHead>
                  <TableHead>Última queda</TableHead>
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
                    <TableCell>
                      <Switch
                        checked={r.enabled}
                        onCheckedChange={(v) =>
                          save.mutate({ ...r, enabled: v })
                        }
                      />
                    </TableCell>
                    <TableCell className="text-xs">
                      {r.last_drop_pct ? `${Number(r.last_drop_pct).toFixed(1)}%` : "—"}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {r.last_notified_at
                        ? new Date(r.last_notified_at).toLocaleString("pt-BR")
                        : "nunca"}
                    </TableCell>
                    <TableCell className="text-right">
                      <Button
                        size="icon"
                        variant="ghost"
                        onClick={() => remove.mutate(r.id)}
                      >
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

      {evalResult && evalResult.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <TrendingDown className="h-4 w-4 text-destructive" /> Resultado da última avaliação
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Marketplace</TableHead>
                  <TableHead className="text-right">Janela</TableHead>
                  <TableHead className="text-right">Anterior</TableHead>
                  <TableHead className="text-right">Atual</TableHead>
                  <TableHead className="text-right">Queda</TableHead>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {evalResult.map((r: any) => (
                  <TableRow key={r.rule_id}>
                    <TableCell className="font-medium capitalize">{r.platform}</TableCell>
                    <TableCell className="text-right">{r.window_days}d</TableCell>
                    <TableCell className="text-right">{fmt(r.previous)}</TableCell>
                    <TableCell className="text-right">{fmt(r.current)}</TableCell>
                    <TableCell className="text-right font-semibold">
                      {r.drop_pct.toFixed(1)}%
                    </TableCell>
                    <TableCell>
                      {r.alert ? (
                        <Badge className="bg-destructive/15 text-destructive">Em alerta</Badge>
                      ) : (
                        <Badge variant="secondary">OK</Badge>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
