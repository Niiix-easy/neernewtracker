import { createFileRoute } from "@tanstack/react-router";
import { PageHeader, MockNotice } from "@/components/page-parts";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { mockExpenses } from "@/lib/mock-data";
import { Plus } from "lucide-react";

export const Route = createFileRoute("/_authenticated/despesas")({
  head: () => ({ meta: [{ title: "Despesas — NeerTracker" }] }),
  component: DespesasPage,
});

function DespesasPage() {
  const total = mockExpenses.reduce((s, e) => s + e.amount, 0);
  return (
    <div>
      <PageHeader
        title="Despesas"
        description={`Total do mês: R$ ${total.toLocaleString("pt-BR")}`}
        actions={<Button size="sm"><Plus className="mr-2 h-4 w-4" /> Nova despesa</Button>}
      />
      <MockNotice />
      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Descrição</TableHead>
                <TableHead>Categoria</TableHead>
                <TableHead>Data</TableHead>
                <TableHead className="text-right">Valor</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {mockExpenses.map((e) => (
                <TableRow key={e.id}>
                  <TableCell>{e.description}</TableCell>
                  <TableCell className="capitalize">{e.category}</TableCell>
                  <TableCell>{new Date(e.date).toLocaleDateString("pt-BR")}</TableCell>
                  <TableCell className="text-right">R$ {e.amount.toLocaleString("pt-BR")}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
