/**
 * /admin/export-history — Histórico completo e pesquisável da trilha de
 * auditoria de exports (`export_audit_log`), com filtros por usuário,
 * formato, período e resultado. Diferente de `/admin/export-monitor` (que
 * mostra métricas agregadas), esta tela é focada em busca linha-a-linha
 * do que cada usuário exportou e por quais filtros.
 */
import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { RefreshCw, FileDown, Bell } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useRequireRole } from "@/lib/require-role";
import { listExportAudit } from "@/lib/export-audit.functions";
import { checkExportHealthAndAlert } from "@/lib/export-alerts.functions";

type Row = {
  id: string;
  user_id: string;
  actor_email: string | null;
  route: string;
  format: string;
  scope: string | null;
  filters: unknown;
  correlation_id: string | null;
  status: string;
  attempt_count: number;
  bytes: number | null;
  row_count: number | null;
  latency_ms: number | null;
  error_message: string | null;
  started_at: string;
  finished_at: string | null;
};

export const Route = createFileRoute("/_authenticated/admin/export-history")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Histórico de exportações — Admin" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: Page,
});

function Page() {
  const { allowed, loading } = useRequireRole("admin");
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);
  const [format, setFormat] = useState<string>("all");
  const [status, setStatus] = useState<string>("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [q, setQ] = useState("");
  const [detail, setDetail] = useState<Row | null>(null);
  const [alerting, setAlerting] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    try {
      const data = await listExportAudit({
        data: {
          limit: 500,
          format: format === "all" ? undefined : (format as never),
          status: status === "all" ? undefined : (status as never),
          from: from || undefined,
          to: to || undefined,
        },
      });
      setRows(data as Row[]);
    } finally {
      setBusy(false);
    }
  }, [format, status, from, to]);

  useEffect(() => { if (allowed) void load(); }, [allowed, load]);

  const filtered = useMemo(() => {
    const t = q.trim().toLowerCase();
    if (!t) return rows;
    return rows.filter((r) =>
      [r.actor_email, r.route, r.correlation_id, r.error_message, JSON.stringify(r.filters)]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(t)),
    );
  }, [rows, q]);

  const exportCsv = useCallback(() => {
    const header = [
      "started_at","finished_at","user_email","format","status","attempts","latency_ms",
      "bytes","row_count","route","scope","correlation_id","filters","error_message",
    ];
    const esc = (v: unknown) => {
      const s = v == null ? "" : String(v);
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = filtered.map((r) => [
      r.started_at, r.finished_at, r.actor_email, r.format, r.status,
      r.attempt_count, r.latency_ms, r.bytes, r.row_count, r.route, r.scope,
      r.correlation_id, JSON.stringify(r.filters ?? {}), r.error_message,
    ].map(esc).join(","));
    const blob = new Blob(["\ufeff" + [header.join(","), ...lines].join("\n") + "\n"], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `export-history-${new Date().toISOString().slice(0,10)}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, [filtered]);

  const runAlertCheck = useCallback(async () => {
    setAlerting(true);
    try {
      const res = await checkExportHealthAndAlert({ data: { windowMinutes: 15 } });
      if (res.sent) toast.success(`Alerta enviado ao Slack: ${res.breaches.length} formato(s) fora do padrão.`);
      else if (res.breaches.length === 0) toast.success("Tudo OK — sem violações de threshold.");
      else toast.warning("Violações detectadas mas Slack não configurado ou dryRun.", { description: (res as { detail?: string }).detail });
    } catch (err) {
      toast.error("Falha ao checar saúde de exports", { description: err instanceof Error ? err.message : String(err) });
    } finally {
      setAlerting(false);
    }
  }, []);

  if (loading || !allowed) return null;

  return (
    <div className="space-y-6 p-4 md:p-6" data-testid="export-history-page">
      <PageHeader title="Histórico de exportações" description="Trilha completa por usuário, formato, filtros e resultado." />

      <Card>
        <CardContent className="pt-6 grid gap-4 md:grid-cols-6">
          <div className="md:col-span-2">
            <Label htmlFor="eh-q">Buscar (email, rota, correlation, erro)</Label>
            <Input id="eh-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="ex.: ana@empresa.com" data-testid="eh-q" />
          </div>
          <div>
            <Label htmlFor="eh-from">De</Label>
            <Input id="eh-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div>
            <Label htmlFor="eh-to">Até</Label>
            <Input id="eh-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
          <div>
            <Label>Formato</Label>
            <Select value={format} onValueChange={setFormat}>
              <SelectTrigger data-testid="eh-format"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos</SelectItem>
                <SelectItem value="csv">CSV</SelectItem>
                <SelectItem value="json">JSON</SelectItem>
                <SelectItem value="pdf">PDF</SelectItem>
                <SelectItem value="zip">ZIP</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label>Resultado</Label>
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger data-testid="eh-status"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos</SelectItem>
                <SelectItem value="success">Sucesso</SelectItem>
                <SelectItem value="error">Erro</SelectItem>
                <SelectItem value="canceled">Cancelado</SelectItem>
                <SelectItem value="rate_limited">Rate limited</SelectItem>
                <SelectItem value="partial">Parcial</SelectItem>
                <SelectItem value="pending">Pending</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="md:col-span-6 flex flex-wrap items-end gap-2">
            <Button onClick={() => void load()} disabled={busy} data-testid="eh-refresh">
              <RefreshCw className={`h-4 w-4 mr-2 ${busy ? "animate-spin" : ""}`} /> Atualizar
            </Button>
            <Button variant="outline" onClick={exportCsv} data-testid="eh-export">
              <FileDown className="h-4 w-4 mr-2" /> Exportar CSV
            </Button>
            <Button variant="secondary" onClick={() => void runAlertCheck()} disabled={alerting} data-testid="eh-run-alerts">
              <Bell className={`h-4 w-4 mr-2 ${alerting ? "animate-pulse" : ""}`} /> Verificar alertas Slack
            </Button>
            <span className="text-xs text-muted-foreground ml-auto">{filtered.length} de {rows.length} registros</span>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="pt-6">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Quando</TableHead>
                  <TableHead>Usuário</TableHead>
                  <TableHead>Formato</TableHead>
                  <TableHead>Resultado</TableHead>
                  <TableHead>Escopo</TableHead>
                  <TableHead>Rota</TableHead>
                  <TableHead>Tentativas</TableHead>
                  <TableHead>Correlation</TableHead>
                  <TableHead></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody data-testid="eh-tbody">
                {filtered.map((r) => (
                  <TableRow key={r.id} data-testid={`eh-row-${r.correlation_id ?? r.id}`}>
                    <TableCell className="font-mono text-xs">{new Date(r.started_at).toLocaleString("pt-BR")}</TableCell>
                    <TableCell className="text-xs">{r.actor_email ?? r.user_id.slice(0,8)}</TableCell>
                    <TableCell><Badge variant="outline">{r.format}</Badge></TableCell>
                    <TableCell>
                      <Badge variant={r.status === "success" ? "secondary" : r.status === "error" || r.status === "canceled" ? "destructive" : "outline"} data-testid={`eh-status-${r.id}`}>
                        {r.status}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs">{r.scope ?? "—"}</TableCell>
                    <TableCell className="text-xs">{r.route}</TableCell>
                    <TableCell>{r.attempt_count}</TableCell>
                    <TableCell className="font-mono text-xs">{r.correlation_id ?? "—"}</TableCell>
                    <TableCell>
                      <Button size="sm" variant="ghost" onClick={() => setDetail(r)} data-testid={`eh-open-${r.id}`}>Ver</Button>
                    </TableCell>
                  </TableRow>
                ))}
                {filtered.length === 0 && (
                  <TableRow><TableCell colSpan={9} className="text-center text-sm text-muted-foreground py-6">Sem eventos.</TableCell></TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      <Sheet open={!!detail} onOpenChange={(o) => !o && setDetail(null)}>
        <SheetContent className="w-full sm:max-w-lg overflow-y-auto">
          <SheetHeader>
            <SheetTitle>Detalhes da exportação</SheetTitle>
          </SheetHeader>
          {detail && (
            <div className="mt-4 space-y-3 text-sm" data-testid="eh-detail">
              <div><span className="text-muted-foreground">Correlation:</span> <code>{detail.correlation_id ?? "—"}</code></div>
              <div><span className="text-muted-foreground">Formato:</span> {detail.format}</div>
              <div><span className="text-muted-foreground">Resultado:</span> {detail.status}</div>
              <div><span className="text-muted-foreground">Tentativas:</span> {detail.attempt_count}</div>
              <div><span className="text-muted-foreground">Latência:</span> {detail.latency_ms ?? "—"} ms</div>
              <div><span className="text-muted-foreground">Bytes:</span> {detail.bytes ?? "—"}</div>
              <div><span className="text-muted-foreground">Registros:</span> {detail.row_count ?? "—"}</div>
              <div><span className="text-muted-foreground">Rota:</span> {detail.route}</div>
              <div><span className="text-muted-foreground">Escopo:</span> {detail.scope ?? "—"}</div>
              <div>
                <div className="text-muted-foreground mb-1">Filtros:</div>
                <pre className="bg-muted p-2 rounded text-xs overflow-x-auto">{JSON.stringify(detail.filters ?? {}, null, 2)}</pre>
              </div>
              {detail.error_message && (
                <div>
                  <div className="text-muted-foreground mb-1">Erro:</div>
                  <pre className="bg-destructive/10 text-destructive p-2 rounded text-xs overflow-x-auto">{detail.error_message}</pre>
                </div>
              )}
            </div>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}
