/**
 * /relatorios-financeiros — DRE simplificado com filtros avançados por
 * período, marketplace e conexão + export CSV/JSON detalhado (Fase 3).
 */
import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Download, FileText, FileJson } from "lucide-react";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { getFinancialReport } from "@/lib/marketplace-analytics.functions";
import { listMarketplaceConnections } from "@/lib/marketplace-connections.functions";
import { downloadCsvStream, toCsvStream, type CsvColumn } from "@/lib/csv";

export const Route = createFileRoute("/_authenticated/relatorios-financeiros")({
  head: () => ({ meta: [{ title: "Relatórios financeiros — NerTracker" }] }),
  component: RelatoriosFinanceirosPage,
});

const fmt = (v: number) =>
  new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(v);

function RelatoriosFinanceirosPage() {
  const [days, setDays] = useState(30);
  const [from, setFrom] = useState<string>("");
  const [to, setTo] = useState<string>("");
  const [platform, setPlatform] = useState<string>("all");
  const [connectionId, setConnectionId] = useState<string>("all");

  const fn = useServerFn(getFinancialReport);
  const connsFn = useServerFn(listMarketplaceConnections);
  const { data: conns = [] } = useQuery({ queryKey: ["mp-connections"], queryFn: () => connsFn() });

  const params = useMemo(() => {
    const p: any = { days, limit: 5000 };
    if (from) p.from = new Date(from).toISOString();
    if (to) p.to = new Date(to + "T23:59:59").toISOString();
    if (platform !== "all") p.platform = platform;
    if (connectionId !== "all") p.connectionId = connectionId;
    return p;
  }, [days, from, to, platform, connectionId]);

  const { data, isLoading } = useQuery({
    queryKey: ["financial-report", params],
    queryFn: () => fn({ data: params }),
  });

  const platforms = useMemo(
    () => Array.from(new Set((conns as any[]).map((c) => c.platform))),
    [conns],
  );

  async function exportCsv() {
    if (!data?.orders?.length) return;
    const cols: CsvColumn<any>[] = [
      { key: "ordered_at", header: "Data", value: (o) => o.ordered_at ?? "" },
      { key: "platform", header: "Marketplace", value: (o) => o.platform },
      { key: "connection_id", header: "Conexão", value: (o) => o.connection_id ?? "" },
      { key: "customer_name", header: "Cliente", value: (o) => o.customer_name ?? "" },
      { key: "status", header: "Status", value: (o) => o.status },
      { key: "gross", header: "Bruto", value: (o) => Number(o.gross_amount ?? 0) },
      { key: "fees", header: "Taxas", value: (o) => Number(o.fees_amount ?? 0) },
      { key: "shipping", header: "Frete", value: (o) => Number(o.shipping_amount ?? 0) },
      { key: "net", header: "Liquido", value: (o) => Number(o.net_amount ?? 0) },
      {
        key: "margin_pct", header: "Margem %",
        value: (o) => {
          const g = Number(o.gross_amount ?? 0);
          const n = Number(o.net_amount ?? 0);
          return g > 0 ? Number(((n / g) * 100).toFixed(2)) : 0;
        },
      },
    ];
    const stream = toCsvStream(data.orders, cols, { chunkSize: 500 });
    await downloadCsvStream(`dre_${new Date().toISOString().slice(0, 10)}.csv`, stream);
  }

  function exportJson() {
    if (!data) return;
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `dre_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const t = data?.totals ?? { gross: 0, fees: 0, shipping: 0, net: 0, margin_pct: 0, orders: 0 };

  return (
    <div>
      <PageHeader
        title="Relatórios financeiros"
        description="DRE simplificado com filtros por período, marketplace e conexão. Exporte CSV ou JSON detalhado."
        actions={
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={exportJson} disabled={!data}>
              <FileJson className="mr-2 h-4 w-4" /> JSON
            </Button>
            <Button size="sm" variant="outline" onClick={exportCsv} disabled={!data?.orders?.length}>
              <Download className="mr-2 h-4 w-4" /> CSV
            </Button>
          </div>
        }
      />

      <Card className="mb-4">
        <CardContent className="grid gap-3 p-4 md:grid-cols-5">
          <div>
            <Label>Período rápido</Label>
            <div className="mt-1 flex gap-1">
              {[7, 30, 90].map((d) => (
                <Button key={d} size="sm" variant={days === d && !from && !to ? "default" : "outline"}
                  onClick={() => { setDays(d); setFrom(""); setTo(""); }}>{d}d</Button>
              ))}
            </div>
          </div>
          <div><Label>De</Label><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
          <div><Label>Até</Label><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></div>
          <div>
            <Label>Marketplace</Label>
            <Select value={platform} onValueChange={setPlatform}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos</SelectItem>
                {platforms.map((p) => (
                  <SelectItem key={p} value={p} className="capitalize">{p}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label>Conexão</Label>
            <Select value={connectionId} onValueChange={setConnectionId}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todas</SelectItem>
                {(conns as any[]).map((c) => (
                  <SelectItem key={c.id} value={c.id}>{c.name ?? c.platform}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </CardContent>
      </Card>

      <div className="mb-6 grid gap-4 md:grid-cols-5">
        <Metric label="Receita bruta" value={fmt(t.gross)} />
        <Metric label="Taxas" value={`- ${fmt(t.fees)}`} negative />
        <Metric label="Frete" value={`- ${fmt(t.shipping)}`} negative />
        <Metric label="Lucro líquido" value={fmt(t.net)} highlight />
        <Metric label="Margem" value={`${t.margin_pct.toFixed(1)}%`} />
      </div>

      {data?.by_platform && data.by_platform.length > 0 && (
        <Card className="mb-6">
          <CardHeader><CardTitle className="text-base">Detalhamento por marketplace</CardTitle></CardHeader>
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
                  <TableHead className="text-right">Margem</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.by_platform.map((p: any) => (
                  <TableRow key={p.platform}>
                    <TableCell className="capitalize font-medium">{p.platform}</TableCell>
                    <TableCell className="text-right">{p.orders}</TableCell>
                    <TableCell className="text-right">{fmt(p.gross)}</TableCell>
                    <TableCell className="text-right text-destructive">- {fmt(p.fees)}</TableCell>
                    <TableCell className="text-right text-destructive">- {fmt(p.shipping)}</TableCell>
                    <TableCell className="text-right font-semibold text-primary">{fmt(p.net)}</TableCell>
                    <TableCell className="text-right">{p.margin_pct.toFixed(1)}%</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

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
            <p className="p-8 text-center text-sm text-muted-foreground">Nenhum pedido no filtro atual.</p>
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
                {(data?.orders ?? []).slice(0, 300).map((o: any) => (
                  <TableRow key={o.id}>
                    <TableCell className="text-xs">
                      {o.ordered_at ? new Date(o.ordered_at).toLocaleDateString("pt-BR") : "—"}
                    </TableCell>
                    <TableCell className="capitalize">{o.platform}</TableCell>
                    <TableCell>{o.customer_name ?? "—"}</TableCell>
                    <TableCell><Badge variant="secondary">{o.status}</Badge></TableCell>
                    <TableCell className="text-right">{fmt(Number(o.gross_amount ?? 0))}</TableCell>
                    <TableCell className="text-right text-destructive">- {fmt(Number(o.fees_amount ?? 0))}</TableCell>
                    <TableCell className="text-right text-destructive">- {fmt(Number(o.shipping_amount ?? 0))}</TableCell>
                    <TableCell className="text-right font-semibold text-primary">{fmt(Number(o.net_amount ?? 0))}</TableCell>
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

function Metric({ label, value, negative, highlight }: {
  label: string; value: string; negative?: boolean; highlight?: boolean;
}) {
  return (
    <Card>
      <CardContent className="p-4">
        <div className="text-xs uppercase text-muted-foreground">{label}</div>
        <div className={"mt-1 text-2xl font-semibold " +
          (highlight ? "text-primary" : negative ? "text-destructive" : "")}>
          {value}
        </div>
      </CardContent>
    </Card>
  );
}
