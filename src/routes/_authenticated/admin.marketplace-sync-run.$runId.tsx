import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowLeft, RefreshCw, AlertTriangle, CheckCircle2, Clock, Loader2, Download, FileText, FileJson, Radio } from "lucide-react";
import { useEffect, useRef, useState } from "react";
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
  const [live, setLive] = useState(true);
  const [sseStatus, setSseStatus] = useState<"connecting" | "open" | "polling">("connecting");
  const { data, refetch, isFetching, dataUpdatedAt } = useQuery({
    queryKey: ["admin", "marketplace-sync-run", runId],
    queryFn: () => getDetail({ data: { runId } }),
    enabled: role.allowed,
    refetchInterval: live && sseStatus !== "open" ? 5_000 : false,
  });

  const esRef = useRef<EventSource | null>(null);
  useEffect(() => {
    if (!role.allowed || !live || typeof window === "undefined") return;
    try {
      const es = new EventSource("/api/public/marketplace-status-stream");
      esRef.current = es;
      setSseStatus("connecting");
      es.addEventListener("hello", () => setSseStatus("open"));
      es.addEventListener("tick", () => refetch());
      es.onerror = () => {
        setSseStatus("polling");
        try { es.close(); } catch { /* noop */ }
      };
      return () => {
        try { es.close(); } catch { /* noop */ }
        esRef.current = null;
      };
    } catch {
      setSseStatus("polling");
    }
  }, [role.allowed, live, refetch]);

  if (!role.allowed) return <AccessDeniedCard />;
  if (!data) return <div className="p-6 text-sm text-muted-foreground">Carregando…</div>;


  const { root, attempts, stats, errors, connection } = data as any;

  const exportCsv = () => {
    const header = [
      "attempt",
      "max_attempts",
      "status",
      "kind",
      "started_at",
      "finished_at",
      "duration_ms",
      "orders_new",
      "orders_updated",
      "next_retry_at",
      "error_message",
    ];
    const rows = attempts.map((a: any) =>
      header.map((h) => {
        const v = a[h];
        if (v == null) return "";
        const s = String(v).replace(/"/g, '""');
        return /[,"\n]/.test(s) ? `"${s}"` : s;
      }).join(","),
    );
    const csv = [header.join(","), ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `marketplace-sync-run-${runId}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const exportPdf = () => {
    const doc = new jsPDF();
    doc.setFontSize(14);
    doc.text(`Auto-sync ${root.platform} — ${connection?.account_label ?? ""}`, 14, 16);
    doc.setFontSize(9);
    doc.text(`Run ${runId}`, 14, 22);
    doc.text(
      `Início: ${root.started_at ? new Date(root.started_at).toLocaleString("pt-BR") : "—"}`,
      14,
      28,
    );
    doc.text(
      `Fim: ${root.finished_at ? new Date(root.finished_at).toLocaleString("pt-BR") : "—"}`,
      14,
      33,
    );
    doc.text(
      `Tentativas: ${stats.total_attempts} • Sucessos: ${stats.succeeded} • Falhas: ${stats.failed} • Pending: ${stats.pending}`,
      14,
      39,
    );
    doc.text(
      `Pedidos novos: ${stats.orders_new} • Atualizados: ${stats.orders_updated} • Duração total: ${(stats.total_duration_ms / 1000).toFixed(1)}s`,
      14,
      44,
    );
    autoTable(doc, {
      startY: 50,
      head: [["#", "Status", "Kind", "Início", "Fim", "Dur.", "N/U", "Erro"]],
      body: attempts.map((a: any) => [
        `${a.attempt}/${a.max_attempts}`,
        a.status,
        a.kind,
        a.started_at ? new Date(a.started_at).toLocaleString("pt-BR") : "—",
        a.finished_at ? new Date(a.finished_at).toLocaleString("pt-BR") : "—",
        a.duration_ms ? `${a.duration_ms}ms` : "—",
        `${a.orders_new ?? 0}/${a.orders_updated ?? 0}`,
        (a.error_message ?? "").slice(0, 60),
      ]),
      styles: { fontSize: 7 },
    });
    if (errors.length > 0) {
      const y = (doc as any).lastAutoTable.finalY + 8;
      doc.setFontSize(11);
      doc.text("Últimos erros", 14, y);
      autoTable(doc, {
        startY: y + 3,
        head: [["#", "Status", "Início", "Mensagem"]],
        body: errors.map((e: any) => [
          e.attempt,
          e.status,
          e.started_at ? new Date(e.started_at).toLocaleString("pt-BR") : "—",
          (e.error_message ?? "").slice(0, 120),
        ]),
        styles: { fontSize: 7 },
      });
    }
    doc.save(`marketplace-sync-run-${runId}.pdf`);
  };

  const exportJson = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      runId,
      root,
      connection,
      stats,
      attempts,
      errors,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `marketplace-sync-run-${runId}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4 p-4 md:p-6">
      <div className="flex items-center justify-between">
        <Button asChild variant="ghost" size="sm">
          <Link to="/admin/marketplace-status">
            <ArrowLeft className="mr-2 h-4 w-4" /> Voltar
          </Link>
        </Button>
        <div className="flex items-center gap-2">
          {live && (
            <Badge variant="outline" className="gap-1 text-emerald-600">
              <Radio className="h-3 w-3 animate-pulse" />
              {sseStatus === "open" ? "Ao vivo (SSE)" : sseStatus === "connecting" ? "Conectando…" : "Ao vivo (polling)"}
            </Badge>
          )}
          {dataUpdatedAt ? (
            <span className="text-xs text-muted-foreground">
              atualizado {new Date(dataUpdatedAt).toLocaleTimeString("pt-BR")}
            </span>
          ) : null}
          <Button variant="outline" size="sm" onClick={() => setLive((v) => !v)}>
            <Radio className={"mr-2 h-4 w-4 " + (live ? "text-emerald-600" : "")} />
            {live ? "Pausar" : "Ao vivo"}
          </Button>
          <Button variant="outline" size="sm" onClick={exportCsv}>
            <Download className="mr-2 h-4 w-4" /> CSV
          </Button>
          <Button variant="outline" size="sm" onClick={exportJson}>
            <FileJson className="mr-2 h-4 w-4" /> JSON
          </Button>
          <Button variant="outline" size="sm" onClick={exportPdf}>
            <FileText className="mr-2 h-4 w-4" /> PDF
          </Button>
          <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching}>
            <RefreshCw className={"mr-2 h-4 w-4 " + (isFetching ? "animate-spin" : "")} /> Atualizar
          </Button>
        </div>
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
