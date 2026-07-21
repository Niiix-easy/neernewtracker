import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { listAlertEvaluationsPaged, exportAlertEvaluations } from "@/lib/notification-prefs.functions";
import { listSalesAlertRules } from "@/lib/marketplace-analytics.functions";
import { ChevronLeft, ChevronRight, History, Download } from "lucide-react";
import { toCsv, downloadCsv } from "@/lib/csv";
import { toast } from "sonner";

export const Route = createFileRoute("/_authenticated/alertas-vendas/historico")({
  head: () => ({ meta: [{ title: "Histórico de alertas — NerTracker" }] }),
  component: HistPage,
});

const fmt = (v: number) =>
  new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(v);

function HistPage() {
  const listFn = useServerFn(listAlertEvaluationsPaged);
  const rulesFn = useServerFn(listSalesAlertRules);
  const exportFn = useServerFn(exportAlertEvaluations);

  const [page, setPage] = useState(1);
  const [pageSize] = useState(50);
  const [days, setDays] = useState(30);
  const [platform, setPlatform] = useState<string>("all");
  const [ruleId, setRuleId] = useState<string>("all");
  const [status, setStatus] = useState<"all" | "alert" | "ok">("all");

  const rulesQ = useQuery({ queryKey: ["sales-rules"], queryFn: () => rulesFn() });
  const q = useQuery({
    queryKey: ["evals-paged", page, pageSize, days, platform, ruleId, status],
    queryFn: () =>
      listFn({
        data: {
          page, pageSize, days, status,
          platform: platform === "all" ? undefined : platform,
          ruleId: ruleId === "all" ? undefined : ruleId,
        },
      }),
  });

  const items = q.data?.items ?? [];
  const total = q.data?.total ?? 0;
  const totalPages = q.data?.totalPages ?? 1;

  const platforms = Array.from(new Set((rulesQ.data ?? []).map((r: any) => String(r.platform))));

  async function doExport(kind: "csv" | "json") {
    try {
      const rows = await exportFn({
        data: {
          days, status,
          platform: platform === "all" ? undefined : platform,
          ruleId: ruleId === "all" ? undefined : ruleId,
        },
      });
      const stamp = new Date().toISOString().slice(0, 10);
      if (kind === "json") {
        const blob = new Blob([JSON.stringify(rows, null, 2)], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url; a.download = `alertas-avaliacoes-${stamp}.json`;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } else {
        const csv = toCsv(rows as any[], [
          { key: "evaluated_at", header: "Quando", value: (r: any) => new Date(r.evaluated_at).toISOString() },
          { key: "platform", header: "Marketplace", value: (r: any) => r.platform },
          { key: "source", header: "Origem", value: (r: any) => r.source },
          { key: "rule_id", header: "Regra", value: (r: any) => r.rule_id ?? "" },
          { key: "window_days", header: "Janela (d)", value: (r: any) => r.window_days },
          { key: "threshold_pct", header: "Limite (%)", value: (r: any) => r.threshold_pct },
          { key: "previous_gross", header: "Anterior", value: (r: any) => r.previous_gross },
          { key: "current_gross", header: "Atual", value: (r: any) => r.current_gross },
          { key: "drop_pct", header: "Queda (%)", value: (r: any) => r.drop_pct },
          { key: "alert", header: "Acionado", value: (r: any) => (r.alert ? "sim" : "não") },
          { key: "notified", header: "Notificado", value: (r: any) => (r.notified ? "sim" : "não") },
          { key: "notification_channels", header: "Canais", value: (r: any) => (r.notification_channels ?? []).join("|") },
        ]);
        downloadCsv(`alertas-avaliacoes-${stamp}.csv`, csv);
      }
      toast.success(`Exportado (${rows.length} registro(s)).`);
    } catch (e: any) {
      toast.error(`Falha no export: ${e.message}`);
    }
  }

  return (
    <div>
      <PageHeader
        title="Histórico de alertas de vendas"
        description="Todas as avaliações executadas pelo cron e manualmente, com filtros e paginação."
      />

      <Card className="mb-4">
        <CardHeader><CardTitle className="text-sm">Filtros</CardTitle></CardHeader>
        <CardContent className="grid gap-3 md:grid-cols-4">
          <div>
            <Label>Período</Label>
            <Select value={String(days)} onValueChange={(v) => { setDays(Number(v)); setPage(1); }}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {[7, 30, 90, 180, 365].map((d) => (
                  <SelectItem key={d} value={String(d)}>{d} dias</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label>Marketplace</Label>
            <Select value={platform} onValueChange={(v) => { setPlatform(v); setPage(1); }}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos</SelectItem>
                {platforms.map((p) => (
                  <SelectItem key={p} value={p} className="capitalize">{p}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label>Regra</Label>
            <Select value={ruleId} onValueChange={(v) => { setRuleId(v); setPage(1); }}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todas</SelectItem>
                {(rulesQ.data ?? []).map((r: any) => (
                  <SelectItem key={r.id} value={r.id} className="capitalize">
                    {r.platform} · {r.threshold_pct}% · {r.window_days}d
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label>Status</Label>
            <Select value={status} onValueChange={(v: any) => { setStatus(v); setPage(1); }}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos</SelectItem>
                <SelectItem value="alert">Acionado</SelectItem>
                <SelectItem value="ok">Sem alerta</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <CardTitle className="flex items-center gap-2 text-base">
              <History className="h-4 w-4" /> {total} registro(s)
            </CardTitle>
            <div className="flex items-center gap-2 text-sm">
              <Button size="sm" variant="outline" onClick={() => doExport("csv")}>
                <Download className="mr-1 h-3 w-3" /> CSV
              </Button>
              <Button size="sm" variant="outline" onClick={() => doExport("json")}>
                <Download className="mr-1 h-3 w-3" /> JSON
              </Button>
              <Button size="icon" variant="outline" disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}>
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <span>Página {page} / {totalPages}</span>
              <Button size="icon" variant="outline" disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}>
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {items.length === 0 ? (
            <p className="p-8 text-center text-sm text-muted-foreground">
              Nenhuma avaliação com esses filtros.
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Quando</TableHead>
                  <TableHead>Marketplace</TableHead>
                  <TableHead>Origem</TableHead>
                  <TableHead className="text-right">Janela</TableHead>
                  <TableHead className="text-right">Anterior</TableHead>
                  <TableHead className="text-right">Atual</TableHead>
                  <TableHead className="text-right">Queda</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Canais</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((e: any) => (
                  <TableRow key={e.id}>
                    <TableCell className="text-xs">
                      {new Date(e.evaluated_at).toLocaleString("pt-BR")}
                    </TableCell>
                    <TableCell className="capitalize">{e.platform}</TableCell>
                    <TableCell><Badge variant="outline">{e.source}</Badge></TableCell>
                    <TableCell className="text-right">{e.window_days}d</TableCell>
                    <TableCell className="text-right">{fmt(Number(e.previous_gross))}</TableCell>
                    <TableCell className="text-right">{fmt(Number(e.current_gross))}</TableCell>
                    <TableCell className="text-right font-semibold">
                      {Number(e.drop_pct).toFixed(1)}%
                    </TableCell>
                    <TableCell>
                      {e.alert ? (
                        <Badge className="bg-destructive/15 text-destructive">Acionado</Badge>
                      ) : (
                        <Badge variant="secondary">OK</Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-xs">
                      {(e.notification_channels ?? []).length === 0
                        ? "—"
                        : (e.notification_channels ?? []).map((c: string) => (
                            <Badge key={c} variant="outline" className="mr-1">{c}</Badge>
                          ))}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
