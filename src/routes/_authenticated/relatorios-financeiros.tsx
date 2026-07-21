/**
 * /relatorios-financeiros — DRE simplificado (Fase 2).
 *
 * Mostra receita bruta, taxas, frete e lucro líquido por marketplace,
 * com drill-down por pedido e exportação CSV.
 */
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Download, FileText } from "lucide-react";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { getFinancialReport } from "@/lib/marketplace-analytics.functions";
import { downloadCsvStream, toCsvStream, type CsvColumn } from "@/lib/csv";

export const Route = createFileRoute("/_authenticated/relatorios-financeiros")({
  head: () => ({ meta: [{ title: "Relatórios financeiros — NerTracker" }] }),
  component: RelatoriosFinanceirosPage,
});

const fmt = (v: number) =>
  new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(v);

function RelatoriosFinanceirosPage() {
  const [days, setDays] = useState(30);
  const fn = useServerFn(getFinancialReport);
  const { data, isLoading } = useQuery({
    queryKey: ["financial-report", days],
    queryFn: () => fn({ data: { days } }),
  });

  async function exportCsv() {
    if (!data?.orders?.length) return;
    const cols: CsvColumn<any>[] = [
      { key: "ordered_at", header: "Data", value: (o) => o.ordered_at ?? "" },
      { key: "platform", header: "Marketplace", value: (o) => o.platform },
      { key: "customer_name", header: "Cliente", value: (o) => o.customer_name ?? "" },
      { key: "status", header: "Status", value: (o) => o.status },
      { key: "gross", header: "Bruto", value: (o) => Number(o.gross_amount ?? 0) },
      { key: "fees", header: "Taxas", value: (o) => Number(o.fees_amount ?? 0) },
      { key: "shipping", header: "Frete", value: (o) => Number(o.shipping_amount ?? 0) },
      { key: "net", header: "Liquido", value: (o) => Number(o.net_amount ?? 0) },
    ];
    const stream = toCsvStream(data.orders, cols, { chunkSize: 500 });
    await downloadCsvStream(
      `dre_${days}d_${new Date().toISOString().slice(0, 10)}.csv`,
      stream,
    );
  }

  const t = data?.totals ?? { gross: 0, fees: 0, shipping: 0, net: 0, margin_pct: 0, orders: 0 };

  return (
    <div>
      <PageHeader
        title="Relatórios financeiros"
        description="DRE simplificado por marketplace: receita, taxas, frete e lucro líquido."
        actions={
          <Button size="sm" variant="outline" onClick={exportCsv} disabled={!data?.orders?.length}>
            <Download className="mr-2 h-4 w-4" /> Exportar CSV
          </Button>
        }
      />

      <div className="mb-4 flex gap-2">
        {[7, 30, 90].map((d) => (
          <Button key={d} size="sm" variant={days === d ? "default" : "outline"} onClick={() => setDays(d)}>
            {d} dias
          </Button>
        ))}
      </div>

      <div className="mb-6 grid gap-4 md:grid-cols-5">
        <Metric label="Receita bruta" value={fmt(t.gross)} />
        <Metric label="Taxas" value={`- ${fmt(t.fees)}`} negative />
        <Metric label="Frete" value={`- ${fmt(t.shipping)}`} negative />
        <Metric label="Lucro líquido" value={fmt(t.net)} highlight />
        <Metric label="Margem" value={`${t.margin_pct.toFixed(1)}%`} />
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <FileText className="h-4 w-4" /> Pedidos com lucro líquido calculado
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {isLoading ? (
            <p className="p-4 text-sm text-muted-foreground">Carregando…</p>
          ) : (data?.orders ?? []).length === 0 ? (
            <p className="p-8 text-center text-sm text-muted-foreground">
              Nenhum pedido no período. Sincronize seus marketplaces em <b>/marketplaces</b>.
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Data</TableHead>
                  <TableHead>Marketplace</TableHead>
                  <TableHead>Cliente</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Bruto</TableHead>
                  <TableHead className="text-right">Taxas</TableHead>
                  <TableHead className="text-right">Frete</TableHead>
                  <TableHead className="text-right">Líquido</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(data?.orders ?? []).slice(0, 200).map((o: any) => (
                  <TableRow key={o.id}>
                    <TableCell className="text-xs">
                      {o.ordered_at ? new Date(o.ordered_at).toLocaleDateString("pt-BR") : "—"}
                    </TableCell>
                    <TableCell className="capitalize">{o.platform}</TableCell>
                    <TableCell>{o.customer_name ?? "—"}</TableCell>
                    <TableCell>
                      <Badge variant="secondary">{o.status}</Badge>
                    </TableCell>
                    <TableCell className="text-right">{fmt(Number(o.gross_amount ?? 0))}</TableCell>
                    <TableCell className="text-right text-destructive">
                      - {fmt(Number(o.fees_amount ?? 0))}
                    </TableCell>
                    <TableCell className="text-right text-destructive">
                      - {fmt(Number(o.shipping_amount ?? 0))}
                    </TableCell>
                    <TableCell className="text-right font-semibold text-primary">
                      {fmt(Number(o.net_amount ?? 0))}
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

function Metric({
  label,
  value,
  negative,
  highlight,
}: {
  label: string;
  value: string;
  negative?: boolean;
  highlight?: boolean;
}) {
  return (
    <Card>
      <CardContent className="p-4">
        <div className="text-xs uppercase text-muted-foreground">{label}</div>
        <div
          className={
            "mt-1 text-2xl font-semibold " +
            (highlight ? "text-primary" : negative ? "text-destructive" : "")
          }
        >
          {value}
        </div>
      </CardContent>
    </Card>
  );
}
