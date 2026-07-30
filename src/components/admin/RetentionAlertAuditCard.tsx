/**
 * MÓDULO INDEPENDENTE — Trilha de auditoria dos alertas de retenção (UI).
 *
 * Mostra quem simulou alertas, reenviou/cancelou retentativas e baixou exports,
 * com busca por correlation id, ordenação, paginação e export CSV/JSON.
 */
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Download, FileJson, History, RefreshCw, Search } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SortableHead, TablePager } from "@/components/admin/TablePager";
import { applyTableView, nextSort, normalizePageSize, type SortDir } from "@/lib/table-view";
import {
  AUDIT_CSV_COLUMNS,
  RETENTION_AUDIT_ACTIONS,
  auditActionLabel,
  auditActionTone,
  auditFilename,
  flattenAudit,
  summarizeAudit,
  type RetentionAuditAction,
} from "@/lib/retention-alert-audit";
import { listRetentionAlertAudit } from "@/lib/retention-alert-audit.functions";
import { downloadCsv, toCsv } from "@/lib/csv";

export function RetentionAlertAuditCard() {
  const listFn = useServerFn(listRetentionAlertAudit);
  const [action, setAction] = useState<string>("__all__");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<{ key: string | null; dir: SortDir }>({
    key: "quando",
    dir: "desc",
  });
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  const query = useQuery({
    queryKey: ["admin", "retention-alert-audit", action],
    queryFn: () =>
      listFn({
        data: {
          action: action === "__all__" ? undefined : (action as RetentionAuditAction),
          limit: 500,
        },
      }),
  });

  const rows = query.data?.rows ?? [];
  const flat = useMemo(() => flattenAudit(rows), [rows]);
  const summary = useMemo(() => summarizeAudit(rows), [rows]);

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

  const exportCsv = () =>
    downloadCsv(
      auditFilename("csv"),
      toCsv(
        flat,
        AUDIT_CSV_COLUMNS.map((c) => ({
          key: c.key,
          header: c.header,
          value: (r: Record<string, string>) => r[c.key] ?? "",
        })),
      ),
    );

  const exportJson = () => {
    const blob = new Blob(
      [JSON.stringify({ generated_at: new Date().toISOString(), summary, entries: flat }, null, 2)],
      { type: "application/json" },
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = auditFilename("json");
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-base">
          <span className="flex items-center gap-2">
            <History className="h-4 w-4" /> Trilha de auditoria ({summary.total})
          </span>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => void query.refetch()} disabled={query.isFetching}>
              <RefreshCw className={`mr-1 h-3.5 w-3.5 ${query.isFetching ? "animate-spin" : ""}`} /> Atualizar
            </Button>
            <Button variant="outline" size="sm" onClick={exportCsv} disabled={!flat.length}>
              <Download className="mr-1 h-3.5 w-3.5" /> CSV
            </Button>
            <Button variant="outline" size="sm" onClick={exportJson} disabled={!flat.length}>
              <FileJson className="mr-1 h-3.5 w-3.5" /> JSON
            </Button>
          </div>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-xs text-muted-foreground">
          {summary.actors} administrador(es) · {summary.correlations} correlation id(s) ·
          {" "}
          {summary.lastAt ? `última ação em ${new Date(summary.lastAt).toLocaleString("pt-BR")}` : "sem ações"}
        </p>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="relative">
            <Search className="absolute left-2 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
            <Input
              aria-label="Buscar na trilha"
              placeholder="Buscar por correlation id, autor, canal…"
              className="pl-7"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
          </div>
          <Select
            value={action}
            onValueChange={(v) => {
              setAction(v);
              setPage(1);
            }}
          >
            <SelectTrigger aria-label="Filtrar por ação">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__all__">Todas as ações</SelectItem>
              {RETENTION_AUDIT_ACTIONS.map((a) => (
                <SelectItem key={a} value={a}>
                  {auditActionLabel(a)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {query.data?.error && (
          <p className="text-xs text-destructive">Falha ao carregar: {query.data.error}</p>
        )}

        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <SortableHead label="Quando" columnKey="quando" sort={sort} onSort={onSort} />
                <SortableHead label="Ação" columnKey="acao" sort={sort} onSort={onSort} />
                <SortableHead label="Autor" columnKey="autor" sort={sort} onSort={onSort} />
                <SortableHead
                  label="Correlation ID"
                  columnKey="correlation_id"
                  sort={sort}
                  onSort={onSort}
                />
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
                  <TableCell className="max-w-[160px] truncate font-mono text-[11px]">
                    {r.alvos || "—"}
                  </TableCell>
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
