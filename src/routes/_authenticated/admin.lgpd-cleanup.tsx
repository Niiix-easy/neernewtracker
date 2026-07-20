/**
 * /admin/lgpd-cleanup — trilha de auditoria do job pg_cron `lgpd-cleanup`.
 * Lista execuções (varridos, removidos, ids expirados, falhas) com paginação
 * e export CSV com escape anti-fórmula.
 */
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { RefreshCw, FileDown, AlertTriangle, CheckCircle2 } from "lucide-react";
import { toast } from "sonner";
import { PageHeader, MetricCard } from "@/components/page-parts";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useRequireRole } from "@/lib/require-role";
import { listLgpdCleanupRuns, lgpdCleanupSummary } from "@/lib/lgpd-cleanup-audit.functions";
import { downloadCsv } from "@/lib/csv";

export const Route = createFileRoute("/_authenticated/admin/lgpd-cleanup")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "LGPD Cleanup · Admin · NerTracker" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: Page,
});

function esc(v: unknown): string {
  let s = v === null || v === undefined ? "" : String(v);
  if (s.length > 0 && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  if (/[",\n;]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

type Row = {
  id: string; scanned: number; removed: number;
  expired_ids: string[] | null; ok: boolean; error: string | null; created_at: string;
};

function Page() {
  const { allowed, loading } = useRequireRole("admin");
  const [rows, setRows] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [onlyFailures, setOnlyFailures] = useState(false);
  const [summary, setSummary] = useState<Awaited<ReturnType<typeof lgpdCleanupSummary>> | null>(null);
  const [busy, setBusy] = useState(false);

  const reload = useMemo(() => async () => {
    setBusy(true);
    try {
      const r = await listLgpdCleanupRuns({
        data: {
          page, pageSize, onlyFailures,
          from: from ? new Date(`${from}T00:00:00`).toISOString() : undefined,
          to: to ? new Date(`${to}T23:59:59.999`).toISOString() : undefined,
        },
      });
      setRows(r.rows as Row[]);
      setTotal(r.total);
      const s = await lgpdCleanupSummary();
      setSummary(s);
    } catch (e) {
      toast.error(`Falha ao carregar: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  }, [page, pageSize, from, to, onlyFailures]);

  useEffect(() => { if (allowed) void reload(); }, [allowed, reload]);

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  const exportCsv = async () => {
    // Puxa até 1000 linhas para o CSV, respeitando filtros.
    const r = await listLgpdCleanupRuns({
      data: {
        page: 1, pageSize: 1000, onlyFailures,
        from: from ? new Date(`${from}T00:00:00`).toISOString() : undefined,
        to: to ? new Date(`${to}T23:59:59.999`).toISOString() : undefined,
      },
    });
    const header = ["quando", "ok", "scanned", "removed", "expired_ids", "error"].map(esc).join(",");
    const lines = (r.rows as Row[]).map((row) => [
      esc(row.created_at),
      esc(row.ok ? "true" : "false"),
      esc(row.scanned),
      esc(row.removed),
      esc((row.expired_ids ?? []).join(";")),
      esc(row.error ?? ""),
    ].join(","));
    downloadCsv(`nertracker-lgpd-cleanup-${Date.now()}.csv`, [header, ...lines].join("\n") + "\n");
    toast.success(`CSV exportado (${r.rows.length}).`);
  };

  if (loading || !allowed) return null;

  return (
    <div>
      <PageHeader
        title="LGPD Cleanup — auditoria"
        description="Trilha do job pg_cron que remove ZIPs expirados do bucket lgpd-exports."
        actions={
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => void reload()} disabled={busy}>
              <RefreshCw className={`h-4 w-4 mr-2 ${busy ? "animate-spin" : ""}`} /> Atualizar
            </Button>
            <Button variant="outline" size="sm" onClick={() => void exportCsv()}>
              <FileDown className="h-4 w-4 mr-2" /> CSV
            </Button>
          </div>
        }
      />

      {summary && (
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-4">
          <MetricCard label="Execuções (24h)" value={String(summary.totalRuns)} />
          <MetricCard label="Falhas (24h)" value={String(summary.failures)} />
          <MetricCard label="Varridos (24h)" value={String(summary.totalScanned)} />
          <MetricCard label="Removidos (24h)" value={String(summary.totalRemoved)} />
          <Card><CardContent className="p-3">
            <div className="text-xs text-muted-foreground">Última execução</div>
            <div className="text-sm font-medium">
              {summary.lastRunAt ? new Date(summary.lastRunAt).toLocaleString("pt-BR") : "—"}
            </div>
          </CardContent></Card>
        </div>
      )}

      <Card className="mb-4">
        <CardContent className="grid gap-3 p-4 md:grid-cols-4">
          <div><Label className="text-xs">De</Label><Input type="date" value={from} onChange={(e) => { setPage(1); setFrom(e.target.value); }} /></div>
          <div><Label className="text-xs">Até</Label><Input type="date" value={to} onChange={(e) => { setPage(1); setTo(e.target.value); }} /></div>
          <div className="flex items-end gap-2">
            <Checkbox id="only-fail" checked={onlyFailures} onCheckedChange={(v) => { setPage(1); setOnlyFailures(!!v); }} />
            <Label htmlFor="only-fail" className="text-xs">Somente falhas</Label>
          </div>
          <div>
            <Label className="text-xs">Por página</Label>
            <Input type="number" min={5} max={200} value={pageSize} onChange={(e) => { setPage(1); setPageSize(Math.max(5, Math.min(200, Number(e.target.value) || 25))); }} />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Quando</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Varridos</TableHead>
                <TableHead>Removidos</TableHead>
                <TableHead>IDs expirados</TableHead>
                <TableHead>Erro</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 ? (
                <TableRow><TableCell colSpan={6} className="text-center py-6 text-sm text-muted-foreground">Sem execuções registradas.</TableCell></TableRow>
              ) : rows.map((r) => (
                <TableRow key={r.id} data-testid="lgpd-cleanup-row">
                  <TableCell className="text-xs whitespace-nowrap">{new Date(r.created_at).toLocaleString("pt-BR")}</TableCell>
                  <TableCell>
                    {r.ok
                      ? <Badge className="bg-emerald-600"><CheckCircle2 className="h-3 w-3 mr-1" /> ok</Badge>
                      : <Badge variant="destructive"><AlertTriangle className="h-3 w-3 mr-1" /> falha</Badge>}
                  </TableCell>
                  <TableCell className="text-xs">{r.scanned}</TableCell>
                  <TableCell className="text-xs">{r.removed}</TableCell>
                  <TableCell className="text-xs font-mono max-w-[280px] truncate" title={(r.expired_ids ?? []).join(", ")}>
                    {(r.expired_ids ?? []).length ? (r.expired_ids ?? []).join(", ") : "—"}
                  </TableCell>
                  <TableCell className="text-xs text-red-500">{r.error ?? "—"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <div className="mt-3 flex items-center justify-end gap-2">
        <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Anterior</Button>
        <span className="text-xs text-muted-foreground">{page} / {totalPages}</span>
        <Button size="sm" variant="outline" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>Próxima</Button>
      </div>
    </div>
  );
}
