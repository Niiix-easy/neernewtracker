import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { fallback, zodValidator } from "@tanstack/zod-adapter";
import { z } from "zod";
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
import {
  aggregateByChannel,
  getDailyRange,
  getOrders,
  sumRange,
} from "@/lib/mock-data";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { downloadCsvStream, toCsvStream, type CsvColumn } from "@/lib/csv";
import { Download } from "lucide-react";

const searchSchema = z.object({
  period: fallback(z.string(), "14").default("14"),
});

export const Route = createFileRoute("/_authenticated/resumo")({
  head: () => ({ meta: [{ title: "Resumo — NeerTracker" }] }),
  validateSearch: zodValidator(searchSchema),
  component: ResumoPage,
});

const PERIODS = [
  { value: "7", label: "7 dias" },
  { value: "14", label: "14 dias" },
  { value: "30", label: "30 dias" },
  { value: "90", label: "90 dias" },
];

function fmtBRL(v: number) {
  return v.toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });
}

function delta(cur: number, prev: number): { text: string; positive: boolean } {
  if (prev === 0) return { text: cur > 0 ? "+100%" : "0%", positive: cur >= 0 };
  const pct = ((cur - prev) / prev) * 100;
  const sign = pct >= 0 ? "+" : "";
  return { text: `${sign}${pct.toFixed(1)}%`, positive: pct >= 0 };
}

function ResumoPage() {
  const { period } = Route.useSearch();
  const navigate = useNavigate({ from: "/resumo" });
  const days = Math.max(1, Math.min(365, Number(period) || 14));

  const now = new Date();
  const prevEnd = new Date(now);
  prevEnd.setDate(now.getDate() - days);

  const current = getDailyRange(days, now);
  const previous = getDailyRange(days, prevEnd);
  const orders = getOrders(days, now);

  const cur = sumRange(current);
  const prev = sumRange(previous);
  const roas = cur.spend > 0 ? cur.revenue / cur.spend : 0;
  const roasPrev = prev.spend > 0 ? prev.revenue / prev.spend : 0;
  const ticket = cur.orders > 0 ? cur.revenue / cur.orders : 0;
  const ticketPrev = prev.orders > 0 ? prev.revenue / prev.orders : 0;

  const channels = aggregateByChannel(orders);

  const chartData = current.map((c, i) => ({
    label: c.label,
    receita: c.revenue,
    gasto: c.spend,
    receitaAnterior: previous[i]?.revenue ?? 0,
  }));

  async function exportCsv() {
    type Row = (typeof chartData)[number] & { pedidos: number; visitantes: number };
    const rows: Row[] = current.map((c, i) => ({
      ...chartData[i],
      pedidos: c.orders,
      visitantes: c.visitors,
    }));
    const cols: CsvColumn<Row>[] = [
      { key: "label", header: "Data", value: (r) => r.label },
      { key: "receita", header: "Receita", value: (r) => r.receita },
      { key: "gasto", header: "Gasto", value: (r) => r.gasto },
      { key: "receitaAnterior", header: "Receita_periodo_anterior", value: (r) => r.receitaAnterior },
      { key: "pedidos", header: "Pedidos", value: (r) => r.pedidos },
      { key: "visitantes", header: "Visitantes", value: (r) => r.visitantes },
    ];
    const stream = toCsvStream(rows, cols, { chunkSize: 200 });
    await downloadCsvStream(
      `resumo_${days}d_${new Date().toISOString().slice(0, 10)}.csv`,
      stream,
    );
  }

  return (
    <div>
      <PageHeader
        title="Resumo"
        description={`Desempenho consolidado vs. período anterior de ${days} dias.`}
        actions={
          <Button size="sm" variant="outline" onClick={exportCsv}>
            <Download className="mr-2 h-4 w-4" /> Exportar CSV
          </Button>
        }
      />
      <MockNotice />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        {PERIODS.map((p) => (
          <Button
            key={p.value}
            size="sm"
            variant={period === p.value ? "default" : "outline"}
            onClick={() => navigate({ search: { period: p.value } })}
          >
            {p.label}
          </Button>
        ))}
      </div>

      <div className="grid gap-4 md:grid-cols-4">
        <MetricCard
          label="Receita"
          value={fmtBRL(cur.revenue)}
          delta={delta(cur.revenue, prev.revenue).text}
          positive={delta(cur.revenue, prev.revenue).positive}
        />
        <MetricCard
          label="Gasto em ads"
          value={fmtBRL(cur.spend)}
          delta={delta(cur.spend, prev.spend).text}
          positive={!delta(cur.spend, prev.spend).positive}
        />
        <MetricCard
          label="ROAS"
          value={`${roas.toFixed(2)}x`}
          delta={delta(roas, roasPrev).text}
          positive={delta(roas, roasPrev).positive}
        />
        <MetricCard
          label="Ticket médio"
          value={fmtBRL(ticket)}
          delta={delta(ticket, ticketPrev).text}
          positive={delta(ticket, ticketPrev).positive}
        />
      </div>

      <Card className="mt-6">
        <CardHeader>
          <CardTitle>Receita — atual vs. período anterior</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartData}>
                <defs>
                  <linearGradient id="r" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="oklch(0.72 0.19 155)" stopOpacity={0.5} />
                    <stop offset="95%" stopColor="oklch(0.72 0.19 155)" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="oklch(0.3 0.025 265)" />
                <XAxis dataKey="label" stroke="oklch(0.68 0.02 260)" fontSize={12} />
                <YAxis stroke="oklch(0.68 0.02 260)" fontSize={12} />
                <Tooltip
                  contentStyle={{
                    background: "oklch(0.21 0.025 265)",
                    border: "1px solid oklch(0.3 0.025 265)",
                    borderRadius: 8,
                  }}
                />
                <Area type="monotone" dataKey="receita" stroke="oklch(0.72 0.19 155)" fill="url(#r)" />
                <Area
                  type="monotone"
                  dataKey="receitaAnterior"
                  stroke="oklch(0.65 0.22 295)"
                  fill="transparent"
                  strokeDasharray="4 4"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </CardContent>
      </Card>

      <div className="mt-6 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {channels.map((c) => (
          <Card key={c.channel}>
            <CardHeader className="pb-2">
              <div className="flex items-center justify-between">
                <CardTitle className="text-base">{c.channel}</CardTitle>
                <Badge variant="secondary" className="bg-primary/15 text-primary">
                  {c.roas.toFixed(2)}x ROAS
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="grid grid-cols-2 gap-3 text-sm">
              <div>
                <div className="text-xs text-muted-foreground">Receita</div>
                <div className="font-medium">{fmtBRL(c.revenue)}</div>
              </div>
              <div>
                <div className="text-xs text-muted-foreground">Gasto</div>
                <div className="font-medium">{fmtBRL(c.spend)}</div>
              </div>
              <div>
                <div className="text-xs text-muted-foreground">Pedidos</div>
                <div className="font-medium">{c.orders}</div>
              </div>
              <div>
                <div className="text-xs text-muted-foreground">Ticket</div>
                <div className="font-medium">{fmtBRL(c.ticket)}</div>
              </div>
              <div className="col-span-2">
                <div className="text-xs text-muted-foreground">CPA</div>
                <div className="font-medium">{c.cpa > 0 ? fmtBRL(c.cpa) : "—"}</div>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
