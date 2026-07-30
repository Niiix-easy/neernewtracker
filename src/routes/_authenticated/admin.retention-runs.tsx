import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { RefreshCw, Download, FileJson, Activity, Bell, Search } from "lucide-react";
import { RetentionExportButtons } from "@/components/admin/RetentionExportButtons";
import { FilterPresetsBar } from "@/components/admin/FilterPresetsBar";
import { TraceExportButtons } from "@/components/admin/TraceExportButtons";
import { RetentionExportCenter } from "@/components/admin/RetentionExportCenter";
import type { PresetFilters } from "@/lib/filter-presets";

import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useRequireRole, AccessDeniedCard } from "@/lib/require-role";
import { listRetentionRuns } from "@/lib/retention-runs.functions";
import { retentionStatusLabel, type RetentionRunRow } from "@/lib/retention-metrics";
import { toCsv, downloadCsv } from "@/lib/csv";
import { RetentionFailureAlertsCard } from "@/components/admin/RetentionFailureAlertsCard";
import { Link } from "@tanstack/react-router";
import { SortableHead, TablePager } from "@/components/admin/TablePager";
import { applyTableView, nextSort, normalizePageSize, type SortDir } from "@/lib/table-view";
import { RetentionRetryBulkCard } from "@/components/admin/RetentionRetryBulkCard";
import { RealtimeBadge } from "@/components/admin/RealtimeBadge";
import { useRealtimeTable } from "@/hooks/use-realtime-table";


export const Route = createFileRoute("/_authenticated/admin/retention-runs")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Execuções do cleanup de retenção — Admin" },
      { name: "description", content: "Logs estruturados e métricas de sucesso/erro do cron de retenção." },
      { property: "og:title", content: "Execuções do cleanup de retenção — Admin" },
      { property: "og:description", content: "Monitore falhas, duração e registros removidos do cron de retenção." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: Page,
});

function statusVariant(status: string): "default" | "secondary" | "destructive" | "outline" {
  if (status === "error") return "destructive";
  if (status === "partial") return "secondary";
  if (status === "skipped") return "outline";
  return "default";
}

