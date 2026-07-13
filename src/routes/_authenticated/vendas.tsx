import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { fallback, zodValidator } from "@tanstack/zod-adapter";
import { z } from "zod";
import { useMemo } from "react";
import { PageHeader, MockNotice } from "@/components/page-parts";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { getOrders, type Order, type OrderStatus } from "@/lib/mock-data";
import { downloadCsv, toCsv, type CsvColumn } from "@/lib/csv";
import { Download } from "lucide-react";

const searchSchema = z.object({
  period: fallback(z.string(), "30").default("30"),
  q: fallback(z.string(), "").default(""),
  status: fallback(z.string(), "todos").default("todos"),
});

export const Route = createFileRoute("/_authenticated/vendas")({
  head: () => ({ meta: [{ title: "Vendas — NeerTracker" }] }),
  validateSearch: zodValidator(searchSchema),
  component: VendasPage,
});

const STATUS_STYLES: Record<OrderStatus, string> = {
  aprovado: "bg-primary/15 text-primary",
  pendente: "bg-yellow-500/15 text-yellow-500",
  reembolsado: "bg-orange-500/15 text-orange-500",
  recusado: "bg-destructive/15 text-destructive",
};

function fmtBRL(v: number) {
  return v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function VendasPage() {
  const { period, q, status } = Route.useSearch();
  const navigate = useNavigate({ from: "/vendas" });
  const days = Math.max(1, Math.min(365, Number(period) || 30));

  const all = useMemo(() => getOrders(days), [days]);
  const filtered = all.filter((o) => {
    if (status !== "todos" && o.status !== status) return false;
    if (!q) return true;
    const needle = q.toLowerCase();
    return (
      o.customer.toLowerCase().includes(needle) ||
      o.product.toLowerCase().includes(needle) ||
      o.utmCampaign.toLowerCase().includes(needle) ||
      o.channel.toLowerCase().includes(needle)
    );
  });

  const totalBruto = filtered.filter((o) => o.status === "aprovado").reduce((s, o) => s + o.amount, 0);
  const totalLiquido = filtered.filter((o) => o.status === "aprovado").reduce((s, o) => s + o.net, 0);

  return (
    <div>
      <PageHeader
        title="Vendas"
        description="Pedidos rastreados com atribuição UTM e provedor de pagamento."
      />
      <MockNotice />

      <Card className="mb-4">
        <CardContent className="flex flex-wrap items-center gap-3 p-4">
          <Input
            placeholder="Buscar por cliente, produto, campanha…"
            className="max-w-xs"
            value={q}
            onChange={(e) => navigate({ search: { period, q: e.target.value, status } })}
          />
          <div className="flex gap-1">
            {["7", "30", "90"].map((p) => (
              <Button
                key={p}
                size="sm"
                variant={period === p ? "default" : "outline"}
                onClick={() => navigate({ search: { period: p, q, status } })}
              >
                {p}d
              </Button>
            ))}
          </div>
          <div className="flex gap-1">
            {(["todos", "aprovado", "pendente", "reembolsado", "recusado"] as const).map((s) => (
              <Button
                key={s}
                size="sm"
                variant={status === s ? "default" : "outline"}
                onClick={() => navigate({ search: { period, q, status: s } })}
              >
                {s}
              </Button>
            ))}
          </div>
          <div className="ml-auto text-sm text-muted-foreground">
            <span className="font-medium text-foreground">{filtered.length}</span> pedidos ·{" "}
            bruto <span className="font-medium text-foreground">{fmtBRL(totalBruto)}</span> ·{" "}
            líquido <span className="font-medium text-foreground">{fmtBRL(totalLiquido)}</span>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Cliente</TableHead>
                <TableHead>Produto</TableHead>
                <TableHead>Canal · UTM</TableHead>
                <TableHead>Provedor</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Bruto</TableHead>
                <TableHead className="text-right">Líquido</TableHead>
                <TableHead className="text-right">Data</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.slice(0, 100).map((o) => (
                <TableRow key={o.id}>
                  <TableCell className="font-medium">{o.customer}</TableCell>
                  <TableCell>{o.product}</TableCell>
                  <TableCell className="text-xs">
                    <div className="font-medium text-foreground">{o.channel}</div>
                    <div className="text-muted-foreground">
                      {o.utmSource} · {o.utmMedium} · {o.utmCampaign}
                    </div>
                  </TableCell>
                  <TableCell className="text-xs capitalize">{o.provider}</TableCell>
                  <TableCell>
                    <Badge className={STATUS_STYLES[o.status]}>{o.status}</Badge>
                  </TableCell>
                  <TableCell className="text-right">{fmtBRL(o.amount)}</TableCell>
                  <TableCell className="text-right text-muted-foreground">{fmtBRL(o.net)}</TableCell>
                  <TableCell className="text-right text-xs text-muted-foreground">
                    {new Date(o.createdAt).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}
                  </TableCell>
                </TableRow>
              ))}
              {filtered.length === 0 && (
                <TableRow>
                  <TableCell colSpan={8} className="p-8 text-center text-sm text-muted-foreground">
                    Nenhum pedido encontrado com os filtros atuais.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
