/**
 * /admin/offline-cache-metrics — métricas do cache IndexedDB de exports offline.
 *
 * Filtros (correlation_id + TTL/expiração), ordenação por qualquer coluna,
 * paginação e export CSV do conjunto filtrado.
 */
import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { RefreshCw, Clock, Download, ArrowUpDown, ArrowUp, ArrowDown } from "lucide-react";
import { PageHeader } from "@/components/page-parts";
import { useRequireRole } from "@/lib/require-role";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  configureCache, getCacheConfig, getPerCorrelationStats, getStorageUsage,
} from "@/lib/offline-export-cache";
import { getOfflineCacheConfig } from "@/lib/offline-cache-settings.functions";
import { runAuditedExport } from "@/lib/export-audit-client";
import { useExportBlock } from "@/lib/export-rate-limit-store";
import { RateLimitBanner } from "@/components/admin/rate-limit-banner";
import { toast } from "sonner";

export const Route = createFileRoute("/_authenticated/admin/offline-cache-metrics")({
  head: () => ({
    meta: [
      { title: "Métricas do cache offline — Admin — NerTracker" },
      { name: "description", content: "Total de páginas e bytes salvos no IndexedDB, distribuição por correlação e itens próximos da expiração por TTL." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: Page,
});

type Stat = Awaited<ReturnType<typeof getPerCorrelationStats>>[number];
type SortKey = "correlationId" | "pages" | "bytes" | "msUntilExpire";
type SortDir = "asc" | "desc";
type ExpireFilter = "all" | "expired" | "1h" | "24h" | "7d";

const PAGE_SIZES = [10, 25, 50, 100] as const;

function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}
function fmtDuration(ms: number): string {
  if (ms <= 0) return "expirado";
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}

function passesExpireFilter(ms: number | null | undefined, filter: ExpireFilter): boolean {
  const v = ms ?? Infinity;
  switch (filter) {
    case "all": return true;
    case "expired": return v <= 0;
    case "1h": return v <= 60 * 60 * 1000;
    case "24h": return v <= 24 * 60 * 60 * 1000;
    case "7d": return v <= 7 * 24 * 60 * 60 * 1000;
  }
}

function csvEscape(v: unknown): string {
  const s = v == null ? "" : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function downloadCsv(filename: string, rows: Stat[]) {
  const headers = ["correlation_id", "pages", "bytes", "ms_until_expire", "expire_human"];
  const lines = [headers.join(",")];
  for (const r of rows) {
    lines.push([
      csvEscape(r.correlationId),
      csvEscape(r.pages),
      csvEscape(r.bytes),
      csvEscape(r.msUntilExpire ?? ""),
      csvEscape(fmtDuration(r.msUntilExpire ?? 0)),
    ].join(","));
  }
  const blob = new Blob(["\uFEFF" + lines.join("\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function SortHeader({
  label, sortKey, active, dir, onSort, testId,
}: { label: string; sortKey: SortKey; active: boolean; dir: SortDir; onSort: (k: SortKey) => void; testId: string }) {
  const Icon = !active ? ArrowUpDown : dir === "asc" ? ArrowUp : ArrowDown;
  return (
    <button
      type="button"
      onClick={() => onSort(sortKey)}
      data-testid={testId}
      className="inline-flex items-center gap-1 text-xs font-medium hover:underline"
    >
      {label} <Icon className="h-3 w-3" />
    </button>
  );
}

function Page() {
  const { allowed, loading: checking } = useRequireRole("admin");
  const [usage, setUsage] = useState<Awaited<ReturnType<typeof getStorageUsage>> | null>(null);
  const [stats, setStats] = useState<Stat[]>([]);
  const [ttlDays, setTtlDays] = useState<number>(7);

  const [q, setQ] = useState("");
  const [expireFilter, setExpireFilter] = useState<ExpireFilter>("all");
  const [sortKey, setSortKey] = useState<SortKey>("bytes");
  const [sortDir, setSortDir] = useState<SortDir>("desc");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(25);
  const [csvScope, setCsvScope] = useState<"page" | "all">("all");
  const csvBlock = useExportBlock("csv");

  const load = useCallback(async () => {
    try {
      const cfg = await getOfflineCacheConfig().catch(() => ({ ttlDays: 7, maxPages: 500 }));
      configureCache({ ttlMs: cfg.ttlDays * 24 * 60 * 60 * 1000, maxPages: cfg.maxPages });
      setTtlDays(cfg.ttlDays);
      setUsage(await getStorageUsage());
      setStats(await getPerCorrelationStats());
    } catch { /* noop */ }
  }, []);

  useEffect(() => { if (allowed) void load(); }, [allowed, load]);
  useEffect(() => { setPage(1); }, [q, expireFilter, pageSize]);

  const filtered = useMemo(() => {
    const term = q.trim().toLowerCase();
    return stats.filter((s) => {
      if (term && !s.correlationId.toLowerCase().includes(term)) return false;
      if (!passesExpireFilter(s.msUntilExpire, expireFilter)) return false;
      return true;
    });
  }, [stats, q, expireFilter]);

  const sorted = useMemo(() => {
    const arr = [...filtered];
    arr.sort((a, b) => {
      let av: number | string; let bv: number | string;
      if (sortKey === "correlationId") { av = a.correlationId; bv = b.correlationId; }
      else if (sortKey === "pages") { av = a.pages; bv = b.pages; }
      else if (sortKey === "bytes") { av = a.bytes; bv = b.bytes; }
      else { av = a.msUntilExpire ?? Number.MAX_SAFE_INTEGER; bv = b.msUntilExpire ?? Number.MAX_SAFE_INTEGER; }
      const cmp = typeof av === "number" && typeof bv === "number"
        ? av - bv
        : String(av).localeCompare(String(bv));
      return sortDir === "asc" ? cmp : -cmp;
    });
    return arr;
  }, [filtered, sortKey, sortDir]);

  const totalPages = Math.max(1, Math.ceil(sorted.length / pageSize));
  const pageClamped = Math.min(page, totalPages);
  const pageRows = sorted.slice((pageClamped - 1) * pageSize, pageClamped * pageSize);

  const onSort = (k: SortKey) => {
    if (sortKey === k) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else { setSortKey(k); setSortDir(k === "correlationId" ? "asc" : "desc"); }
  };

  const totalBytesFiltered = useMemo(() => filtered.reduce((a, s) => a + s.bytes, 0), [filtered]);

  const exportCsv = async () => {
    const rowsToExport = csvScope === "page" ? pageRows : sorted;
    if (rowsToExport.length === 0) {
      toast.info("Nenhuma linha para exportar com os filtros atuais.");
      return;
    }
    if (csvBlock) {
      toast.error(`Rate-limit ativo. Aguarde ${csvBlock.remainingSeconds}s.`);
      return;
    }
    const res = await runAuditedExport({
      format: "csv",
      route: "/admin/offline-cache-metrics",
      scope: csvScope,
      filters: { q, expireFilter, sortKey, sortDir, page: pageClamped, pageSize },
      perform: async () => {
        const ts = new Date().toISOString().replace(/[:.]/g, "-");
        const qPart = q ? `_q-${q.replace(/[^a-z0-9_-]/gi, "").slice(0, 24)}` : "";
        const expPart = expireFilter !== "all" ? `_exp-${expireFilter}` : "";
        const scopePart = csvScope === "page" ? `_page-${pageClamped}` : "_all";
        downloadCsv(`offline-cache-metrics${qPart}${expPart}${scopePart}_${ts}.csv`, rowsToExport);
        return { rowCount: rowsToExport.length };
      },
      onRateLimited: (info) =>
        toast.error(`Rate-limit: aguarde ${info.retryAfterSeconds}s antes do próximo export.`),
    });
    if (res.status === "success") toast.success(`CSV exportado (${rowsToExport.length} linhas).`);
    else if (res.status === "error") toast.error(res.error ?? "Falha ao exportar.");
  };

  const totalBytes = usage?.totalBytes ?? 0;
  const totalPagesUsage = usage?.totalPages ?? 0;
  const maxPages = usage?.maxPages ?? getCacheConfig().maxPages;
  const usagePct = maxPages > 0 ? Math.min(100, (totalPagesUsage / maxPages) * 100) : 0;

  const expiringSoon = useMemo(
    () => stats.filter((s) => (s.msUntilExpire ?? Infinity) < 24 * 60 * 60 * 1000).slice(0, 20),
    [stats],
  );

  if (checking || !allowed) return null;

  return (
    <div>
      <PageHeader
        title="Métricas do cache offline"
        description="Ocupação do IndexedDB, distribuição por correlação e expirações previstas."
        actions={
          <div className="flex flex-wrap items-end gap-2">
            <div>
              <Label className="text-xs">Escopo CSV</Label>
              <Select value={csvScope} onValueChange={(v) => setCsvScope(v as "page" | "all")}>
                <SelectTrigger data-testid="csv-scope" className="h-9 w-40"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todos filtrados ({sorted.length})</SelectItem>
                  <SelectItem value="page">Página atual ({pageRows.length})</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <Button variant="outline" size="sm" onClick={load} data-testid="btn-refresh">
              <RefreshCw className="mr-2 h-4 w-4" />Atualizar
            </Button>
            <Button
              size="sm"
              onClick={exportCsv}
              data-testid="export-csv"
              disabled={sorted.length === 0 || !!csvBlock}
              aria-disabled={sorted.length === 0 || !!csvBlock}
            >
              <Download className="mr-2 h-4 w-4" />
              {csvBlock ? `Aguarde ${csvBlock.remainingSeconds}s` : "Exportar CSV"}
            </Button>
          </div>
        }
      />

      <RateLimitBanner format="csv" />

      <div className="grid gap-4 md:grid-cols-4">
        <Card><CardHeader><CardTitle className="text-sm">Páginas</CardTitle></CardHeader>
          <CardContent><p className="text-2xl font-semibold" data-testid="metric-pages">{totalPagesUsage}</p>
            <p className="text-xs text-muted-foreground">Limite: {maxPages}</p>
            <Progress className="mt-2" value={usagePct} />
          </CardContent>
        </Card>
        <Card><CardHeader><CardTitle className="text-sm">Bytes salvos</CardTitle></CardHeader>
          <CardContent><p className="text-2xl font-semibold" data-testid="metric-bytes">{fmtBytes(totalBytes)}</p>
            <p className="text-xs text-muted-foreground">Estimativa (JSON serializado)</p>
          </CardContent>
        </Card>
        <Card><CardHeader><CardTitle className="text-sm">Correlations</CardTitle></CardHeader>
          <CardContent><p className="text-2xl font-semibold" data-testid="metric-corrs">{stats.length}</p>
            <p className="text-xs text-muted-foreground">Downloads distintos em cache</p>
          </CardContent>
        </Card>
        <Card><CardHeader><CardTitle className="text-sm">TTL</CardTitle></CardHeader>
          <CardContent><p className="text-2xl font-semibold">{ttlDays}d</p>
            <p className="text-xs text-muted-foreground">Configurável em <Link className="underline" to="/admin/offline-downloads">Downloads offline</Link></p>
          </CardContent>
        </Card>
      </div>

      <Card className="mt-4">
        <CardHeader>
          <CardTitle className="text-base">Distribuição por correlação</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="mb-3 grid gap-3 md:grid-cols-4">
            <div>
              <Label className="text-xs">Buscar correlation_id</Label>
              <Input
                data-testid="filter-correlation"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="exp_..."
              />
            </div>
            <div>
              <Label className="text-xs">Expiração</Label>
              <Select value={expireFilter} onValueChange={(v) => setExpireFilter(v as ExpireFilter)}>
                <SelectTrigger data-testid="filter-expire"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todos</SelectItem>
                  <SelectItem value="expired">Já expirados</SelectItem>
                  <SelectItem value="1h">≤ 1 hora</SelectItem>
                  <SelectItem value="24h">≤ 24 horas</SelectItem>
                  <SelectItem value="7d">≤ 7 dias</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="text-xs">Por página</Label>
              <Select value={String(pageSize)} onValueChange={(v) => setPageSize(Number(v))}>
                <SelectTrigger data-testid="page-size"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {PAGE_SIZES.map((n) => <SelectItem key={n} value={String(n)}>{n}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-end text-xs text-muted-foreground">
              <span data-testid="filter-summary">
                {filtered.length} de {stats.length} correlações · {fmtBytes(totalBytesFiltered)}
              </span>
            </div>
          </div>

          <div className="mb-2 grid grid-cols-12 gap-2 border-b pb-2 text-muted-foreground">
            <div className="col-span-5"><SortHeader label="Correlation" sortKey="correlationId" active={sortKey === "correlationId"} dir={sortDir} onSort={onSort} testId="sort-correlationId" /></div>
            <div className="col-span-2"><SortHeader label="Páginas" sortKey="pages" active={sortKey === "pages"} dir={sortDir} onSort={onSort} testId="sort-pages" /></div>
            <div className="col-span-2"><SortHeader label="Bytes" sortKey="bytes" active={sortKey === "bytes"} dir={sortDir} onSort={onSort} testId="sort-bytes" /></div>
            <div className="col-span-3"><SortHeader label="Expira em" sortKey="msUntilExpire" active={sortKey === "msUntilExpire"} dir={sortDir} onSort={onSort} testId="sort-expire" /></div>
          </div>

          {pageRows.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground" data-testid="empty-state">
              {stats.length === 0 ? "Nenhum item em cache neste navegador." : "Nenhuma correlação corresponde aos filtros."}
            </p>
          ) : (
            <div className="space-y-2">
              {pageRows.map((s) => {
                const pct = totalBytes > 0 ? (s.bytes / totalBytes) * 100 : 0;
                return (
                  <div key={s.correlationId} data-testid={`dist-row-${s.correlationId}`} className="rounded-md border p-3 text-xs">
                    <div className="mb-2 grid grid-cols-12 items-center gap-2">
                      <div className="col-span-5">
                        <Link
                          to="/admin/offline-downloads"
                          search={{ correlation_id: s.correlationId } as never}
                          className="font-mono underline decoration-dotted"
                        >
                          {s.correlationId}
                        </Link>
                      </div>
                      <div className="col-span-2"><Badge variant="secondary">{s.pages}</Badge></div>
                      <div className="col-span-2"><Badge variant="outline">{fmtBytes(s.bytes)}</Badge></div>
                      <div className="col-span-3 flex items-center gap-1 text-muted-foreground">
                        <Clock className="h-3 w-3" />
                        <b>{fmtDuration(s.msUntilExpire ?? 0)}</b>
                      </div>
                    </div>
                    <Progress value={pct} />
                  </div>
                );
              })}
            </div>
          )}

          <div className="mt-3 flex items-center justify-between text-xs">
            <span data-testid="page-info">Página {pageClamped} de {totalPages}</span>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" data-testid="page-prev"
                onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={pageClamped <= 1}>Anterior</Button>
              <Button size="sm" variant="outline" data-testid="page-next"
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))} disabled={pageClamped >= totalPages}>Próxima</Button>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card className="mt-4">
        <CardHeader>
          <CardTitle className="text-base">Itens que expiram nas próximas 24h</CardTitle>
        </CardHeader>
        <CardContent>
          {expiringSoon.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">Nada expirando nas próximas 24 horas.</p>
          ) : (
            <div className="space-y-2" data-testid="expiring-list">
              {expiringSoon.map((s) => (
                <div key={s.correlationId} className="flex items-center gap-3 rounded-md border p-2 text-xs">
                  <Badge variant={((s.msUntilExpire ?? 0) <= 0) ? "destructive" : "outline"}>
                    {fmtDuration(s.msUntilExpire ?? 0)}
                  </Badge>
                  <span className="font-mono truncate">{s.correlationId}</span>
                  <span className="ml-auto text-muted-foreground">{s.pages} páginas · {fmtBytes(s.bytes)}</span>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
