import { createFileRoute } from "@tanstack/react-router";
import { PageHeader, MockNotice } from "@/components/page-parts";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { mockIntegrations } from "@/lib/mock-data";

export const Route = createFileRoute("/_authenticated/integracoes")({
  head: () => ({ meta: [{ title: "Integrações — NeerTracker" }] }),
  component: IntegracoesPage,
});

function IntegracoesPage() {
  return (
    <div>
      <PageHeader title="Integrações de anúncio" description="Conecte suas contas de mídia para sincronizar gasto." />
      <MockNotice />
      <div className="grid gap-4 md:grid-cols-2">
        {mockIntegrations.map((i) => (
          <Card key={i.platform}>
            <CardContent className="flex items-center justify-between p-6">
              <div>
                <div className="font-medium">{i.platform}</div>
                <div className="mt-1 flex items-center gap-2 text-sm">
                  <Badge
                    className={
                      i.status === "conectado"
                        ? "bg-primary/15 text-primary"
                        : i.status === "erro"
                        ? "bg-destructive/15 text-destructive"
                        : "bg-muted text-muted-foreground"
                    }
                  >
                    {i.status}
                  </Badge>
                  {i.account && <span className="text-xs text-muted-foreground">{i.account}</span>}
                </div>
              </div>
              <Button variant="outline" size="sm">
                {i.status === "conectado" ? "Reconfigurar" : "Conectar"}
              </Button>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
