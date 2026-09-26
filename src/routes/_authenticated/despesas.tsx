import { createFileRoute } from "@tanstack/react-router";
import { PageHeader, MockNotice } from "@/components/page-parts";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { mockExpenses } from "@/lib/mock-data";
import { Plus, Download } from "lucide-react";
import { downloadCsvStream, toCsvStream, type CsvColumn } from "@/lib/csv";

export const Route = createFileRoute("/_authenticated/despesas")({
  head: () => ({ meta: [{ title: "Despesas — NerTracker" }] }),
  component: DespesasPage,
});

function DespesasPage() {
  const total = mockExpenses.reduce((s, e) => s + e.amount, 0);

  async function exportCsv() {
    const cols: CsvColumn<(typeof mockExpenses)[number]>[] = [
      { key: "description", header: "Descrição", value: (e) => e.description },
      { key: "category", header: "Categoria", value: (e) => e.category },
      { key: "date", header: "Data", value: (e) => e.date },
      { key: "amount", header: "Valor", value: (e) => e.amount },
    ];
    const stream = toCsvStream(mockExpenses, cols, { chunkSize: 200 });
    await downloadCsvStream(
      `despesas_${new Date().toISOString().slice(0, 10)}.csv`,
      stream,
    );
  }

  return (
    <div>
      <PageHeader
        title="Despesas"
        description={`Total do mês: R$ ${total.toLocaleString("pt-BR")}`}
        actions={
          <div className="flex items-center gap-2">
            <Button size="sm" variant="outline" onClick={exportCsv}>
              <Download className="mr-2 h-4 w-4" /> Exportar CSV
            </Button>
            <Button size="sm"><Plus className="mr-2 h-4 w-4" /> Nova despesa</Button>
          </div>
        }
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
