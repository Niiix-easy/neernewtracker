/**
 * MÓDULO INDEPENDENTE — Admin: auditoria das execuções manuais do "Corrigir agora".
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Loader2, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { useRequireRole } from "@/lib/require-role";
import { resultLabel, summarizeReconFixAudit, type ReconFixAuditRow } from "@/lib/recon-fix-audit";
import { listReconFixAudit } from "@/lib/recon-fix-audit.functions";
import { OpsExportButtons } from "@/components/admin/OpsExportButtons";

export const Route = createFileRoute("/_authenticated/admin/recon-fix-audit")({
  head: () => ({
    meta: [
      { title: "Auditoria do Corrigir agora — Admin NerTracker" },
      {
        name: "description",
        content: "Histórico das execuções manuais da correção de reconciliação, com usuário, parâmetros e resultado.",
      },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: ReconFixAuditPage,
});

function ReconFixAuditPage() {
  const { allowed, loading } = useRequireRole("admin");
  const fetchRows = useServerFn(listReconFixAudit);

  const [rows, setRows] = useState<ReconFixAuditRow[]>([]);
  const [result, setResult] = useState<"all" | "success" | "partial" | "error">("all");
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setBusy(true);
    try {
      const res = await fetchRows({ data: { limit: 200, result, search } });
      if (res.error) toast.error(res.error);
      setRows(res.rows);
    } finally {
      setBusy(false);
    }
  }, [fetchRows, result, search]);

  useEffect(() => {
    if (allowed) void load();
  }, [allowed, load]);

  const summary = useMemo(() => summarizeReconFixAudit(rows), [rows]);

  const columns = useMemo(
    () => [
      { key: "created_at", label: "Quando", value: (r: ReconFixAuditRow) => r.created_at },
      { key: "actor_email", label: "Usuário", value: (r: ReconFixAuditRow) => r.actor_email },
      { key: "correlation_id", label: "Correlation ID", value: (r: ReconFixAuditRow) => r.correlation_id },
      { key: "window_days", label: "Janela (dias)", value: (r: ReconFixAuditRow) => r.window_days },
      { key: "recompute_days", label: "Recálculo (dias)", value: (r: ReconFixAuditRow) => r.recompute_days },
      { key: "divergences_found", label: "Divergências encontradas", value: (r: ReconFixAuditRow) => r.divergences_found },
      { key: "divergences_remaining", label: "Divergências restantes", value: (r: ReconFixAuditRow) => r.divergences_remaining },
      { key: "result", label: "Resultado", value: (r: ReconFixAuditRow) => resultLabel(r.result) },
      { key: "duration_ms", label: "Duração (ms)", value: (r: ReconFixAuditRow) => r.duration_ms },
      {
        key: "steps",
        label: "Etapas",
        value: (r: ReconFixAuditRow) => (r.steps ?? []).map((s) => `${s.label}:${s.state}`).join(" | "),
      },
      { key: "error", label: "Erro", value: (r: ReconFixAuditRow) => r.error },
    ],
    [],
  );

  if (loading) return <div className="p-8 text-sm text-muted-foreground">Carregando…</div>;
  if (!allowed) return null;

  return (
    <div className="space-y-6 p-4 md:p-8">
      <PageHeader
        title="Auditoria do “Corrigir agora”"
        description="Cada execução manual da correção de reconciliação, com usuário, parâmetros e resultado final."
      />

      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="fx-search">Correlation ID</Label>
          <Input id="fx-search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar…" />
        </div>
        <div className="space-y-1.5">
          <Label>Resultado</Label>
          <Select value={result} onValueChange={(v) => setResult(v as typeof result)}>
            <SelectTrigger className="w-44">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Todos</SelectItem>
              <SelectItem value="success">Sucesso</SelectItem>
              <SelectItem value="partial">Parcial</SelectItem>
              <SelectItem value="error">Erro</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <Button variant="outline" size="sm" onClick={() => void load()} disabled={busy}>
          {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
          Aplicar
        </Button>
        <Button variant="ghost" size="sm" asChild>
          <Link to="/admin/recon-daily">Ir para a reconciliação</Link>
        </Button>
      </div>

      <div className="grid gap-3 sm:grid-cols-4">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Execuções</p>
            <p className="text-2xl font-semibold tabular-nums">{summary.total}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Com sucesso</p>
            <p className="text-2xl font-semibold tabular-nums">{summary.success}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Parciais / erros</p>
            <p className="text-2xl font-semibold tabular-nums">
              {summary.partial} / {summary.errors}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Duração média</p>
            <p className="text-2xl font-semibold tabular-nums">
              {summary.avgDurationMs != null ? `${Math.round(summary.avgDurationMs / 100) / 10}s` : "—"}
            </p>
          </CardContent>
        </Card>
      </div>

      <OpsExportButtons rows={rows} name="auditoria-corrigir-agora" columns={columns} />

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Execuções registradas</CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Quando</TableHead>
                <TableHead>Usuário</TableHead>
                <TableHead>Correlation ID</TableHead>
                <TableHead className="text-right">Janela</TableHead>
                <TableHead className="text-right">Divergências</TableHead>
                <TableHead>Resultado</TableHead>
                <TableHead className="text-right">Detalhes</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={7} className="text-center text-sm text-muted-foreground">
                    Nenhuma execução manual registrada.
                  </TableCell>
                </TableRow>
              )}
              {rows.map((r) => (
                <>
                  <TableRow key={r.id}>
                    <TableCell className="whitespace-nowrap text-sm">
                      {new Date(r.created_at).toLocaleString("pt-BR")}
                    </TableCell>
                    <TableCell className="text-sm">{r.actor_email ?? r.actor_user_id.slice(0, 8)}</TableCell>
                    <TableCell className="font-mono text-xs">{r.correlation_id}</TableCell>
                    <TableCell className="text-right tabular-nums">{r.window_days} d</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {r.divergences_found} → {r.divergences_remaining ?? "—"}
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={
                          r.result === "success" ? "default" : r.result === "partial" ? "secondary" : "destructive"
                        }
                      >
                        {resultLabel(r.result)}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right">
                      <Button variant="ghost" size="sm" onClick={() => setOpenId(openId === r.id ? null : r.id)}>
                        {openId === r.id ? "Ocultar" : "Ver etapas"}
                      </Button>
                    </TableCell>
                  </TableRow>
                  {openId === r.id && (
                    <TableRow key={`${r.id}-detail`}>
                      <TableCell colSpan={7} className="bg-muted/40">
                        <ul className="space-y-1 text-sm">
                          {(r.steps ?? []).map((s, i) => (
                            <li key={i} className="flex flex-wrap items-center gap-2">
                              <Badge variant="outline">{s.state}</Badge>
                              <span>{s.label}</span>
                              {s.durationMs != null && (
                                <span className="text-xs text-muted-foreground">{s.durationMs} ms</span>
                              )}
                              {s.detail && <span className="text-xs text-muted-foreground">— {s.detail}</span>}
                            </li>
                          ))}
                        </ul>
                        {r.error && <p className="mt-2 text-sm text-destructive">Erro: {r.error}</p>}
                      </TableCell>
                    </TableRow>
                  )}
                </>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
