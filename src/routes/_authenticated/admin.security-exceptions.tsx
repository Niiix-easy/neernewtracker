import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { BellRing, FileDiff, RefreshCw, ShieldAlert, Trash2 } from "lucide-react";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useRequireRole, AccessDeniedCard } from "@/lib/require-role";
import { SecurityDiffExportButtons } from "@/components/admin/SecurityDiffExportButtons";
import { SecurityDiffSummaryCard } from "@/components/admin/SecurityDiffSummaryCard";
import { SecurityFixReportCard } from "@/components/admin/SecurityFixReportCard";
import { SecurityRescanCard } from "@/components/admin/SecurityRescanCard";
import { SecurityAuditTrailCard } from "@/components/admin/SecurityAuditTrailCard";
import { SecurityBulkActionsCard } from "@/components/admin/SecurityBulkActionsCard";
import { SecurityScheduleCard } from "@/components/admin/SecurityScheduleCard";
import { SecurityScanHistoryCard } from "@/components/admin/SecurityScanHistoryCard";
import { SecurityPagedExportCard } from "@/components/admin/SecurityPagedExportCard";
import { SecurityBaselineRefCard } from "@/components/admin/SecurityBaselineRefCard";
import { SecurityNotifyDeliveriesCard } from "@/components/admin/SecurityNotifyDeliveriesCard";
import { SecurityConsolidatedExportCard } from "@/components/admin/SecurityConsolidatedExportCard";
import { SecurityDeadLettersCard } from "@/components/admin/SecurityDeadLettersCard";
import { SecurityRetentionCard } from "@/components/admin/SecurityRetentionCard";
import { SecurityHealthAckCard } from "@/components/admin/SecurityHealthAckCard";

import {
  ackNewFindingAlert,
  buildAllowlistDiffReport,
  deleteSecurityException,
  listNewFindingAlerts,
  listSecurityBaseline,
  listSecurityExceptions,
  notifyNewSecurityFindings,
  recordSecurityBaseline,
  upsertSecurityException,
} from "@/lib/security-exceptions.functions";

export const Route = createFileRoute("/_authenticated/admin/security-exceptions")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Exceções de segurança — Admin" },
      {
        name: "description",
        content:
          "Achados de segurança tratados como não aplicáveis, com justificativa, internal_ids e link da migração relacionada.",
      },
      { property: "og:title", content: "Exceções de segurança — Admin" },
      {
        property: "og:description",
        content: "Justificativas, linha de base de achados corrigidos e avisos de achados novos.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: Page,
});

