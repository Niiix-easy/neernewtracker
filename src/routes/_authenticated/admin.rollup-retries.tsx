/**
 * MÓDULO INDEPENDENTE — Admin: retentativas automáticas com backoff.
 * Executa ciclos de retentativa para o rollup e para jobs de exportação
 * assíncrona, respeitando limite de tentativas e de recorrência.
 */
import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Loader2, RefreshCw, Play } from "lucide-react";
import { toast } from "sonner";
import { useRequireRole } from "@/lib/require-role";
import { formatBackoff, retryReasonLabel, type RetryDecision } from "@/lib/rollup-retry";
import { listRetryAttempts, runRetryCycle, type RetryAttemptRow } from "@/lib/rollup-retry.functions";

export const Route = createFileRoute("/_authenticated/admin/rollup-retries")({
  head: () => ({
    meta: [
      { title: "Retentativas com backoff — Admin NerTracker" },
      {
        name: "description",
        content: "Tentativas automáticas de reenfileiramento do rollup e dos jobs de exportação assíncrona.",
      },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: RollupRetriesPage,
});

function RollupRetriesPage() {
  const { allowed, loading } = useRequireRole("admin");
  const fetchAttempts = useServerFn(listRetryAttempts);
  const runCycle = useServerFn(runRetryCycle);

  const [rows, setRows] = useState<RetryAttemptRow[]>([]);
  const [kind, setKind] = useState<"all" | "rollup_requeue" | "campaign_export_job">("all");
  const [jobRef, setJobRef] = useState("");
  const [days, setDays] = useState(7);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    try {
      const res = await fetchAttempts({ data: { jobKind: kind, limit: 150 } });
      if (res.error) toast.error(res.error);
      setRows(res.rows);
    } finally {
      setBusy(false);
    }
  }, [fetchAttempts, kind]);

  useEffect(() => {
    if (allowed) void load();
  }, [allowed, load]);

  if (loading || !allowed) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  const trigger = async (jobKind: "rollup_requeue" | "campaign_export_job") => {
    setBusy(true);
    try {
      const res = (await runCycle({
        data: {
          jobKind,
          jobRef: jobKind === "campaign_export_job" ? jobRef || undefined : undefined,
          days,
        },
      })) as RetryDecision & { executed: boolean; outcome: string | null; error: string | null };
      if (!res.executed) {
        toast.warning(retryReasonLabel(res.reason));
      } else if (res.error) {
        toast.error(`Tentativa ${res.attemptNo} falhou: ${res.error} — próxima em ${formatBackoff(res.backoffMs)}`);
      } else {
        toast.success(`Tentativa ${res.attemptNo}: ${res.outcome}`);
      }
      void load();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6 p-4 md:p-8">
      <PageHeader
        title="Retentativas com backoff"
        description="Tentativas automáticas para reenfileiramento do rollup e jobs de exportação, com limite de recorrência."
      />

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Executar ciclo</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-4">
          <div className="space-y-1">
            <Label htmlFor="days">Janela do rollup (dias)</Label>
            <Input
              id="days"
              type="number"
              min={1}
              max={180}
              value={days}
              onChange={(e) => setDays(Math.max(1, Math.min(180, Number(e.target.value) || 1)))}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="jobref">ID do job de exportação</Label>
            <Input
              id="jobref"
              placeholder="uuid do campaign_export_job"
              value={jobRef}
              onChange={(e) => setJobRef(e.target.value)}
            />
          </div>
          <div className="flex items-end">
            <Button className="w-full" onClick={() => void trigger("rollup_requeue")} disabled={busy}>
              <Play className="mr-2 h-4 w-4" /> Retentar rollup
            </Button>
          </div>
          <div className="flex items-end">
            <Button
              className="w-full"
              variant="outline"
              onClick={() => void trigger("campaign_export_job")}
              disabled={busy || !jobRef}
            >
              <Play className="mr-2 h-4 w-4" /> Retentar exportação
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex-row items-center justify-between gap-4">
          <CardTitle className="text-base">Histórico de tentativas</CardTitle>
          <div className="flex items-center gap-2">
            <select
              className="h-9 rounded-md border border-input bg-background px-2 text-sm"
              value={kind}
              onChange={(e) => setKind(e.target.value as typeof kind)}
            >
              <option value="all">Todos os jobs</option>
              <option value="rollup_requeue">Rollup</option>
              <option value="campaign_export_job">Exportação</option>
            </select>
            <Button variant="outline" size="sm" onClick={() => void load()} disabled={busy}>
              <RefreshCw className={`mr-2 h-4 w-4 ${busy ? "animate-spin" : ""}`} /> Atualizar
            </Button>
          </div>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Quando</TableHead>
                <TableHead>Job</TableHead>
                <TableHead>#</TableHead>
                <TableHead>Situação</TableHead>
                <TableHead>Resultado</TableHead>
                <TableHead>Espera</TableHead>
                <TableHead>Próxima</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="whitespace-nowrap text-xs">
                    {new Date(r.created_at).toLocaleString("pt-BR")}
                  </TableCell>
                  <TableCell className="text-xs">
                    {r.job_kind === "rollup_requeue" ? "Rollup" : "Exportação"}
                    {r.job_ref ? <span className="block text-muted-foreground">{r.job_ref.slice(0, 8)}…</span> : null}
                  </TableCell>
                  <TableCell className="text-xs">{r.attempt_no}</TableCell>
                  <TableCell>
                    <Badge
                      variant={
                        r.status === "succeeded" ? "secondary" : r.status === "failed" ? "destructive" : "outline"
                      }
                    >
                      {r.status}
                    </Badge>
                  </TableCell>
                  <TableCell className="max-w-[260px] truncate text-xs" title={r.error ?? r.outcome ?? ""}>
                    {r.error ?? r.outcome ?? "—"}
                  </TableCell>
                  <TableCell className="text-xs">{formatBackoff(r.backoff_ms)}</TableCell>
                  <TableCell className="text-xs">
                    {r.next_attempt_at ? new Date(r.next_attempt_at).toLocaleString("pt-BR") : "—"}
                  </TableCell>
                </TableRow>
              ))}
              {rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={7} className="py-8 text-center text-sm text-muted-foreground">
                    Nenhuma tentativa registrada.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
