import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  RefreshCw,
  PlayCircle,
  AlertTriangle,
  CheckCircle2,
  ShieldCheck,
  ExternalLink,
  RotateCw,
  Radio,
  Clock,
  BarChart3,
  Pause,
  Play,
  History,
  BellRing,
  FlaskConical,
} from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useRequireRole, AccessDeniedCard } from "@/lib/require-role";
import {
  listMarketplaceIntegrationStatus,
  listMarketplaceFailureStats,
  triggerMarketplaceSyncNow,
  retryMarketplaceIntegration,
} from "@/lib/marketplace-status.functions";
import { setMarketplaceAutoSyncPaused, bulkSetAutoSyncPaused } from "@/lib/marketplace-controls.functions";
import { Checkbox } from "@/components/ui/checkbox";
import { Wrench } from "lucide-react";


export const Route = createFileRoute("/_authenticated/admin/marketplace-status")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Status auto-sync marketplaces — Admin" },
      { name: "description", content: "Status por integração da sincronização automática de marketplaces." },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: Page,
});

const BACKOFF_MINUTES = [2, 8, 32, 128];
function backoffReason(attempt: number, maxAttempts: number): string {
  if (attempt >= maxAttempts) return "Tentativas esgotadas";
  const idx = Math.min(Math.max(attempt - 1, 0), BACKOFF_MINUTES.length - 1);
  const mins = BACKOFF_MINUTES[idx];
  return `Backoff exponencial · tentativa ${attempt}/${maxAttempts} · +${mins}min`;
}

function formatEta(iso: string | null | undefined): string {
  if (!iso) return "—";
  const diffMs = new Date(iso).getTime() - Date.now();
  if (diffMs <= 0) return "agora";
  const mins = Math.round(diffMs / 60_000);
  if (mins < 60) return `em ${mins}min`;
  const hrs = Math.round(mins / 60);
  return `em ${hrs}h`;
}

type RetryParams = {
  scope: "incremental" | "full" | "orders_only" | "products_only";
  batchSize: number;
  seed: string;
  reason: string;
  simulate: boolean;
};

type SimulationResult = {
  ok: boolean;
  validations: { field: string; ok: boolean; message: string }[];
  params: Record<string, unknown>;
};

