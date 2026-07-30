import { useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  buildDiffCsv,
  diffCounts,
  diffRuns,
  filterRuns,
  normalizeSnapshot,
  pickPreviousRun,
  searchAndSortDiff,
  type DiffChange,
  type ScanRunRow,
} from "@/lib/security-scan-history";
import { downloadTextFile } from "@/lib/security-scan-view";
import { listScanRuns, recordScanRun } from "@/lib/security-scan-ops.functions";

const CHANGES: Array<{ value: DiffChange | "all"; label: string }> = [
  { value: "all", label: "Todas as mudanças" },
  { value: "added", label: "Adicionados" },
  { value: "removed", label: "Removidos" },
  { value: "severity_changed", label: "Severidade alterada" },
  { value: "accepted", label: "Aceitos" },
  { value: "unaccepted", label: "Aceite revogado" },
  { value: "unchanged", label: "Sem mudança" },
];

export function SecurityScanHistoryCard({ enabled }: { enabled: boolean }) {
  const list = useServerFn(listScanRuns);
  const record = useServerFn(recordScanRun);
  const [runs, setRuns] = useState<ScanRunRow[]>([]);
  const [runQuery, setRunQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [diffQuery, setDiffQuery] = useState("");
  const [change, setChange] = useState<DiffChange | "all">("all");
  const [sort, setSort] = useState<"severity" | "internal_id" | "change">("severity");
  const [busy, setBusy] = useState(false);

  async function refresh() {
    try {
      const res: any = await list({ data: { limit: 50 } });
      const rows = (res.runs ?? []) as ScanRunRow[];
      setRuns(rows);
      setSelectedId((cur) => cur ?? rows[0]?.id ?? null);
    } catch {
      /* silencioso */
    }
  }

  useEffect(() => {
    if (enabled) void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled]);

  const filteredRuns = useMemo(() => filterRuns(runs, { query: runQuery }), [runs, runQuery]);
  const current = runs.find((r) => r.id === selectedId) ?? null;
  const previous = selectedId ? pickPreviousRun(runs, selectedId) : null;

  const diff = useMemo(() => {
    if (!current) return [];
    return diffRuns(normalizeSnapshot(previous?.snapshot), normalizeSnapshot(current.snapshot));
  }, [current, previous]);

  const shown = useMemo(
    () => searchAndSortDiff(diff, { query: diffQuery, change, sort }),
    [diff, diffQuery, change, sort],
  );
  const counts = diffCounts(diff);

  async function snapshotNow() {
    setBusy(true);
    try {
      const res: any = await record({
        data: {
          source: "manual",
          appUrl: typeof window !== "undefined" ? window.location.origin : undefined,
        },
      });
      toast.success(
        `Execução registrada: ${res.remaining} restante(s), ${res.newFindings.length} novo(s)`,
        { description: `Correlation: ${res.correlationId}` },
      );
      setSelectedId(null);
      await refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao registrar execução");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Histórico de execuções</CardTitle>
        <CardDescription>
          Navegue por execuções anteriores e compare o antes/depois por internal_id.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <Input
            className="h-9 w-56"
            placeholder="Buscar por correlation id…"
            value={runQuery}
            onChange={(e) => setRunQuery(e.target.value)}
          />
          <Button size="sm" variant="outline" onClick={() => void refresh()}>
            Atualizar
          </Button>
          <Button size="sm" onClick={snapshotNow} disabled={busy}>
            {busy ? "Registrando…" : "Registrar execução agora"}
          </Button>
        </div>

        <div className="grid gap-4 lg:grid-cols-[280px_1fr]">
          <ScrollArea className="h-80 rounded-md border">
            <div className="divide-y">
              {filteredRuns.length === 0 && (
                <p className="p-4 text-sm text-muted-foreground">Nenhuma execução registrada ainda.</p>
              )}
              {filteredRuns.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setSelectedId(r.id)}
                  className={`w-full px-3 py-2 text-left text-xs hover:bg-muted ${
                    r.id === selectedId ? "bg-muted" : ""
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium">{new Date(r.started_at).toLocaleString("pt-BR")}</span>
                    <Badge variant="secondary">{r.source}</Badge>
                  </div>
                  <p className="mt-1 text-muted-foreground">
                    {r.remaining_findings} restante(s) de {r.total_findings}
                  </p>
                  <code className="text-[10px] text-muted-foreground">{r.correlation_id}</code>
                </button>
              ))}
            </div>
          </ScrollArea>

          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <Input
                className="h-9 w-48"
                placeholder="Buscar internal_id…"
                value={diffQuery}
                onChange={(e) => setDiffQuery(e.target.value)}
              />
              <Select value={change} onValueChange={(v) => setChange(v as DiffChange | "all")}>
                <SelectTrigger className="h-9 w-52">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CHANGES.map((c) => (
                    <SelectItem key={c.value} value={c.value}>
                      {c.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={sort} onValueChange={(v) => setSort(v as typeof sort)}>
                <SelectTrigger className="h-9 w-44">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="severity">Ordenar por severidade</SelectItem>
                  <SelectItem value="internal_id">Ordenar por internal_id</SelectItem>
                  <SelectItem value="change">Ordenar por mudança</SelectItem>
                </SelectContent>
              </Select>
              <Button
                size="sm"
                variant="outline"
                disabled={!shown.length}
                onClick={() =>
                  downloadTextFile(
                    `security-diff-${current?.correlation_id ?? "run"}.csv`,
                    buildDiffCsv(shown),
                    "text/csv",
                  )
                }
              >
                Baixar CSV do diff
              </Button>
            </div>

            <div className="flex flex-wrap gap-2 text-xs">
              <Badge variant="destructive">Adicionados: {counts.added}</Badge>
              <Badge variant="secondary">Removidos: {counts.removed}</Badge>
              <Badge variant="secondary">Severidade: {counts.severity_changed}</Badge>
              <Badge variant="secondary">Aceitos: {counts.accepted}</Badge>
              <Badge variant="outline">Sem mudança: {counts.unchanged}</Badge>
            </div>

            <ScrollArea className="h-56 rounded-md border">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-background">
                  <tr className="border-b text-left">
                    <th className="p-2">internal_id</th>
                    <th className="p-2">Mudança</th>
                    <th className="p-2">Antes</th>
                    <th className="p-2">Depois</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.length === 0 && (
                    <tr>
                      <td colSpan={4} className="p-4 text-muted-foreground">
                        Sem diferenças para os filtros atuais.
                      </td>
                    </tr>
                  )}
                  {shown.map((row) => (
                    <tr key={row.internal_id} className="border-b">
                      <td className="p-2 font-mono">{row.internal_id}</td>
                      <td className="p-2">{row.change}</td>
                      <td className="p-2 text-muted-foreground">
                        {row.before_severity ? `${row.before_severity}/${row.before_status ?? "-"}` : "—"}
                      </td>
                      <td className="p-2">
                        {row.after_severity ? `${row.after_severity}/${row.after_status ?? "-"}` : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </ScrollArea>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
