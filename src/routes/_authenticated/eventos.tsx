import { createFileRoute } from "@tanstack/react-router";
import { PageHeader, MockNotice } from "@/components/page-parts";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { mockEvents } from "@/lib/mock-data";

export const Route = createFileRoute("/_authenticated/eventos")({
  head: () => ({ meta: [{ title: "Eventos — NeerTracker" }] }),
  component: EventosPage,
});

function EventosPage() {
  return (
    <div>
      <PageHeader title="Eventos de webhook" description="Log das últimas chamadas recebidas dos provedores de pagamento." />
      <MockNotice />
      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Provedor</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Resumo</TableHead>
                <TableHead className="text-right">Recebido em</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {mockEvents.map((e) => (
                <TableRow key={e.id}>
                  <TableCell><Badge variant="secondary">{e.provider}</Badge></TableCell>
                  <TableCell>
                    <Badge className={e.status === "ok" ? "bg-primary/15 text-primary" : "bg-destructive/15 text-destructive"}>
                      {e.status}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-sm">{e.summary}</TableCell>
                  <TableCell className="text-right text-xs text-muted-foreground">
                    {new Date(e.createdAt).toLocaleString("pt-BR")}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