function Page() {
  const role = useRequireRole("admin", { mode: "deny" });
  const listFn = useServerFn(listMarketplaceIntegrationStatus);
  const statsFn = useServerFn(listMarketplaceFailureStats);
  const triggerFn = useServerFn(triggerMarketplaceSyncNow);
  const retryFn = useServerFn(retryMarketplaceIntegration);
  const pauseFn = useServerFn(setMarketplaceAutoSyncPaused);
  const bulkPauseFn = useServerFn(bulkSetAutoSyncPaused);
  const [q, setQ] = useState("");
  const [live, setLive] = useState(true);
  const [sseStatus, setSseStatus] = useState<"connecting" | "open" | "polling">("connecting");
  const [retrying, setRetrying] = useState<string | null>(null);
  const [pausingId, setPausingId] = useState<string | null>(null);
  const [pauseTarget, setPauseTarget] = useState<null | { connectionId: string; platform: string; label: string; paused: boolean }>(null);
  const [pauseReason, setPauseReason] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkOpen, setBulkOpen] = useState<null | { paused: boolean }>(null);
  const [bulkReason, setBulkReason] = useState("");
  const [bulkBusy, setBulkBusy] = useState(false);
  const [retryTarget, setRetryTarget] = useState<null | { connectionId: string; platform: string; label: string }>(null);
  const [retryParams, setRetryParams] = useState<RetryParams>({
    scope: "incremental",
    batchSize: 100,
    seed: "",
    reason: "",
    simulate: false,
  });
  const [simResult, setSimResult] = useState<SimulationResult | null>(null);
  const { data, refetch, isFetching, dataUpdatedAt } = useQuery({
    queryKey: ["admin", "marketplace-status"],
    queryFn: () => listFn(),
    // Fallback polling quando SSE não está aberto
    refetchInterval: live && sseStatus !== "open" ? 8_000 : false,
    enabled: role.allowed,
  });
  const stats = useQuery({
    queryKey: ["admin", "marketplace-failure-stats"],
    queryFn: () => statsFn(),
    refetchInterval: live && sseStatus !== "open" ? 15_000 : false,
    enabled: role.allowed,
  });

  // SSE — atualiza sob demanda em vez de polling puro
  const esRef = useRef<EventSource | null>(null);
  useEffect(() => {
    if (!role.allowed || !live || typeof window === "undefined") return;
    try {
      const es = new EventSource("/api/public/marketplace-status-stream");
      esRef.current = es;
      setSseStatus("connecting");
      es.addEventListener("hello", () => setSseStatus("open"));
      es.addEventListener("tick", () => {
        refetch();
        stats.refetch();
      });
      es.onerror = () => {
        setSseStatus("polling");
        try { es.close(); } catch { /* noop */ }
      };
      return () => {
        try { es.close(); } catch { /* noop */ }
        esRef.current = null;
      };
    } catch {
      setSseStatus("polling");
    }
  }, [role.allowed, live, refetch, stats]);


  const rows = useMemo(() => {
    const all = data?.rows ?? [];
    if (!q.trim()) return all;
    const needle = q.toLowerCase();
    return all.filter((r) =>
      [r.platform, r.account_label, r.status, r.error_message ?? ""].some((v) =>
        (v as string).toLowerCase().includes(needle),
      ),
    );
  }, [data, q]);

  if (!role.allowed) return <AccessDeniedCard />;

  const openRetry = (r: { connectionId: string; platform: string; account_label: string }) => {
    setRetryTarget({ connectionId: r.connectionId, platform: r.platform, label: r.account_label });
    setRetryParams({ scope: "incremental", batchSize: 100, seed: "", reason: "", simulate: false });
    setSimResult(null);
  };
  const confirmRetry = async () => {
    if (!retryTarget) return;
    setRetrying(retryTarget.connectionId);
    try {
      const res = await retryFn({
        data: {
          connectionId: retryTarget.connectionId,
          scope: retryParams.scope,
          batchSize: retryParams.batchSize,
          seed: retryParams.seed || undefined,
          reason: retryParams.reason || undefined,
          simulate: retryParams.simulate,
        },
      });
      if (retryParams.simulate) {
        setSimResult({ ok: !!res.ok, validations: res.validations ?? [], params: res.params ?? {} });
        if (res.ok) toast.success("Simulação OK — parâmetros válidos, sem executar sync.");
        else toast.warning("Simulação com avisos — revise os itens sinalizados.");
      } else {
        toast.success(`Retry agendado (run ${String(res.runId ?? "").slice(0, 8)}…). Cron processará em breve.`);
        setRetryTarget(null);
        refetch();
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao agendar retry");
    } finally {
      setRetrying(null);
    }
  };

  const confirmPause = async () => {
    if (!pauseTarget) return;
    setPausingId(pauseTarget.connectionId);
    try {
      await pauseFn({
        data: {
          connectionId: pauseTarget.connectionId,
          paused: !pauseTarget.paused,
          reason: pauseReason || undefined,
        },
      });
      toast.success(pauseTarget.paused ? "Auto-sync retomado." : "Auto-sync pausado.");
      setPauseTarget(null);
      setPauseReason("");
      refetch();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao alterar pausa");
    } finally {
      setPausingId(null);
    }
  };

  const runBulk = async () => {
    if (!bulkOpen || selectedIds.length === 0) return;
    setBulkBusy(true);
    try {
      const out = await bulkPauseFn({
        data: { connectionIds: selectedIds, paused: bulkOpen.paused, reason: bulkReason || undefined },
      });
      toast.success(`${out.updated} integrações ${bulkOpen.paused ? "pausadas" : "retomadas"}.`);
      setBulkOpen(null);
      setBulkReason("");
      setSelectedIds([]);
      refetch();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha na ação em lote");
    } finally {
      setBulkBusy(false);
    }
  };

  return (
    <div className="space-y-4 p-4 md:p-6">
      <PageHeader
        title="Status de auto-sync por marketplace"
        description="Sincronização automática (a cada 15 minutos via cron) e execuções manuais recentes."
      />

      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-2">
          <CardTitle className="text-base flex items-center gap-2">
            <BarChart3 className="h-4 w-4" /> Falhas por categoria
            <span className="text-xs text-muted-foreground font-normal">
              (24h: {stats.data?.total24h ?? 0} · 7d: {stats.data?.total7d ?? 0})
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-2 gap-2 md:grid-cols-6">
            {(stats.data?.categories ?? ["auth", "rate_limit", "timeout", "validation", "network", "other"]).map((c) => {
              const v24 = stats.data?.stats24h?.[c] ?? 0;
              const v7 = stats.data?.stats7d?.[c] ?? 0;
              return (
                <div key={c} className="rounded-md border p-3">
                  <div className="text-xs uppercase text-muted-foreground">{c}</div>
                  <div className="text-lg font-semibold">
                    {v24}
                    <span className="ml-1 text-xs font-normal text-muted-foreground">/24h</span>
                  </div>
                  <div className="text-xs text-muted-foreground">7d: {v7}</div>
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-2">
          <CardTitle className="text-base flex items-center gap-2">
            Integrações ({rows.length})
            {live && (
              <Badge variant="outline" className="gap-1 text-emerald-600">
                <Radio className="h-3 w-3 animate-pulse" />
                {sseStatus === "open" ? "Ao vivo (SSE)" : sseStatus === "connecting" ? "Conectando…" : "Ao vivo (polling)"}
              </Badge>
            )}
            {dataUpdatedAt ? (
              <span className="text-xs text-muted-foreground font-normal">
                atualizado {new Date(dataUpdatedAt).toLocaleTimeString("pt-BR")}
              </span>
            ) : null}
          </CardTitle>
          <div className="flex items-center gap-2">
            <Input placeholder="Buscar..." value={q} onChange={(e) => setQ(e.target.value)} className="w-56" />
            <Button variant="outline" size="sm" onClick={() => setLive((v) => !v)}>
              <Radio className={"mr-2 h-4 w-4 " + (live ? "text-emerald-600" : "")} />
              {live ? "Pausar" : "Ao vivo"}
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link to="/admin/marketplace-credential-audit">
                <ShieldCheck className="mr-2 h-4 w-4" /> Auditoria credenciais
              </Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link to="/admin/marketplace-alert-configs">
                <BellRing className="mr-2 h-4 w-4" /> Alertas
              </Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link to="/admin/marketplace-maintenance">
                <Wrench className="mr-2 h-4 w-4" /> Manutenção
              </Link>
            </Button>
            <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching}>
              <RefreshCw className={"mr-2 h-4 w-4 " + (isFetching ? "animate-spin" : "")} />
              Atualizar
            </Button>
            <Button
              size="sm"
              onClick={async () => {
                await triggerFn();
                toast.success("Auto-sync registrado. Próximo ciclo do cron o processará.");
                refetch();
              }}
            >
              <PlayCircle className="mr-2 h-4 w-4" /> Rodar agora
            </Button>
          </div>
        </CardHeader>


        <CardContent>
          {selectedIds.length > 0 && (
            <div className="mb-2 flex items-center gap-2 rounded-md border bg-muted/40 p-2 text-sm">
              <span className="text-muted-foreground">{selectedIds.length} selecionadas</span>
              <div className="flex-1" />
              <Button size="sm" variant="outline" onClick={() => setBulkOpen({ paused: true })}>
                <Pause className="mr-1 h-3 w-3" /> Pausar selecionadas
              </Button>
              <Button size="sm" variant="outline" onClick={() => setBulkOpen({ paused: false })}>
                <Play className="mr-1 h-3 w-3" /> Retomar selecionadas
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setSelectedIds([])}>Limpar</Button>
            </div>
          )}
          <div className="rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-8">
                    <Checkbox
                      checked={rows.length > 0 && selectedIds.length === rows.length}
                      onCheckedChange={(v) =>
                        setSelectedIds(v ? rows.map((r) => r.connectionId) : [])
                      }
                      aria-label="Selecionar todas"
                    />
                  </TableHead>
                  <TableHead>Plataforma</TableHead>
                  <TableHead>Conta</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Última sync</TableHead>
                  <TableHead>Runs 24h</TableHead>
                  <TableHead>Falhas 24h</TableHead>
                  <TableHead>Erro</TableHead>
                  <TableHead>Próx. retry</TableHead>
                  <TableHead>Última run</TableHead>
                  <TableHead className="text-right">Ações</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => {
                  const lr: any = r.last_run;
                  const nextRetry = lr?.next_retry_at as string | null | undefined;
                  const attempt = lr?.attempt ?? 0;
                  const maxAttempts = lr?.max_attempts ?? 4;
                  return (
                  <TableRow key={r.connectionId}>
                    <TableCell>
                      <Checkbox
                        checked={selectedIds.includes(r.connectionId)}
                        onCheckedChange={(v) =>
                          setSelectedIds((prev) =>
                            v ? [...prev, r.connectionId] : prev.filter((id) => id !== r.connectionId),
                          )
                        }
                        aria-label={`Selecionar ${r.platform}`}
                      />
                    </TableCell>
                    <TableCell className="font-medium">{r.platform}</TableCell>
                    <TableCell>{r.account_label}</TableCell>
                    <TableCell>
                      {r.auto_sync_paused ? (
                        <Badge className="bg-amber-500/15 text-amber-700 dark:text-amber-400">
                          <Pause className="mr-1 h-3 w-3" /> pausado
                        </Badge>
                      ) : r.status === "connected" ? (
                        <Badge className="bg-emerald-500/15 text-emerald-600">
                          <CheckCircle2 className="mr-1 h-3 w-3" /> ok
                        </Badge>
                      ) : (
                        <Badge className="bg-red-500/15 text-red-600">
                          <AlertTriangle className="mr-1 h-3 w-3" /> {r.status}
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {r.last_sync_at ? new Date(r.last_sync_at).toLocaleString("pt-BR") : "—"}
                    </TableCell>
                    <TableCell>{r.runs_24h}</TableCell>
                    <TableCell>
                      {r.failures_24h > 0 ? (
                        <Badge variant="destructive">{r.failures_24h} ({r.failure_rate}%)</Badge>
                      ) : (
                        "0"
                      )}
                    </TableCell>
                    <TableCell className="max-w-[240px] truncate text-xs text-red-600">
                      {r.auto_sync_paused && r.auto_sync_paused_reason
                        ? `⏸ ${r.auto_sync_paused_reason}`
                        : (r.error_message ?? "")}
                    </TableCell>
                    <TableCell className="text-xs">
                      {r.auto_sync_paused ? (
                        <span className="text-amber-700 dark:text-amber-400">Auto-sync pausado</span>
                      ) : nextRetry ? (
                        <div className="flex flex-col">
                          <span className="inline-flex items-center gap-1">
                            <Clock className="h-3 w-3" /> {new Date(nextRetry).toLocaleString("pt-BR")}
                          </span>
                          <span className="text-muted-foreground">
                            {formatEta(nextRetry)} · {backoffReason(attempt, maxAttempts)}
                          </span>
                        </div>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell>
                      {r.last_run ? (
                        <Button asChild variant="ghost" size="sm">
                          <Link to="/admin/marketplace-sync-run/$runId" params={{ runId: r.last_run.id }}>
                            <ExternalLink className="mr-1 h-3 w-3" /> Ver
                          </Link>
                        </Button>
                      ) : (
                        "—"
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex items-center justify-end gap-1">
                        <Button asChild variant="ghost" size="sm" title="Timeline da integração">
                          <Link to="/admin/marketplace-timeline/$connectionId" params={{ connectionId: r.connectionId }}>
                            <History className="h-3 w-3" />
                          </Link>
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          title={r.auto_sync_paused ? "Retomar auto-sync" : "Pausar auto-sync"}
                          disabled={pausingId === r.connectionId}
                          onClick={() =>
                            setPauseTarget({
                              connectionId: r.connectionId,
                              platform: r.platform,
                              label: r.account_label,
                              paused: !!r.auto_sync_paused,
                            })
                          }
                        >
                          {r.auto_sync_paused ? <Play className="h-3 w-3" /> : <Pause className="h-3 w-3" />}
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={retrying === r.connectionId}
                          onClick={() => openRetry(r)}
                        >
                          <RotateCw className={"mr-2 h-3 w-3 " + (retrying === r.connectionId ? "animate-spin" : "")} />
                          Retentar
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                  );
                })}
                {rows.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={11} className="text-center text-sm text-muted-foreground">
                      Sem integrações.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      <Dialog open={!!retryTarget} onOpenChange={(o) => !o && setRetryTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reexecutar sincronização</DialogTitle>
            <DialogDescription>
              {retryTarget?.platform} · {retryTarget?.label} — os parâmetros ficam registrados no
              histórico da integração (admin_sensitive_audit) para reproduzir a falha.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="scope">Escopo</Label>
                <Select
                  value={retryParams.scope}
                  onValueChange={(v) => setRetryParams((p) => ({ ...p, scope: v as RetryParams["scope"] }))}
                >
                  <SelectTrigger id="scope"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="incremental">Incremental</SelectItem>
                    <SelectItem value="full">Full</SelectItem>
                    <SelectItem value="orders_only">Somente pedidos</SelectItem>
                    <SelectItem value="products_only">Somente produtos</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label htmlFor="batch">Tamanho do lote</Label>
                <Input
                  id="batch"
                  type="number"
                  min={1}
                  max={1000}
                  value={retryParams.batchSize}
                  onChange={(e) => setRetryParams((p) => ({ ...p, batchSize: Number(e.target.value) || 100 }))}
                />
              </div>
            </div>
            <div>
              <Label htmlFor="seed">Seed / cursor (opcional)</Label>
              <Input
                id="seed"
                placeholder="ex.: order_id ou cursor de paginação"
                value={retryParams.seed}
                onChange={(e) => setRetryParams((p) => ({ ...p, seed: e.target.value }))}
              />
            </div>
            <div>
              <Label htmlFor="reason">Motivo</Label>
              <Textarea
                id="reason"
                placeholder="Descreva o motivo da reexecução (fica no histórico)"
                value={retryParams.reason}
                onChange={(e) => setRetryParams((p) => ({ ...p, reason: e.target.value }))}
              />
            </div>
            <div className="flex items-center justify-between rounded-md border p-2">
              <div className="flex items-center gap-2 text-sm">
                <FlaskConical className="h-4 w-4 text-muted-foreground" />
                <span>Modo simular (valida parâmetros sem executar)</span>
              </div>
              <Switch
                checked={retryParams.simulate}
                onCheckedChange={(v) => {
                  setRetryParams((p) => ({ ...p, simulate: v }));
                  setSimResult(null);
                }}
              />
            </div>
            {simResult && (
              <div className="rounded-md border p-2 text-xs space-y-1">
                <div className={simResult.ok ? "text-emerald-600" : "text-amber-600"}>
                  {simResult.ok ? "✓ Simulação OK" : "⚠ Simulação com avisos"}
                </div>
                {simResult.validations.map((v, i) => (
                  <div key={i} className={v.ok ? "text-muted-foreground" : "text-amber-700"}>
                    {v.ok ? "✓" : "⚠"} <strong>{v.field}:</strong> {v.message}
                  </div>
                ))}
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRetryTarget(null)}>Cancelar</Button>
            <Button onClick={confirmRetry} disabled={!!retrying}>
              <RotateCw className={"mr-2 h-4 w-4 " + (retrying ? "animate-spin" : "")} />
              {retryParams.simulate ? "Simular" : "Confirmar retry"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!pauseTarget} onOpenChange={(o) => { if (!o) { setPauseTarget(null); setPauseReason(""); } }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{pauseTarget?.paused ? "Retomar auto-sync" : "Pausar auto-sync"}</DialogTitle>
            <DialogDescription>
              {pauseTarget?.platform} · {pauseTarget?.label} — a mudança é registrada no histórico da integração.
            </DialogDescription>
          </DialogHeader>
          <div>
            <Label htmlFor="pauseReason">Motivo (opcional)</Label>
            <Textarea
              id="pauseReason"
              placeholder="Ex.: investigando rate limit da API"
              value={pauseReason}
              onChange={(e) => setPauseReason(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setPauseTarget(null); setPauseReason(""); }}>Cancelar</Button>
            <Button onClick={confirmPause} disabled={!!pausingId}>
              {pauseTarget?.paused ? <Play className="mr-2 h-4 w-4" /> : <Pause className="mr-2 h-4 w-4" />}
              {pauseTarget?.paused ? "Retomar" : "Pausar"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!bulkOpen} onOpenChange={(o) => !o && setBulkOpen(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {bulkOpen?.paused ? "Pausar em lote" : "Retomar em lote"} ({selectedIds.length})
            </DialogTitle>
            <DialogDescription>
              Esta ação será registrada em auditoria para cada integração afetada.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="bulkReason">Motivo (opcional)</Label>
            <Textarea
              id="bulkReason"
              placeholder="Ex.: janela de manutenção do provedor"
              value={bulkReason}
              onChange={(e) => setBulkReason(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setBulkOpen(null)} disabled={bulkBusy}>Cancelar</Button>
            <Button onClick={runBulk} disabled={bulkBusy}>
              {bulkOpen?.paused ? <Pause className="mr-2 h-4 w-4" /> : <Play className="mr-2 h-4 w-4" />}
              Confirmar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
