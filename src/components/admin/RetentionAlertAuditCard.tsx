/**
 * MÓDULO INDEPENDENTE — Trilha de auditoria dos alertas de retenção (UI).
 *
 * Mostra quem simulou alertas, reenviou/cancelou retentativas e baixou exports,
 * com filtros avançados (categoria de ação, intervalo de tempo, usuário,
 * correlation id), atualização em tempo real, ordenação, paginação e
 * exportação CSV/JSON por correlation id e período.
 */
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Download, FileJson, History, RefreshCw, Search, X } from "lucide-react";
import { toast } from "sonner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Toggle } from "@/components/ui/toggle";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SortableHead, TablePager } from "@/components/admin/TablePager";
import { RealtimeBadge } from "@/components/admin/RealtimeBadge";
import { useRealtimeTable } from "@/hooks/use-realtime-table";
import { applyTableView, nextSort, normalizePageSize, type SortDir } from "@/lib/table-view";
import { auditActionTone, flattenAudit, summarizeAudit } from "@/lib/retention-alert-audit";
import {
  AUDIT_CATEGORIES,
  auditReportFilename,
  buildAuditCsv,
  buildAuditJson,
  countByCategory,
  downloadAuditFile,
  filterAuditRows,
  type AuditCategory,
} from "@/lib/retention-audit-filters";
import { listRetentionAlertAudit } from "@/lib/retention-alert-audit.functions";

