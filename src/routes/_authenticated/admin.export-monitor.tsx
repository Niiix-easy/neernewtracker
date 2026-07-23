/**
 * /admin/export-monitor — painel para monitorar falhas, latência, aborts e
 * uploads parciais das exportações registradas em `export_audit_log`.
 *
 * Recursos:
 *   - Filtros por período, formato e status.
 *   - Métricas agregadas por formato: totais, sucessos, erros, cancelados,
 *     rate_limited, partial, latência média (ms) e bytes médios.
 *   - Tabela cronológica dos últimos eventos com correlation_id, ator, escopo.
 */
import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { RefreshCw, FileDown } from "lucide-react";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useRequireRole } from "@/lib/require-role";
import { listExportAudit } from "@/lib/export-audit.functions";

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

export const Route = createFileRoute("/_authenticated/admin/export-monitor")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Monitor de exportações — Admin" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: Page,
});

function fmtMs(v: number | null): string {
  if (v == null) return "—";
  if (v < 1000) return `${v} ms`;
  return `${(v / 1000).toFixed(2)} s`;
}
function fmtBytes(n: number | null): string {
  if (n == null) return "—";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(2)} MB`;
}

function Page() {
  const { allowed, loading } = useRequireRole("admin");
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);
  const [format, setFormat] = useState<string>("all");
  const [status, setStatus] = useState<string>("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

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
      setRows(data.rows as Row[]);
    } finally {
      setBusy(false);
    }
  }, [format, status, from, to]);

  useEffect(() => { if (allowed) void load(); }, [allowed, load]);

  const agg = useMemo(() => {
    const byFmt = new Map<string, {
      total: number; success: number; error: number; canceled: number;
      rate_limited: number; partial: number; aborts: number;
      latencies: number[]; bytes: number[];
    }>();
    for (const r of rows) {
      const b = byFmt.get(r.format) ?? {
        total: 0, success: 0, error: 0, canceled: 0,
        rate_limited: 0, partial: 0, aborts: 0,
        latencies: [], bytes: [],
      };
      b.total++;
      if (r.status === "success") b.success++;
      else if (r.status === "error") b.error++;
      else if (r.status === "canceled") { b.canceled++; b.aborts++; }
      else if (r.status === "rate_limited") b.rate_limited++;
      else if (r.status === "partial") b.partial++;
      if (r.latency_ms != null) b.latencies.push(r.latency_ms);
      if (r.bytes != null) b.bytes.push(r.bytes);
      byFmt.set(r.format, b);
    }
    return Array.from(byFmt.entries()).map(([fmt, b]) => ({
      format: fmt,
      ...b,
      avgLatency: b.latencies.length ? Math.round(b.latencies.reduce((a, c) => a + c, 0) / b.latencies.length) : null,
      avgBytes: b.bytes.length ? Math.round(b.bytes.reduce((a, c) => a + c, 0) / b.bytes.length) : null,
      failureRate: b.total ? Math.round(((b.error + b.canceled + b.rate_limited) / b.total) * 1000) / 10 : 0,
    }));
  }, [rows]);

  const exportCsv = useCallback(() => {
    const header = ["started_at","format","status","attempts","latency_ms","bytes","row_count","actor_email","correlation_id","error_message"];
    const esc = (v: unknown) => {
      const s = v == null ? "" : String(v);
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = rows.map((r) => [r.started_at, r.format, r.status, r.attempt_count, r.latency_ms, r.bytes, r.row_count, r.actor_email, r.correlation_id, r.error_message].map(esc).join(","));
    const blob = new Blob(["\ufeff" + [header.join(","), ...lines].join("\n") + "\n"], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `export-monitor-${new Date().toISOString().slice(0,10)}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, [rows]);

  if (loading || !allowed) return null;

  return (
    <div className="space-y-6 p-4 md:p-6" data-testid="export-monitor-page">
      <PageHeader title="Monitor de exportações" description="Falhas, latência, aborts e uploads parciais por formato." />

      <Card>
        <CardContent className="pt-6 grid gap-4 md:grid-cols-5">
          <div>
            <Label htmlFor="mon-from">De</Label>
            <Input id="mon-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div>
            <Label htmlFor="mon-to">Até</Label>
            <Input id="mon-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
          <div>
            <Label>Formato</Label>
            <Select value={format} onValueChange={setFormat}>
              <SelectTrigger data-testid="mon-format"><SelectValue /></SelectTrigger>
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
            <Label>Status</Label>
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger data-testid="mon-status"><SelectValue /></SelectTrigger>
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
          <div className="flex items-end gap-2">
            <Button onClick={() => void load()} disabled={busy} data-testid="mon-refresh">
              <RefreshCw className={`h-4 w-4 mr-2 ${busy ? "animate-spin" : ""}`} /> Atualizar
            </Button>
            <Button variant="outline" onClick={exportCsv} data-testid="mon-export">
              <FileDown className="h-4 w-4 mr-2" /> CSV
            </Button>
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3" data-testid="mon-agg">
        {agg.map((a) => (
          <Card key={a.format} data-testid={`mon-agg-${a.format}`}>
            <CardContent className="pt-6 space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-lg font-semibold uppercase">{a.format}</h3>
                <Badge variant={a.failureRate > 10 ? "destructive" : "secondary"}>{a.failureRate}% falha</Badge>
              </div>
              <div className="grid grid-cols-2 gap-1 text-sm">
                <span className="text-muted-foreground">Total</span><span className="text-right font-mono">{a.total}</span>
                <span className="text-muted-foreground">Sucesso</span><span className="text-right font-mono text-emerald-500">{a.success}</span>
                <span className="text-muted-foreground">Erro</span><span className="text-right font-mono text-red-500">{a.error}</span>
                <span className="text-muted-foreground">Aborts/cancel</span><span className="text-right font-mono">{a.aborts}</span>
                <span className="text-muted-foreground">Rate limited</span><span className="text-right font-mono">{a.rate_limited}</span>
                <span className="text-muted-foreground">Parcial</span><span className="text-right font-mono">{a.partial}</span>
                <span className="text-muted-foreground">Latência média</span><span className="text-right font-mono">{fmtMs(a.avgLatency)}</span>
                <span className="text-muted-foreground">Tamanho médio</span><span className="text-right font-mono">{fmtBytes(a.avgBytes)}</span>
              </div>
            </CardContent>
          </Card>
        ))}
        {agg.length === 0 && (
          <Card><CardContent className="pt-6 text-sm text-muted-foreground">Sem eventos no período selecionado.</CardContent></Card>
        )}
      </div>

      <Card>
        <CardContent className="pt-6">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Quando</TableHead>
                  <TableHead>Formato</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Tentativas</TableHead>
                  <TableHead>Latência</TableHead>
                  <TableHead>Bytes</TableHead>
                  <TableHead>Registros</TableHead>
                  <TableHead>Ator</TableHead>
                  <TableHead>Correlation</TableHead>
                  <TableHead>Erro</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody data-testid="mon-tbody">
                {rows.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="font-mono text-xs">{new Date(r.started_at).toLocaleString("pt-BR")}</TableCell>
                    <TableCell><Badge variant="outline">{r.format}</Badge></TableCell>
                    <TableCell>
                      <Badge variant={r.status === "success" ? "secondary" : r.status === "error" || r.status === "canceled" ? "destructive" : "outline"}>{r.status}</Badge>
                    </TableCell>
                    <TableCell>{r.attempt_count}</TableCell>
                    <TableCell>{fmtMs(r.latency_ms)}</TableCell>
                    <TableCell>{fmtBytes(r.bytes)}</TableCell>
                    <TableCell>{r.row_count ?? "—"}</TableCell>
                    <TableCell className="text-xs">{r.actor_email ?? "—"}</TableCell>
                    <TableCell className="font-mono text-xs">{r.correlation_id ?? "—"}</TableCell>
                    <TableCell className="text-xs text-red-500">{r.error_message ?? ""}</TableCell>
                  </TableRow>
                ))}
                {rows.length === 0 && (
                  <TableRow><TableCell colSpan={10} className="text-center text-sm text-muted-foreground py-6">Sem eventos.</TableCell></TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
