import { createFileRoute } from "@tanstack/react-router";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { PageHeader, MetricCard, MockNotice } from "@/components/page-parts";
import { mockCampaigns, mockRevenueSeries } from "@/lib/mock-data";
import { Badge } from "@/components/ui/badge";

export const Route = createFileRoute("/_authenticated/resumo")({
  head: () => ({ meta: [{ title: "Resumo — NeerTracker" }] }),
  component: ResumoPage,
});

function ResumoPage() {
  const receita = mockCampaigns.reduce((s, c) => s + c.revenue, 0);
  const gasto = mockCampaigns.reduce((s, c) => s + c.spend, 0);
  const conv = mockCampaigns.reduce((s, c) => s + c.conversions, 0);
  const roas = gasto > 0 ? (receita / gasto).toFixed(2) : "—";

  return (
    <div>
      <PageHeader
        title="Resumo"
        description="Visão geral do desempenho das suas campanhas nos últimos 14 dias."
      />
      <MockNotice />

      <div className="grid gap-4 md:grid-cols-4">
        <MetricCard label="Receita" value={`R$ ${receita.toLocaleString("pt-BR")}`} delta="+18,4%" positive />
        <MetricCard label="Gasto" value={`R$ ${gasto.toLocaleString("pt-BR")}`} delta="+7,1%" />
        <MetricCard label="ROAS" value={`${roas}x`} delta="+0,6x" positive />
        <MetricCard label="Conversões" value={String(conv)} delta="+42" positive />
      </div>

      <Card className="mt-6">
        <CardHeader>
          <CardTitle>Receita vs Gasto — últimos 14 dias</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={mockRevenueSeries}>
                <defs>
                  <linearGradient id="r" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="oklch(0.72 0.19 155)" stopOpacity={0.5} />
                    <stop offset="95%" stopColor="oklch(0.72 0.19 155)" stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="g" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="oklch(0.65 0.22 295)" stopOpacity={0.5} />
                    <stop offset="95%" stopColor="oklch(0.65 0.22 295)" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="oklch(0.3 0.025 265)" />
                <XAxis dataKey="day" stroke="oklch(0.68 0.02 260)" fontSize={12} />
                <YAxis stroke="oklch(0.68 0.02 260)" fontSize={12} />
                <Tooltip
                  contentStyle={{
                    background: "oklch(0.21 0.025 265)",
                    border: "1px solid oklch(0.3 0.025 265)",
                    borderRadius: 8,
                  }}
                />
                <Area type="monotone" dataKey="receita" stroke="oklch(0.72 0.19 155)" fill="url(#r)" />
                <Area type="monotone" dataKey="gasto" stroke="oklch(0.65 0.22 295)" fill="url(#g)" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </CardContent>
      </Card>

      <Card className="mt-6">
        <CardHeader>
          <CardTitle>Top campanhas</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="space-y-2">
            {mockCampaigns.map((c) => {
              const cRoas = c.spend > 0 ? (c.revenue / c.spend).toFixed(2) : "∞";
              return (
                <div
                  key={c.id}
                  className="flex items-center justify-between rounded-md border border-border/60 bg-card/40 p-3"
                >
                  <div>
                    <div className="font-medium">{c.name}</div>
                    <div className="text-xs text-muted-foreground">
                      {c.utmSource} · {c.utmMedium} · {c.utmCampaign}
                    </div>
                  </div>
                  <div className="flex items-center gap-6 text-sm">
                    <div>
                      <div className="text-xs text-muted-foreground">Receita</div>
                      <div className="font-medium">R$ {c.revenue.toLocaleString("pt-BR")}</div>
                    </div>
                    <div>
                      <div className="text-xs text-muted-foreground">ROAS</div>
                      <Badge variant="secondary" className="bg-primary/15 text-primary">
                        {cRoas}x
                      </Badge>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
