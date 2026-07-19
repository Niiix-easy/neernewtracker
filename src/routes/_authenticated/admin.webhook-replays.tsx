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
  queryReplayAuditFn, fetchAllReplayAuditFn, type ReplayAuditItem,
} from "@/lib/webhook-alerts.functions";

const PROVIDERS = ["", "hotmart", "kiwify", "stripe", "mercadopago", "generic"];
const STATUSES = ["", "success", "duplicated", "failed", "not_found", "already_processed"];

export const Route = createFileRoute("/_authenticated/admin/webhook-replays")({
  component: Page,
  head: () => ({
    meta: [
      { title: "Histórico de Replays · Admin · NerTracker" },
      { name: "description", content: "Audit log de replays de webhook: quem, quando, resultado detalhado e exports CSV/JSON." },
    ],
  }),
});

function toLocalISO(d: Date) {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

function statusBadge(s: string | null) {
  if (!s) return <Badge variant="secondary">pendente</Badge>;
  if (s === "success") return <Badge className="bg-emerald-600">success</Badge>;
  if (s === "duplicated") return <Badge>duplicated</Badge>;
  return <Badge variant="destructive">{s}</Badge>;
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
  const [from, setFrom] = useState(toLocalISO(new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000)));
  const [to, setTo] = useState(toLocalISO(now));
  const [provider, setProvider] = useState("");
  const [status, setStatus] = useState("");
  const [actor, setActor] = useState("");
  const [correlationId, setCorrelationId] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize] = useState(20);
  const [sortBy, setSortBy] = useState<"started_at" | "provider" | "status" | "correlation_id">("started_at");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<Awaited<ReturnType<typeof queryReplayAuditFn>> | null>(null);
  const [exporting, setExporting] = useState(false);

  const params = useCallback(() => ({
    correlationId: correlationId.trim() || undefined,
    provider: provider || undefined,
    status: status || undefined,
    actor: actor.trim() || undefined,
    from: from ? new Date(from).toISOString() : undefined,
    to: to ? new Date(to).toISOString() : undefined,
    sortBy, sortDir,
  }), [correlationId, provider, status, actor, from, to, sortBy, sortDir]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await queryReplayAuditFn({ data: { ...params(), page, pageSize } });
      setResult(r);
    } catch (e) {
      toast.error("Falha ao carregar", { description: (e as Error).message });
    } finally { setLoading(false); }
  }, [params, page, pageSize]);

  useEffect(() => { if (allowed) void load(); }, [allowed, load]);

  if (!allowed) return null;

  const cols: CsvColumn<ReplayAuditItem>[] = [
    { key: "started_at", header: "Iniciado", value: (r) => r.started_at },
    { key: "finished_at", header: "Finalizado", value: (r) => r.finished_at ?? "" },
    { key: "duration_ms", header: "Duração (ms)", value: (r) => r.duration_ms ?? "" },
    { key: "correlation_id", header: "CorrelationId", value: (r) => r.correlation_id },
    { key: "provider", header: "Provider", value: (r) => r.provider },
    { key: "status", header: "Status", value: (r) => r.status ?? "" },
    { key: "http_status", header: "HTTP", value: (r) => r.http_status ?? "" },
    { key: "actor_email", header: "Ator (email)", value: (r) => r.actor_email ?? "" },
    { key: "actor_user_id", header: "Ator (uid)", value: (r) => r.actor_user_id ?? "" },
    { key: "source", header: "Origem", value: (r) => r.source },
    { key: "error", header: "Erro", value: (r) => r.error ?? "" },
    { key: "idempotency_key", header: "Idempotency Key", value: (r) => r.idempotency_key ?? "" },
  ];

  const exportAll = async (format: "csv" | "json") => {
    setExporting(true);
    try {
      const rows = await fetchAllReplayAuditFn({ data: params() });
      const filename = `webhook-replays-${new Date().toISOString().slice(0, 10)}.${format}`;
      if (format === "csv") downloadCsv(filename, toCsv(rows, cols));
      else downloadJson(filename, { params: params(), rows });
      toast.success(`Exportado (${rows.length} linhas)`);
    } catch (e) {
      toast.error("Falha ao exportar", { description: (e as Error).message });
    } finally { setExporting(false); }
  };

  const items = result?.items ?? [];
  const success = items.filter((i) => i.status === "success").length;
  const failed = items.filter((i) => i.status && i.status !== "success" && i.status !== "duplicated").length;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Histórico de Replays"
        description="Audit log de reprocessamento de webhooks: quem, quando, resultado detalhado. Persistido no Cloud."
      />

      <div className="grid gap-4 md:grid-cols-4">
        <MetricCard label="Total (página)" value={String(items.length)} />
        <MetricCard label="Sucesso" value={String(success)} />
        <MetricCard label="Falhas" value={String(failed)} />
        <MetricCard label="Total (filtro)" value={String(result?.total ?? 0)} />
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
          <div className="space-y-1"><Label>Provider</Label>
            <Select value={provider || "all"} onValueChange={(v) => { setProvider(v === "all" ? "" : v); setPage(1); }}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos</SelectItem>
                {PROVIDERS.filter(Boolean).map((p) => <SelectItem key={p} value={p}>{p}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1"><Label>Status</Label>
            <Select value={status || "all"} onValueChange={(v) => { setStatus(v === "all" ? "" : v); setPage(1); }}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos</SelectItem>
                {STATUSES.filter(Boolean).map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1"><Label>Ator (email contém)</Label>
            <Input value={actor} onChange={(e) => { setActor(e.target.value); setPage(1); }} placeholder="admin@..." />
          </div>
          <div className="space-y-1"><Label>CorrelationId (contém)</Label>
            <Input value={correlationId} onChange={(e) => { setCorrelationId(e.target.value); setPage(1); }} placeholder="rp_hotmart_..." />
          </div>
          <div className="space-y-1"><Label>Ordenar por</Label>
            <Select value={sortBy} onValueChange={(v) => setSortBy(v as typeof sortBy)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="started_at">Iniciado</SelectItem>
                <SelectItem value="provider">Provider</SelectItem>
                <SelectItem value="status">Status</SelectItem>
                <SelectItem value="correlation_id">CorrelationId</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1"><Label>Direção</Label>
            <Select value={sortDir} onValueChange={(v) => setSortDir(v as "asc" | "desc")}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="desc">Desc</SelectItem>
                <SelectItem value="asc">Asc</SelectItem>
              </SelectContent>
            </Select>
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
        <CardHeader><CardTitle>Registros</CardTitle></CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Iniciado</TableHead>
                <TableHead>Provider</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Duração</TableHead>
                <TableHead>Ator</TableHead>
                <TableHead>CorrelationId</TableHead>
                <TableHead>Erro</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.length === 0 ? (
                <TableRow><TableCell colSpan={7} className="text-center text-muted-foreground">Sem replays no filtro</TableCell></TableRow>
              ) : items.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="text-xs">{new Date(r.started_at).toLocaleString("pt-BR")}</TableCell>
                  <TableCell>{r.provider}</TableCell>
                  <TableCell>{statusBadge(r.status)}</TableCell>
                  <TableCell className="text-xs">{r.duration_ms ? `${r.duration_ms}ms` : "—"}</TableCell>
                  <TableCell className="text-xs">{r.actor_email ?? r.actor_user_id?.slice(0, 8) ?? "—"}</TableCell>
                  <TableCell className="font-mono text-xs">{r.correlation_id}</TableCell>
                  <TableCell className="text-xs text-destructive">{r.error ?? ""}</TableCell>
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
    </div>
  );
}