function Page() {
  const role = useRequireRole("admin", { mode: "deny" });
  const listFn = useServerFn(listRetentionRuns);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [source, setSource] = useState<string>("__all__");
  const [status, setStatus] = useState<string>("__all__");
  const [correlationId, setCorrelationId] = useState("");

  const { data, refetch, isFetching } = useQuery({
    queryKey: ["admin", "retention-runs", from, to, source, status, correlationId],
    queryFn: () =>
      listFn({
        data: {
          from: from ? new Date(from).toISOString() : undefined,
          to: to ? new Date(new Date(to).getTime() + 86_399_999).toISOString() : undefined,
          source: source === "__all__" ? undefined : (source as "cron" | "manual"),
          status: status === "__all__" ? undefined : (status as "success" | "partial" | "error" | "skipped"),
          correlationId: correlationId || undefined,
          limit: 200,
        },
      }),
    enabled: role.allowed,
  });

  const rows: RetentionRunRow[] = data?.rows ?? [];
  const stats = data?.stats;

  const { status: liveStatus } = useRealtimeTable(["retention_cleanup_runs"], () => void refetch(), {
    enabled: role.allowed,
  });



  const [tableSearch, setTableSearch] = useState("");
  const [sort, setSort] = useState<{ key: string | null; dir: SortDir }>({
    key: "started_at",
    dir: "desc",
  });
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  const view = useMemo(
    () =>
      applyTableView(rows as unknown as Array<RetentionRunRow & Record<string, unknown>>, {
        search: tableSearch,
        searchFields: ["correlation_id", "source", "status", "error"],
        sortKey: sort.key ?? undefined,
        sortDir: sort.dir,
        page,
        pageSize,
      }),
    [rows, tableSearch, sort, page, pageSize],
  );

  const onSort = (key: string) => {
    setSort((s) => nextSort(s, key));
    setPage(1);
  };

  const csvCols = useMemo(
    () => [
      { key: "started_at", header: "started_at", value: (r: RetentionRunRow) => r.started_at },
      { key: "correlation_id", header: "correlation_id", value: (r: RetentionRunRow) => r.correlation_id },
      { key: "source", header: "origem", value: (r: RetentionRunRow) => r.source },
      { key: "status", header: "status", value: (r: RetentionRunRow) => r.status },
      { key: "duration_ms", header: "duracao_ms", value: (r: RetentionRunRow) => r.duration_ms },
      { key: "deleted_total", header: "removidos", value: (r: RetentionRunRow) => r.deleted_total },
      { key: "tables_ok", header: "tabelas_ok", value: (r: RetentionRunRow) => r.tables_ok },
      { key: "tables_failed", header: "tabelas_falha", value: (r: RetentionRunRow) => r.tables_failed },
      { key: "error", header: "erro", value: (r: RetentionRunRow) => r.error ?? "" },
    ],
    [],
  );

  const exportJson = () => {
    const blob = new Blob(
      [JSON.stringify({ generated_at: new Date().toISOString(), stats, rows }, null, 2)],
      { type: "application/json" },
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `retention-runs-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (!role.allowed) return <AccessDeniedCard />;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Execuções do cleanup de retenção"
        description="Logs estruturados, métricas de sucesso/erro, duração e registros removidos por execução do cron."
      />

      <RetentionFailureAlertsCard rows={rows} />

      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" asChild>
          <Link to="/admin/retention-alerts">
            <Bell className="mr-1 h-3.5 w-3.5" /> Configurar alertas
          </Link>
        </Button>
      </div>

      <FilterPresetsBar
        scope="retention-runs"
        path="/admin/retention-runs"
        currentFilters={{
          from: from || undefined,
          to: to || undefined,
          source: source === "__all__" ? undefined : source,
          status: status === "__all__" ? undefined : status,
          correlationId: correlationId || undefined,
        }}
        onApply={(f: PresetFilters) => {
          setFrom(f.from ?? "");
          setTo(f.to ?? "");
          setSource(f.source ?? "__all__");
          setStatus(f.status ?? "__all__");
          setCorrelationId(f.correlationId ?? "");
        }}
      />

      <RetentionExportButtons
        filters={{
          from: from || undefined,
          to: to || undefined,
          source: source === "__all__" ? undefined : source,
          status: status === "__all__" ? undefined : status,
          correlationId: correlationId || undefined,
        }}
      />

      <TraceExportButtons runs={rows} />

      <RetentionExportCenter />

      <RetentionRetryBulkCard />








      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Metric label="Execuções" value={String(stats?.total ?? 0)} />
        <Metric label="Sucesso" value={String(stats?.success ?? 0)} />
        <Metric label="Parcial / Erro" value={`${stats?.partial ?? 0} / ${stats?.errors ?? 0}`} />
        <Metric label="Taxa de falha" value={`${stats?.failureRatePct ?? 0}%`} />
        <Metric label="Registros removidos" value={String(stats?.deletedTotal ?? 0)} />
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-base">
            <span className="flex items-center gap-2">
              <Activity className="h-4 w-4" /> Histórico
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <RealtimeBadge status={liveStatus} />

              <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching}>
                <RefreshCw className={`mr-1 h-3.5 w-3.5 ${isFetching ? "animate-spin" : ""}`} /> Atualizar
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  downloadCsv(
                    `retention-runs-${new Date().toISOString().slice(0, 10)}.csv`,
                    toCsv(rows, csvCols as never),
                  )
                }
                disabled={!rows.length}
              >
                <Download className="mr-1 h-3.5 w-3.5" /> CSV
              </Button>
              <Button variant="outline" size="sm" onClick={exportJson} disabled={!rows.length}>
                <FileJson className="mr-1 h-3.5 w-3.5" /> JSON
              </Button>
            </div>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 md:grid-cols-5">
            <div className="space-y-1">
              <Label htmlFor="ret-from" className="text-xs">De</Label>
              <Input id="ret-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="ret-to" className="text-xs">Até</Label>
              <Input id="ret-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Origem</Label>
              <Select value={source} onValueChange={setSource}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="__all__">Todas</SelectItem>
                  <SelectItem value="cron">Cron</SelectItem>
                  <SelectItem value="manual">Manual</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Status</Label>
              <Select value={status} onValueChange={setStatus}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="__all__">Todos</SelectItem>
                  <SelectItem value="success">Sucesso</SelectItem>
                  <SelectItem value="partial">Parcial</SelectItem>
                  <SelectItem value="error">Erro</SelectItem>
                  <SelectItem value="skipped">Ignorado</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="ret-cid" className="text-xs">Correlation ID</Label>
              <Input
                id="ret-cid"
                placeholder="ret-cron-..."
                value={correlationId}
                onChange={(e) => setCorrelationId(e.target.value)}
              />
            </div>
          </div>

          <div className="relative max-w-sm">
            <Search className="absolute left-2 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
            <Input
              aria-label="Buscar nas execuções carregadas"
              placeholder="Buscar por correlation id, status ou erro…"
              className="pl-7"
              value={tableSearch}
              onChange={(e) => {
                setTableSearch(e.target.value);
                setPage(1);
              }}
            />
          </div>

          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <SortableHead label="Início" columnKey="started_at" sort={sort} onSort={onSort} />
                  <SortableHead label="Origem" columnKey="source" sort={sort} onSort={onSort} />
                  <SortableHead label="Status" columnKey="status" sort={sort} onSort={onSort} />
                  <SortableHead label="Duração" columnKey="duration_ms" sort={sort} onSort={onSort} className="text-right" />
                  <SortableHead label="Removidos" columnKey="deleted_total" sort={sort} onSort={onSort} className="text-right" />
                  <TableHead>Tabelas</TableHead>
                  <SortableHead label="Correlation ID" columnKey="correlation_id" sort={sort} onSort={onSort} />
                  <TableHead>Erro</TableHead>
                  <TableHead />

                </TableRow>
              </TableHeader>
              <TableBody>
                {view.rows.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="whitespace-nowrap text-xs">
                      {new Date(r.started_at).toLocaleString("pt-BR")}
                    </TableCell>
                    <TableCell className="text-xs">{r.source}</TableCell>
                    <TableCell>
                      <Badge variant={statusVariant(r.status)}>{retentionStatusLabel(r.status)}</Badge>
                    </TableCell>
                    <TableCell className="text-right text-xs">{r.duration_ms} ms</TableCell>
                    <TableCell className="text-right text-xs">{r.deleted_total}</TableCell>
                    <TableCell className="text-xs">
                      {r.tables_ok} ok · {r.tables_failed} falha
                    </TableCell>
                    <TableCell className="font-mono text-[11px]">{r.correlation_id}</TableCell>
                    <TableCell className="max-w-[220px] truncate text-xs text-muted-foreground">
                      {r.error ?? "—"}
                    </TableCell>
                    <TableCell>
                      <Button variant="outline" size="sm" asChild>
                        <Link to="/admin/retention-runs/$runId" params={{ runId: r.id }}>
                          Detalhes
                        </Link>
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
                {!view.rows.length && (
                  <TableRow>
                    <TableCell colSpan={9} className="py-8 text-center text-sm text-muted-foreground">
                      Nenhuma execução registrada para os filtros atuais.

                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>

          <TablePager
            view={view}
            onPage={setPage}
            onPageSize={(s) => {
              setPageSize(normalizePageSize(s));
              setPage(1);
            }}
          />
        </CardContent>
      </Card>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <Card>
      <CardContent className="p-4">
        <p className="text-xs text-muted-foreground">{label}</p>
        <p className="mt-1 text-2xl font-semibold">{value}</p>
      </CardContent>
    </Card>
  );
}
