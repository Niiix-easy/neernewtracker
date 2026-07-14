import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { Loader2, Trash2, RefreshCw, Download } from "lucide-react";
import { toast } from "sonner";
import { PageHeader, MockNotice } from "@/components/page-parts";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useRequireRole } from "@/lib/require-role";
import { clearAudit, listAudit, type AuditEntry } from "@/lib/audit-log";
import { downloadCsvStream, toCsvStream, type CsvColumn } from "@/lib/csv";

export const Route = createFileRoute("/_authenticated/admin/auditoria")({
  head: () => ({
    meta: [
      { title: "Auditoria — NeerTracker" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: AuditPage,
});

function AuditPage() {
  const { allowed, loading } = useRequireRole("admin");
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [q, setQ] = useState("");
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (allowed) setEntries(listAudit());
  }, [allowed, version]);

  const filtered = useMemo(() => {
    if (!q) return entries;
    const n = q.toLowerCase();
    return entries.filter(
      (e) =>
        (e.actorName ?? "").toLowerCase().includes(n) ||
        (e.actorEmail ?? "").toLowerCase().includes(n) ||
        (e.targetName ?? "").toLowerCase().includes(n) ||
        (e.targetEmail ?? "").toLowerCase().includes(n) ||
        e.action.toLowerCase().includes(n),
    );
  }, [entries, q]);

  if (loading || !allowed) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  async function exportCsv() {
    const cols: CsvColumn<AuditEntry>[] = [
      { key: "createdAt", header: "Quando", value: (e) => e.createdAt },
      { key: "action", header: "Acao", value: (e) => e.action },
      { key: "actorName", header: "Admin", value: (e) => e.actorName ?? "" },
      { key: "actorEmail", header: "Admin_email", value: (e) => e.actorEmail ?? "" },
      { key: "targetName", header: "Alvo", value: (e) => e.targetName ?? "" },
      { key: "targetEmail", header: "Alvo_email", value: (e) => e.targetEmail ?? "" },
      { key: "before", header: "Antes", value: (e) => e.before ?? "" },
      { key: "after", header: "Depois", value: (e) => e.after ?? "" },
    ];
    const stream = toCsvStream(filtered, cols, { chunkSize: 200 });
    await downloadCsvStream(`auditoria_${new Date().toISOString().slice(0, 10)}.csv`, stream);
  }

  function handleClear() {
    if (!window.confirm("Limpar todo o log de auditoria local?")) return;
    clearAudit();
    setVersion((v) => v + 1);
    toast.success("Log de auditoria limpo.");
  }

  return (
    <div>
      <PageHeader
        title="Auditoria"
        description="Alterações administrativas registradas no navegador."
        actions={
          <>
            <Button size="sm" variant="outline" onClick={() => setVersion((v) => v + 1)}>
              <RefreshCw className="mr-2 h-4 w-4" /> Atualizar
            </Button>
            <Button size="sm" variant="outline" onClick={exportCsv} disabled={filtered.length === 0}>
              <Download className="mr-2 h-4 w-4" /> Exportar CSV
            </Button>
            <Button size="sm" variant="destructive" onClick={handleClear} disabled={entries.length === 0}>
              <Trash2 className="mr-2 h-4 w-4" /> Limpar
            </Button>
          </>
        }
      />
      <MockNotice />

      <Card className="mb-4">
        <CardContent className="p-4">
          <Input
            placeholder="Buscar por admin, alvo ou ação…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="max-w-sm"
          />
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Quando</TableHead>
                <TableHead>Ação</TableHead>
                <TableHead>Admin responsável</TableHead>
                <TableHead>Usuário afetado</TableHead>
                <TableHead>Mudança</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((e) => (
                <TableRow key={e.id}>
                  <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                    {new Date(e.createdAt).toLocaleString("pt-BR")}
                  </TableCell>
                  <TableCell>
                    <Badge variant="secondary">{e.action}</Badge>
                  </TableCell>
                  <TableCell className="text-sm">
                    <div className="font-medium">{e.actorName ?? "—"}</div>
                    <div className="text-xs text-muted-foreground">{e.actorEmail ?? ""}</div>
                  </TableCell>
                  <TableCell className="text-sm">
                    <div className="font-medium">{e.targetName ?? "—"}</div>
                    <div className="text-xs text-muted-foreground">{e.targetEmail ?? ""}</div>
                  </TableCell>
                  <TableCell className="text-xs">
                    {e.before && e.after ? (
                      <>
                        <Badge variant="outline">{e.before}</Badge>
                        <span className="mx-1 text-muted-foreground">→</span>
                        <Badge className="bg-primary/15 text-primary">{e.after}</Badge>
                      </>
                    ) : (
                      "—"
                    )}
                  </TableCell>
                </TableRow>
              ))}
              {filtered.length === 0 && (
                <TableRow>
                  <TableCell colSpan={5} className="p-8 text-center text-sm text-muted-foreground">
                    Nenhum evento registrado.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <p className="mt-4 text-xs text-muted-foreground">
        Armazenado em <code className="font-mono">localStorage</code>. Migra
        para tabela <code className="font-mono">audit_log</code> com RLS
        <code className="mx-1 font-mono">has_role(auth.uid(), 'admin')</code>
        quando o Cloud for ativado.
      </p>
    </div>
  );
}
