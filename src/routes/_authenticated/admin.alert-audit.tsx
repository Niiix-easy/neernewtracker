import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Download, RefreshCw } from "lucide-react";
import { PageHeader, MetricCard } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { useRequireRole } from "@/lib/require-role";
import { toCsv, downloadCsv, type CsvColumn } from "@/lib/csv";
import {
  queryConfigAuditFn, fetchAllConfigAuditFn,
  listDeliveryFailuresFn,
} from "@/lib/webhook-alerts.functions";
import { AuditDiffDialog } from "@/components/admin/audit-diff-dialog";
import { CooldownLivePanel } from "@/components/admin/cooldown-live-panel";
import { DeliveryTimelineDialog } from "@/components/admin/delivery-timeline-dialog";

type AuditItem = Awaited<ReturnType<typeof queryConfigAuditFn>>["items"][number];
type FailureItem = Awaited<ReturnType<typeof listDeliveryFailuresFn>>[number];

export const Route = createFileRoute("/_authenticated/admin/alert-audit")({
  component: Page,
  head: () => ({
    meta: [
      { title: "Auditoria de alertas · Admin · NerTracker" },
      { name: "description", content: "Histórico de alterações de regras/config de alertas e falhas de entrega Slack/Email." },
      { name: "robots", content: "noindex" },
    ],
  }),
});

