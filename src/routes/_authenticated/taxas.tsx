import { createFileRoute } from "@tanstack/react-router";
import { PageHeader, MockNotice } from "@/components/page-parts";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { mockFees } from "@/lib/mock-data";
import { Plus } from "lucide-react";

export const Route = createFileRoute("/_authenticated/taxas")({
  head: () => ({ meta: [{ title: "Taxas — NeerTracker" }] }),
  component: TaxasPage,
});

function TaxasPage() {
  return (
    <div>
      <PageHeader
        title="Taxas e impostos"
        description="Percentuais aplicados sobre receita ou gasto no cálculo de lucro."
        actions={<Button size="sm"><Plus className="mr-2 h-4 w-4" /> Nova taxa</Button>}
      />
      <MockNotice />
      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Descrição</TableHead>
                <TableHead>Tipo</TableHead>
                <TableHead>Base</TableHead>
                <TableHead className="text-right">Percentual</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {mockFees.map((f) => (
                <TableRow key={f.id}>
                  <TableCell>{f.label}</TableCell>
                  <TableCell><Badge variant="secondary">{f.type}</Badge></TableCell>
                  <TableCell className="capitalize">{f.basis}</TableCell>
                  <TableCell className="text-right">{f.percent.toFixed(2)}%</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
