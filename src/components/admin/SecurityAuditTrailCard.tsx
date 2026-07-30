/**
 * MÓDULO INDEPENDENTE — Trilha de auditoria das ações de segurança com
 * filtros (internal_ids, ação, correlação, período) e exportação CSV/JSON.
 */
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Download, FileJson, History } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  auditFilename,
  buildAuditCsv,
  buildAuditJson,
  filterAuditEntries,
  type SecurityAuditEntry,
} from "@/lib/security-action-audit";
import { downloadTextFile, parseInternalIds } from "@/lib/security-scan-view";
import { listSecurityActionAudit, logSecurityExport } from "@/lib/security-rescan.functions";

const ACTIONS = [
  { value: "all", label: "Todas as ações" },
  { value: "rescan_triggered", label: "Re-scan" },
  { value: "finding_accepted", label: "Aceite" },
  { value: "finding_unaccepted", label: "Revogação" },
  { value: "diff_exported", label: "Export diff" },
  { value: "scan_exported", label: "Export scan" },
  { value: "schedule_updated", label: "Agendamento" },
  { value: "baseline_recorded", label: "Linha de base" },
  { value: "notify_retried", label: "Reenvio de notificação" },
  { value: "audit_exported", label: "Export trilha" },
];

export function SecurityAuditTrailCard({ enabled }: { enabled: boolean }) {
  const listFn = useServerFn(listSecurityActionAudit);
  const logExport = useServerFn(logSecurityExport);

  const [idsRaw, setIdsRaw] = useState("");
  const [action, setAction] = useState("all");
  const [correlation, setCorrelation] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

  const query = useQuery({
    queryKey: ["admin", "security-action-audit"],
    queryFn: () => listFn({ data: { limit: 500 } }),
    enabled,
  });

  const ids = useMemo(() => parseInternalIds(idsRaw), [idsRaw]);
  const entries = (query.data?.entries ?? []) as SecurityAuditEntry[];
  const rows = useMemo(
    () =>
      filterAuditEntries(entries, {
        internalIds: ids,
        action,
        correlationId: correlation.trim() || null,
        from: from ? new Date(from).toISOString() : null,
        to: to ? new Date(`${to}T23:59:59`).toISOString() : null,
      }),
    [entries, ids, action, correlation, from, to],
  );

  const exportFile = async (format: "csv" | "json") => {
    const name = auditFilename(format);
    const content =
      format === "csv"
        ? buildAuditCsv(rows)
        : JSON.stringify(buildAuditJson({ entries: rows, filter: ids }), null, 2);
    downloadTextFile(name, content, format === "csv" ? "text/csv;charset=utf-8" : "application/json");
    await logExport({
      data: { action: "audit_exported", format, internal_ids: ids, file_name: name },
    }).catch(() => undefined);
    toast.success(`Trilha exportada (${rows.length} registro(s)).`);
  };

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <History className="h-4 w-4" /> Trilha de auditoria de segurança
        </CardTitle>
        <CardDescription>
          Quem executou, quando, com qual correlation id e sobre quais internal_ids — com download em
          CSV/JSON.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="grid gap-2 sm:grid-cols-5">
          <div className="space-y-1 sm:col-span-2">
            <Label className="text-xs">internal_ids</Label>
            <Input value={idsRaw} onChange={(e) => setIdsRaw(e.target.value)} placeholder="id_um, id_dois" />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Ação</Label>
            <Select value={action} onValueChange={setAction}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ACTIONS.map((a) => (
                  <SelectItem key={a.value} value={a.value}>
                    {a.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label className="text-xs">De</Label>
            <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Até</Label>
            <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-[200px] flex-1 space-y-1">
            <Label className="text-xs">Correlation id</Label>
            <Input value={correlation} onChange={(e) => setCorrelation(e.target.value)} placeholder="secact-..." />
          </div>
          <Button size="sm" variant="outline" onClick={() => void query.refetch()}>
            Atualizar
          </Button>
          <Button size="sm" variant="outline" disabled={!rows.length} onClick={() => void exportFile("csv")}>
            <Download className="mr-1 h-3.5 w-3.5" /> CSV
          </Button>
          <Button size="sm" variant="outline" disabled={!rows.length} onClick={() => void exportFile("json")}>
            <FileJson className="mr-1 h-3.5 w-3.5" /> JSON
          </Button>
          <Badge variant="secondary">{rows.length} registro(s)</Badge>
        </div>

        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Quando</TableHead>
                <TableHead>Ação</TableHead>
                <TableHead>Usuário</TableHead>
                <TableHead>Correlation</TableHead>
                <TableHead>internal_ids</TableHead>
                <TableHead>Detalhes</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((e) => (
                <TableRow key={e.id}>
                  <TableCell className="text-xs">
                    {e.created_at ? new Date(e.created_at).toLocaleString("pt-BR") : "—"}
                  </TableCell>
                  <TableCell className="text-xs">{e.action}</TableCell>
                  <TableCell className="text-xs">{e.actor}</TableCell>
                  <TableCell className="font-mono text-[11px]">{e.correlation_id || "—"}</TableCell>
                  <TableCell className="max-w-[220px] font-mono text-[11px]">
                    {e.internal_ids.join(", ") || "—"}
                  </TableCell>
                  <TableCell className="max-w-[280px] text-xs text-muted-foreground">
                    {e.details}
                  </TableCell>
                </TableRow>
              ))}
              {!rows.length && (
                <TableRow>
                  <TableCell colSpan={6} className="py-8 text-center text-sm text-muted-foreground">
                    Nenhum registro para os filtros atuais.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </div>
      </CardContent>
    </Card>
  );
}
