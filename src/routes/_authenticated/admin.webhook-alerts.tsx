import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { AlertTriangle } from "lucide-react";
import { PageHeader, MetricCard } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { useRequireRole } from "@/lib/require-role";
import { fetchPersistenceAlerts } from "@/lib/webhook-observability.functions";

type Report = Awaited<ReturnType<typeof fetchPersistenceAlerts>>;

export const Route = createFileRoute("/_authenticated/admin/webhook-alerts")({
  component: Page,
  head: () => ({
    meta: [
      { title: "Alertas de Webhooks · Admin · NeerTracker" },
      { name: "description", content: "Alertas por provider/IP: falhas HMAC, idempotência inconsistente e erros de persistência." },
    ],
  }),
});

function Page() {
  const allowed = useRequireRole("admin");
  const [windowMin, setWindowMin] = useState(15);
  const [loading, setLoading] = useState(false);
  const [r, setR] = useState<Report | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchPersistenceAlerts({ data: { windowMin } });
      setR(res);
    } catch (e) {
      toast.error("Falha ao carregar", { description: (e as Error).message });
    } finally {
      setLoading(false);
    }
  }, [windowMin]);

  useEffect(() => { if (allowed) void load(); }, [allowed, load]);

  if (!allowed || !r) return null;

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
        <CardHeader><CardTitle>Janela</CardTitle></CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-3">
          <div className="space-y-1">
            <Label>Janela (minutos)</Label>
            <Input type="number" min={1} max={1440} value={windowMin}
              onChange={(e) => setWindowMin(Math.max(1, Number(e.target.value) || 15))} />
          </div>
          <div className="flex items-end">
            <Button onClick={load} disabled={loading}>{loading ? "Carregando…" : "Aplicar"}</Button>
          </div>
          <div className="flex items-end text-xs text-muted-foreground">
            Limiar HMAC: {r.thresholds.hmac} · Limiar persistência: {r.thresholds.persistError}
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-4 md:grid-cols-3">
        <MetricCard label="HMAC inválido (grupos)" value={String(r.hmac.length)} />
        <MetricCard label="Erros de persistência" value={String(r.persistError.length)} />
        <MetricCard label="Duplicatas" value={String(r.duplicates.reduce((s, x) => s + x.count, 0))} />
      </div>

      <RowsTable rows={r.hmac} label="HMAC inválido (acima do limiar)" />
      <RowsTable rows={r.persistError} label="Erros de persistência (acima do limiar)" />
      <RowsTable rows={r.duplicates} label="Duplicatas detectadas" />
    </div>
  );
}
