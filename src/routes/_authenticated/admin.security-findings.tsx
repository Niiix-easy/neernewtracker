import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Loader2, Download, FileText, RefreshCw } from "lucide-react";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useRequireRole, AccessDeniedCard } from "@/lib/require-role";
import {
  listSecurityFindings,
  recordSecurityFinding,
  getSecurityFindingsDiff,
} from "@/lib/security-findings.functions";
import { logSensitiveActionCloud } from "@/lib/audit-cloud.functions";
import {
  buildSecurityExportAuditEntry,
  buildSecurityExportCorrelationId,
} from "@/lib/security-export-audit";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { toCsv, downloadCsv } from "@/lib/csv";
import { securityCsvFilename } from "@/lib/security-audit-xlsx";

export const Route = createFileRoute("/_authenticated/admin/security-findings")({
  head: () => ({
    meta: [
      { title: "Segurança — Findings — NerTracker" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: SecurityFindingsPage,
});

type Row = {
  id: string;
  scanner_name: string;
  internal_id: string;
  finding_name: string | null;
  severity: string;
  status: "open" | "fixed" | "ignored";
  rationale: string | null;
  evidence_url: string | null;
  commit_sha: string | null;
  handled_at: string;
};

const severityColor: Record<string, string> = {
  info: "bg-blue-500/10 text-blue-700 dark:text-blue-300",
  warn: "bg-yellow-500/10 text-yellow-700 dark:text-yellow-300",
  error: "bg-orange-500/10 text-orange-700 dark:text-orange-300",
  critical: "bg-red-500/10 text-red-700 dark:text-red-300",
};

const statusColor: Record<string, string> = {
  open: "bg-red-500/10 text-red-700 dark:text-red-300",
  fixed: "bg-green-500/10 text-green-700 dark:text-green-300",
  ignored: "bg-muted text-muted-foreground",
};

function SecurityFindingsPage() {
  const { allowed, loading } = useRequireRole("admin", { mode: "deny" });
  const list = useServerFn(listSecurityFindings);
  const record = useServerFn(recordSecurityFinding);
  const diffFn = useServerFn(getSecurityFindingsDiff);
  const logAudit = useServerFn(logSensitiveActionCloud);
  const [rows, setRows] = useState<Row[]>([]);
  const [diff, setDiff] = useState<Awaited<ReturnType<typeof getSecurityFindingsDiff>> | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmXlsx, setConfirmXlsx] = useState(false);
  const [xlsxBusy, setXlsxBusy] = useState(false);
  const [csvBusy, setCsvBusy] = useState(false);
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [q, setQ] = useState("");

  async function reload() {
    setBusy(true);
    try {
      const [res, d] = await Promise.all([list(), diffFn().catch(() => null)]);
      setRows(res.rows as Row[]);
      setDiff(d);
    } catch (e: any) {
      toast.error(`Falha ao carregar: ${e?.message ?? e}`);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (allowed) void reload();
  }, [allowed]);

  const filtered = useMemo(() => {
    return rows.filter((r) => {
      if (statusFilter !== "all" && r.status !== statusFilter) return false;
      if (q) {
        const t = q.toLowerCase();
        if (
          !r.internal_id.toLowerCase().includes(t) &&
          !r.scanner_name.toLowerCase().includes(t) &&
          !(r.finding_name ?? "").toLowerCase().includes(t)
        )
          return false;
      }
      return true;
    });
  }, [rows, statusFilter, q]);

  const counts = useMemo(() => {
    return rows.reduce(
      (acc, r) => {
        acc.total++;
        acc[r.status] = (acc[r.status] ?? 0) + 1;
        return acc;
      },
      { total: 0, open: 0, fixed: 0, ignored: 0 } as Record<string, number>,
    );
  }, [rows]);

  function exportCsv() {
    const csv = toCsv(filtered, [
      { key: "scanner_name", header: "Scanner", value: (r) => r.scanner_name },
      { key: "internal_id", header: "Internal ID", value: (r) => r.internal_id },
      { key: "finding_name", header: "Nome", value: (r) => r.finding_name ?? "" },
      { key: "severity", header: "Severidade", value: (r) => r.severity },
      { key: "status", header: "Status", value: (r) => r.status },
      { key: "rationale", header: "Justificativa", value: (r) => r.rationale ?? "" },
      { key: "commit_sha", header: "Commit", value: (r) => r.commit_sha ?? "" },
      { key: "handled_at", header: "Tratado em", value: (r) => r.handled_at },
    ]);
    downloadCsv(`security-findings-${new Date().toISOString()}.csv`, csv);
  }

  /**
   * XLSX com findings, evidências (políticas/trechos) e timestamps.
   * Requer confirmação e grava auditoria (quem exportou + timestamp) com
   * um correlation_id por exportação e a lista de internal_ids incluídos.
   */
  async function exportSecurityXlsx() {
    setXlsxBusy(true);
    const correlationId = buildSecurityExportCorrelationId();
    const internalIds = filtered.map((r) => r.internal_id);
    try {
      const { downloadSecurityAuditXlsx } = await import("@/lib/security-audit-xlsx");
      const name = await downloadSecurityAuditXlsx({
        rows: filtered.map((r) => ({ ...r, correlation_id: correlationId })),
        filter: q || undefined,
      });
      const entry = buildSecurityExportAuditEntry({
        correlationId,
        internalIds,
        fileName: name,
        filter: q,
        statusFilter,
        exportedAt: new Date().toISOString(),
      });
      try {
        // IP de origem e user agent são anexados no servidor.
        await logAudit({ data: entry });
      } catch (auditErr) {
        toast.warning(
          `Relatório gerado, mas a auditoria falhou: ${auditErr instanceof Error ? auditErr.message : auditErr}`,
        );
      }

      toast.success(`Relatório gerado: ${name} • correlation_id ${correlationId}`);
      setConfirmXlsx(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao gerar XLSX.");
    } finally {
      setXlsxBusy(false);
    }
  }


  /**
   * CSV com as mesmas colunas do XLSX (findings, evidências e auditoria),
   * acrescido de actor, timestamp, correlation_id, IP de origem e user agent
   * — estes dois últimos vêm do registro gravado no servidor.
   */
  async function exportSecurityCsv() {
    setCsvBusy(true);
    const correlationId = buildSecurityExportCorrelationId();
    const internalIds = filtered.map((r) => r.internal_id);
    const exportedAt = new Date().toISOString();
    try {
      const entry = buildSecurityExportAuditEntry({
        correlationId,
        internalIds,
        fileName: securityCsvFilename(q || undefined),
        filter: q,
        statusFilter,
        exportedAt,
      });
      let ctx = {
        correlationId,
        exportedAt,
        actorId: null as string | null,
        actorEmail: null as string | null,
        clientIp: null as string | null,
        userAgent: null as string | null,
      };
      try {
        const row: any = await logAudit({ data: entry });
        ctx = {
          ...ctx,
          actorId: row?.actor_id ?? null,
          actorEmail: row?.actor_email ?? null,
          clientIp: row?.payload?.client_ip ?? null,
          userAgent: row?.payload?.user_agent ?? null,
        };
      } catch (auditErr) {
        toast.warning(
          `CSV gerado, mas a auditoria falhou: ${auditErr instanceof Error ? auditErr.message : auditErr}`,
        );
      }
      const { downloadSecurityAuditCsv } = await import("@/lib/security-audit-xlsx");
      const name = await downloadSecurityAuditCsv(
        {
          rows: filtered.map((r) => ({ ...r, correlation_id: correlationId })),
          filter: q || undefined,
        },
        ctx,
      );
      toast.success(`CSV gerado: ${name} • correlation_id ${correlationId}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao gerar CSV.");
    } finally {
      setCsvBusy(false);
    }
  }

  async function exportPdf() {
    const [{ default: jsPDF }, autoTableModule] = await Promise.all([
      import("jspdf"),
      import("jspdf-autotable"),
    ]);
    const autoTable = (autoTableModule as any).default ?? autoTableModule;
    const doc = new jsPDF({ orientation: "landscape" });
    doc.setFontSize(16);
    doc.text("NerTracker — Relatório de Findings de Segurança", 14, 16);
    doc.setFontSize(10);
    doc.text(
      `Gerado em: ${new Date().toLocaleString("pt-BR")}   •   Total: ${counts.total}  •  Abertos: ${counts.open ?? 0}  •  Corrigidos: ${counts.fixed ?? 0}  •  Ignorados: ${counts.ignored ?? 0}`,
      14,
      24,
    );
    autoTable(doc, {
      startY: 30,
      head: [[
        "Scanner",
        "Internal ID",
        "Severidade",
        "Status",
        "Justificativa / Evidência",
        "Commit",
        "Tratado em",
      ]],
      body: filtered.map((r) => [
        r.scanner_name,
        r.internal_id,
        r.severity,
        r.status,
        [r.rationale ?? "", r.evidence_url ?? ""].filter(Boolean).join("\n"),
        r.commit_sha ?? "",
        new Date(r.handled_at).toLocaleString("pt-BR"),
      ]),
      styles: { fontSize: 8, cellPadding: 2, overflow: "linebreak" },
      headStyles: { fillColor: [30, 41, 59] },
      columnStyles: { 4: { cellWidth: 90 } },
    });
    doc.save(`security-findings-${new Date().toISOString()}.pdf`);
  }

  function exportDiffJson() {
    if (!diff) return;
    const blob = new Blob([JSON.stringify(diff, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `security-diff-${new Date().toISOString()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function exportDiffPdf() {
    if (!diff) return;
    const [{ default: jsPDF }, autoTableModule] = await Promise.all([
      import("jspdf"),
      import("jspdf-autotable"),
    ]);
    const autoTable = (autoTableModule as any).default ?? autoTableModule;
    const doc = new jsPDF({ orientation: "landscape" });
    doc.setFontSize(16);
    doc.text("Comparação de Findings — Diff", 14, 16);
    doc.setFontSize(10);
    doc.text(
      `Gerado em: ${new Date().toLocaleString("pt-BR")}  •  Adicionados: ${diff.added.length}  •  Removidos: ${diff.removed.length}  •  Alterados: ${diff.changed.length}  •  Inalterados: ${diff.unchanged}`,
      14,
      24,
    );
    const rows: any[] = [];
    for (const r of diff.added) rows.push(["ADICIONADO", r.internal_id, r.severity, r.status, r.rationale ?? ""]);
    for (const r of diff.removed) rows.push(["REMOVIDO", r.internal_id, r.severity, r.status, r.rationale ?? ""]);
    for (const c of diff.changed)
      rows.push([
        "ALTERADO",
        c.current.internal_id,
        `${c.previous.severity}→${c.current.severity}`,
        `${c.previous.status}→${c.current.status}`,
        `campos: ${c.fields.join(", ")}`,
      ]);
    autoTable(doc, {
      startY: 30,
      head: [["Tipo", "Internal ID", "Severidade", "Status", "Detalhes"]],
      body: rows,
      styles: { fontSize: 8, cellPadding: 2, overflow: "linebreak" },
      headStyles: { fillColor: [30, 41, 59] },
    });
    doc.save(`security-diff-${new Date().toISOString()}.pdf`);
  }

  async function markAsFixed(row: Row) {
    setBusy(true);
    try {
      await record({
        data: {
          scanner_name: row.scanner_name,
          internal_id: row.internal_id,
          finding_name: row.finding_name ?? undefined,
          severity: row.severity as any,
          status: "fixed",
          rationale: `Marcado como corrigido via dashboard em ${new Date().toISOString()}`,
        },
      });
      toast.success("Finding marcado como corrigido");
      await reload();
    } catch (e: any) {
      toast.error(`Erro: ${e?.message ?? e}`);
    } finally {
      setBusy(false);
    }
  }

  async function requestRescan() {
    setBusy(true);
    try {
      await record({
        data: {
          scanner_name: "manual_request",
          internal_id: `rescan_${Date.now()}`,
          finding_name: "Re-scan solicitado via dashboard",
          severity: "info" as any,
          status: "open",
          rationale:
            "Solicitação registrada. Peça ao agente Lovable para executar o security scanner — o resultado atualizará esta lista automaticamente na próxima carga.",
        },
      });
      toast.success("Re-scan solicitado — peça ao agente Lovable para executar o scanner.");
      await reload();
    } catch (e: any) {
      toast.error(`Erro: ${e?.message ?? e}`);
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }
  if (!allowed) {
    return (
      <AccessDeniedCard description="A área de findings de segurança é restrita a administradores. RLS e authorization no servidor bloqueiam qualquer leitura sem o papel adequado." />
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Findings de Segurança"
        description="Histórico auditável de descobertas de segurança tratadas (corrigidas ou ignoradas)."
      />
      {rows.some(
        (r) =>
          r.scanner_name === "cron_rescan" &&
          Date.now() - new Date(r.handled_at).getTime() < 24 * 60 * 60 * 1000,
      ) && (
        <Card className="border-red-500/40 bg-red-500/5">
          <CardHeader>
            <CardTitle className="text-base text-red-600">
              ⚠️ Cron security-rescan registrou eventos nas últimas 24h
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            Falhas do cron aparecem como run <code>failed</code> em <a href="/admin/e2e-runs" className="text-primary underline">/admin/e2e-runs</a>. Verifique <code>SECURITY_SLACK_WEBHOOK_URL</code> para notificações automáticas.
          </CardContent>
        </Card>
      )}


      <div className="grid gap-4 md:grid-cols-4">
        <Card><CardHeader><CardTitle className="text-sm">Total</CardTitle></CardHeader><CardContent className="text-2xl font-semibold">{counts.total}</CardContent></Card>
        <Card><CardHeader><CardTitle className="text-sm">Abertos</CardTitle></CardHeader><CardContent className="text-2xl font-semibold text-red-500">{counts.open ?? 0}</CardContent></Card>
        <Card><CardHeader><CardTitle className="text-sm">Corrigidos</CardTitle></CardHeader><CardContent className="text-2xl font-semibold text-green-600">{counts.fixed ?? 0}</CardContent></Card>
        <Card><CardHeader><CardTitle className="text-sm">Ignorados</CardTitle></CardHeader><CardContent className="text-2xl font-semibold text-muted-foreground">{counts.ignored ?? 0}</CardContent></Card>
      </div>

      {diff && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2 flex-wrap">
            <CardTitle className="text-base">
              Comparação com o report anterior
            </CardTitle>
            <div className="flex items-center gap-2">
              <Button size="sm" variant="outline" onClick={() => exportDiffJson()}>
                <FileText className="h-4 w-4 mr-1" /> Diff JSON
              </Button>
              <Button size="sm" variant="outline" onClick={() => exportDiffPdf()}>
                <FileText className="h-4 w-4 mr-1" /> Diff PDF
              </Button>
            </div>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="grid gap-3 md:grid-cols-4">
              <div className="rounded-md border border-red-500/40 bg-red-500/5 p-3">
                <div className="text-xs uppercase tracking-wide text-muted-foreground">Adicionados</div>
                <div className="text-2xl font-semibold text-red-500">{diff.added.length}</div>
              </div>
              <div className="rounded-md border border-green-500/40 bg-green-500/5 p-3">
                <div className="text-xs uppercase tracking-wide text-muted-foreground">Removidos</div>
                <div className="text-2xl font-semibold text-green-600">{diff.removed.length}</div>
              </div>
              <div className="rounded-md border border-yellow-500/40 bg-yellow-500/5 p-3">
                <div className="text-xs uppercase tracking-wide text-muted-foreground">Alterados</div>
                <div className="text-2xl font-semibold text-yellow-600">{diff.changed.length}</div>
              </div>
              <div className="rounded-md border p-3">
                <div className="text-xs uppercase tracking-wide text-muted-foreground">Inalterados</div>
                <div className="text-2xl font-semibold">{diff.unchanged}</div>
              </div>
            </div>

            {diff.added.length > 0 && (
              <div>
                <div className="font-medium text-red-500 mb-1">Novos ({diff.added.length})</div>
                <ul className="list-disc pl-5 text-xs space-y-1">
                  {diff.added.slice(0, 20).map((r: any) => (
                    <li key={r.id}>
                      <code>{r.internal_id}</code> — {r.severity} / {r.status}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {diff.removed.length > 0 && (
              <div>
                <div className="font-medium text-green-600 mb-1">Removidos ({diff.removed.length})</div>
                <ul className="list-disc pl-5 text-xs space-y-1">
                  {diff.removed.slice(0, 20).map((r: any) => (
                    <li key={r.id}>
                      <code>{r.internal_id}</code> — antes {r.severity} / {r.status}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {diff.changed.length > 0 && (
              <div>
                <div className="font-medium text-yellow-600 mb-1">Mudanças ({diff.changed.length})</div>
                <ul className="list-disc pl-5 text-xs space-y-1">
                  {diff.changed.slice(0, 20).map((c: any) => (
                    <li key={c.current.id}>
                      <code>{c.current.internal_id}</code> — campos: {c.fields.join(", ")}
                      {c.fields.includes("status") && (
                        <> · status <span className="line-through">{c.previous.status}</span> → <b>{c.current.status}</b></>
                      )}
                      {c.fields.includes("rationale") && (
                        <div className="pl-4 text-muted-foreground">
                          justificativa alterada
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {diff.added.length === 0 && diff.removed.length === 0 && diff.changed.length === 0 && (
              <div className="text-xs text-muted-foreground">
                Nenhuma diferença desde o report anterior.
              </div>
            )}
          </CardContent>
        </Card>
      )}


      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-3 flex-wrap">
          <CardTitle>Descobertas</CardTitle>
          <div className="flex items-center gap-2 flex-wrap">
            <Input placeholder="Buscar…" value={q} onChange={(e) => setQ(e.target.value)} className="w-48" />
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos</SelectItem>
                <SelectItem value="open">Abertos</SelectItem>
                <SelectItem value="fixed">Corrigidos</SelectItem>
                <SelectItem value="ignored">Ignorados</SelectItem>
              </SelectContent>
            </Select>
            <Button variant="outline" size="sm" onClick={exportCsv}>
              <Download className="h-4 w-4 mr-1" /> CSV
            </Button>
            <Button variant="outline" size="sm" onClick={() => void exportSecurityCsv()} disabled={csvBusy}>
              {csvBusy ? (
                <Loader2 className="h-4 w-4 mr-1 animate-spin" />
              ) : (
                <Download className="h-4 w-4 mr-1" />
              )}
              CSV (evidências)
            </Button>
            <Button variant="outline" size="sm" onClick={exportPdf}>
              <FileText className="h-4 w-4 mr-1" /> PDF
            </Button>
            <AlertDialog open={confirmXlsx} onOpenChange={setConfirmXlsx}>
              <Button variant="outline" size="sm" onClick={() => setConfirmXlsx(true)}>
                <Download className="h-4 w-4 mr-1" /> XLSX (evidências)
              </Button>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Exportar XLSX de segurança?</AlertDialogTitle>
                  <AlertDialogDescription>
                    O arquivo inclui {filtered.length} finding(s) com evidências (políticas e
                    trechos relevantes). A exportação é registrada na auditoria com o seu usuário,
                    o timestamp, os internal_ids incluídos e um correlation_id próprio.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel disabled={xlsxBusy}>Cancelar</AlertDialogCancel>
                  <AlertDialogAction
                    onClick={(e) => {
                      e.preventDefault();
                      void exportSecurityXlsx();
                    }}
                    disabled={xlsxBusy}
                  >
                    {xlsxBusy ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      "Confirmar e exportar"
                    )}
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>

            <Button variant="default" size="sm" onClick={requestRescan} disabled={busy}>
              <RefreshCw className={`h-4 w-4 mr-1 ${busy ? "animate-spin" : ""}`} /> Solicitar re-scan
            </Button>
            <Button variant="outline" size="sm" onClick={reload} disabled={busy}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Recarregar"}
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Internal ID</TableHead>
                <TableHead>Scanner</TableHead>
                <TableHead>Severidade</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Justificativa</TableHead>
                <TableHead>Commit</TableHead>
                <TableHead>Tratado em</TableHead>
                <TableHead className="text-right">Ações</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="font-mono text-xs">{r.internal_id}</TableCell>
                  <TableCell className="text-xs">{r.scanner_name}</TableCell>
                  <TableCell>
                    <Badge className={severityColor[r.severity] ?? ""} variant="outline">
                      {r.severity}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <Badge className={statusColor[r.status] ?? ""} variant="outline">
                      {r.status}
                    </Badge>
                  </TableCell>
                  <TableCell className="max-w-xs text-xs text-muted-foreground truncate">
                    {r.rationale}
                  </TableCell>
                  <TableCell className="font-mono text-xs">{r.commit_sha?.slice(0, 8) ?? "—"}</TableCell>
                  <TableCell className="text-xs">
                    {new Date(r.handled_at).toLocaleString("pt-BR")}
                  </TableCell>
                  <TableCell className="text-right">
                    {r.status === "open" && (
                      <Button size="sm" variant="outline" onClick={() => markAsFixed(r)} disabled={busy}>
                        Marcar corrigido
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
              {filtered.length === 0 && (
                <TableRow>
                  <TableCell colSpan={8} className="text-center text-sm text-muted-foreground py-8">
                    Nenhuma descoberta registrada.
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
