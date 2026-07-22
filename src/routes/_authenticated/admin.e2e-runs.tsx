import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Loader2, PlayCircle, CheckCircle2, XCircle, Clock, MinusCircle, Download, FileJson, FileText } from "lucide-react";
import jsPDF from "jspdf";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { useRequireRole, AccessDeniedCard } from "@/lib/require-role";
import { rerunFailedModules } from "@/lib/e2e-runs.functions";
import { listE2ERuns } from "@/lib/e2e-runs.functions";
import { classifyFailure, labelForCategory } from "@/lib/e2e-failure-classifier";

export const Route = createFileRoute("/_authenticated/admin/e2e-runs")({
  head: () => ({
    meta: [
      { title: "E2E Runs — NerTracker" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: E2ERunsPage,
});

type Row = {
  id: string;
  suite: string;
  module: string;
  status: "pending" | "running" | "passed" | "failed" | "skipped";
  duration_ms: number | null;
  logs: string | null;
  screenshot_url: string | null;
  har_url: string | null;
  video_url: string | null;
  error_message: string | null;
  created_at: string;
};

const statusMeta: Record<Row["status"], { icon: any; cls: string; label: string }> = {
  pending: { icon: Clock, cls: "text-muted-foreground", label: "Pendente" },
  running: { icon: Loader2, cls: "text-blue-500 animate-spin", label: "Rodando" },
  passed: { icon: CheckCircle2, cls: "text-green-600", label: "Passou" },
  failed: { icon: XCircle, cls: "text-red-500", label: "Falhou" },
  skipped: { icon: MinusCircle, cls: "text-yellow-600", label: "Pulado" },
};

function E2ERunsPage() {
  const { allowed, loading } = useRequireRole("admin", { mode: "deny" });
  const list = useServerFn(listE2ERuns);
  const rerun = useServerFn(rerunFailedModules);
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<Row | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(true);

  async function reload() {
    setBusy(true);
    try {
      const res = await list();
      setRows(res.rows as Row[]);
    } catch (e: any) {
      toast.error(`Falha: ${e?.message ?? e}`);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!allowed) return;
    void reload();
    if (!autoRefresh) return;
    const id = setInterval(reload, 5000);
    return () => clearInterval(id);
  }, [allowed, autoRefresh]);

  const byModule = useMemo(() => {
    const groups = new Map<string, Row[]>();
    for (const r of rows) {
      if (!groups.has(r.module)) groups.set(r.module, []);
      groups.get(r.module)!.push(r);
    }
    return Array.from(groups.entries()).map(([module, items]) => {
      const total = items.length;
      const passed = items.filter((i) => i.status === "passed").length;
      const failed = items.filter((i) => i.status === "failed").length;
      const running = items.filter((i) => i.status === "running").length;
      const last = items[0];
      return { module, total, passed, failed, running, last };
    });
  }, [rows]);

  // Detecta último batch de reexecução (suite prefixada com "rerun:")
  const lastRerun = useMemo(() => {
    const rerunRows = rows.filter((r) => r.suite.startsWith("rerun:"));
    if (rerunRows.length === 0) return null;
    // Todos criados quase juntos: agrupa pelos primeiros ~30s
    const anchor = new Date(rerunRows[0].created_at).getTime();
    const batch = rerunRows.filter(
      (r) => Math.abs(anchor - new Date(r.created_at).getTime()) < 30_000,
    );
    const byCat: Record<string, number> = {};
    for (const r of batch) {
      if (r.status !== "failed") continue;
      const c = classifyFailure({ errorMessage: r.error_message, logs: r.logs });
      byCat[c.category] = (byCat[c.category] ?? 0) + 1;
    }
    return {
      created_at: rerunRows[0].created_at,
      modules: Array.from(new Set(batch.map((b) => b.module))),
      items: batch,
      failuresByCategory: byCat,
      totalFailed: batch.filter((b) => b.status === "failed").length,
    };
  }, [rows]);

  // Alertas de falha do cron security-rescan / smoke E2E
  const cronFailures = useMemo(() => {
    return rows
      .filter(
        (r) =>
          r.module === "security-smoke" &&
          r.status === "failed" &&
          Date.now() - new Date(r.created_at).getTime() < 24 * 60 * 60 * 1000,
      )
      .slice(0, 5);
  }, [rows]);

  function download(name: string, mime: string, content: string) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
  }

  function exportLastJson() {
    const last = rows[0];
    if (!last) return toast.error("Nenhuma execução para exportar.");
    download(`e2e-last-${last.id}.json`, "application/json", JSON.stringify(last, null, 2));
  }

  function exportLastPdf() {
    const last = rows[0];
    if (!last) return toast.error("Nenhuma execução para exportar.");
    const doc = new jsPDF({ unit: "pt", format: "a4" });
    let y = 40;
    doc.setFontSize(16);
    doc.text(`E2E Report — ${last.module}`, 40, y); y += 24;
    doc.setFontSize(10);
    const meta: [string, string][] = [
      ["Suite", last.suite],
      ["Status", last.status],
      ["Duração", last.duration_ms != null ? `${last.duration_ms} ms` : "—"],
      ["Criado", new Date(last.created_at).toLocaleString("pt-BR")],
      ["Screenshot", last.screenshot_url ?? "—"],
      ["HAR", last.har_url ?? "—"],
      ["Vídeo", last.video_url ?? "—"],
    ];
    for (const [k, v] of meta) { doc.text(`${k}: ${v}`, 40, y); y += 14; }
    if (last.error_message) {
      y += 8;
      doc.setFont("helvetica", "bold"); doc.text("Erro:", 40, y); y += 14;
      doc.setFont("helvetica", "normal");
      const lines = doc.splitTextToSize(last.error_message, 515);
      doc.text(lines, 40, y); y += lines.length * 12;
    }
    if (last.logs) {
      y += 8;
      doc.setFont("helvetica", "bold"); doc.text("Logs:", 40, y); y += 14;
      doc.setFont("helvetica", "normal");
      const lines = doc.splitTextToSize(last.logs.slice(0, 8000), 515);
      doc.text(lines, 40, y);
    }
    doc.save(`e2e-last-${last.id}.pdf`);
  }

  const lastRun = rows[0];

  async function handleRerunFailed() {
    setBusy(true);
    try {
      const r = await rerun();
      if (!r.modules || r.modules.length === 0) {
        toast.info("Nenhum módulo com falha na última execução.");
      } else {
        toast.success(
          `Reexecução enfileirada para ${r.modules.length} módulo(s): ${r.modules.join(", ")}. As mesmas seeds serão reaproveitadas.`,
        );
        await reload();
      }
    } catch (e: any) {
      toast.error(`Falha ao reexecutar: ${e?.message ?? e}`);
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
      <AccessDeniedCard description="A área de Execuções E2E é restrita a administradores. As checagens de RLS e authorization permanecem ativas no servidor — nenhuma execução pode ser lida ou registrada sem o papel adequado." />
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Execuções E2E"
        description="Progresso e resultado item a item dos testes end-to-end por módulo, incluindo logs, screenshots, HAR e vídeo."
      />

      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" onClick={reload} disabled={busy}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : <PlayCircle className="h-4 w-4 mr-1" />}
          Atualizar
        </Button>
        <Button variant="secondary" size="sm" onClick={handleRerunFailed} disabled={busy}>
          Reexecutar módulos que falharam
        </Button>
        <Button
          variant={autoRefresh ? "default" : "outline"}
          size="sm"
          onClick={() => setAutoRefresh((v) => !v)}
        >
          Auto-refresh {autoRefresh ? "ON" : "OFF"} (5s)
        </Button>
        <div className="ml-auto flex items-center gap-2">
          <span className="text-xs text-muted-foreground">Último relatório:</span>
          <Button size="sm" variant="outline" onClick={exportLastJson} disabled={!lastRun}>
            <FileJson className="h-4 w-4 mr-1" /> JSON
          </Button>
          <Button size="sm" variant="outline" onClick={exportLastPdf} disabled={!lastRun}>
            <FileText className="h-4 w-4 mr-1" /> PDF
          </Button>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {byModule.map((g) => (
          <Card key={g.module}>
            <CardHeader>
              <CardTitle className="text-base">{g.module}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              <div className="flex justify-between">
                <span>Total</span>
                <span className="font-semibold">{g.total}</span>
              </div>
              <div className="flex justify-between text-green-600">
                <span>Passou</span>
                <span className="font-semibold">{g.passed}</span>
              </div>
              <div className="flex justify-between text-red-500">
                <span>Falhou</span>
                <span className="font-semibold">{g.failed}</span>
              </div>
              {g.running > 0 && (
                <div className="flex justify-between text-blue-500">
                  <span>Rodando</span>
                  <span className="font-semibold">{g.running}</span>
                </div>
              )}
              {g.last && (
                <div className="text-xs text-muted-foreground pt-2 border-t">
                  Última: {new Date(g.last.created_at).toLocaleString("pt-BR")}
                </div>
              )}
            </CardContent>
          </Card>
        ))}
        {byModule.length === 0 && (
          <Card className="md:col-span-3">
            <CardContent className="py-8 text-center text-sm text-muted-foreground">
              Nenhuma execução registrada ainda. Rode <code>bunx playwright test</code> ou
              execute <code>e2e/auth.setup.ts</code> para começar; o reporter grava aqui via
              <code> recordE2ERun</code>.
            </CardContent>
          </Card>
        )}
      </div>

      {cronFailures.length > 0 && (
        <Card className="border-red-500/50 bg-red-500/5">
          <CardHeader>
            <CardTitle className="text-base text-red-600 dark:text-red-400">
              ⚠️ Falhas recentes no cron de segurança / smoke E2E
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <p className="text-muted-foreground">
              O cron <code>security-rescan</code> agenda um smoke E2E autenticado. Falhas nas últimas 24h:
            </p>
            <ul className="space-y-1">
              {cronFailures.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-2 rounded border border-red-500/40 bg-background/50 p-2">
                  <span className="text-xs">
                    {new Date(r.created_at).toLocaleString("pt-BR")} · <b>{r.suite}</b>
                  </span>
                  <Button size="sm" variant="ghost" onClick={() => setSelected(r)}>
                    Investigar
                  </Button>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      {lastRerun && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              Última reexecução ({new Date(lastRerun.created_at).toLocaleString("pt-BR")})
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="flex flex-wrap gap-2">
              {lastRerun.modules.map((m) => (
                <Badge key={m} variant="outline">{m}</Badge>
              ))}
            </div>
            {lastRerun.totalFailed > 0 && (
              <div>
                <div className="mb-1 text-xs font-medium">Falhas por categoria</div>
                <div className="flex flex-wrap gap-2">
                  {Object.entries(lastRerun.failuresByCategory).map(([cat, n]) => (
                    <Badge key={cat} className="bg-red-500/10 text-red-600">
                      {cat}: {n}
                    </Badge>
                  ))}
                </div>
              </div>
            )}
            <div className="grid gap-2 md:grid-cols-2">
              {lastRerun.items.map((r) => (
                <div key={r.id} className="rounded border border-border/60 p-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-medium">{r.module}</span>
                    <Badge variant="outline">{statusMeta[r.status].label}</Badge>
                  </div>
                  <div className="mt-1 flex flex-wrap gap-2">
                    {r.video_url && (
                      <a className="text-primary underline" href={r.video_url} target="_blank" rel="noreferrer">
                        vídeo
                      </a>
                    )}
                    {r.har_url && (
                      <a className="text-primary underline" href={r.har_url} target="_blank" rel="noreferrer">
                        HAR
                      </a>
                    )}
                    {r.screenshot_url && (
                      <a className="text-primary underline" href={r.screenshot_url} target="_blank" rel="noreferrer">
                        trace/screenshot
                      </a>
                    )}
                    <button className="ml-auto text-muted-foreground underline" onClick={() => setSelected(r)}>
                      detalhes
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}


      <Card>
        <CardHeader>
          <CardTitle>Histórico</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Status</TableHead>
                <TableHead>Módulo</TableHead>
                <TableHead>Suite</TableHead>
                <TableHead>Duração</TableHead>
                <TableHead>Criado</TableHead>
                <TableHead className="text-right">Detalhes</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => {
                const meta = statusMeta[r.status];
                const Icon = meta.icon;
                return (
                  <TableRow key={r.id}>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <Icon className={`h-4 w-4 ${meta.cls}`} />
                        <Badge variant="outline">{meta.label}</Badge>
                      </div>
                    </TableCell>
                    <TableCell className="font-medium">{r.module}</TableCell>
                    <TableCell className="text-xs">{r.suite}</TableCell>
                    <TableCell className="text-xs">
                      {r.duration_ms != null ? `${r.duration_ms} ms` : "—"}
                    </TableCell>
                    <TableCell className="text-xs">
                      {new Date(r.created_at).toLocaleString("pt-BR")}
                    </TableCell>
                    <TableCell className="text-right">
                      <Button variant="ghost" size="sm" onClick={() => setSelected(r)}>
                        Ver
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
              {rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={6} className="text-center py-8 text-sm text-muted-foreground">
                    Sem execuções.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Sheet open={!!selected} onOpenChange={(o) => !o && setSelected(null)}>
        <SheetContent className="max-w-2xl w-full sm:max-w-2xl overflow-y-auto">
          <SheetHeader>
            <SheetTitle>
              {selected?.module} — {selected?.suite}
            </SheetTitle>
          </SheetHeader>
          {selected && (
            <div className="space-y-4 mt-4 text-sm">
              <div>
                <div className="font-medium mb-1">Status</div>
                <Badge variant="outline">{statusMeta[selected.status].label}</Badge>
              </div>
              {selected.status === "failed" && (() => {
                const c = classifyFailure({
                  errorMessage: selected.error_message,
                  logs: selected.logs,
                });
                const tone =
                  c.category === "Auth"
                    ? "border-orange-500/50 bg-orange-500/10"
                    : c.category === "DB"
                    ? "border-purple-500/50 bg-purple-500/10"
                    : c.category === "Network"
                    ? "border-blue-500/50 bg-blue-500/10"
                    : c.category === "UI"
                    ? "border-pink-500/50 bg-pink-500/10"
                    : "border-muted bg-muted/40";
                return (
                  <div className={`rounded-md border p-3 ${tone}`}>
                    <div className="flex items-center justify-between">
                      <div className="font-medium">
                        Diagnóstico automático:{" "}
                        <span className="uppercase">{labelForCategory(c.category)}</span>
                      </div>
                      <Badge variant="outline">confiança: {c.confidence}</Badge>
                    </div>
                    {c.reasons.length > 0 && (
                      <ul className="mt-2 list-disc pl-5 text-xs">
                        {c.reasons.map((r) => (
                          <li key={r}>{r}</li>
                        ))}
                      </ul>
                    )}
                    {c.highlights.length > 0 && (
                      <div className="mt-2">
                        <div className="text-xs font-medium mb-1">Trechos relevantes</div>
                        <pre className="text-[11px] bg-background/60 p-2 rounded max-h-40 overflow-y-auto whitespace-pre-wrap">
                          {c.highlights.join("\n")}
                        </pre>
                      </div>
                    )}
                  </div>
                );
              })()}
              {selected.error_message && (
                <div>
                  <div className="font-medium mb-1 text-red-500">Erro</div>
                  <pre className="text-xs bg-red-500/10 p-3 rounded whitespace-pre-wrap">
                    {selected.error_message}
                  </pre>
                </div>
              )}
              {selected.logs && (
                <div>
                  <div className="font-medium mb-1">Logs</div>
                  <pre className="text-xs bg-muted p-3 rounded max-h-96 overflow-y-auto whitespace-pre-wrap">
                    {selected.logs}
                  </pre>
                </div>
              )}
              {selected.screenshot_url && (
                <div>
                  <div className="font-medium mb-1">Screenshot</div>
                  <img
                    src={selected.screenshot_url}
                    alt="screenshot"
                    className="w-full rounded border"
                  />
                </div>
              )}
              {(selected.har_url || selected.video_url) && (
                <div className="flex flex-wrap gap-2 pt-2 border-t">
                  {selected.har_url && (
                    <Button asChild size="sm" variant="outline">
                      <a href={selected.har_url} target="_blank" rel="noreferrer">
                        <Download className="h-4 w-4 mr-1" /> Baixar HAR
                      </a>
                    </Button>
                  )}
                  {selected.video_url && (
                    <Button asChild size="sm" variant="outline">
                      <a href={selected.video_url} target="_blank" rel="noreferrer">
                        <Download className="h-4 w-4 mr-1" /> Baixar vídeo
                      </a>
                    </Button>
                  )}
                </div>
              )}
            </div>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}
