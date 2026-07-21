import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Loader2, Search, Webhook } from "lucide-react";
import { useRequireRole } from "@/lib/require-role";
import { listStripeDeliveries } from "@/lib/monitor-admin.functions";

export const Route = createFileRoute("/_authenticated/admin/stripe-deliveries")({
  head: () => ({ meta: [{ title: "Stripe deliveries — NerTracker" }, { name: "robots", content: "noindex" }] }),
  component: StripeDeliveriesPage,
});

type Filters = {
  outcome: "all" | "processed" | "duplicate" | "failed";
  env: "all" | "sandbox" | "live";
  source: "all" | "real" | "mock";
  duplicateOnly: boolean;
  correlationIdPrefix: string;
  eventIdPrefix: string;
  limit: number;
};

function StripeDeliveriesPage() {
  useRequireRole("admin");
  const [f, setF] = useState<Filters>({
    outcome: "all", env: "all", source: "all",
    duplicateOnly: false, correlationIdPrefix: "", eventIdPrefix: "", limit: 100,
  });
  const call = useServerFn(listStripeDeliveries);
  const q = useQuery({
    queryKey: ["stripe-deliveries", f],
    queryFn: () => call({
      data: {
        limit: f.limit,
        outcome: f.outcome,
        env: f.env,
        source: f.source,
        duplicateOnly: f.duplicateOnly,
        correlationIdPrefix: f.correlationIdPrefix || undefined,
        eventIdPrefix: f.eventIdPrefix || undefined,
      },
    }),
    refetchInterval: 15_000,
  });

  const rows = q.data?.rows ?? [];
  const summary = useMemo(() => {
    const dupes = rows.filter((r: any) => r.duplicate).length;
    const failed = rows.filter((r: any) => r.outcome === "failed").length;
    return { total: rows.length, dupes, failed };
  }, [rows]);

  function outcomeBadge(o: string) {
    if (o === "duplicate") return <Badge variant="secondary">♻️ duplicate</Badge>;
    if (o === "failed") return <Badge variant="destructive">✖ failed</Badge>;
    return <Badge>✔ processed</Badge>;
  }

  return (
    <div className="container max-w-6xl py-8 space-y-6">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <Webhook className="h-6 w-6 text-primary" /> Stripe webhook deliveries
        </h1>
        <p className="text-muted-foreground mt-1">
          Últimas entregas processadas. Use os filtros abaixo para localizar o event id ou correlation id
          citado num alerta do Slack.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Filtros</CardTitle>
          <CardDescription>
            Total: <b>{summary.total}</b> • Duplicatas: <b>{summary.dupes}</b> • Falhas: <b>{summary.failed}</b>
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 md:grid-cols-4">
          <div>
            <Label>Outcome</Label>
            <Select value={f.outcome} onValueChange={(v) => setF({ ...f, outcome: v as any })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos</SelectItem>
                <SelectItem value="processed">processed</SelectItem>
                <SelectItem value="duplicate">duplicate</SelectItem>
                <SelectItem value="failed">failed</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label>Env</Label>
            <Select value={f.env} onValueChange={(v) => setF({ ...f, env: v as any })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos</SelectItem>
                <SelectItem value="sandbox">sandbox</SelectItem>
                <SelectItem value="live">live</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label>Source</Label>
            <Select value={f.source} onValueChange={(v) => setF({ ...f, source: v as any })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos</SelectItem>
                <SelectItem value="real">real</SelectItem>
                <SelectItem value="mock">mock</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label>Limit</Label>
            <Input type="number" min={10} max={500} value={f.limit}
              onChange={(e) => setF({ ...f, limit: Number(e.target.value) || 100 })} />
          </div>
          <div className="md:col-span-2">
            <Label>Correlation id (prefixo)</Label>
            <Input placeholder="swh_real_..." value={f.correlationIdPrefix}
              onChange={(e) => setF({ ...f, correlationIdPrefix: e.target.value })} />
          </div>
          <div className="md:col-span-2">
            <Label>Event id (prefixo)</Label>
            <Input placeholder="evt_..." value={f.eventIdPrefix}
              onChange={(e) => setF({ ...f, eventIdPrefix: e.target.value })} />
          </div>
          <div className="flex items-end gap-2 md:col-span-4">
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={f.duplicateOnly}
                onCheckedChange={(v) => setF({ ...f, duplicateOnly: !!v })} />
              Somente duplicatas
            </label>
            <Button variant="outline" onClick={() => q.refetch()} className="ml-auto">
              {q.isFetching ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
              Atualizar
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">Resultados</CardTitle></CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Quando</TableHead>
                  <TableHead>Outcome</TableHead>
                  <TableHead>Env</TableHead>
                  <TableHead>Source</TableHead>
                  <TableHead>Event id</TableHead>
                  <TableHead>Correlation id</TableHead>
                  <TableHead>Tipo</TableHead>
                  <TableHead>Erro</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.length === 0 && (
                  <TableRow><TableCell colSpan={8} className="text-center text-muted-foreground py-6">
                    {q.isLoading ? "Carregando…" : "Nenhum registro para esses filtros."}
                  </TableCell></TableRow>
                )}
                {rows.map((r: any) => (
                  <TableRow key={r.id} className={r.duplicate ? "bg-muted/40" : undefined}>
                    <TableCell className="whitespace-nowrap text-xs">
                      {new Date(r.created_at).toLocaleString()}
                    </TableCell>
                    <TableCell>{outcomeBadge(r.outcome)}</TableCell>
                    <TableCell><Badge variant="outline">{r.env}</Badge></TableCell>
                    <TableCell><Badge variant="outline">{r.source}</Badge></TableCell>
                    <TableCell className="font-mono text-xs">{r.stripe_event_id ?? "—"}</TableCell>
                    <TableCell className="font-mono text-xs">{r.correlation_id}</TableCell>
                    <TableCell className="text-xs">{r.event_type ?? "—"}</TableCell>
                    <TableCell className="text-xs text-destructive">{r.error ?? "—"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
