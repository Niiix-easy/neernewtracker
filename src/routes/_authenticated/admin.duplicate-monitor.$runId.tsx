import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { ArrowLeft, ExternalLink, Loader2, Download, FileJson } from "lucide-react";
import { toast } from "sonner";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useRequireRole } from "@/lib/require-role";
import { getMonitorRunDetails } from "@/lib/monitor-admin.functions";
import { toCsv, downloadCsv } from "@/lib/csv";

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

  const [outcome, setOutcome] = useState<"all" | "processed" | "duplicate" | "failed">("all");
  const [search, setSearch] = useState("");

  const filtered = useMemo(() => {
    const list = q.data?.deliveries ?? [];
    const needle = search.trim().toLowerCase();
    return list.filter((d: any) => {
      if (outcome !== "all" && d.outcome !== outcome) return false;
      if (needle) {
        const hay = `${d.correlation_id ?? ""} ${d.stripe_event_id ?? ""} ${d.event_type ?? ""}`.toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
  }, [q.data, outcome, search]);

  function periodStamp() {
    if (!q.data) return "run";
    const iso = new Date(q.data.run.created_at).toISOString().replace(/[:.]/g, "-");
    return `run-${iso}`;
  }

  function exportCsv() {
    if (!filtered.length) return toast.error("Sem entregas para exportar");
    const runId = q.data?.run.id ?? "";
    const runCreatedAt = q.data?.run.created_at ?? "";
    const csv = toCsv(filtered, [
      { key: "run_id", header: "run_id", value: () => runId },
      { key: "run_created_at", header: "run_created_at", value: () => runCreatedAt },
      { key: "delivery_id", header: "delivery_id", value: (r: any) => r.id },
      { key: "created_at", header: "created_at", value: (r: any) => r.created_at },
      { key: "outcome", header: "outcome", value: (r: any) => r.outcome },
      { key: "duplicate", header: "duplicate", value: (r: any) => (r.duplicate ? "true" : "false") },
      { key: "env", header: "env", value: (r: any) => r.env },
      { key: "source", header: "source", value: (r: any) => r.source ?? "" },
      { key: "event_type", header: "event_type", value: (r: any) => r.event_type ?? "" },
      { key: "stripe_event_id", header: "stripe_event_id", value: (r: any) => r.stripe_event_id ?? "" },
      { key: "correlation_id", header: "correlation_id", value: (r: any) => r.correlation_id ?? "" },
      { key: "error", header: "error", value: (r: any) => r.error ?? "" },
      { key: "is_sample", header: "is_sample", value: (r: any) => (r.is_sample ? "true" : "false") },
    ]);
    downloadCsv(`${periodStamp()}-deliveries.csv`, csv);
    toast.success(`${filtered.length} linhas exportadas`);
  }

  function exportJson() {
    if (!filtered.length) return toast.error("Sem entregas para exportar");
    const payload = { run: q.data?.run, filters: { outcome, search }, deliveries: filtered };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `${periodStamp()}-deliveries.json`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast.success(`${filtered.length} linhas exportadas`);
  }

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
        <CardHeader className="flex flex-row items-start justify-between gap-4 flex-wrap">
          <div>
            <CardTitle className="text-base">Entregas correspondentes ({filtered.length}/{deliveries.length})</CardTitle>
            <CardDescription>
              Últimas <b>{run.window_evaluated}</b> entregas até o momento do run
              {run.correlation_filter ? <> filtradas por <code>{run.correlation_filter}%</code></> : null}.
              Exportação usa os filtros abaixo (período do run já é aplicado no servidor).
            </CardDescription>
          </div>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={exportCsv} disabled={!filtered.length}>
              <Download className="h-3 w-3 mr-1" /> CSV
            </Button>
            <Button size="sm" variant="outline" onClick={exportJson} disabled={!filtered.length}>
              <FileJson className="h-3 w-3 mr-1" /> JSON
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 md:grid-cols-3">
            <div>
              <Label>Buscar</Label>
              <Input placeholder="correlation_id, event_id ou tipo…" value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
            <div>
              <Label>Outcome</Label>
              <Select value={outcome} onValueChange={(v) => setOutcome(v as any)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todos</SelectItem>
                  <SelectItem value="processed">✔ processed</SelectItem>
                  <SelectItem value="duplicate">♻️ duplicate</SelectItem>
                  <SelectItem value="failed">✖ failed</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-end">
              <Button size="sm" variant="ghost" onClick={() => { setSearch(""); setOutcome("all"); }}>
                Limpar filtros
              </Button>
            </div>
          </div>

          {filtered.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nenhuma entrega para esses filtros.</p>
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
                  {filtered.map((d: any) => (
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
                Amostras destacadas: {samples.size}/{deliveries.length}. Exibindo {filtered.length} após filtros.
              </p>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