function toLocalISO(d: Date) {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

function actionBadge(a: string) {
  if (a === "create") return <Badge className="bg-emerald-600">create</Badge>;
  if (a === "delete") return <Badge variant="destructive">delete</Badge>;
  return <Badge>update</Badge>;
}

function downloadJson(filename: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Page() {
  const allowed = useRequireRole("admin");
  const now = new Date();
  const [from, setFrom] = useState(toLocalISO(new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000)));
  const [to, setTo] = useState(toLocalISO(now));
  const [entity, setEntity] = useState("");
  const [action, setAction] = useState("");
  const [provider, setProvider] = useState("");
  const [actor, setActor] = useState("");
  const [page, setPage] = useState(1);
  const pageSize = 20;
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<Awaited<ReturnType<typeof queryConfigAuditFn>> | null>(null);
  const [exporting, setExporting] = useState(false);
  const [failures, setFailures] = useState<FailureItem[]>([]);
  const [diffRow, setDiffRow] = useState<AuditItem | null>(null);
  const [timelineId, setTimelineId] = useState<string | null>(null);

  const params = useCallback(() => ({
    entity: entity as "alert_rule" | "notification_config" | undefined || undefined,
    action: action as "create" | "update" | "delete" | undefined || undefined,
    provider: provider.trim() || undefined,
    actor: actor.trim() || undefined,
    from: from ? new Date(from).toISOString() : undefined,
    to: to ? new Date(to).toISOString() : undefined,
  }), [entity, action, provider, actor, from, to]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [r, f] = await Promise.all([
        queryConfigAuditFn({ data: { ...params(), page, pageSize } }),
        listDeliveryFailuresFn({ data: { onlyOpen: false, limit: 50 } }),
      ]);
      setResult(r);
      setFailures(f);
    } catch (e) {
      toast.error("Falha ao carregar", { description: (e as Error).message });
    } finally { setLoading(false); }
  }, [params, page]);

  useEffect(() => { if (allowed) void load(); }, [allowed, load]);

  if (!allowed) return null;

  const cols: CsvColumn<AuditItem>[] = [
    { key: "created_at", header: "Quando", value: (r) => r.created_at },
    { key: "action", header: "Ação", value: (r) => r.action },
    { key: "entity", header: "Entidade", value: (r) => r.entity },
    { key: "kind", header: "Tipo", value: (r) => r.kind ?? "" },
    { key: "provider", header: "Provider", value: (r) => r.provider ?? "" },
    { key: "target_ip", header: "IP alvo", value: (r) => r.target_ip ?? "" },
    { key: "severity", header: "Severidade", value: (r) => r.severity ?? "" },
    { key: "actor_email", header: "Ator (email)", value: (r) => r.actor_email ?? "" },
    { key: "actor_user_id", header: "Ator (uid)", value: (r) => r.actor_user_id ?? "" },
    { key: "actor_ip", header: "IP do ator", value: (r) => r.actor_ip ?? "" },
    { key: "actor_user_agent", header: "User-Agent", value: (r) => r.actor_user_agent ?? "" },
    { key: "before_json", header: "Antes", value: (r) => JSON.stringify(r.before_json ?? null) },
    { key: "after_json", header: "Depois", value: (r) => JSON.stringify(r.after_json ?? null) },
  ];

  const exportAll = async (format: "csv" | "json") => {
    setExporting(true);
    try {
      const rows = await fetchAllConfigAuditFn({ data: params() });
      const filename = `alert-config-audit-${new Date().toISOString().slice(0, 10)}.${format}`;
      if (format === "csv") downloadCsv(filename, toCsv(rows, cols));
      else downloadJson(filename, { params: params(), rows });
      toast.success(`Exportado (${rows.length} linhas)`);
    } catch (e) {
      toast.error("Falha ao exportar", { description: (e as Error).message });
    } finally { setExporting(false); }
  };

  const items = result?.items ?? [];
  const openFailures = failures.filter((f) => !f.resolved_at).length;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Auditoria de alertas"
        description="Alterações em regras/config de notificação e histórico de falhas de entrega (Slack/Email)."
      />

      <div className="grid gap-4 md:grid-cols-4">
        <MetricCard label="Registros (filtro)" value={String(result?.total ?? 0)} />
        <MetricCard label="Página atual" value={String(items.length)} />
        <MetricCard label="Falhas abertas" value={String(openFailures)} />
        <MetricCard label="Falhas (últimas 50)" value={String(failures.length)} />
      </div>

      <Card>
        <CardHeader><CardTitle>Filtros</CardTitle></CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-4">
          <div className="space-y-1"><Label>De</Label>
            <Input type="datetime-local" value={from} onChange={(e) => { setFrom(e.target.value); setPage(1); }} />
          </div>
          <div className="space-y-1"><Label>Até</Label>
            <Input type="datetime-local" value={to} onChange={(e) => { setTo(e.target.value); setPage(1); }} />
          </div>
          <div className="space-y-1"><Label>Entidade</Label>
            <Select value={entity || "all"} onValueChange={(v) => { setEntity(v === "all" ? "" : v); setPage(1); }}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todas</SelectItem>
                <SelectItem value="alert_rule">Regras</SelectItem>
                <SelectItem value="notification_config">Config notificação</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1"><Label>Ação</Label>
            <Select value={action || "all"} onValueChange={(v) => { setAction(v === "all" ? "" : v); setPage(1); }}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todas</SelectItem>
                <SelectItem value="create">create</SelectItem>
                <SelectItem value="update">update</SelectItem>
                <SelectItem value="delete">delete</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1"><Label>Provider</Label>
            <Input value={provider} onChange={(e) => { setProvider(e.target.value); setPage(1); }} placeholder="stripe, hotmart…" />
          </div>
          <div className="space-y-1 md:col-span-2"><Label>Ator (email contém)</Label>
            <Input value={actor} onChange={(e) => { setActor(e.target.value); setPage(1); }} placeholder="admin@..." />
          </div>
          <div className="md:col-span-4 flex flex-wrap gap-2 pt-2">
            <Button onClick={() => { setPage(1); void load(); }} disabled={loading}>
              <RefreshCw className="h-4 w-4 mr-1" />{loading ? "Carregando…" : "Aplicar"}
            </Button>
            <Button variant="outline" onClick={() => exportAll("csv")} disabled={exporting}>
              <Download className="h-4 w-4 mr-1" />CSV
            </Button>
            <Button variant="outline" onClick={() => exportAll("json")} disabled={exporting}>
              <Download className="h-4 w-4 mr-1" />JSON
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Histórico de alterações</CardTitle></CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Quando</TableHead>
                <TableHead>Ação</TableHead>
                <TableHead>Entidade</TableHead>
                <TableHead>Alvo</TableHead>
                <TableHead>Sev.</TableHead>
                <TableHead>Ator</TableHead>
                <TableHead>IP</TableHead>
                <TableHead className="text-right">Diff</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.length === 0 ? (
                <TableRow><TableCell colSpan={8} className="text-center text-muted-foreground">Sem registros no filtro</TableCell></TableRow>
              ) : items.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="text-xs">{new Date(r.created_at).toLocaleString("pt-BR")}</TableCell>
                  <TableCell>{actionBadge(r.action)}</TableCell>
                  <TableCell className="text-xs">{r.entity}</TableCell>
                  <TableCell className="text-xs">
                    {r.kind ? <span className="font-mono">{r.kind}</span> : "—"}
                    {r.provider && <> · {r.provider}</>}
                    {r.target_ip && <> · <span className="font-mono">{r.target_ip}</span></>}
                  </TableCell>
                  <TableCell className="text-xs">{r.severity ?? "—"}</TableCell>
                  <TableCell className="text-xs">{r.actor_email ?? r.actor_user_id?.slice(0, 8) ?? "—"}</TableCell>
                  <TableCell className="font-mono text-xs">{r.actor_ip ?? "—"}</TableCell>
                  <TableCell className="text-right">
                    <Button variant="ghost" size="sm" onClick={() => setDiffRow(r)}>Ver diff</Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>

          {result && result.totalPages > 1 && (
            <div className="flex items-center justify-between pt-4">
              <p className="text-sm text-muted-foreground">Página {result.page} de {result.totalPages} · {result.total} total</p>
              <div className="flex gap-2">
                <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Anterior</Button>
                <Button variant="outline" size="sm" disabled={page >= result.totalPages} onClick={() => setPage((p) => p + 1)}>Próxima</Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <CooldownLivePanel />

      <Card>
        <CardHeader>
          <CardTitle>Falhas de entrega (Slack/Email)</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Canal</TableHead>
                <TableHead>Tipo</TableHead>
                <TableHead>Provider</TableHead>
                <TableHead>IP</TableHead>
                <TableHead className="text-right">Tentativas</TableHead>
                <TableHead>Último erro</TableHead>
                <TableHead>Última falha</TableHead>
                <TableHead>Resolvida</TableHead>
                <TableHead className="text-right">Timeline</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {failures.length === 0 ? (
                <TableRow><TableCell colSpan={9} className="text-center text-muted-foreground">Nenhuma falha registrada.</TableCell></TableRow>
              ) : failures.map((f) => (
                <TableRow key={f.id}>
                  <TableCell><Badge variant="outline">{f.channel}</Badge></TableCell>
                  <TableCell className="font-mono text-xs">{f.kind}</TableCell>
                  <TableCell>{f.provider ?? <span className="text-muted-foreground">todos</span>}</TableCell>
                  <TableCell className="font-mono text-xs">{f.ip ?? "—"}</TableCell>
                  <TableCell className="text-right">{f.attempts}</TableCell>
                  <TableCell className="text-xs text-destructive max-w-[280px] truncate" title={f.last_error ?? ""}>{f.last_error ?? "—"}</TableCell>
                  <TableCell className="text-xs">{new Date(f.last_failed_at).toLocaleString("pt-BR")}</TableCell>
                  <TableCell className="text-xs">
                    {f.resolved_at ? <Badge className="bg-emerald-600">sim</Badge> : <Badge variant="destructive">aberta</Badge>}
                  </TableCell>
                  <TableCell className="text-right">
                    <Button variant="ghost" size="sm" onClick={() => setTimelineId(f.id)}>Ver</Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <AuditDiffDialog row={diffRow} open={!!diffRow} onOpenChange={(o) => !o && setDiffRow(null)} />
      <DeliveryTimelineDialog
        failureId={timelineId}
        open={!!timelineId}
        onOpenChange={(o) => !o && setTimelineId(null)}
      />
    </div>
  );
}
