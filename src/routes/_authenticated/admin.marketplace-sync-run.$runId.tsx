import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowLeft, RefreshCw, AlertTriangle, CheckCircle2, Clock, Loader2, Download, FileText, Radio } from "lucide-react";
import { useState } from "react";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useRequireRole, AccessDeniedCard } from "@/lib/require-role";
import { getMarketplaceSyncRunDetail } from "@/lib/marketplace-status.functions";


export const Route = createFileRoute("/_authenticated/admin/marketplace-sync-run/$runId")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Detalhe de execução de auto-sync — Admin" },
      { name: "description", content: "Detalhes, tentativas e erros de uma execução do auto-sync." },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: Page,
});

function statusBadge(s: string) {
  if (s === "success") return <Badge className="bg-emerald-500/15 text-emerald-600"><CheckCircle2 className="mr-1 h-3 w-3" />{s}</Badge>;
  if (s === "failed") return <Badge className="bg-red-500/15 text-red-600"><AlertTriangle className="mr-1 h-3 w-3" />{s}</Badge>;
  if (s === "pending") return <Badge className="bg-amber-500/15 text-amber-600"><Clock className="mr-1 h-3 w-3" />{s}</Badge>;
  if (s === "running") return <Badge className="bg-blue-500/15 text-blue-600"><Loader2 className="mr-1 h-3 w-3 animate-spin" />{s}</Badge>;
  return <Badge variant="outline">{s}</Badge>;
}

function Page() {
  const role = useRequireRole("admin", { mode: "deny" });
  const { runId } = Route.useParams();
  const getDetail = useServerFn(getMarketplaceSyncRunDetail);
  const { data, refetch, isFetching } = useQuery({
    queryKey: ["admin", "marketplace-sync-run", runId],
    queryFn: () => getDetail({ data: { runId } }),
    enabled: role.allowed,
    refetchInterval: 15_000,
  });

  if (!role.allowed) return <AccessDeniedCard />;
  if (!data) return <div className="p-6 text-sm text-muted-foreground">Carregando…</div>;

  const { root, attempts, stats, errors, connection } = data as any;

  return (
    <div className="space-y-4 p-4 md:p-6">
      <div className="flex items-center justify-between">
        <Button asChild variant="ghost" size="sm">
          <Link to="/admin/marketplace-status">
            <ArrowLeft className="mr-2 h-4 w-4" /> Voltar
          </Link>
        </Button>
        <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching}>
          <RefreshCw className={"mr-2 h-4 w-4 " + (isFetching ? "animate-spin" : "")} /> Atualizar
        </Button>
      </div>

      <PageHeader
        title={`Execução ${root.platform} — ${connection?.account_label ?? ""}`}
        description={`Iniciada em ${new Date(root.started_at ?? root.created_at ?? Date.now()).toLocaleString("pt-BR")}`}
      />

      <div className="grid gap-3 md:grid-cols-4">
        <StatCard label="Tentativas" value={stats.total_attempts} />
        <StatCard label="Sucessos" value={stats.succeeded} />
        <StatCard label="Falhas" value={stats.failed} />
        <StatCard label="Pending" value={stats.pending} />
        <StatCard label="Pedidos novos" value={stats.orders_new} />
        <StatCard label="Pedidos atualizados" value={stats.orders_updated} />
        <StatCard label="Duração total" value={`${(stats.total_duration_ms / 1000).toFixed(1)}s`} />
        <StatCard label="Conexão" value={connection?.status ?? "—"} />
      </div>

      <Card>
        <CardHeader><CardTitle className="text-base">Tentativas ({attempts.length})</CardTitle></CardHeader>
        <CardContent>
          <div className="rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>#</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Kind</TableHead>
                  <TableHead>Início</TableHead>
                  <TableHead>Fim</TableHead>
                  <TableHead>Duração</TableHead>
                  <TableHead>Novos/Atual.</TableHead>
                  <TableHead>Próx. retry</TableHead>
                  <TableHead>Erro</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {attempts.map((a: any) => (
                  <TableRow key={a.id}>
                    <TableCell className="font-medium">{a.attempt}/{a.max_attempts}</TableCell>
                    <TableCell>{statusBadge(a.status)}</TableCell>
                    <TableCell className="text-xs">{a.kind}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">{a.started_at ? new Date(a.started_at).toLocaleString("pt-BR") : "—"}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">{a.finished_at ? new Date(a.finished_at).toLocaleString("pt-BR") : "—"}</TableCell>
                    <TableCell className="text-xs">{a.duration_ms ? `${a.duration_ms}ms` : "—"}</TableCell>
                    <TableCell className="text-xs">{a.orders_new ?? 0}/{a.orders_updated ?? 0}</TableCell>
                    <TableCell className="text-xs">{a.next_retry_at ? new Date(a.next_retry_at).toLocaleString("pt-BR") : "—"}</TableCell>
                    <TableCell className="max-w-[240px] truncate text-xs text-red-600">{a.error_message ?? ""}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      {errors.length > 0 && (
        <Card>
          <CardHeader><CardTitle className="text-base">Últimos erros</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {errors.map((e: any, i: number) => (
              <div key={i} className="rounded-md border border-red-500/20 bg-red-500/5 p-3 text-xs">
                <div className="mb-1 font-medium">Tentativa #{e.attempt} · {e.status}</div>
                <div className="text-red-600">{e.error_message}</div>
                <div className="mt-1 text-muted-foreground">
                  {e.started_at ? new Date(e.started_at).toLocaleString("pt-BR") : ""} →{" "}
                  {e.finished_at ? new Date(e.finished_at).toLocaleString("pt-BR") : ""}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function StatCard({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <Card>
      <CardContent className="p-4">
        <div className="text-xs text-muted-foreground">{label}</div>
        <div className="text-lg font-semibold">{value}</div>
      </CardContent>
    </Card>
  );
}
