/**
 * MÓDULO INDEPENDENTE — Admin: trilha detalhada de reenfileiramentos
 * (rollup e exportação assíncrona) com backoff, job_id/attempt_id e causa da falha.
 */
import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { ChevronDown, Download, Loader2, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { useRequireRole } from "@/lib/require-role";
import { OpsExportButtons } from "@/components/admin/OpsExportButtons";
import { retryExportColumns } from "@/lib/retry-log";
import {
  filterRetryLog,
  groupRetryLog,
  jobKindLabel,
  retryLogToCsv,
  summarizeRetryLog,
  type RetryLogRow,
} from "@/lib/retry-log";
import { listRetryLog } from "@/lib/retry-log.functions";

export const Route = createFileRoute("/_authenticated/admin/retry-log")({
  head: () => ({
    meta: [
      { title: "Trilha de reenfileiramentos — Admin NerTracker" },
      {
        name: "description",
        content: "Log detalhado de cada tentativa de reenfileiramento do rollup e das exportações assíncronas.",
      },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: RetryLogPage,
});

const fmtMs = (ms: number | null) => (ms === null ? "—" : ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}ms`);

function RetryLogPage() {
  const { allowed, loading } = useRequireRole("admin");
  const fetchRows = useServerFn(listRetryLog);

  const [rows, setRows] = useState<RetryLogRow[]>([]);
  const [jobKind, setJobKind] = useState("all");
  const [status, setStatus] = useState("all");
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    try {
      const res = await fetchRows({ data: { jobKind: "all", limit: 300 } });
      if (res.error) toast.error(res.error);
      setRows(res.rows);
    } finally {
      setBusy(false);
    }
  }, [fetchRows]);

  useEffect(() => {
    if (allowed) void load();
  }, [allowed, load]);

  const filtered = useMemo(() => filterRetryLog(rows, { jobKind, status, search }), [rows, jobKind, status, search]);
  const groups = useMemo(() => groupRetryLog(filtered), [filtered]);
  const summary = useMemo(() => summarizeRetryLog(filtered, groups), [filtered, groups]);

  const exportCsv = () => {
    const blob = new Blob([retryLogToCsv(filtered)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `retentativas-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (loading || !allowed) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="space-y-6 p-4 md:p-8">
      <PageHeader
        title="Trilha de reenfileiramentos"
        description="Cada tentativa registrada com o backoff aplicado, identificadores do job e a causa da última falha."
      />

      <Card>
        <CardHeader className="flex-row flex-wrap items-end justify-between gap-4">
          <CardTitle className="text-base">Filtros</CardTitle>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={exportCsv} disabled={filtered.length === 0}>
              <Download className="mr-2 h-4 w-4" /> CSV rápido
            </Button>
            <OpsExportButtons rows={filtered} name="retentativas" columns={retryExportColumns} />
            <Button size="sm" variant="outline" onClick={() => void load()} disabled={busy}>
              <RefreshCw className={`mr-2 h-4 w-4 ${busy ? "animate-spin" : ""}`} /> Atualizar
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1">
              <Label className="text-xs">Tipo de job</Label>
              <Select value={jobKind} onValueChange={setJobKind}>
                <SelectTrigger className="h-9">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todos</SelectItem>
                  <SelectItem value="rollup_requeue">Reenfileiramento do rollup</SelectItem>
                  <SelectItem value="campaign_export_job">Exportação assíncrona</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Situação da tentativa</Label>
              <Select value={status} onValueChange={setStatus}>
                <SelectTrigger className="h-9">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todas</SelectItem>
                  <SelectItem value="succeeded">Concluídas</SelectItem>
                  <SelectItem value="failed">Com falha</SelectItem>
                  <SelectItem value="skipped">Ignoradas</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Busca</Label>
              <Input
                className="h-9"
                placeholder="job_id, attempt_id, erro…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-2 text-xs">
            <Badge variant="outline">{summary.attempts} tentativa(s)</Badge>
            <Badge variant="outline">{summary.jobs} job(s)</Badge>
            <Badge variant="secondary">{summary.succeeded} concluída(s)</Badge>
            <Badge variant={summary.failed ? "destructive" : "outline"}>{summary.failed} com falha</Badge>
            <Badge variant={summary.blocked ? "destructive" : "outline"}>{summary.blocked} bloqueado(s)</Badge>
            <Badge variant="outline">backoff médio {fmtMs(summary.avgBackoffMs)}</Badge>
          </div>
        </CardContent>
      </Card>

      <div className="space-y-3">
        {groups.map((g) => (
          <Collapsible key={g.key}>
            <Card>
              <CollapsibleTrigger className="w-full text-left">
                <CardHeader className="flex-row flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <CardTitle className="text-sm">{jobKindLabel(g.jobKind)}</CardTitle>
                    <p className="mt-1 truncate font-mono text-xs text-muted-foreground">job: {g.jobRef ?? "—"}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <Badge
                      variant={
                        g.status === "resolvido" ? "secondary" : g.status === "aguardando" ? "outline" : "destructive"
                      }
                    >
                      {g.status}
                    </Badge>
                    <Badge variant="outline">{g.attemptsCount} tentativa(s)</Badge>
                    <Badge variant="outline">backoff total {fmtMs(g.totalBackoffMs)}</Badge>
                    {g.nextAttemptAt && (
                      <Badge variant="outline">próxima {new Date(g.nextAttemptAt).toLocaleString("pt-BR")}</Badge>
                    )}
                    <ChevronDown className="h-4 w-4 text-muted-foreground" />
                  </div>
                </CardHeader>
              </CollapsibleTrigger>
              <CollapsibleContent>
                <CardContent className="space-y-3 overflow-x-auto">
                  {g.lastFailureCause && (
                    <p className="rounded-md border border-destructive/40 p-2 text-xs text-destructive">
                      Causa da última falha: {g.lastFailureCause}
                    </p>
                  )}
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Quando</TableHead>
                        <TableHead>#</TableHead>
                        <TableHead>attempt_id</TableHead>
                        <TableHead>Situação</TableHead>
                        <TableHead>Backoff</TableHead>
                        <TableHead>Duração</TableHead>
                        <TableHead>Próxima</TableHead>
                        <TableHead>Erro</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {g.attempts.map((a) => (
                        <TableRow key={a.id}>
                          <TableCell className="whitespace-nowrap text-xs">
                            {new Date(a.created_at).toLocaleString("pt-BR")}
                          </TableCell>
                          <TableCell className="text-xs">{a.attempt_no}</TableCell>
                          <TableCell className="max-w-[140px] truncate font-mono text-xs">{a.id}</TableCell>
                          <TableCell>
                            <Badge variant={a.status === "succeeded" ? "secondary" : a.status === "failed" ? "destructive" : "outline"}>
                              {a.status}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-xs">{fmtMs(Number(a.backoff_ms ?? 0))}</TableCell>
                          <TableCell className="text-xs">{fmtMs(a.duration_ms)}</TableCell>
                          <TableCell className="whitespace-nowrap text-xs">
                            {a.next_attempt_at ? new Date(a.next_attempt_at).toLocaleString("pt-BR") : "—"}
                          </TableCell>
                          <TableCell className="max-w-[240px] truncate text-xs text-destructive">
                            {a.error ?? a.last_error ?? "—"}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </CardContent>
              </CollapsibleContent>
            </Card>
          </Collapsible>
        ))}
        {groups.length === 0 && (
          <Card>
            <CardContent className="py-10 text-center text-sm text-muted-foreground">
              Nenhuma tentativa registrada com os filtros atuais.
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
