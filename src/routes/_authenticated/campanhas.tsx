import { createFileRoute } from "@tanstack/react-router";
import { PageHeader, MockNotice } from "@/components/page-parts";
import { Card, CardContent } from "@/components/ui/card";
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
import { mockCampaigns } from "@/lib/mock-data";
import { downloadCsv, toCsv, type CsvColumn } from "@/lib/csv";
import { Download, Plus } from "lucide-react";

export const Route = createFileRoute("/_authenticated/campanhas")({
  head: () => ({ meta: [{ title: "Campanhas — NeerTracker" }] }),
  component: CampanhasPage,
});

function CampanhasPage() {
  return (
    <div>
      <PageHeader
        title="Campanhas"
        description="Todas as campanhas ativas agrupadas por UTM."
        actions={
          <Button size="sm">
            <Plus className="mr-2 h-4 w-4" /> Nova campanha
          </Button>
        }
      />
      <MockNotice />
      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Campanha</TableHead>
                <TableHead>Plataforma</TableHead>
                <TableHead className="text-right">Cliques</TableHead>
                <TableHead className="text-right">Conversões</TableHead>
                <TableHead className="text-right">Gasto</TableHead>
                <TableHead className="text-right">Receita</TableHead>
                <TableHead className="text-right">ROAS</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {mockCampaigns.map((c) => {
                const roas = c.spend > 0 ? (c.revenue / c.spend).toFixed(2) : "∞";
                return (
                  <TableRow key={c.id}>
                    <TableCell>
                      <div className="font-medium">{c.name}</div>
                      <div className="text-xs text-muted-foreground">
                        {c.utmSource}/{c.utmMedium}/{c.utmCampaign}
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge variant="secondary">{c.platform}</Badge>
                    </TableCell>
                    <TableCell className="text-right">{c.clicks.toLocaleString("pt-BR")}</TableCell>
                    <TableCell className="text-right">{c.conversions}</TableCell>
                    <TableCell className="text-right">R$ {c.spend.toLocaleString("pt-BR")}</TableCell>
                    <TableCell className="text-right">R$ {c.revenue.toLocaleString("pt-BR")}</TableCell>
                    <TableCell className="text-right">
                      <Badge className="bg-primary/15 text-primary">{roas}x</Badge>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
