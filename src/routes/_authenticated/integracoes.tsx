/**
 * /integracoes — dashboard consolidado por conexão de marketplace.
 * Mostra última sync, contagem de pedidos 30d, faturamento bruto/líquido,
 * falhas e estoque crítico. Substitui a tela anterior mock por dados reais.
 */
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { AlertTriangle, BarChart3, CheckCircle2, Package, RefreshCcw, Store, TrendingUp } from "lucide-react";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { getMarketplaceMetrics } from "@/lib/marketplace-sync.functions";
import { getSalesComparison } from "@/lib/marketplace-analytics.functions";

export const Route = createFileRoute("/_authenticated/integracoes")({
  head: () => ({ meta: [{ title: "Integrações — NerTracker" }] }),
  component: IntegracoesDashboard,
});

const fmt = (v: number) =>
  new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(v);

function IntegracoesDashboard() {
  const metricsFn = useServerFn(getMarketplaceMetrics);
  const compareFn = useServerFn(getSalesComparison);
  const { data = [], isLoading, refetch } = useQuery({
    queryKey: ["mp-metrics"],
    queryFn: () => metricsFn(),
    refetchInterval: 60_000,
  });
  const { data: comparison = [] } = useQuery({
    queryKey: ["mp-comparison-30"],
    queryFn: () => compareFn({ data: { days: 30 } }),
  });

  const totals = data.reduce(
    (acc, c: any) => {
      acc.orders += c.metrics.orders;
      acc.gross += c.metrics.gross;
      acc.net += c.metrics.net;
      acc.failures += c.metrics.failures;
      return acc;
    },
    { orders: 0, gross: 0, net: 0, failures: 0 },
  );

  return (
    <div>
      <PageHeader
        title="Integrações"
        description="Status de cada marketplace conectado — última sync, pedidos e alertas."
      />

      <div className="mb-6 flex justify-end">
        <Button variant="outline" size="sm" onClick={() => refetch()}>
          <RefreshCcw className="mr-2 h-4 w-4" /> Atualizar
        </Button>
      </div>

      <div className="mb-6 grid gap-4 md:grid-cols-4">
        <StatCard label="Pedidos (30d)" value={String(totals.orders)} icon={<Package className="h-4 w-4" />} />
        <StatCard label="Faturamento bruto" value={fmt(totals.gross)} icon={<TrendingUp className="h-4 w-4" />} />
        <StatCard label="Líquido estimado" value={fmt(totals.net)} icon={<TrendingUp className="h-4 w-4 text-primary" />} />
        <StatCard
          label="Falhas de sync"
          value={String(totals.failures)}
          icon={<AlertTriangle className="h-4 w-4 text-destructive" />}
        />
      </div>

      {comparison.length > 0 && (
        <Card className="mb-6">
          <CardHeader className="flex-row items-center justify-between space-y-0">
            <CardTitle className="flex items-center gap-2 text-base">
              <BarChart3 className="h-4 w-4 text-primary" /> Comparação entre marketplaces (30d)
            </CardTitle>
            <Button asChild variant="ghost" size="sm">
              <Link to="/vendas-mp">Ver dashboard completo →</Link>
            </Button>
          </CardHeader>
          <CardContent>
            <div className="space-y-2">
              {comparison.map((c: any) => {
                const max = Math.max(...comparison.map((x: any) => x.gross), 1);
                return (
                  <div key={c.platform} className="space-y-1">
                    <div className="flex justify-between text-sm">
                      <span className="font-medium capitalize">{c.platform}</span>
                      <span className="text-muted-foreground">
                        {c.orders} pedidos · <b className="text-foreground">{fmt(c.gross)}</b> · líquido {fmt(c.net)}
                      </span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-muted">
                      <div className="h-full bg-primary" style={{ width: `${(c.gross / max) * 100}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>
      )}

      {isLoading && <p className="text-sm text-muted-foreground">Carregando conexões…</p>}

      {!isLoading && data.length === 0 && (
        <Card>
          <CardContent className="p-8 text-center">
            <Store className="mx-auto mb-3 h-8 w-8 text-muted-foreground" />
            <p className="mb-4 text-muted-foreground">Nenhum marketplace conectado ainda.</p>
            <Button asChild>
              <Link to="/marketplaces">Conectar meu primeiro marketplace</Link>
            </Button>
          </CardContent>
        </Card>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        {data.map((c: any) => (
          <Card key={c.id}>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Store className="h-4 w-4 text-primary" />
                {c.account_label}
                <Badge variant="secondary" className="ml-auto capitalize">
                  {c.platform}
                </Badge>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex items-center gap-2 text-sm">
                {c.status === "connected" ? (
                  <>
                    <CheckCircle2 className="h-4 w-4 text-primary" />
                    <span>Conectado</span>
                  </>
                ) : (
                  <>
                    <AlertTriangle className="h-4 w-4 text-destructive" />
                    <span className="text-destructive">{c.error_message ?? c.status}</span>
                  </>
                )}
              </div>
              <div className="grid grid-cols-2 gap-3 text-sm">
                <div>
                  <div className="text-xs text-muted-foreground">Pedidos 30d</div>
                  <div className="font-semibold">{c.metrics.orders}</div>
                </div>
                <div>
                  <div className="text-xs text-muted-foreground">Faturamento</div>
                  <div className="font-semibold">{fmt(c.metrics.gross)}</div>
                </div>
                <div>
                  <div className="text-xs text-muted-foreground">Falhas</div>
                  <div className={c.metrics.failures > 0 ? "font-semibold text-destructive" : "font-semibold"}>
                    {c.metrics.failures}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-muted-foreground">Estoque crítico</div>
                  <div className={c.metrics.low_stock > 0 ? "font-semibold text-destructive" : "font-semibold"}>
                    {c.metrics.low_stock}
                  </div>
                </div>
              </div>
              <div className="text-xs text-muted-foreground">
                Última sync: {c.last_sync_at ? new Date(c.last_sync_at).toLocaleString("pt-BR") : "nunca"}
              </div>
              <Button asChild variant="outline" size="sm" className="w-full">
                <Link to="/marketplaces">Gerenciar conexão</Link>
              </Button>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}

function StatCard({ label, value, icon }: { label: string; value: string; icon: React.ReactNode }) {
  return (
    <Card>
      <CardContent className="p-4">
        <div className="flex items-center justify-between">
          <div className="text-xs uppercase tracking-wide text-muted-foreground">{label}</div>
          {icon}
        </div>
        <div className="mt-2 text-2xl font-semibold">{value}</div>
      </CardContent>
    </Card>
  );
}
