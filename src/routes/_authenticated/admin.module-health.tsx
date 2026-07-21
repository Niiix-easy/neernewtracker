import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CheckCircle2, XCircle, AlertTriangle, HelpCircle, RefreshCw, PlayCircle, Radio, ExternalLink, History } from "lucide-react";
import { useRequireRole } from "@/lib/require-role";
import { listModuleHealth, runIsolationProbe, listIsolationRuns } from "@/lib/module-health.functions";

type ModuleStatus = "ok" | "degraded" | "down" | "unknown";
type Report = {
  id: string;
  label: string;
  status: ModuleStatus;
  lastCheckedAt: string;
  lastError: string | null;
  latencyMs: number | null;
  detail?: string;
  lastDeliveryId?: string | null;
};

export const Route = createFileRoute("/_authenticated/admin/module-health")({
  head: () => ({ meta: [{ title: "Saúde dos módulos — Admin" }, { name: "robots", content: "noindex" }] }),
  component: ModuleHealthPage,
  errorComponent: ({ error }) => <div className="p-6 text-sm text-destructive">Erro: {error.message}</div>,
  notFoundComponent: () => <div className="p-6">Não encontrado</div>,
});

function statusBadge(s: ModuleStatus) {
  if (s === "ok") return <Badge className="bg-emerald-500/15 text-emerald-600"><CheckCircle2 className="mr-1 h-3 w-3" />Saudável</Badge>;
  if (s === "degraded") return <Badge className="bg-amber-500/15 text-amber-700"><AlertTriangle className="mr-1 h-3 w-3" />Degradado</Badge>;
  if (s === "down") return <Badge variant="destructive"><XCircle className="mr-1 h-3 w-3" />Fora do ar</Badge>;
  return <Badge variant="secondary"><HelpCircle className="mr-1 h-3 w-3" />Desconhecido</Badge>;
}

