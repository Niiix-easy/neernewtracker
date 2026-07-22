import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { FileDown, FileJson, RefreshCw } from "lucide-react";
import jsPDF from "jspdf";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { useRequireRole, AccessDeniedCard } from "@/lib/require-role";
import {
  getSecurityFindingsDiffForRun,
  listSecurityRescanRuns,
} from "@/lib/security-findings.functions";

export const Route = createFileRoute("/_authenticated/admin/security-diff-run")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Diff de segurança por execução — Admin" },
      { name: "description", content: "Exportar diff das findings de uma execução específica do cron security-rescan ou smoke E2E." },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: Page,
});

function download(name: string, mime: string, blob: Blob | string) {
  const url = URL.createObjectURL(typeof blob === "string" ? new Blob([blob], { type: mime }) : blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

function Page() {
  const role = useRequireRole("admin", { mode: "deny" });
  const listRuns = useServerFn(listSecurityRescanRuns);
  const getDiff = useServerFn(getSecurityFindingsDiffForRun);
  const [runId, setRunId] = useState<string>("__latest__");
  const [includeIgnored, setIncludeIgnored] = useState(true);

  const runsQ = useQuery({
    queryKey: ["admin", "security-diff-run", "runs"],
    queryFn: () => listRuns(),
    enabled: role.allowed,
  });

  const diffQ = useQuery({
    queryKey: ["admin", "security-diff-run", "diff", runId, includeIgnored],
    queryFn: () =>
      getDiff({
        data: {
          runId: runId === "__latest__" ? undefined : runId,
          includeIgnored,
        },
      }),
    enabled: role.allowed,
  });

  const diff = diffQ.data;
  const runs = runsQ.data?.rows ?? [];

  const filenameBase = useMemo(() => {
    const runLabel = diff?.run ? `${diff.run.module}-${diff.run.id.slice(0, 8)}` : "latest";
    const ts = (diff?.cutoff ?? new Date().toISOString()).replace(/[:.]/g, "-");
    return `security-diff_${runLabel}_${ts}`;
  }, [diff]);

  function exportJson() {
    if (!diff) return;
    download(`${filenameBase}.json`, "application/json", JSON.stringify(diff, null, 2));
  }

  function exportPdf() {
    if (!diff) return;
    const doc = new jsPDF();
    doc.setFontSize(14);
    doc.text("Diff de segurança — execução", 14, 18);
    doc.setFontSize(10);
    const lines: string[] = [
      `Cutoff: ${diff.cutoff}`,
      `Execução: ${diff.run ? diff.run.module + " · " + diff.run.status + " · " + diff.run.id : "(latest)"}`,
      `Incluir ignorados: ${diff.includeIgnored ? "sim" : "não"}`,
      `Checksum: ${diff.checksum}`,
      `Total atual: ${diff.total_current}   Total anterior: ${diff.total_previous}`,
      `Adicionados: ${diff.added.length}   Removidos: ${diff.removed.length}   Alterados: ${diff.changed.length}   Iguais: ${diff.unchanged}`,
      "",
      "Adicionados:",
      ...diff.added.map((r: any) => ` + [${r.severity}] ${r.internal_id} (${r.status})`),
      "",
      "Removidos:",
      ...diff.removed.map((r: any) => ` - ${r.internal_id} (era ${r.status})`),
      "",
      "Alterados:",
      ...diff.changed.map((c: any) => ` ~ ${c.current.internal_id} → ${c.fields.join(", ")}`),
    ];
    let y = 28;
    for (const l of lines) {
      if (y > 280) { doc.addPage(); y = 20; }
      doc.text(l.slice(0, 110), 14, y);
      y += 5;
    }
    doc.save(`${filenameBase}.pdf`);
  }

  if (!role.allowed) return <AccessDeniedCard />;

  return (
    <div className="space-y-4 p-4 md:p-6">
      <PageHeader
        title="Diff de segurança — execução específica"
        description="Selecione uma execução do cron security-rescan ou de um smoke E2E e exporte o diff com checksum."
      />
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Filtros</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-wrap items-end gap-3">
          <div className="min-w-[280px]">
            <Label className="text-xs">Execução</Label>
            <Select value={runId} onValueChange={setRunId}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__latest__">Mais recente (agora)</SelectItem>
                {runs.map((r) => (
                  <SelectItem key={r.id} value={r.id}>
                    {new Date(r.created_at).toLocaleString("pt-BR")} · {r.module} · {r.status}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-center gap-2">
            <Switch id="ign" checked={includeIgnored} onCheckedChange={setIncludeIgnored} />
            <Label htmlFor="ign" className="text-xs">Incluir ignorados</Label>
          </div>
          <Button variant="outline" size="sm" onClick={() => diffQ.refetch()} disabled={diffQ.isFetching}>
            <RefreshCw className={"mr-2 h-4 w-4 " + (diffQ.isFetching ? "animate-spin" : "")} />
            Recalcular
          </Button>
          <div className="ml-auto flex gap-2">
            <Button variant="outline" size="sm" onClick={exportJson} disabled={!diff}>
              <FileJson className="mr-2 h-4 w-4" /> JSON
            </Button>
            <Button variant="outline" size="sm" onClick={exportPdf} disabled={!diff}>
              <FileDown className="mr-2 h-4 w-4" /> PDF
            </Button>
          </div>
        </CardContent>
      </Card>

      {diff && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              Resultado <span className="ml-2 text-xs text-muted-foreground">checksum {diff.checksum.slice(0, 12)}…</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="flex flex-wrap gap-2">
              <Badge>Adicionados: {diff.added.length}</Badge>
              <Badge variant="outline">Removidos: {diff.removed.length}</Badge>
              <Badge className="bg-amber-500/15 text-amber-600">Alterados: {diff.changed.length}</Badge>
              <Badge variant="secondary">Iguais: {diff.unchanged}</Badge>
              <Badge variant="outline">Cutoff: {new Date(diff.cutoff).toLocaleString("pt-BR")}</Badge>
            </div>
            {diff.added.length > 0 && (
              <div>
                <div className="mb-1 text-xs font-medium">Adicionados</div>
                <ul className="space-y-1 text-xs">
                  {diff.added.map((r: any) => (
                    <li key={r.id}>+ <b>{r.internal_id}</b> · {r.severity} · {r.status}</li>
                  ))}
                </ul>
              </div>
            )}
            {diff.changed.length > 0 && (
              <div>
                <div className="mb-1 text-xs font-medium">Alterados</div>
                <ul className="space-y-1 text-xs">
                  {diff.changed.map((c: any) => (
                    <li key={c.current.id}>
                      ~ <b>{c.current.internal_id}</b> · {c.fields.join(", ")}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {diff.removed.length > 0 && (
              <div>
                <div className="mb-1 text-xs font-medium">Removidos</div>
                <ul className="space-y-1 text-xs">
                  {diff.removed.map((r: any) => (
                    <li key={r.id}>− {r.internal_id} (era {r.status})</li>
                  ))}
                </ul>
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
