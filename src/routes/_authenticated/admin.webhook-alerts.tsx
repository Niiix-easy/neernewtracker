import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, Download } from "lucide-react";
import { PageHeader, MetricCard } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { useRequireRole } from "@/lib/require-role";
import { toCsv, downloadCsv, type CsvColumn } from "@/lib/csv";
import { fetchPersistenceAlerts, fetchCloudStatus } from "@/lib/webhook-observability.functions";

type Report = Awaited<ReturnType<typeof fetchPersistenceAlerts>>;
type Row = Report["hmac"][number] & { category: "hmac" | "persist_error" | "duplicate" };

const PROVIDERS = ["", "hotmart", "kiwify", "stripe", "mercadopago", "generic"];

export const Route = createFileRoute("/_authenticated/admin/webhook-alerts")({
  component: Page,
  head: () => ({
    meta: [
      { title: "Alertas de Webhooks · Admin · NeerTracker" },
      { name: "description", content: "Alertas por provider/IP: falhas HMAC, idempotência inconsistente e erros de persistência." },
    ],
  }),
});

function downloadJson(filename: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Page() {
  const allowed = useRequireRole("admin");
  const [windowMin, setWindowMin] = useState(15);
  const [provider, setProvider] = useState("");
  const [ipFilter, setIpFilter] = useState("");
  const [loading, setLoading] = useState(false);
  const [r, setR] = useState<Report | null>(null);
  const [status, setStatus] = useState<Awaited<ReturnType<typeof fetchCloudStatus>> | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [alerts, cs] = await Promise.all([
        fetchPersistenceAlerts({ data: { windowMin } }),
        fetchCloudStatus({ data: { windowMin } }),
      ]);
      setR(alerts);
      setStatus(cs);
    } catch (e) {
      toast.error("Falha ao carregar", { description: (e as Error).message });
    } finally {
      setLoading(false);
    }
  }, [windowMin]);

  useEffect(() => { if (allowed) void load(); }, [allowed, load]);

  if (!allowed || !r || !status) return null;

  const filter = (rows: Report["hmac"]) => rows.filter((row) => {
    if (provider && row.provider !== provider) return false;
    if (ipFilter && !(row.ip ?? "").includes(ipFilter)) return false;
    return true;
  });

  const allRows: Row[] = [
    ...filter(r.hmac).map((x) => ({ ...x, category: "hmac" as const })),
    ...filter(r.persistError).map((x) => ({ ...x, category: "persist_error" as const })),
    ...filter(r.duplicates).map((x) => ({ ...x, category: "duplicate" as const })),
  ];

  const cols: CsvColumn<Row>[] = [
    { key: "category", header: "Categoria", value: (r) => r.category },
    { key: "provider", header: "Provider", value: (r) => r.provider },
    { key: "ip", header: "IP", value: (r) => r.ip ?? "" },
    { key: "count", header: "Contagem", value: (r) => r.count },
    { key: "window_min", header: "Janela (min)", value: () => windowMin },
    { key: "captured_at", header: "Capturado em", value: () => new Date().toISOString() },
  ];

  const exportCsv = () => {
    downloadCsv(`webhook-alerts-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(allRows, cols));
    toast.success("Alertas exportados (CSV)");
  };
  const exportJson = () => {
    downloadJson(`webhook-alerts-${new Date().toISOString().slice(0, 10)}.json`, {
      windowMin, provider: provider || null, ip: ipFilter || null,
      thresholds: r.thresholds, rows: allRows,
    });
    toast.success("Alertas exportados (JSON)");
  };

  const RowsTable = ({ rows, label }: { rows: Report["hmac"]; label: string }) => (
    <Card>
      <CardHeader><CardTitle>{label}</CardTitle></CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Provider</TableHead>
              <TableHead>IP</TableHead>
              <TableHead className="text-right">Contagem</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 ? (
              <TableRow><TableCell colSpan={3} className="text-center text-muted-foreground">Sem alertas</TableCell></TableRow>
            ) : rows.map((row, i) => (
              <TableRow key={i}>
                <TableCell>{row.provider}</TableCell>
                <TableCell className="font-mono text-xs">{row.ip ?? "—"}</TableCell>
                <TableCell className="text-right">
                  <Badge variant="destructive"><AlertTriangle className="h-3 w-3 mr-1" />{row.count}</Badge>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Alertas de Webhooks"
        description="Contagem por provider/IP acima dos limiares configurados em Configurações."
      />

      <Card>
        <CardHeader><CardTitle>Status Cloud</CardTitle></CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-4">
          <MetricCard label="Modo" value={status.storeMode.toUpperCase()} />
          <MetricCard label="Eventos (janela)" value={String(status.totalEvents)} />
          <MetricCard label="Erros de persistência (recentes)" value={String(status.recentPersistErrors.length)} />
          <MetricCard label="Última verificação" value={new Date(status.checkedAt).toLocaleTimeString("pt-BR")} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Filtros e exportação</CardTitle></CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-5">
          <div className="space-y-1">
            <Label>Janela (min)</Label>
            <Input type="number" min={1} max={1440} value={windowMin}
              onChange={(e) => setWindowMin(Math.max(1, Number(e.target.value) || 15))} />
          </div>
          <div className="space-y-1">
            <Label>Provider</Label>
            <Select value={provider || "all"} onValueChange={(v) => setProvider(v === "all" ? "" : v)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos</SelectItem>
                {PROVIDERS.filter(Boolean).map((p) => <SelectItem key={p} value={p}>{p}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label>IP (contém)</Label>
            <Input value={ipFilter} onChange={(e) => setIpFilter(e.target.value)} placeholder="ex: 10." />
          </div>
          <div className="flex items-end gap-2">
            <Button onClick={load} disabled={loading} className="flex-1">
              {loading ? "Carregando…" : "Aplicar"}
            </Button>
          </div>
          <div className="flex items-end gap-2">
            <Button variant="outline" onClick={exportCsv} disabled={allRows.length === 0}>
              <Download className="h-4 w-4 mr-1" />CSV
            </Button>
            <Button variant="outline" onClick={exportJson} disabled={allRows.length === 0}>
              <Download className="h-4 w-4 mr-1" />JSON
            </Button>
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-4 md:grid-cols-3">
        <MetricCard label="HMAC inválido (grupos)" value={String(filter(r.hmac).length)} />
        <MetricCard label="Erros de persistência" value={String(filter(r.persistError).length)} />
        <MetricCard label="Duplicatas" value={String(filter(r.duplicates).reduce((s, x) => s + x.count, 0))} />
      </div>

      <RowsTable rows={filter(r.hmac)} label={`HMAC inválido (acima do limiar ${r.thresholds.hmac})`} />
      <RowsTable rows={filter(r.persistError)} label={`Erros de persistência (acima do limiar ${r.thresholds.persistError})`} />
      <RowsTable rows={filter(r.duplicates)} label="Duplicatas detectadas" />

      {status.recentPersistErrors.length > 0 && (
        <Card>
          <CardHeader><CardTitle>Falhas de persistência recentes</CardTitle></CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Momento</TableHead>
                  <TableHead>Provider</TableHead>
                  <TableHead>IP</TableHead>
                  <TableHead>Mensagem</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {status.recentPersistErrors.map((r, i) => (
                  <TableRow key={i}>
                    <TableCell>{new Date(r.occurred_at).toLocaleString("pt-BR")}</TableCell>
                    <TableCell>{r.provider}</TableCell>
                    <TableCell className="font-mono text-xs">{r.ip ?? "—"}</TableCell>
                    <TableCell className="text-xs">{r.message ?? "—"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
