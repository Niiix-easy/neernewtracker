import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { RefreshCw, Download, FileJson, PlugZap } from "lucide-react";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { listConnectionTests } from "@/lib/marketplace-connection-tests.functions";
import { formatDuration, summarizeTestHistory, type ConnectionTestRow } from "@/lib/marketplace-connection-tests";
import {
  TEST_HISTORY_COLUMNS,
  buildTestHistoryJson,
  filterTestHistory,
  testHistoryFilename,
  type TestHistoryFilters,
} from "@/lib/amazon-test-history";
import { toCsv, downloadCsv } from "@/lib/csv";
import { AmazonHistoryCharts } from "@/components/marketplaces/AmazonHistoryCharts";
import { FilterPresetsBar } from "@/components/admin/FilterPresetsBar";
import type { PresetFilters } from "@/lib/filter-presets";
import { AmazonHistoryExportJob } from "@/components/marketplaces/AmazonHistoryExportJob";


export const Route = createFileRoute("/_authenticated/marketplaces/connection-tests")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Histórico de testes de conexão — Marketplaces" },
      { name: "description", content: "Filtre e exporte o histórico do Testar conexão da Amazon por conta e período." },
      { property: "og:title", content: "Histórico de testes de conexão da Amazon" },
      { property: "og:description", content: "Etapas, duração e resultado de cada teste de conexão, com exportação CSV/JSON." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Page,
});

function Page() {
  const listFn = useServerFn(listConnectionTests);
  const [account, setAccount] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [result, setResult] = useState<"any" | "ok" | "failed">("any");
  const [search, setSearch] = useState("");

  const { data, refetch, isFetching } = useQuery({
    queryKey: ["marketplaces", "connection-tests", account, from, to, result],
    queryFn: () =>
      listFn({
        data: {
          account: account || undefined,
          from: from || undefined,
          to: to || undefined,
          result,
          limit: 500,
        },
      }),
  });

  const filters: TestHistoryFilters = { account, from, to, result, search };
  const rows: ConnectionTestRow[] = useMemo(
    () => filterTestHistory((data?.rows ?? []) as ConnectionTestRow[], filters),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data?.rows, account, from, to, result, search],
  );
  const stats = summarizeTestHistory(rows);

  const exportJson = () => {
    const blob = new Blob([JSON.stringify(buildTestHistoryJson(rows, filters), null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = testHistoryFilename("json", filters);
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Histórico de testes de conexão"
        description="Cada execução do “Testar conexão” da Amazon com etapas, duração e erro traduzido — sem credenciais."
      />

      <FilterPresetsBar
        scope="connection-tests"
        path="/marketplaces/connection-tests"
        currentFilters={{
          from: from || undefined,
          to: to || undefined,
          connectionId: account || undefined,
          result: result === "any" ? undefined : result,
        }}
        onApply={(f: PresetFilters) => {
          setFrom(f.from ?? "");
          setTo(f.to ?? "");
          setAccount(f.connectionId ?? "");
          setResult((f.result as "any" | "ok" | "failed") ?? "any");
        }}
      />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Metric label="Testes" value={String(stats.total)} />
        <Metric label="Sucesso" value={String(stats.ok)} />
        <Metric label="Falhas" value={String(stats.failed)} />
        <Metric label="Duração média" value={formatDuration(stats.avgDurationMs)} />
      </div>

      <AmazonHistoryCharts rows={rows} />

      <AmazonHistoryExportJob filters={filters} />


      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-base">
            <span className="flex items-center gap-2">
              <PlugZap className="h-4 w-4" /> Execuções
            </span>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching}>
                <RefreshCw className={`mr-1 h-3.5 w-3.5 ${isFetching ? "animate-spin" : ""}`} /> Atualizar
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={!rows.length}
                onClick={() =>
                  downloadCsv(testHistoryFilename("csv", filters), toCsv(rows, TEST_HISTORY_COLUMNS as never))
                }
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
              <Label htmlFor="ct-account" className="text-xs">Conta</Label>
              <Input
                id="ct-account"
                placeholder="Rótulo da conta"
                value={account}
                onChange={(e) => setAccount(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="ct-from" className="text-xs">De</Label>
              <Input id="ct-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="ct-to" className="text-xs">Até</Label>
              <Input id="ct-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Resultado</Label>
              <Select value={result} onValueChange={(v) => setResult(v as "any" | "ok" | "failed")}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="any">Todos</SelectItem>
                  <SelectItem value="ok">Sucesso</SelectItem>
                  <SelectItem value="failed">Falha</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="ct-search" className="text-xs">Busca</Label>
              <Input
                id="ct-search"
                placeholder="Resumo ou conexão"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Data</TableHead>
                  <TableHead>Conta</TableHead>
                  <TableHead>Resultado</TableHead>
                  <TableHead className="text-right">Duração</TableHead>
                  <TableHead>Etapas</TableHead>
                  <TableHead>Resumo</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="whitespace-nowrap text-xs">
                      {new Date(r.created_at).toLocaleString("pt-BR")}
                    </TableCell>
                    <TableCell className="text-xs">{r.account_label ?? "—"}</TableCell>
                    <TableCell>
                      <Badge variant={r.ok ? "default" : "destructive"}>{r.ok ? "Sucesso" : "Falha"}</Badge>
                    </TableCell>
                    <TableCell className="text-right text-xs">{formatDuration(r.duration_ms)}</TableCell>
                    <TableCell className="text-xs">
                      {(r.checks ?? []).map((c) => `${c.id}=${c.status}`).join(" · ") || "—"}
                    </TableCell>
                    <TableCell className="max-w-[280px] truncate text-xs text-muted-foreground">
                      {r.summary}
                    </TableCell>
                  </TableRow>
                ))}
                {!rows.length && (
                  <TableRow>
                    <TableCell colSpan={6} className="py-8 text-center text-sm text-muted-foreground">
                      Nenhum teste encontrado para os filtros atuais.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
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