function Page() {
  const role = useRequireRole("admin", { mode: "deny" });
  const listEx = useServerFn(listSecurityExceptions);
  const upsertEx = useServerFn(upsertSecurityException);
  const delEx = useServerFn(deleteSecurityException);
  const listBase = useServerFn(listSecurityBaseline);
  const recordBase = useServerFn(recordSecurityBaseline);
  const diffFn = useServerFn(buildAllowlistDiffReport);
  const notifyFn = useServerFn(notifyNewSecurityFindings);
  const listAlerts = useServerFn(listNewFindingAlerts);
  const ackFn = useServerFn(ackNewFindingAlert);

  const [form, setForm] = useState({
    scanner_name: "agent_security",
    internal_id: "",
    finding_name: "",
    rationale: "",
    migration_path: "",
    migration_url: "",
  });
  const [allowlist, setAllowlist] = useState("");
  const [diff, setDiff] = useState<Awaited<ReturnType<typeof buildAllowlistDiffReport>> | null>(null);
  const [busy, setBusy] = useState(false);

  const exQuery = useQuery({
    queryKey: ["admin", "security-exceptions"],
    queryFn: () => listEx(),
    enabled: role.allowed,
  });
  const baseQuery = useQuery({
    queryKey: ["admin", "security-baseline"],
    queryFn: () => listBase(),
    enabled: role.allowed,
  });
  const alertQuery = useQuery({
    queryKey: ["admin", "security-new-finding-alerts"],
    queryFn: () => listAlerts(),
    enabled: role.allowed,
  });

  if (!role.allowed) return <AccessDeniedCard />;

  const save = async () => {
    if (!form.internal_id.trim() || form.rationale.trim().length < 10) {
      toast.error("Informe o internal_id e uma justificativa com pelo menos 10 caracteres.");
      return;
    }
    setBusy(true);
    try {
      await upsertEx({
        data: {
          scanner_name: form.scanner_name.trim() || "agent_security",
          internal_id: form.internal_id.trim(),
          finding_name: form.finding_name.trim() || undefined,
          rationale: form.rationale.trim(),
          migration_path: form.migration_path.trim() || undefined,
          migration_url: form.migration_url.trim() || "",
          active: true,
        },
      });
      toast.success("Exceção registrada.");
      setForm({ ...form, internal_id: "", finding_name: "", rationale: "", migration_path: "", migration_url: "" });
      await exQuery.refetch();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao salvar exceção.");
    } finally {
      setBusy(false);
    }
  };

  const runDiff = async () => {
    if (!allowlist.trim()) {
      toast.error("Informe os internal_ids da allowlist.");
      return;
    }
    setBusy(true);
    try {
      const res = await diffFn({ data: { allowlist } });
      setDiff(res);
      toast.success(`Relatório gerado para ${res.allowlist.length} internal_id(s).`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao gerar o relatório.");
    } finally {
      setBusy(false);
    }
  };

  const saveBaseline = async () => {
    setBusy(true);
    try {
      const res = await recordBase({ data: { allowlist, state: "fixed" } });
      toast.success(`${res.recorded} internal_id(s) na linha de base.`);
      await baseQuery.refetch();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao registrar linha de base.");
    } finally {
      setBusy(false);
    }
  };

  const checkNew = async (dryRun: boolean) => {
    setBusy(true);
    try {
      const res = await notifyFn({
        data: {
          minSeverity: "warn",
          dryRun,
          adminBaseUrl: typeof window !== "undefined" ? window.location.origin : undefined,
        },
      });
      if (!res.alerts.length) toast.success("Nenhum achado novo fora da linha de base.");
      else
        toast[dryRun ? "info" : "warning"](
          `${res.alerts.length} achado(s) novo(s)${dryRun ? " (prévia)" : ` · notificados ${res.notified} admin(s)`}`,
        );
      await alertQuery.refetch();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha na verificação.");
    } finally {
      setBusy(false);
    }
  };

  const exceptions = exQuery.data?.rows ?? [];
  const baseline = (baseQuery.data?.rows ?? []) as Array<Record<string, string>>;
  const alerts = (alertQuery.data?.rows ?? []) as Array<Record<string, string | null>>;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Exceções de segurança"
        description="Achados tratados como não aplicáveis, com justificativa e link da migração — mais linha de base e avisos de achados novos."
      />

      <SecurityRescanCard enabled={role.allowed} />

      <SecurityBulkActionsCard enabled={role.allowed} />

      <SecurityScheduleCard enabled={role.allowed} />

      <SecurityScanHistoryCard enabled={role.allowed} />

      <SecurityBaselineRefCard enabled={role.allowed} />

      <SecurityNotifyDeliveriesCard enabled={role.allowed} />

      <SecurityDeadLettersCard enabled={role.allowed} />

      <SecurityHealthAckCard enabled={role.allowed} />

      <SecurityRetentionCard enabled={role.allowed} />

      <SecurityPagedExportCard enabled={role.allowed} />

      <SecurityConsolidatedExportCard enabled={role.allowed} />

      <SecurityAuditTrailCard enabled={role.allowed} />

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <ShieldAlert className="h-4 w-4" /> Registrar exceção
          </CardTitle>
          <CardDescription>
            Documente o motivo pelo qual o achado não se aplica e aponte a migração relacionada.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1">
              <Label className="text-xs">Scanner</Label>
              <Input
                value={form.scanner_name}
                onChange={(e) => setForm({ ...form, scanner_name: e.target.value })}
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">internal_id</Label>
              <Input
                placeholder="webhook_notifications_sent_realtime_no_select_policy"
                value={form.internal_id}
                onChange={(e) => setForm({ ...form, internal_id: e.target.value })}
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Título do achado</Label>
              <Input
                value={form.finding_name}
                onChange={(e) => setForm({ ...form, finding_name: e.target.value })}
              />
            </div>
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Justificativa</Label>
            <Textarea
              rows={3}
              value={form.rationale}
              onChange={(e) => setForm({ ...form, rationale: e.target.value })}
              placeholder="Ex.: acesso restrito a admin é intencional; a tabela é log operacional fail-closed."
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label className="text-xs">Migração (caminho)</Label>
              <Input
                placeholder="supabase/migrations/2026...sql"
                value={form.migration_path}
                onChange={(e) => setForm({ ...form, migration_path: e.target.value })}
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Migração (link)</Label>
              <Input
                placeholder="https://github.com/..."
                value={form.migration_url}
                onChange={(e) => setForm({ ...form, migration_url: e.target.value })}
              />
            </div>
          </div>
          <Button size="sm" disabled={busy} onClick={() => void save()}>
            Salvar exceção
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Exceções registradas ({exceptions.length})</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>internal_id</TableHead>
                  <TableHead>Scanner</TableHead>
                  <TableHead>Justificativa</TableHead>
                  <TableHead>Migração</TableHead>
                  <TableHead>Decidido em</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {exceptions.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="font-mono text-xs">{r.internal_id}</TableCell>
                    <TableCell className="text-xs">{r.scanner_name}</TableCell>
                    <TableCell className="max-w-[320px] text-xs text-muted-foreground">
                      {r.rationale}
                    </TableCell>
                    <TableCell className="text-xs">
                      {r.migration_url ? (
                        <a className="underline" href={r.migration_url} target="_blank" rel="noreferrer">
                          {r.migration_path ?? "link"}
                        </a>
                      ) : (
                        (r.migration_path ?? "—")
                      )}
                    </TableCell>
                    <TableCell className="text-xs">
                      {new Date(r.decided_at).toLocaleString("pt-BR")}
                    </TableCell>
                    <TableCell className="text-right">
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-7 w-7"
                        onClick={async () => {
                          await delEx({ data: { id: r.id } });
                          await exQuery.refetch();
                        }}
                      >
                        <Trash2 className="h-3 w-3" />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
                {!exceptions.length && (
                  <TableRow>
                    <TableCell colSpan={6} className="py-8 text-center text-sm text-muted-foreground">
                      Nenhuma exceção registrada.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" asChild>
          <Link to="/admin/security-notify-prefs">
            <BellRing className="mr-1 h-3.5 w-3.5" /> Preferências de alerta do re-scan
          </Link>
        </Button>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <FileDiff className="h-4 w-4" /> Modo allowlist e relatório antes/depois
          </CardTitle>
          <CardDescription>
            Restrinja a análise a internal_ids específicos e compare o estado anterior com o atual.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <Textarea
            rows={3}
            placeholder="Um internal_id por linha (ou separados por vírgula)"
            value={allowlist}
            onChange={(e) => setAllowlist(e.target.value)}
          />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void runDiff()}>
              Gerar relatório
            </Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void saveBaseline()}>
              Registrar como linha de base
            </Button>
          </div>

          {diff && (
            <div className="space-y-2">
              <div className="flex flex-wrap gap-2">
                {Object.entries(diff.summary).map(([k, v]) => (
                  <Badge key={k} variant="secondary" className="text-[10px]">
                    {k}: {v as number}
                  </Badge>
                ))}
                {diff.missing.length > 0 && (
                  <Badge variant="outline" className="text-[10px]">
                    sem registro: {diff.missing.join(", ")}
                  </Badge>
                )}
              </div>
              <SecurityDiffExportButtons
                entries={diff.entries}
                allowlist={diff.allowlist}
                missing={diff.missing}
                summary={diff.summary as unknown as Record<string, number>}
              />

              <SecurityDiffSummaryCard entries={diff.entries} />



              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>internal_id</TableHead>
                      <TableHead>Antes</TableHead>
                      <TableHead>Depois</TableHead>
                      <TableHead>Mudança</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {diff.entries.map((e) => (
                      <TableRow key={e.internal_id}>
                        <TableCell className="font-mono text-xs">{e.internal_id}</TableCell>
                        <TableCell className="text-xs">
                          {e.before ? `${e.before.status} / ${e.before.severity}` : "—"}
                        </TableCell>
                        <TableCell className="text-xs">
                          {e.after ? `${e.after.status} / ${e.after.severity}` : "—"}
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant={
                              e.change === "fixed"
                                ? "default"
                                : e.change === "regressed"
                                  ? "destructive"
                                  : "secondary"
                            }
                            className="text-[10px]"
                          >
                            {e.change}
                          </Badge>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <SecurityFixReportCard />



      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <BellRing className="h-4 w-4" /> Avisos de achados novos
          </CardTitle>
          <CardDescription>
            Alerta quando um scan futuro traz achados fora da linha de base ({baseline.length}{" "}
            internal_id(s)) e das exceções registradas.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void checkNew(true)}>
              <RefreshCw className="mr-2 h-4 w-4" /> Verificar (prévia)
            </Button>
            <Button size="sm" disabled={busy} onClick={() => void checkNew(false)}>
              Verificar e notificar
            </Button>
          </div>

          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>internal_id</TableHead>
                  <TableHead>Severidade</TableHead>
                  <TableHead>Correlation id</TableHead>
                  <TableHead>Detectado</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {alerts.map((a) => (
                  <TableRow key={a.id as string}>
                    <TableCell className="font-mono text-xs">{a.internal_id}</TableCell>
                    <TableCell className="text-xs">{a.severity}</TableCell>
                    <TableCell className="font-mono text-[11px]">{a.correlation_id}</TableCell>
                    <TableCell className="text-xs">
                      {a.created_at ? new Date(a.created_at).toLocaleString("pt-BR") : "—"}
                    </TableCell>
                    <TableCell className="text-right">
                      {a.acknowledged_at ? (
                        <Badge variant="secondary" className="text-[10px]">
                          reconhecido
                        </Badge>
                      ) : (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={async () => {
                            await ackFn({ data: { ids: [a.id as string] } });
                            await alertQuery.refetch();
                          }}
                        >
                          Reconhecer
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
                {!alerts.length && (
                  <TableRow>
                    <TableCell colSpan={5} className="py-8 text-center text-sm text-muted-foreground">
                      Nenhum achado novo registrado.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