export function RetentionAlertAuditCard() {
  const listFn = useServerFn(listRetentionAlertAudit);
  const [categories, setCategories] = useState<AuditCategory[]>([]);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [actor, setActor] = useState("");
  const [correlationId, setCorrelationId] = useState("");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<{ key: string | null; dir: SortDir }>({ key: "quando", dir: "desc" });
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  const query = useQuery({
    queryKey: ["admin", "retention-alert-audit"],
    queryFn: () => listFn({ data: { limit: 500 } }),
  });

  const { status: liveStatus } = useRealtimeTable(["retention_alert_audit"], () => void query.refetch());

  const all = query.data?.rows ?? [];
  const filters = useMemo(
    () => ({ categories, from: from || null, to: to || null, actor: actor || null, correlationId: correlationId || null }),
    [categories, from, to, actor, correlationId],
  );
  const rows = useMemo(() => filterAuditRows(all, filters), [all, filters]);
  const flat = useMemo(() => flattenAudit(rows), [rows]);
  const summary = useMemo(() => summarizeAudit(rows), [rows]);
  const byCategory = useMemo(() => countByCategory(rows), [rows]);

  const view = useMemo(
    () =>
      applyTableView(flat, {
        search,
        searchFields: ["correlation_id", "autor", "acao", "canal", "alvos", "detalhes"],
        sortKey: sort.key ?? undefined,
        sortDir: sort.dir,
        page,
        pageSize,
      }),
    [flat, search, sort, page, pageSize],
  );

  const onSort = (key: string) => {
    setSort((s) => nextSort(s, key));
    setPage(1);
  };

  const toggleCategory = (c: AuditCategory) => {
    setCategories((prev) => (prev.includes(c) ? prev.filter((x) => x !== c) : [...prev, c]));
    setPage(1);
  };

  const clearFilters = () => {
    setCategories([]);
    setFrom("");
    setTo("");
    setActor("");
    setCorrelationId("");
    setSearch("");
    setPage(1);
  };

  const exportCsv = () => {
    downloadAuditFile(
      auditReportFilename("csv", { correlationId, from, to }),
      buildAuditCsv(rows),
      "text/csv;charset=utf-8",
    );
    toast.success(`CSV gerado com ${rows.length} registro(s).`);
  };

  const exportJson = () => {
    downloadAuditFile(
      auditReportFilename("json", { correlationId, from, to }),
      JSON.stringify(buildAuditJson(rows, filters), null, 2),
      "application/json",
    );
    toast.success(`JSON gerado com ${rows.length} registro(s).`);
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-base">
          <span className="flex items-center gap-2">
            <History className="h-4 w-4" /> Trilha de auditoria ({summary.total})
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <RealtimeBadge status={liveStatus} />
            <Button variant="outline" size="sm" onClick={() => void query.refetch()} disabled={query.isFetching}>
              <RefreshCw className={`mr-1 h-3.5 w-3.5 ${query.isFetching ? "animate-spin" : ""}`} /> Atualizar
            </Button>
            <Button variant="outline" size="sm" onClick={exportCsv} disabled={!rows.length}>
              <Download className="mr-1 h-3.5 w-3.5" /> CSV
            </Button>
            <Button variant="outline" size="sm" onClick={exportJson} disabled={!rows.length}>
              <FileJson className="mr-1 h-3.5 w-3.5" /> JSON
            </Button>
          </div>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-xs text-muted-foreground">
          {summary.actors} administrador(es) · {summary.correlations} correlation id(s) ·{" "}
          {summary.lastAt ? `última ação em ${new Date(summary.lastAt).toLocaleString("pt-BR")}` : "sem ações"}
        </p>

        <div className="flex flex-wrap items-center gap-1">
          {AUDIT_CATEGORIES.map((c) => (
            <Toggle
              key={c.value}
              size="sm"
              variant="outline"
              pressed={categories.includes(c.value)}
              onPressedChange={() => toggleCategory(c.value)}
              aria-label={`Filtrar por ${c.label}`}
            >
              {c.label}
              <span className="ml-1 text-[10px] text-muted-foreground">
                {byCategory.find((b) => b.category === c.value)?.count ?? 0}
              </span>
            </Toggle>
          ))}
          <Button variant="ghost" size="sm" onClick={clearFilters}>
            <X className="mr-1 h-3.5 w-3.5" /> Limpar
          </Button>
        </div>

        <div className="grid gap-3 md:grid-cols-4">
          <div className="space-y-1">
            <Label htmlFor="aud-from" className="text-xs">De</Label>
            <Input id="aud-from" type="date" value={from} onChange={(e) => { setFrom(e.target.value); setPage(1); }} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="aud-to" className="text-xs">Até</Label>
            <Input id="aud-to" type="date" value={to} onChange={(e) => { setTo(e.target.value); setPage(1); }} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="aud-actor" className="text-xs">Usuário</Label>
            <Input
              id="aud-actor"
              placeholder="e-mail ou id"
              value={actor}
              onChange={(e) => { setActor(e.target.value); setPage(1); }}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="aud-cid" className="text-xs">Correlation ID</Label>
            <Input
              id="aud-cid"
              placeholder="ret-cron-..."
              value={correlationId}
              onChange={(e) => { setCorrelationId(e.target.value); setPage(1); }}
            />
          </div>
        </div>

        <div className="relative max-w-sm">
          <Search className="absolute left-2 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
          <Input
            aria-label="Buscar na trilha"
            placeholder="Buscar por autor, canal, detalhes…"
            className="pl-7"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
          />
        </div>

        {query.data?.error && <p className="text-xs text-destructive">Falha ao carregar: {query.data.error}</p>}

        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <SortableHead label="Quando" columnKey="quando" sort={sort} onSort={onSort} />
                <SortableHead label="Ação" columnKey="acao" sort={sort} onSort={onSort} />
                <SortableHead label="Autor" columnKey="autor" sort={sort} onSort={onSort} />
                <SortableHead label="Correlation ID" columnKey="correlation_id" sort={sort} onSort={onSort} />
                <SortableHead label="Canal" columnKey="canal" sort={sort} onSort={onSort} />
                <TableHead>Alvos</TableHead>
                <TableHead>Detalhes</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {view.rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="whitespace-nowrap text-xs">
                    {new Date(r.quando).toLocaleString("pt-BR")}
                  </TableCell>
                  <TableCell>
                    <Badge variant={auditActionTone(r.acao_raw ?? "")}>{r.acao}</Badge>
                  </TableCell>
                  <TableCell className="max-w-[180px] truncate text-xs">{r.autor}</TableCell>
                  <TableCell className="font-mono text-[11px]">{r.correlation_id || "—"}</TableCell>
                  <TableCell className="text-xs">{r.canal || "—"}</TableCell>
                  <TableCell className="max-w-[160px] truncate font-mono text-[11px]">{r.alvos || "—"}</TableCell>
                  <TableCell className="max-w-[240px] truncate text-xs text-muted-foreground">
                    {r.detalhes || "—"}
                  </TableCell>
                </TableRow>
              ))}
              {!view.rows.length && (
                <TableRow>
                  <TableCell colSpan={7} className="py-8 text-center text-sm text-muted-foreground">
                    Nenhuma ação registrada para os filtros atuais.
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
  );
}