function ModuleHealthPage() {
  const { allowed, loading } = useRequireRole("admin");
  const qc = useQueryClient();
  const fetchHealth = useServerFn(listModuleHealth);
  const probe = useServerFn(runIsolationProbe);
  const fetchRuns = useServerFn(listIsolationRuns);

  const [sseState, setSseState] = useState<"connecting" | "live" | "offline">("connecting");
  const [target, setTarget] = useState<string>("fiscal");
  const [mode, setMode] = useState<"down" | "degraded">("down");
  const [probeResult, setProbeResult] = useState<any>(null);

  const q = useQuery({
    queryKey: ["module-health"],
    queryFn: () => fetchHealth() as Promise<Report[]>,
    enabled: allowed,
    refetchInterval: 30_000,
  });

  const runsQ = useQuery({
    queryKey: ["isolation-runs"],
    queryFn: () => fetchRuns({ data: { limit: 20 } }) as Promise<any[]>,
    enabled: allowed,
    refetchInterval: 30_000,
  });

  useEffect(() => {
    if (!allowed) return;
    let es: EventSource | null = null;
    try {
      es = new EventSource("/api/public/module-health-stream");
      es.addEventListener("hello", () => setSseState("live"));
      es.addEventListener("tick", () => {
        setSseState("live");
        qc.invalidateQueries({ queryKey: ["module-health"] });
      });
      es.onerror = () => setSseState("offline");
    } catch {
      setSseState("offline");
    }
    return () => { es?.close(); };
  }, [allowed, qc]);

  const probeM = useMutation({
    mutationFn: () => probe({ data: { target: target as any, mode } }),
    onSuccess: (res: any) => {
      setProbeResult(res);
      if (res.isolated) toast.success("Isolamento OK — demais módulos continuam funcionais.");
      else toast.error(`Módulos afetados em cascata: ${res.failedOthers.join(", ")}`);
      runsQ.refetch();
    },
    onError: (e: any) => toast.error(e?.message ?? "Falha no probe"),
  });

  if (loading) return <div className="p-6 text-sm text-muted-foreground">Carregando…</div>;
  if (!allowed) return null;

  const reports = q.data ?? [];
  const ok = reports.filter((r) => r.status === "ok").length;
  const degraded = reports.filter((r) => r.status === "degraded").length;
  const down = reports.filter((r) => r.status === "down").length;

  return (
    <div className="p-6 space-y-6">
      <PageHeader
        title="Saúde dos módulos"
        description="Status em tempo real (SSE) de cada subsistema. Cada módulo é isolado — falha em um não derruba os demais."
      />

      <div className="flex items-center gap-3 text-xs text-muted-foreground">
        <Radio className={`h-3 w-3 ${sseState === "live" ? "text-emerald-500 animate-pulse" : sseState === "offline" ? "text-destructive" : "text-muted-foreground"}`} />
        SSE: {sseState}
        <Button size="sm" variant="ghost" className="ml-auto" onClick={() => q.refetch()}>
          <RefreshCw className={`mr-1 h-3 w-3 ${q.isFetching ? "animate-spin" : ""}`} /> Atualizar
        </Button>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <StatBox label="Total" value={reports.length} />
        <StatBox label="Saudáveis" value={ok} tone="ok" />
        <StatBox label="Degradados" value={degraded} tone="warn" />
        <StatBox label="Fora do ar" value={down} tone="bad" />
      </div>

      <Card>
        <CardHeader><CardTitle className="text-base">Módulos</CardTitle></CardHeader>
        <CardContent className="space-y-2">
          {reports.length === 0 && !q.isLoading && (
            <p className="text-sm text-muted-foreground">Sem dados.</p>
          )}
          {reports.map((r) => (
            <div key={r.id} className="flex items-start justify-between gap-3 rounded-md border p-3">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="font-medium text-sm">{r.label}</span>
                  {statusBadge(r.status)}
                </div>
                <div className="mt-1 text-xs text-muted-foreground">
                  Último check: {new Date(r.lastCheckedAt).toLocaleString("pt-BR")}
                  {r.latencyMs != null && <> · {r.latencyMs}ms</>}
                  {r.detail && <> · {r.detail}</>}
                </div>
                {r.lastError && (
                  <div className="mt-1 rounded bg-destructive/10 p-2 text-[11px] text-destructive break-words">
                    {r.lastError}
                  </div>
                )}
              </div>
              {r.id === "fiscal" && r.lastDeliveryId && (
                <Button asChild size="sm" variant="outline">
                  <Link
                    to="/admin/fiscal-sefaz"
                    search={{ deliveryId: r.lastDeliveryId!, deliveryIdMode: "exact", onlyErrors: true }}
                  >
                    <ExternalLink className="mr-1 h-3 w-3" /> Ver logs
                  </Link>
                </Button>
              )}
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Teste de isolamento</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-xs text-muted-foreground">
            Simula uma falha em um único módulo (sem alterar dados nem produção). O resultado mostra
            se os demais módulos continuam saudáveis — provando o fail-soft entre subsistemas.
          </p>
          <div className="flex flex-wrap gap-2">
            <Select value={target} onValueChange={setTarget}>
              <SelectTrigger className="w-[200px]"><SelectValue /></SelectTrigger>
              <SelectContent>
                {reports.map((r) => <SelectItem key={r.id} value={r.id}>{r.label}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={mode} onValueChange={(v: any) => setMode(v)}>
              <SelectTrigger className="w-[160px]"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="down">Simular fora do ar</SelectItem>
                <SelectItem value="degraded">Simular degradado</SelectItem>
              </SelectContent>
            </Select>
            <Button onClick={() => probeM.mutate()} disabled={probeM.isPending}>
              <PlayCircle className="mr-1 h-4 w-4" /> Executar probe
            </Button>
          </div>
          {probeResult && (
            <div className={`rounded border p-3 text-xs ${probeResult.isolated ? "bg-emerald-500/5 border-emerald-500/40" : "bg-destructive/5 border-destructive/40"}`}>
              <div className="font-medium">
                {probeResult.isolated
                  ? `✅ Isolamento verificado: falha em "${probeResult.target}" não afetou os demais módulos.`
                  : `❌ Cascata detectada em: ${probeResult.failedOthers.join(", ")}`}
              </div>
              <div className="mt-2 grid gap-1">
                {(probeResult.reports as Report[]).map((r) => (
                  <div key={r.id} className="flex items-center justify-between">
                    <span className="text-muted-foreground">{r.label}</span>
                    {statusBadge(r.status)}
                  </div>
                ))}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <History className="h-4 w-4" /> Histórico de probes
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {(runsQ.data ?? []).length === 0 && (
            <p className="text-xs text-muted-foreground">Nenhum probe executado ainda.</p>
          )}
          {(runsQ.data ?? []).map((r: any) => (
            <div key={r.id} className="rounded border p-3 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono">{new Date(r.created_at).toLocaleString("pt-BR")}</span>
                <Badge variant="outline">{r.target}</Badge>
                <Badge variant="secondary">{r.mode}</Badge>
                {r.isolated
                  ? <Badge className="bg-emerald-500/15 text-emerald-600">Isolado</Badge>
                  : <Badge variant="destructive">Cascata: {(r.failed_others ?? []).join(", ") || "—"}</Badge>}
                <Button
                  size="sm" variant="ghost" className="ml-auto"
                  onClick={() => { setTarget(r.target); setMode(r.mode); probeM.mutate(); }}
                >
                  <PlayCircle className="mr-1 h-3 w-3" /> Reexecutar
                </Button>
              </div>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}


function StatBox({ label, value, tone }: { label: string; value: number; tone?: "ok" | "warn" | "bad" }) {
  const cls = tone === "ok" ? "text-emerald-600" : tone === "warn" ? "text-amber-600" : tone === "bad" ? "text-destructive" : "";
  return (
    <Card>
      <CardContent className="p-4">
        <div className="text-xs uppercase tracking-wide text-muted-foreground">{label}</div>
        <div className={`mt-1 text-2xl font-semibold ${cls}`}>{value}</div>
      </CardContent>
    </Card>
  );
}
