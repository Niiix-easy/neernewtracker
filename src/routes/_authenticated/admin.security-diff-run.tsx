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

      {diff && <SideBySide diff={diff} />}
    </div>
  );
}

const SEVERITIES = ["critical", "error", "warn", "info"] as const;
type Sev = typeof SEVERITIES[number];
type Kind = "added" | "removed" | "changed" | "unchanged";

function SideBySide({ diff }: { diff: any }) {
  const [sevFilter, setSevFilter] = useState<Record<Sev, boolean>>({
    critical: true, error: true, warn: true, info: true,
  });
  const [kindFilter, setKindFilter] = useState<Record<Kind, boolean>>({
    added: true, removed: true, changed: true, unchanged: false,
  });
  const [q, setQ] = useState("");

  const items = useMemo(() => {
    const acc: Array<{ kind: Kind; key: string; before: any | null; after: any | null; fields?: string[] }> = [];
    if (kindFilter.added) {
      for (const r of diff.added) acc.push({ kind: "added", key: `${r.scanner_name}:${r.internal_id}`, before: null, after: r });
    }
    if (kindFilter.removed) {
      for (const r of diff.removed) acc.push({ kind: "removed", key: `${r.scanner_name}:${r.internal_id}`, before: r, after: null });
    }
    if (kindFilter.changed) {
      for (const c of diff.changed) {
        acc.push({
          kind: "changed",
          key: `${c.current.scanner_name}:${c.current.internal_id}`,
          before: c.previous,
          after: c.current,
          fields: c.fields,
        });
      }
    }
    const needle = q.toLowerCase().trim();
    return acc.filter((it) => {
      const ref = it.after ?? it.before;
      if (!sevFilter[(ref?.severity as Sev) ?? "warn"]) return false;
      if (needle) {
        const hay = `${ref?.internal_id ?? ""} ${ref?.finding_name ?? ""} ${ref?.rationale ?? ""}`.toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
  }, [diff, sevFilter, kindFilter, q]);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">
          Lado a lado ({items.length}) <span className="ml-2 text-xs text-muted-foreground">antes / depois</span>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <Label className="text-xs">Severidade:</Label>
            {SEVERITIES.map((s) => (
              <label key={s} className="flex items-center gap-1 text-xs">
                <input
                  type="checkbox"
                  checked={sevFilter[s]}
                  onChange={(e) => setSevFilter((f) => ({ ...f, [s]: e.target.checked }))}
                />
                {s}
              </label>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <Label className="text-xs">Tipo:</Label>
            {(["added","removed","changed","unchanged"] as Kind[]).map((k) => (
              <label key={k} className="flex items-center gap-1 text-xs">
                <input
                  type="checkbox"
                  checked={kindFilter[k]}
                  onChange={(e) => setKindFilter((f) => ({ ...f, [k]: e.target.checked }))}
                />
                {k}
              </label>
            ))}
          </div>
          <input
            className="ml-auto rounded border bg-background px-2 py-1 text-xs"
            placeholder="Buscar por id, nome, motivo..."
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>

        <div className="max-h-[70vh] space-y-2 overflow-y-auto">
          {items.map((it, i) => (
            <div key={i} className="grid grid-cols-1 gap-2 rounded-md border p-2 md:grid-cols-2">
              <Side title="Antes" data={it.before} highlight={it.kind === "changed" ? it.fields : undefined} tone="prev" />
              <Side title="Depois" data={it.after} highlight={it.kind === "changed" ? it.fields : undefined} tone="cur" />
              <div className="col-span-full flex items-center justify-between text-[10px] text-muted-foreground">
                <div>
                  <Badge variant="outline" className="mr-1 text-[10px]">{it.kind}</Badge>
                  <span className="font-mono">{it.key}</span>
                </div>
                {it.fields && <div>Campos alterados: {it.fields.join(", ")}</div>}
              </div>
            </div>
          ))}
          {items.length === 0 && (
            <div className="p-6 text-center text-sm text-muted-foreground">
              Nenhum item para os filtros atuais.
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

function Side({
  title,
  data,
  highlight,
  tone,
}: {
  title: string;
  data: any | null;
  highlight?: string[];
  tone: "prev" | "cur";
}) {
  const hl = new Set(highlight ?? []);
  const bg = tone === "prev" ? "bg-red-500/5" : "bg-emerald-500/5";
  return (
    <div className={`rounded border p-2 ${bg}`}>
      <div className="mb-1 text-[10px] font-medium uppercase text-muted-foreground">{title}</div>
      {!data ? (
        <div className="text-xs italic text-muted-foreground">— ausente —</div>
      ) : (
        <div className="space-y-1 text-xs">
          <div><b>{data.internal_id}</b> · {data.finding_name ?? ""}</div>
          <div className={hl.has("severity") ? "font-semibold text-amber-600" : ""}>
            severidade: {data.severity}
          </div>
          <div className={hl.has("status") ? "font-semibold text-amber-600" : ""}>
            status: {data.status}
          </div>
          <div className={hl.has("rationale") ? "font-semibold text-amber-600" : ""}>
            motivo: <span className="text-muted-foreground">{data.rationale ?? "—"}</span>
          </div>
          <div className="text-[10px] text-muted-foreground">
            {data.handled_at ? new Date(data.handled_at).toLocaleString("pt-BR") : ""}
          </div>
        </div>
      )}
    </div>
  );
}

