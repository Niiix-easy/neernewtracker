import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ExternalLink, Loader2 } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useRequireRole } from "@/lib/require-role";
import { getMonitorRunDetails } from "@/lib/monitor-admin.functions";

export const Route = createFileRoute("/_authenticated/admin/duplicate-monitor/$runId")({
  head: () => ({ meta: [{ title: "Monitor run — NerTracker" }, { name: "robots", content: "noindex" }] }),
  component: RunDetailsPage,
});

function outcomeVariant(o: string): "default" | "secondary" | "destructive" | "outline" {
  if (o === "processed") return "default";
  if (o === "duplicate") return "secondary";
  if (o === "failed") return "destructive";
  return "outline";
}

function RunDetailsPage() {
  useRequireRole("admin");
  const { runId } = Route.useParams();
  const load = useServerFn(getMonitorRunDetails);
  const q = useQuery({
    queryKey: ["monitor-run-details", runId],
    queryFn: () => load({ data: { runId } }),
  });

  if (q.isLoading) {
    return <div className="p-8 text-center"><Loader2 className="h-6 w-6 animate-spin inline" /></div>;
  }
  if (q.isError || !q.data) {
    return (
      <div className="p-6 space-y-3">
        <p className="text-destructive text-sm">{(q.error as any)?.message ?? "Erro ao carregar run"}</p>
        <Link to="/admin/duplicate-monitor" className="text-primary text-sm inline-flex items-center gap-1">
          <ArrowLeft className="h-4 w-4" /> Voltar
        </Link>
      </div>
    );
  }

  const { run, deliveries } = q.data;
  const created = new Date(run.created_at);
  const from = new Date(created.getTime() - 60 * 60_000).toISOString();
  const to = new Date(created.getTime() + 5 * 60_000).toISOString();
  const rate = Number(run.rate ?? 0);
  const threshold = Number(run.threshold ?? 0);
  const samples = new Set<string>(run.sample_event_ids ?? []);

  return (
    <div className="max-w-6xl mx-auto p-4 md:p-6 space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <Link to="/admin/duplicate-monitor" className="text-xs text-muted-foreground hover:underline inline-flex items-center gap-1">
            <ArrowLeft className="h-3 w-3" /> Voltar ao monitor
          </Link>
          <h1 className="text-2xl font-semibold mt-1">Monitor run</h1>
          <p className="text-xs text-muted-foreground font-mono break-all">{run.id}</p>
        </div>
        <Badge variant={run.triggered ? "destructive" : "secondary"} className="text-sm">
          {run.triggered ? "⚠️ alerta disparado" : "✔ dentro do limite"}
        </Badge>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Resumo</CardTitle>
          <CardDescription>
            Executado em <b>{created.toLocaleString()}</b>
            {run.correlation_filter && (<> • filtro: <code>{run.correlation_filter}</code></>)}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid gap-3 md:grid-cols-4 text-sm">
            <div><div className="text-xs text-muted-foreground">Janela avaliada</div><div className="text-lg font-medium">{run.window_evaluated}</div></div>
            <div><div className="text-xs text-muted-foreground">Duplicatas</div><div className="text-lg font-medium">{run.duplicates}</div></div>
            <div><div className="text-xs text-muted-foreground">Taxa</div><div className="text-lg font-medium">{(rate * 100).toFixed(1)}%</div></div>
            <div><div className="text-xs text-muted-foreground">Limite</div><div className="text-lg font-medium">{(threshold * 100).toFixed(1)}%</div></div>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button asChild size="sm" variant="outline">
              <a href={`/admin/stripe-deliveries?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&duplicateOnly=1${run.correlation_filter ? `&cid=${encodeURIComponent(run.correlation_filter)}` : ""}`}>
                Abrir entregas duplicadas <ExternalLink className="h-3 w-3 ml-1" />
              </a>
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Entregas correspondentes ({deliveries.length})</CardTitle>
          <CardDescription>
            Últimas <b>{run.window_evaluated}</b> entregas até o momento do run
            {run.correlation_filter ? <> filtradas por <code>{run.correlation_filter}%</code></> : null}.
            Linhas destacadas fazem parte da amostra de duplicatas.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {deliveries.length === 0 ? (
            <p className="text-sm text-muted-foreground">Sem entregas para este run.</p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Quando</TableHead>
                    <TableHead>Event</TableHead>
                    <TableHead>Correlation</TableHead>
                    <TableHead>Tipo</TableHead>
                    <TableHead>Env</TableHead>
                    <TableHead>Outcome</TableHead>
                    <TableHead>Dup</TableHead>
                    <TableHead>Amostra</TableHead>
                    <TableHead>Ação</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {deliveries.map((d: any) => (
                    <TableRow key={d.id} className={d.is_sample ? "bg-destructive/5" : ""}>
                      <TableCell className="whitespace-nowrap text-xs">{new Date(d.created_at).toLocaleString()}</TableCell>
                      <TableCell className="font-mono text-[10px] max-w-[160px] truncate" title={d.stripe_event_id ?? ""}>{d.stripe_event_id ?? "—"}</TableCell>
                      <TableCell className="font-mono text-[10px] max-w-[160px] truncate" title={d.correlation_id ?? ""}>{d.correlation_id ?? "—"}</TableCell>
                      <TableCell className="text-xs">{d.event_type ?? "—"}</TableCell>
                      <TableCell className="text-xs">{d.env}</TableCell>
                      <TableCell><Badge variant={outcomeVariant(d.outcome)}>{d.outcome}</Badge></TableCell>
                      <TableCell>{d.duplicate ? <Badge variant="secondary">sim</Badge> : "—"}</TableCell>
                      <TableCell>{d.is_sample ? <Badge variant="destructive" className="text-[10px]">amostra</Badge> : "—"}</TableCell>
                      <TableCell>
                        <a href={`/admin/stripe-deliveries?eid=${encodeURIComponent(d.stripe_event_id ?? "")}`} className="text-primary text-xs inline-flex items-center gap-1 hover:underline">
                          Abrir <ExternalLink className="h-3 w-3" />
                        </a>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <p className="text-[10px] text-muted-foreground mt-2">
                Amostras destacadas: {samples.size}/{deliveries.length}.
              </p>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
