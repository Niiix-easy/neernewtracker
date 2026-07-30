import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Download, FileJson, Filter, Loader2 } from "lucide-react";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { useRequireRole } from "@/lib/require-role";
import {
  AUDIT_MODULES,
  adminAuditFilename,
  adminAuditToCsv,
  adminAuditToJson,
  type AdminAuditEntry,
  type AdminAuditFilters,
  type AuditModule,
} from "@/lib/admin-action-audit";
import { listAdminActionAudit } from "@/lib/admin-action-audit.functions";

export const Route = createFileRoute("/_authenticated/admin/acoes-auditoria")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Auditoria de ações do Admin — exportação" },
      {
        name: "description",
        content:
          "Cancelamentos, retomadas, revalidações e ações manuais do Admin, com filtros por usuário, módulo e período e exportação em CSV/JSON.",
      },
      { property: "og:title", content: "Auditoria de ações do Admin" },
      {
        property: "og:description",
        content: "Trilha unificada de ações administrativas com exportação CSV/JSON.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: Page,
});

const MODULE_LABEL: Record<AuditModule, string> = {
  cancelamento: "Cancelamentos",
  retomada: "Retomadas",
  revalidacao: "Revalidações",
  acao_manual: "Ações manuais",
};

const toIso = (v: string) => (v ? new Date(v).toISOString() : null);

function Page() {
  const { allowed, loading } = useRequireRole("admin");
  const [userId, setUserId] = useState("");
  const [moduleF, setModuleF] = useState<"all" | AuditModule>("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [entries, setEntries] = useState<AdminAuditEntry[]>([]);
  const [applied, setApplied] = useState<AdminAuditFilters | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    try {
      const res = await listAdminActionAudit({
        data: {
          userId: userId.trim() || null,
          module: moduleF === "all" ? null : moduleF,
          from: toIso(from),
          to: toIso(to),
          limit: 1000,
        },
      });
      setEntries(res.entries);
      setApplied(res.filters);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao carregar auditoria");
    } finally {
      setBusy(false);
    }
  }, [userId, moduleF, from, to]);

  useEffect(() => {
    if (allowed) void load();
  }, [allowed, load]);

  function download(ext: "csv" | "json") {
    if (!entries.length) return toast.error("Nada para exportar com os filtros atuais.");
    const f: AdminAuditFilters = applied ?? {
      userId: null, module: null, from: null, to: null,
    };
    const body = ext === "csv" ? adminAuditToCsv(entries) : adminAuditToJson(entries, f);
    const blob = new Blob([body], {
      type: ext === "csv" ? "text/csv;charset=utf-8" : "application/json",
    });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = adminAuditFilename(ext, f);
    a.click();
    URL.revokeObjectURL(a.href);
    toast.success(`Auditoria exportada (${ext.toUpperCase()}) — ${entries.length} registros.`);
  }

  if (loading || !allowed) return null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Auditoria de ações do Admin"
        description="Cancelamentos, retomadas, revalidações e ações manuais em uma trilha única, exportável em CSV ou JSON."
      />

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <Filter className="h-4 w-4" /> Filtros
          </CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3 md:grid-cols-5">
          <div className="space-y-1">
            <Label>Usuário (ID)</Label>
            <Input
              placeholder="uuid do ator"
              value={userId}
              onChange={(e) => setUserId(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <Label>Módulo</Label>
            <Select value={moduleF} onValueChange={(v) => setModuleF(v as typeof moduleF)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos</SelectItem>
                {AUDIT_MODULES.map((m) => (
                  <SelectItem key={m} value={m}>{MODULE_LABEL[m]}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label>De</Label>
            <Input type="datetime-local" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label>Até</Label>
            <Input type="datetime-local" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
          <div className="flex items-end gap-2">
            <Button className="w-full" onClick={() => void load()} disabled={busy}>
              {busy ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : null} Aplicar
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex flex-wrap items-center gap-2 text-base">
            Registros <Badge variant="secondary">{entries.length}</Badge>
            <div className="ml-auto flex gap-2">
              <Button size="sm" variant="outline" onClick={() => download("csv")}>
                <Download className="mr-1 h-4 w-4" /> CSV
              </Button>
              <Button size="sm" variant="outline" onClick={() => download("json")}>
                <FileJson className="mr-1 h-4 w-4" /> JSON
              </Button>
            </div>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {entries.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nenhuma ação no recorte selecionado.</p>
          ) : (
            entries.slice(0, 300).map((e) => (
              <div key={e.id} className="rounded border p-3 text-xs space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="outline">{MODULE_LABEL[e.module]}</Badge>
                  <span className="font-mono">{e.action}</span>
                  {e.correlationId && (
                    <span className="font-mono text-muted-foreground">{e.correlationId}</span>
                  )}
                  <span className="ml-auto text-muted-foreground">
                    {new Date(e.createdAt).toLocaleString()}
                  </span>
                </div>
                <p className="text-muted-foreground break-all">
                  ator: {e.actorEmail ?? e.actorUserId ?? "—"} · alvo: {e.target ?? "—"}
                </p>
                {e.details && <p className="break-all">{e.details}</p>}
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}
