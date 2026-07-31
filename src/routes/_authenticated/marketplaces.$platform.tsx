import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowLeft, PackageSearch, Receipt, ShoppingCart, TrendingUp, Wallet } from "lucide-react";
import { z } from "zod";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { getMarketplacePlatformKpis } from "@/lib/marketplace-analytics.functions";
import { MARKETPLACE_PLATFORMS } from "@/lib/marketplace-connections.functions";

const platformSchema = z.enum([
  "shopify",
  "woocommerce",
  "nuvemshop",
  "hotmart",
  "kiwify",
  "eduzz",
  "mercadolivre",
  "shopee",
  "amazon",
]);

export const Route = createFileRoute("/_authenticated/marketplaces/$platform")({
  params: {
    parse: (params) => ({ platform: platformSchema.parse(params.platform) }),
  },
  head: ({ params }) => {
    const label = MARKETPLACE_PLATFORMS.find((p) => p.id === params.platform)?.label ?? "Marketplace";
    const title = `${label}: KPIs e vendas — NerTracker`;
    const description = `Painel dedicado de KPIs, vendas, taxas, frete e produtos para ${label}.`;
    return {
      meta: [
        { title },
        { name: "description", content: description },
        { property: "og:title", content: title },
        { property: "og:description", content: description },
        { property: "og:type", content: "website" },
        { name: "twitter:card", content: "summary" },
      ],
    };
  },
  component: MarketplacePlatformPage,
});

function money(value: number) {
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(value / 100);
}

function pct(value: number) {
  return `${value.toFixed(1)}%`;
}

function MarketplacePlatformPage() {
  const { platform } = Route.useParams();
  const loadKpis = useServerFn(getMarketplacePlatformKpis);
  const platformConfig = MARKETPLACE_PLATFORMS.find((p) => p.id === platform)!;
  const { data, isLoading, error } = useQuery({
    queryKey: ["marketplace-platform-kpis", platform, 30],
    queryFn: () => loadKpis({ data: { platform, days: 30 } }),
  });

  const summary = data?.summary;

  return (
    <div>
      <PageHeader
        title={`${platformConfig.label} — KPIs dedicados`}
        description="Visão separada por e-commerce, com métricas próprias para operação, margem e produtos."
      />

      <div className="mb-4">
        <Button asChild variant="ghost" size="sm">
          <Link to="/marketplaces">
            <ArrowLeft className="mr-1.5 h-4 w-4" /> Voltar para Marketplaces
          </Link>
        </Button>
      </div>

      {error && <p className="rounded-md border border-destructive/40 p-3 text-sm text-destructive">{(error as Error).message}</p>}

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Badge variant="secondary">{data?.meta.focus ?? "Carregando"}</Badge>
        <Badge variant="outline">30 dias</Badge>
        {platformConfig.fields.map((field) => (
          <Badge key={field} variant="outline" className="font-mono text-[10px]">
            {field}
          </Badge>
        ))}
      </div>

      <div className="grid gap-3 md:grid-cols-4">
        <MetricCard icon={ShoppingCart} label="Pedidos" value={isLoading ? "…" : String(summary?.orders ?? 0)} />
        <MetricCard icon={Receipt} label="Receita bruta" value={isLoading ? "…" : money(summary?.gross ?? 0)} />
        <MetricCard icon={Wallet} label="Lucro líquido" value={isLoading ? "…" : money(summary?.net ?? 0)} />
        <MetricCard icon={TrendingUp} label="Margem" value={isLoading ? "…" : pct(summary?.margin_pct ?? 0)} />
      </div>

      <div className="mt-4 grid gap-3 md:grid-cols-3">
        <Card>
          <CardHeader><CardTitle className="text-sm">Taxas e frete</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-sm">
            <Line label="Taxas" value={`${money(summary?.fees ?? 0)} · ${pct(summary?.fee_pct ?? 0)}`} />
            <Line label="Frete" value={`${money(summary?.shipping ?? 0)} · ${pct(summary?.shipping_pct ?? 0)}`} />
            <Line label="Ticket médio" value={money(summary?.avg_ticket ?? 0)} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="text-sm">Operação</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-sm">
            <Line label="Produtos monitorados" value={String(summary?.products ?? 0)} />
            <Line label="Estoque crítico" value={String(summary?.critical_stock ?? 0)} />
            <Line label="Reembolsos" value={String(summary?.refunded ?? 0)} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="text-sm">KPIs específicos</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {(data?.meta.metricLabels ?? []).map((label) => (
              <div key={label} className="rounded-md border bg-muted/20 px-3 py-2 text-sm">{label}</div>
            ))}
          </CardContent>
        </Card>
      </div>

      <div className="mt-4 grid gap-3 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle className="text-sm">Produtos em destaque</CardTitle></CardHeader>
          <CardContent>
            {data?.top_products.length ? (
              <div className="space-y-2">
                {data.top_products.map((p) => (
                  <div key={`${p.sku}-${p.title}`} className="flex items-center justify-between gap-3 rounded-md border p-2 text-sm">
                    <div className="min-w-0">
                      <div className="truncate font-medium">{p.title}</div>
                      <div className="text-xs text-muted-foreground">{p.sku || "sem SKU"} · {p.qty} un.</div>
                    </div>
                    <div className="font-medium">{money(p.revenue)}</div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="flex items-center gap-2 rounded-md border bg-muted/20 p-3 text-sm text-muted-foreground">
                <PackageSearch className="h-4 w-4" /> Nenhum produto vendido no período.
              </div>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="text-sm">Receita diária</CardTitle></CardHeader>
          <CardContent>
            {data?.daily.length ? (
              <div className="space-y-2">
                {data.daily.slice(-14).map((day) => (
                  <div key={day.date} className="grid grid-cols-[90px_1fr_auto] items-center gap-2 text-xs">
                    <span className="text-muted-foreground">{day.date}</span>
                    <div className="h-2 overflow-hidden rounded bg-muted">
                      <div className="h-full bg-primary" style={{ width: `${Math.min(100, (day.gross / Math.max(...data.daily.map((d) => d.gross), 1)) * 100)}%` }} />
                    </div>
                    <span className="font-medium">{money(day.gross)}</span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="rounded-md border bg-muted/20 p-3 text-sm text-muted-foreground">Sem vendas no período.</p>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function MetricCard({ icon: Icon, label, value }: { icon: typeof ShoppingCart; label: string; value: string }) {
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-xs text-muted-foreground">
          <Icon className="h-4 w-4" /> {label}
        </CardTitle>
      </CardHeader>
      <CardContent className="text-2xl font-semibold">{value}</CardContent>
    </Card>
  );
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-muted-foreground">{label}</span>
      <span className="font-medium">{value}</span>
    </div>
  );
}