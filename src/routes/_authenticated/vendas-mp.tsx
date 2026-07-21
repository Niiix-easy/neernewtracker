/**
 * /vendas-mp — Dashboard unificado multi-marketplace (Fase 2).
 *
 * 4 abas: Comparação lado-a-lado, Ranking de produtos, Estoque crítico,
 * Previsão de demanda com IA. Todos os dados vêm de server functions
 * autenticadas e respeitam RLS.
 */
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  BarChart3,
  Package,
  AlertTriangle,
  Sparkles,
  Loader2,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  getSalesComparison,
  getTopProducts,
  getStockAlerts,
  forecastDemand,
} from "@/lib/marketplace-analytics.functions";

export const Route = createFileRoute("/_authenticated/vendas-mp")({
  head: () => ({ meta: [{ title: "Vendas Multi-Marketplace — NerTracker" }] }),
  component: VendasMPPage,
});

const fmt = (v: number) =>
  new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(v);

function VendasMPPage() {
  const [days, setDays] = useState(30);

  return (
    <div>
      <PageHeader
        title="Vendas multi-marketplace"
        description="Comparação, ranking, estoque e previsão de demanda com IA em uma tela unificada."
      />

      <div className="mb-4 flex gap-2">
        {[7, 30, 90].map((d) => (
          <Button
            key={d}
            size="sm"
            variant={days === d ? "default" : "outline"}
            onClick={() => setDays(d)}
          >
            {d} dias
          </Button>
        ))}
      </div>

      <Tabs defaultValue="comparacao">
        <TabsList className="mb-4">
          <TabsTrigger value="comparacao">
            <BarChart3 className="mr-2 h-4 w-4" /> Comparação
          </TabsTrigger>
          <TabsTrigger value="ranking">
            <Package className="mr-2 h-4 w-4" /> Ranking
          </TabsTrigger>
          <TabsTrigger value="estoque">
            <AlertTriangle className="mr-2 h-4 w-4" /> Estoque
          </TabsTrigger>
          <TabsTrigger value="previsao">
            <Sparkles className="mr-2 h-4 w-4" /> Previsão IA
          </TabsTrigger>
        </TabsList>

        <TabsContent value="comparacao">
          <ComparisonTab days={days} />
        </TabsContent>
        <TabsContent value="ranking">
          <RankingTab days={days} />
        </TabsContent>
        <TabsContent value="estoque">
          <StockTab />
        </TabsContent>
        <TabsContent value="previsao">
          <ForecastTab days={days} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function ComparisonTab({ days }: { days: number }) {
  const fn = useServerFn(getSalesComparison);
  const { data = [], isLoading } = useQuery({
    queryKey: ["sales-comparison", days],
    queryFn: () => fn({ data: { days } }),
  });

  if (isLoading) return <p className="text-sm text-muted-foreground">Carregando…</p>;
  if (data.length === 0)
    return (
      <Card>
        <CardContent className="p-8 text-center text-sm text-muted-foreground">
          Nenhum pedido no período. Sincronize seus marketplaces em <b>/marketplaces</b>.
        </CardContent>
      </Card>
    );

  const maxGross = Math.max(...data.map((d: any) => d.gross), 1);

  return (
    <div className="space-y-4">
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {data.map((r: any) => (
          <Card key={r.platform}>
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center justify-between text-base capitalize">
                {r.platform}
                <Badge variant="secondary">{r.orders} pedidos</Badge>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              <Row label="Bruto" value={fmt(r.gross)} />
              <Row label="Taxas" value={`- ${fmt(r.fees)}`} />
              <Row label="Frete" value={`- ${fmt(r.shipping)}`} />
              <Row label="Líquido" value={fmt(r.net)} bold />
              <Row label="Ticket médio" value={fmt(r.avg_ticket)} />
              <Row
                label="Margem"
                value={`${r.margin_pct.toFixed(1)}%`}
                highlight={r.margin_pct >= 50 ? "good" : r.margin_pct < 20 ? "bad" : undefined}
              />
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full bg-primary"
                  style={{ width: `${(r.gross / maxGross) * 100}%` }}
                />
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Comparação detalhada</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Marketplace</TableHead>
                <TableHead className="text-right">Pedidos</TableHead>
                <TableHead className="text-right">Bruto</TableHead>
                <TableHead className="text-right">Taxas</TableHead>
                <TableHead className="text-right">Frete</TableHead>
                <TableHead className="text-right">Líquido</TableHead>
                <TableHead className="text-right">Margem %</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.map((r: any) => (
                <TableRow key={r.platform}>
                  <TableCell className="font-medium capitalize">{r.platform}</TableCell>
                  <TableCell className="text-right">{r.orders}</TableCell>
                  <TableCell className="text-right">{fmt(r.gross)}</TableCell>
                  <TableCell className="text-right text-destructive">- {fmt(r.fees)}</TableCell>
                  <TableCell className="text-right text-destructive">- {fmt(r.shipping)}</TableCell>
                  <TableCell className="text-right font-semibold">{fmt(r.net)}</TableCell>
                  <TableCell className="text-right">{r.margin_pct.toFixed(1)}%</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}

function RankingTab({ days }: { days: number }) {
  const fn = useServerFn(getTopProducts);
  const { data = [], isLoading } = useQuery({
    queryKey: ["top-products", days],
    queryFn: () => fn({ data: { days, limit: 20 } }),
  });

  if (isLoading) return <p className="text-sm text-muted-foreground">Carregando…</p>;
  if (data.length === 0)
    return (
      <Card>
        <CardContent className="p-8 text-center text-sm text-muted-foreground">
          Nenhum produto vendido no período.
        </CardContent>
      </Card>
    );

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Top 20 produtos ({days}d)</CardTitle>
      </CardHeader>
      <CardContent className="p-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-12">#</TableHead>
              <TableHead>Produto</TableHead>
              <TableHead>SKU</TableHead>
              <TableHead>Canais</TableHead>
              <TableHead className="text-right">Qtd</TableHead>
              <TableHead className="text-right">Receita</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.map((p: any, i: number) => (
              <TableRow key={`${p.sku}-${p.title}`}>
                <TableCell className="text-muted-foreground">{i + 1}</TableCell>
                <TableCell className="font-medium">{p.title}</TableCell>
                <TableCell className="text-xs text-muted-foreground">{p.sku || "—"}</TableCell>
                <TableCell className="text-xs">
                  {p.platforms.map((pl: string) => (
                    <Badge key={pl} variant="outline" className="mr-1 capitalize">
                      {pl}
                    </Badge>
                  ))}
                </TableCell>
                <TableCell className="text-right font-semibold">{p.qty}</TableCell>
                <TableCell className="text-right">{fmt(p.revenue)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

function StockTab() {
  const fn = useServerFn(getStockAlerts);
  const { data = [], isLoading } = useQuery({
    queryKey: ["stock-alerts"],
    queryFn: () => fn({ data: { threshold: 5 } }),
  });

  if (isLoading) return <p className="text-sm text-muted-foreground">Carregando…</p>;

  const zero = data.filter((p: any) => (p.stock ?? 0) === 0).length;
  const critical = data.filter((p: any) => (p.stock ?? 0) > 0 && (p.stock ?? 0) <= 5).length;

  return (
    <div className="space-y-4">
      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs uppercase text-muted-foreground">Sem estoque</span>
              <AlertTriangle className="h-4 w-4 text-destructive" />
            </div>
            <div className="mt-2 text-3xl font-semibold text-destructive">{zero}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs uppercase text-muted-foreground">Estoque crítico (≤5)</span>
              <AlertTriangle className="h-4 w-4 text-yellow-500" />
            </div>
            <div className="mt-2 text-3xl font-semibold text-yellow-500">{critical}</div>
          </CardContent>
        </Card>
      </div>

      {data.length === 0 ? (
        <Card>
          <CardContent className="p-8 text-center text-sm text-muted-foreground">
            Tudo em ordem — nenhum produto abaixo do limite de 5 unidades.
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Produto</TableHead>
                  <TableHead>SKU</TableHead>
                  <TableHead>Plataforma</TableHead>
                  <TableHead className="text-right">Preço</TableHead>
                  <TableHead className="text-right">Estoque</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.map((p: any) => (
                  <TableRow key={p.id}>
                    <TableCell className="font-medium">{p.title}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">{p.sku || "—"}</TableCell>
                    <TableCell className="capitalize">{p.platform}</TableCell>
                    <TableCell className="text-right">{fmt(Number(p.price ?? 0))}</TableCell>
                    <TableCell className="text-right">
                      <Badge
                        className={
                          p.stock === 0
                            ? "bg-destructive/15 text-destructive"
                            : "bg-yellow-500/15 text-yellow-600"
                        }
                      >
                        {p.stock}
                      </Badge>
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

function ForecastTab({ days }: { days: number }) {
  const fn = useServerFn(forecastDemand);
  const mutation = useMutation({
    mutationFn: () => fn({ data: { historyDays: Math.max(days, 30), forecastDays: 30 } }),
  });

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="flex items-center justify-between p-4">
          <div>
            <div className="font-medium">Previsão de demanda com IA</div>
            <div className="text-xs text-muted-foreground">
              Analisa {Math.max(days, 30)} dias de vendas e projeta os próximos 30 dias por marketplace.
            </div>
          </div>
          <Button onClick={() => mutation.mutate()} disabled={mutation.isPending}>
            {mutation.isPending ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Analisando…
              </>
            ) : (
              <>
                <Sparkles className="mr-2 h-4 w-4" /> Gerar previsão
              </>
            )}
          </Button>
        </CardContent>
      </Card>

      {mutation.isError && (
        <Card className="border-destructive">
          <CardContent className="p-4 text-sm text-destructive">
            {(mutation.error as Error).message}
          </CardContent>
        </Card>
      )}

      {mutation.data && (
        <>
          {mutation.data.summary && (
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">Resumo executivo</CardTitle>
              </CardHeader>
              <CardContent className="text-sm text-muted-foreground">
                {mutation.data.summary}
              </CardContent>
            </Card>
          )}

          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {(mutation.data.forecast ?? []).map((f: any) => (
              <Card key={f.platform}>
                <CardHeader className="pb-2">
                  <CardTitle className="flex items-center justify-between text-base capitalize">
                    {f.platform}
                    {f.trend === "alta" ? (
                      <TrendingUp className="h-4 w-4 text-primary" />
                    ) : f.trend === "baixa" ? (
                      <TrendingDown className="h-4 w-4 text-destructive" />
                    ) : (
                      <BarChart3 className="h-4 w-4 text-muted-foreground" />
                    )}
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2 text-sm">
                  <div>
                    <div className="text-xs text-muted-foreground">Projeção próximos 30d</div>
                    <div className="text-2xl font-semibold">{fmt(Number(f.next_period_gross ?? 0))}</div>
                  </div>
                  <Row label="Tendência" value={String(f.trend ?? "—")} />
                  <Row
                    label="Confiança"
                    value={`${Math.round(Number(f.confidence ?? 0) * 100)}%`}
                  />
                  {f.insight && (
                    <p className="pt-1 text-xs text-muted-foreground">{f.insight}</p>
                  )}
                </CardContent>
              </Card>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function Row({
  label,
  value,
  bold,
  highlight,
}: {
  label: string;
  value: string;
  bold?: boolean;
  highlight?: "good" | "bad";
}) {
  return (
    <div className="flex justify-between">
      <span className="text-muted-foreground">{label}</span>
      <span
        className={
          (bold ? "font-semibold " : "") +
          (highlight === "good" ? "text-primary" : highlight === "bad" ? "text-destructive" : "")
        }
      >
        {value}
      </span>
    </div>
  );
}
