/**
 * MÓDULO INDEPENDENTE — Admin: histórico de ack e resolução de alertas de SLA.
 * Filtros por estado, gravidade, perfil, período e busca livre, com
 * exportação CSV/JSON assíncrona do que foi corrigido.
 */
import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Loader2, RefreshCw, History } from "lucide-react";
import { toast } from "sonner";
import { AccessDeniedCard, useRequirePermission } from "@/lib/require-role";
import { rollupKindLabel } from "@/lib/sla-profiles";
import { triggerLabel, type SlaAlertRow } from "@/lib/sla-alerts";
import { listSlaAlertHistory } from "@/lib/sla-history.functions";
import {
  emptyHistoryFilters,
  filterHistory,
  handleTimeMinutes,
  handledAt,
  historyNote,
  profileOptions,
  summarizeHistory,
  type HistoryFilters,
} from "@/lib/sla-history";
import { OpsExportButtons } from "@/components/admin/OpsExportButtons";

export const Route = createFileRoute("/_authenticated/admin/sla-history")({
  head: () => ({
    meta: [
      { title: "Histórico de correções de SLA — Admin NerTracker" },
      {
        name: "description",
        content: "Histórico de reconhecimento e resolução de alertas de SLA, com filtros e exportação do que foi corrigido.",
      },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: SlaHistoryPage,
});

function SlaHistoryPage() {
  const { allowed, loading, can } = useRequirePermission("admin.view");
  const fetchHistory = useServerFn(listSlaAlertHistory);

  const [rows, setRows] = useState<SlaAlertRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [filters, setFilters] = useState<HistoryFilters>(emptyHistoryFilters);

  const load = useCallback(async () => {
    setBusy(true);
    try {
      const res = await fetchHistory({ data: { limit: 500 } });
      if (res.error) toast.error(res.error);
      setRows(res.rows);
    } finally {
      setBusy(false);
    }
  }, [fetchHistory]);

  useEffect(() => {
    if (allowed) void load();
  }, [allowed, load]);

  const filtered = useMemo(() => filterHistory(rows, filters), [rows, filters]);
  const summary = useMemo(() => summarizeHistory(filtered), [filtered]);
  const profiles = useMemo(() => profileOptions(rows), [rows]);

  const columns = useMemo(
    () => [
      { key: "created_at", label: "Alerta aberto em", value: (r: SlaAlertRow) => r.created_at },
      { key: "handled_at", label: "Tratado em", value: (r: SlaAlertRow) => handledAt(r) },
      { key: "state", label: "Estado", value: (r: SlaAlertRow) => (r.resolved ? "resolvido" : "reconhecido") },
      { key: "profile_name", label: "Perfil", value: (r: SlaAlertRow) => r.profile_name },
      { key: "rollup_kind", label: "Tipo", value: (r: SlaAlertRow) => rollupKindLabel(r.rollup_kind) },
      { key: "severity", label: "Gravidade", value: (r: SlaAlertRow) => r.severity },
      { key: "trigger", label: "Disparo", value: (r: SlaAlertRow) => triggerLabel(r.trigger) },
      { key: "condition", label: "Condição", value: (r: SlaAlertRow) => r.condition },
      { key: "note", label: "Observação", value: (r: SlaAlertRow) => historyNote(r) },
      { key: "handle_minutes", label: "Tempo até correção (min)", value: (r: SlaAlertRow) => handleTimeMinutes(r) },
      { key: "acknowledged_by", label: "Reconhecido por", value: (r: SlaAlertRow) => r.acknowledged_by ?? "" },
      { key: "resolved_by", label: "Resolvido por", value: (r: SlaAlertRow) => r.resolved_by ?? "" },
    ],
    [],
  );

  if (loading) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }
  if (!allowed) return <AccessDeniedCard description="O histórico de correções de SLA é restrito a visualizadores, operadores e administradores." />;

  return (
    <div className="space-y-6 p-4 md:p-6">
      <PageHeader
        title="Histórico de correções de SLA"
        description="O que foi reconhecido e resolvido, por quem, quando e com qual observação."
      />

      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" onClick={() => void load()} disabled={busy}>
          {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
          Atualizar
        </Button>
        <Button asChild variant="ghost" size="sm">
          <Link to="/admin/sla-alerts">Ver alertas em aberto</Link>
        </Button>
        {can("export.run") ? (
          <OpsExportButtons rows={filtered} name="sla-historico-correcoes" columns={columns} />
        ) : (
          <span className="text-xs text-muted-foreground">
            Exportação disponível para operadores e administradores.
          </span>
        )}
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <History className="h-4 w-4" /> Resumo do período filtrado
          </CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <Metric label="Tratados" value={String(summary.total)} />
          <Metric label="Resolvidos" value={String(summary.resolved)} />
          <Metric label="Só reconhecidos" value={String(summary.acknowledgedOnly)} />
          <Metric label="Tempo médio (min)" value={summary.avgHandleMinutes === null ? "—" : String(summary.avgHandleMinutes)} />
          <Metric label="Pior tempo (min)" value={summary.worstHandleMinutes === null ? "—" : String(summary.worstHandleMinutes)} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Filtros</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-3 lg:grid-cols-5">
          <div className="space-y-1">
            <Label>Estado</Label>
            <Select
              value={filters.state}
              onValueChange={(v) => setFilters((f) => ({ ...f, state: v as HistoryFilters["state"] }))}
            >
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos</SelectItem>
                <SelectItem value="acknowledged">Reconhecidos</SelectItem>
                <SelectItem value="resolved">Resolvidos</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label>Gravidade</Label>
            <Select
              value={filters.severity}
              onValueChange={(v) => setFilters((f) => ({ ...f, severity: v as HistoryFilters["severity"] }))}
            >
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todas</SelectItem>
                <SelectItem value="warning">warning</SelectItem>
                <SelectItem value="critical">critical</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label>Perfil</Label>
            <Select
              value={filters.profile || "__all"}
              onValueChange={(v) => setFilters((f) => ({ ...f, profile: v === "__all" ? "" : v }))}
            >
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="__all">Todos</SelectItem>
                {profiles.map((p) => (
                  <SelectItem key={p} value={p}>{p}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="from">De</Label>
            <Input id="from" type="date" value={filters.from} onChange={(e) => setFilters((f) => ({ ...f, from: e.target.value }))} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="to">Até</Label>
            <Input id="to" type="date" value={filters.to} onChange={(e) => setFilters((f) => ({ ...f, to: e.target.value }))} />
          </div>
          <div className="space-y-1 md:col-span-3 lg:col-span-5">
            <Label htmlFor="search">Busca (perfil, condição ou observação)</Label>
            <Input
              id="search"
              value={filters.search}
              placeholder="ex.: atraso médio, rollup diário, correção manual…"
              onChange={(e) => setFilters((f) => ({ ...f, search: e.target.value }))}
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{filtered.length} registro(s)</CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Tratado em</TableHead>
                <TableHead>Estado</TableHead>
                <TableHead>Perfil</TableHead>
                <TableHead>Gravidade</TableHead>
                <TableHead>Condição</TableHead>
                <TableHead>Observação</TableHead>
                <TableHead className="text-right">Tempo (min)</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.length === 0 && (
                <TableRow>
                  <TableCell colSpan={7} className="text-center text-sm text-muted-foreground">
                    Nenhuma correção registrada com os filtros atuais.
                  </TableCell>
                </TableRow>
              )}
              {filtered.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="whitespace-nowrap text-xs">
                    {handledAt(r) ? new Date(handledAt(r) as string).toLocaleString("pt-BR") : "—"}
                  </TableCell>
                  <TableCell>
                    <Badge variant={r.resolved ? "default" : "secondary"}>
                      {r.resolved ? "Resolvido" : "Reconhecido"}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-sm">
                    {r.profile_name}
                    <div className="text-xs text-muted-foreground">{rollupKindLabel(r.rollup_kind)}</div>
                  </TableCell>
                  <TableCell>
                    <Badge variant={r.severity === "critical" ? "destructive" : "outline"}>{r.severity}</Badge>
                  </TableCell>
                  <TableCell className="max-w-[280px] text-xs">{r.condition}</TableCell>
                  <TableCell className="max-w-[240px] text-xs text-muted-foreground">
                    {historyNote(r) || "—"}
                  </TableCell>
                  <TableCell className="text-right text-xs">{handleTimeMinutes(r) ?? "—"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border p-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-xl font-semibold">{value}</div>
    </div>
  );
}
