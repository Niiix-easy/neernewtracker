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
import { downloadCsvStream, toCsvStream, type CsvColumn } from "@/lib/csv";
import { Download, Plus, LayoutGrid, List } from "lucide-react";
import { TrackerList } from "@/components/tracker-list";
import { useState } from "react";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/campanhas")({
  head: () => ({ meta: [{ title: "Campanhas — NerTracker" }] }),
  component: CampanhasPage,
});

function CampanhasPage() {
  const [viewMode, setViewMode] = useState<"cards" | "table">("cards");

  async function exportCsv() {
    const cols: CsvColumn<(typeof mockCampaigns)[number]>[] = [
      { key: "name", header: "Campanha", value: (c) => c.name },
      { key: "platform", header: "Plataforma", value: (c) => c.platform },
      { key: "utmSource", header: "utm_source", value: (c) => c.utmSource },
      { key: "utmMedium", header: "utm_medium", value: (c) => c.utmMedium },
      { key: "utmCampaign", header: "utm_campaign", value: (c) => c.utmCampaign },
      { key: "clicks", header: "Cliques", value: (c) => c.clicks },
      { key: "conversions", header: "Conversoes", value: (c) => c.conversions },
      { key: "spend", header: "Gasto", value: (c) => c.spend },
      { key: "revenue", header: "Receita", value: (c) => c.revenue },
      {
        key: "roas",
        header: "ROAS",
        value: (c) => (c.spend > 0 ? (c.revenue / c.spend).toFixed(2) : ""),
      },
    ];
    const stream = toCsvStream(mockCampaigns, cols, { chunkSize: 200 });
    await downloadCsvStream(
      `campanhas_${new Date().toISOString().slice(0, 10)}.csv`,
      stream,
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Campanhas de Rastreamento"
        description="Gerencie, configure e acompanhe o ROAS real das suas campanhas em tempo real."
        actions={
          <div className="flex items-center gap-2">
            {/* View Mode Switcher per Guideline 1A - Interactive Segmented Controls */}
            <div className="flex items-center gap-1 p-1 bg-muted/60 border border-border/40 rounded-lg mr-2">
              <button
                onClick={() => setViewMode("cards")}
                className={cn(
                  "p-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap flex items-center gap-1",
                  viewMode === "cards"
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                )}
                title="Visualização em Cards"
              >
                <LayoutGrid className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Cards</span>
              </button>
              <button
                onClick={() => setViewMode("table")}
                className={cn(
                  "p-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap flex items-center gap-1",
                  viewMode === "table"
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                )}
                title="Visualização em Tabela"
              >
                <List className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Tabela</span>
              </button>
            </div>

            <Button size="sm" variant="outline" onClick={exportCsv}>
              <Download className="mr-2 h-4 w-4" /> Exportar CSV
            </Button>
          </div>
        }
      />
      <MockNotice />

      {viewMode === "cards" ? (
        <TrackerList />
      ) : (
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
      )}
    </div>
  );
}
