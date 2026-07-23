/**
 * /admin/offline-downloads — trilha e monitoria de downloads offline.
 *
 * Recursos:
 *  - Timeline por correlation_id com drawer detalhado.
 *  - Exportação CSV/JSON da trilha (respeita filtros).
 *  - Cache local (IndexedDB): contagem por correlation_id, purge granular,
 *    estatísticas de uso e configuração global de TTL/limite.
 */
import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, Download, FileJson, FileSpreadsheet, Loader2, RefreshCw, Save, Trash2 } from "lucide-react";
import * as XLSX from "xlsx";
import { PageHeader } from "@/components/page-parts";
import { useRequireRole } from "@/lib/require-role";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { listOfflineDownloads, recordOfflineEvent } from "@/lib/offline-download-events.functions";
import {
  configureCache, countPagesFor, enforceStorageLimit, estimatePurgeImpact,
  getStorageUsage, listCachedCorrelations, purgeAll, purgeCorrelation,
} from "@/lib/offline-export-cache";
import {
  DEFAULT_OFFLINE_CACHE_CONFIG, getOfflineCacheConfig, setOfflineCacheConfig,
} from "@/lib/offline-cache-settings.functions";

export const Route = createFileRoute("/_authenticated/admin/offline-downloads")({
  head: () => ({
    meta: [
      { title: "Downloads offline — Admin — NerTracker" },
      { name: "description", content: "Trilha e monitoria de downloads offline com retomada, manifesto e webhooks." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: Page,
});

type Group = Awaited<ReturnType<typeof listOfflineDownloads>>["groups"][number];

const PHASE_LABEL: Record<string, string> = {
  offline_started: "Iniciado",
  offline_resumed: "Retomado",
  offline_canceled: "Cancelado",
  offline_completed: "Concluído",
  offline_failed: "Falhou",
  sha_mismatch: "SHA divergente",
};

const PHASE_VARIANT: Record<string, "default" | "secondary" | "destructive" | "outline"> = {
  offline_started: "secondary",
  offline_resumed: "secondary",
  offline_completed: "default",
  offline_canceled: "outline",
  offline_failed: "destructive",
  sha_mismatch: "destructive",
};

function download(filename: string, mime: string, content: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function csvEscape(v: unknown): string {
  const s = v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function groupsToCsv(groups: Group[]): string {
  const headers = [
    "correlation_id", "latest_phase", "latest_status", "started_at", "latest_at",
    "format", "actor_email", "event_count", "row_count",
    "event_id", "event_phase", "event_status", "event_started_at",
    "pages_delivered", "pages_expected", "resumed_from_offset", "bytes", "error_message",
  ];
  const lines = [headers.join(",")];
  for (const g of groups) {
    for (const e of (g.events as any[])) {
      lines.push([
        g.correlationId, g.latestPhase, g.latestStatus, g.startedAt, g.latestAt,
        g.format, g.actorEmail ?? "", g.eventCount, g.rowCount ?? "",
        e.id, e.phase, e.status, e.started_at,
        e.pages_delivered ?? "", e.pages_expected ?? "", e.resumed_from_offset ?? "",
        e.bytes ?? "", e.error_message ?? "",
      ].map(csvEscape).join(","));
    }
  }
  return "\ufeff" + lines.join("\n");
}

function Page() {
  const { allowed, loading: checking } = useRequireRole("admin");
  const [groups, setGroups] = useState<Group[]>([]);
  const [loading, setLoading] = useState(false);
  const [phase, setPhase] = useState<string>("all");
  const [correlationId, setCorrelationId] = useState("");
  const [userEmail, setUserEmail] = useState("");
  const [drawer, setDrawer] = useState<Group | null>(null);
  const [cachedCorrs, setCachedCorrs] = useState<Awaited<ReturnType<typeof listCachedCorrelations>>>([]);
  const [pageCounts, setPageCounts] = useState<Record<string, number>>({});
  const [usage, setUsage] = useState<Awaited<ReturnType<typeof getStorageUsage>> | null>(null);
  const [purgeTarget, setPurgeTarget] = useState<{
    correlationId: string;
    pages: number;
    bytes: number;
    rows: number;
    oldestAt: number | null;
    newestAt: number | null;
    dryRun: boolean;
  } | null>(null);
  const [status, setStatus] = useState<string>("all");

  // Config UI state
  const [cfgTtlDays, setCfgTtlDays] = useState<number>(DEFAULT_OFFLINE_CACHE_CONFIG.ttlDays);
  const [cfgMaxPages, setCfgMaxPages] = useState<number>(DEFAULT_OFFLINE_CACHE_CONFIG.maxPages);
  const [cfgSaving, setCfgSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await listOfflineDownloads({
        data: {
          correlationId: correlationId.trim() || undefined,
          phase: phase !== "all" ? (phase as any) : undefined,
          userEmail: userEmail.trim() || undefined,
          limit: 200,
        },
      });
      setGroups(r.groups);
    } catch (e) {
      toast.error("Falha ao carregar", { description: (e as Error).message });
    } finally {
      setLoading(false);
    }
  }, [phase, correlationId, userEmail]);

  const refreshCache = useCallback(async () => {
    try {
      const corrs = await listCachedCorrelations();
      setCachedCorrs(corrs);
      const counts: Record<string, number> = {};
      await Promise.all(corrs.map(async (m) => {
        counts[m.correlationId] = await countPagesFor(m.correlationId);
      }));
      setPageCounts(counts);
      setUsage(await getStorageUsage());
    } catch { /* noop */ }
  }, []);

  const loadConfig = useCallback(async () => {
    try {
      const cfg = await getOfflineCacheConfig();
      setCfgTtlDays(cfg.ttlDays);
      setCfgMaxPages(cfg.maxPages);
      configureCache({ ttlMs: cfg.ttlDays * 24 * 60 * 60 * 1000, maxPages: cfg.maxPages });
    } catch { /* noop */ }
  }, []);

  useEffect(() => {
    if (allowed) { void load(); void refreshCache(); void loadConfig(); }
  }, [allowed, load, refreshCache, loadConfig]);

  useEffect(() => {
    if (!allowed) return;
    const url = new URL(window.location.href);
    const cid = url.searchParams.get("correlation_id");
    if (cid) setCorrelationId(cid);
  }, [allowed]);

  const overLimit = !!(usage && usage.atLimit);

  const filteredGroups = useMemo(() => {
    if (status === "all") return groups;
    return groups.filter((g) => g.latestStatus === status);
  }, [groups, status]);

  const exportTrail = useCallback((format: "csv" | "json" | "xlsx") => {
    const data = filteredGroups;
    if (data.length === 0) { toast.info("Nada para exportar."); return; }
    const filterTag = [
      correlationId.trim() && `cid-${correlationId.trim().slice(0, 12)}`,
      phase !== "all" && phase,
      status !== "all" && `st-${status}`,
      userEmail.trim() && "email",
    ].filter(Boolean).join("_") || "all";
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const base = `offline-trail_${filterTag}_${stamp}`;
    if (format === "csv") {
      download(`${base}.csv`, "text/csv;charset=utf-8", groupsToCsv(data));
    } else if (format === "json") {
      download(`${base}.json`, "application/json", JSON.stringify({
        exportedAt: new Date().toISOString(),
        filters: { correlationId: correlationId || null, phase, status, userEmail: userEmail || null },
        groups: data,
      }, null, 2));
    } else {
      // XLSX: aba "Grupos" + aba "Eventos"
      const groupsRows = data.map((g) => ({
        correlation_id: g.correlationId,
        latest_phase: g.latestPhase,
        latest_status: g.latestStatus,
        started_at: g.startedAt,
        latest_at: g.latestAt,
        format: g.format,
        actor_email: g.actorEmail ?? "",
        event_count: g.eventCount,
        row_count: g.rowCount ?? "",
      }));
      const eventRows: Record<string, unknown>[] = [];
      for (const g of data) {
        for (const e of (g.events as any[])) {
          eventRows.push({
            correlation_id: g.correlationId,
            event_id: e.id,
            phase: e.phase,
            status: e.status,
            started_at: e.started_at,
            pages_delivered: e.pages_delivered ?? "",
            pages_expected: e.pages_expected ?? "",
            resumed_from_offset: e.resumed_from_offset ?? "",
            row_count: e.row_count ?? "",
            bytes: e.bytes ?? "",
            error_message: e.error_message ?? "",
          });
        }
      }
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(groupsRows), "Grupos");
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(eventRows), "Eventos");
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet([
        { key: "correlation_id", value: correlationId || "(todos)" },
        { key: "phase", value: phase },
        { key: "status", value: status },
        { key: "user_email", value: userEmail || "(todos)" },
        { key: "exported_at", value: new Date().toISOString() },
        { key: "record_count", value: data.length },
      ]), "Filtros");
      XLSX.writeFile(wb, `${base}.xlsx`);
    }
    toast.success(`Trilha exportada (${format.toUpperCase()})`);
  }, [filteredGroups, correlationId, phase, status, userEmail]);

  const saveCfg = useCallback(async () => {
    setCfgSaving(true);
    try {
      await setOfflineCacheConfig({ data: { ttlDays: cfgTtlDays, maxPages: cfgMaxPages } });
      configureCache({ ttlMs: cfgTtlDays * 24 * 60 * 60 * 1000, maxPages: cfgMaxPages });
      const dropped = await enforceStorageLimit();
      toast.success("Configuração salva", {
        description: dropped > 0 ? `${dropped} páginas antigas removidas para respeitar o limite.` : undefined,
      });
      await refreshCache();
    } catch (e) {
      toast.error("Falha ao salvar", { description: (e as Error).message });
    } finally {
      setCfgSaving(false);
    }
  }, [cfgTtlDays, cfgMaxPages, refreshCache]);

  const usageBytesLabel = useMemo(() => {
    if (!usage) return "—";
    const kb = usage.totalBytes / 1024;
    return kb > 1024 ? `${(kb / 1024).toFixed(2)} MB` : `${kb.toFixed(1)} KB`;
  }, [usage]);

  if (checking || !allowed) return null;

  return (
    <div>
      <PageHeader
        title="Downloads offline"
        description="Auditoria (iniciado, retomado, cancelado, concluído, falha), cache local e configuração de retenção."
        actions={<Button variant="outline" size="sm" onClick={load}><RefreshCw className="mr-2 h-4 w-4" />Atualizar</Button>}
      />

      <Tabs defaultValue="trail">
        <TabsList>
          <TabsTrigger value="trail">Trilha</TabsTrigger>
          <TabsTrigger value="cache" data-testid="tab-cache">Cache local</TabsTrigger>
          <TabsTrigger value="config" data-testid="tab-config">Configuração</TabsTrigger>
        </TabsList>

        <TabsContent value="trail" className="mt-4 space-y-4">
          <Card>
            <CardHeader><CardTitle className="text-base">Filtros</CardTitle></CardHeader>
            <CardContent className="grid gap-3 md:grid-cols-5">
              <div>
                <Label className="text-xs">Correlation ID</Label>
                <Input data-testid="filter-correlation" value={correlationId} onChange={(e) => setCorrelationId(e.target.value)} placeholder="exp_..." />
              </div>
              <div>
                <Label className="text-xs">Fase</Label>
                <Select value={phase} onValueChange={setPhase}>
                  <SelectTrigger data-testid="filter-phase"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Todas</SelectItem>
                    {Object.entries(PHASE_LABEL).map(([k, v]) => (
                      <SelectItem key={k} value={k}>{v}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label className="text-xs">Status</Label>
                <Select value={status} onValueChange={setStatus}>
                  <SelectTrigger data-testid="filter-status"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Todos</SelectItem>
                    <SelectItem value="pending">Pending</SelectItem>
                    <SelectItem value="success">Success</SelectItem>
                    <SelectItem value="error">Error</SelectItem>
                    <SelectItem value="canceled">Canceled</SelectItem>
                    <SelectItem value="partial">Partial</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label className="text-xs">Email</Label>
                <Input value={userEmail} onChange={(e) => setUserEmail(e.target.value)} placeholder="usuario@..." />
              </div>
              <div className="flex items-end gap-2">
                <Button onClick={load} disabled={loading}>
                  {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Buscar
                </Button>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle className="text-base">Trilha ({filteredGroups.length} grupos)</CardTitle>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={() => exportTrail("csv")} data-testid="export-trail-csv">
                  <Download className="mr-2 h-4 w-4" />CSV
                </Button>
                <Button size="sm" variant="outline" onClick={() => exportTrail("json")} data-testid="export-trail-json">
                  <FileJson className="mr-2 h-4 w-4" />JSON
                </Button>
                <Button size="sm" variant="outline" onClick={() => exportTrail("xlsx")} data-testid="export-trail-xlsx">
                  <FileSpreadsheet className="mr-2 h-4 w-4" />XLSX
                </Button>
              </div>
            </CardHeader>
            <CardContent className="p-4 space-y-2">
              {filteredGroups.length === 0 ? (
                <p className="py-8 text-center text-sm text-muted-foreground">Nenhum download offline registrado com esses filtros.</p>
              ) : filteredGroups.map((g) => (
                <div
                  key={g.correlationId}
                  data-testid={`trail-row-${g.correlationId}`}
                  className="flex cursor-pointer items-center gap-3 rounded-md border p-3 hover:bg-muted/30"
                  onClick={() => setDrawer(g)}
                >
                  <Badge variant={PHASE_VARIANT[g.latestPhase] ?? "outline"} data-testid={`trail-phase-${g.correlationId}`}>
                    {PHASE_LABEL[g.latestPhase] ?? g.latestPhase}
                  </Badge>
                  <div className="flex-1 min-w-0">
                    <p className="truncate font-mono text-xs">{g.correlationId}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {g.actorEmail ?? "—"} · {g.format} · {g.eventCount} eventos · {g.rowCount ?? "?"} linhas · status: {g.latestStatus}
                    </p>
                  </div>
                  <div className="text-right text-xs text-muted-foreground">
                    <div>{new Date(g.latestAt).toLocaleString("pt-BR")}</div>
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="cache" className="mt-4 space-y-4">
          {overLimit && (
            <div
              data-testid="cache-limit-warning"
              className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4" />
              <div>
                Limite de armazenamento atingido ({usage?.totalPages}/{usage?.maxPages} páginas).
                Novas páginas farão o cache descartar as mais antigas automaticamente. Ajuste em Configuração ou limpe entradas abaixo.
              </div>
            </div>
          )}

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Cache local (IndexedDB)</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="grid grid-cols-2 gap-3 text-sm md:grid-cols-4" data-testid="cache-usage">
                <div><span className="text-muted-foreground">Páginas: </span><b>{usage?.totalPages ?? 0}</b></div>
                <div><span className="text-muted-foreground">Limite: </span><b>{usage?.maxPages ?? cfgMaxPages}</b></div>
                <div><span className="text-muted-foreground">Uso estimado: </span><b>{usageBytesLabel}</b></div>
                <div><span className="text-muted-foreground">Correlations: </span><b>{cachedCorrs.length}</b></div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" onClick={refreshCache}>
                  <RefreshCw className="mr-2 h-4 w-4" />Atualizar
                </Button>
                <Button
                  variant="destructive" size="sm" data-testid="purge-all"
                  onClick={async () => {
                    const r = await purgeAll();
                    toast.success(`Cache limpo (${r.pages} páginas, ${r.metas} manifests)`);
                    await refreshCache();
                  }}
                >
                  <Trash2 className="mr-2 h-4 w-4" />Limpar tudo
                </Button>
              </div>
              {cachedCorrs.length === 0 ? (
                <p className="text-sm text-muted-foreground">Nenhum download em cache neste navegador.</p>
              ) : (
                <div className="space-y-2">
                  {cachedCorrs.map((m) => {
                    const pages = pageCounts[m.correlationId] ?? 0;
                    return (
                      <div
                        key={m.correlationId}
                        data-testid={`cache-row-${m.correlationId}`}
                        className="flex items-center gap-2 rounded-md border p-2 text-xs"
                      >
                        <div className="flex-1">
                          <p className="font-mono">{m.correlationId}</p>
                          <p className="text-muted-foreground">
                            <span data-testid={`cache-pages-${m.correlationId}`}>{pages}</span> páginas ·
                            último toque: {new Date(m.lastTouchedAt).toLocaleString("pt-BR")}
                          </p>
                        </div>
                        <Button
                          size="sm" variant="ghost"
                          data-testid={`purge-${m.correlationId}`}
                          onClick={async () => {
                            const impact = await estimatePurgeImpact(m.correlationId);
                            setPurgeTarget({
                              correlationId: m.correlationId,
                              pages: impact.pages,
                              bytes: impact.bytes,
                              rows: impact.rowsTotal,
                              oldestAt: impact.oldestStoredAt,
                              newestAt: impact.newestStoredAt,
                              dryRun: true,
                            });
                          }}
                        >
                          <Trash2 className="h-4 w-4 text-destructive" />
                        </Button>
                      </div>
                    );
                  })}
                </div>
              )}
              <p className="text-xs text-muted-foreground">
                O cache expira automaticamente após o TTL configurado. Ele acelera a retomada de downloads
                cancelados mantendo páginas já baixadas por correlation_id + assinatura de filtros.
              </p>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="config" className="mt-4 space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Retenção e limite do cache</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-4 md:grid-cols-2">
                <div>
                  <Label htmlFor="cfg-ttl" className="text-xs">TTL (dias)</Label>
                  <Input
                    id="cfg-ttl" type="number" min={1} max={90}
                    data-testid="cfg-ttl-days"
                    value={cfgTtlDays}
                    onChange={(e) => setCfgTtlDays(Math.max(1, Math.min(90, Number(e.target.value) || 1)))}
                  />
                  <p className="mt-1 text-xs text-muted-foreground">Páginas mais antigas são descartadas automaticamente.</p>
                </div>
                <div>
                  <Label htmlFor="cfg-max" className="text-xs">Limite de páginas armazenadas</Label>
                  <Input
                    id="cfg-max" type="number" min={10} max={10000}
                    data-testid="cfg-max-pages"
                    value={cfgMaxPages}
                    onChange={(e) => setCfgMaxPages(Math.max(10, Math.min(10000, Number(e.target.value) || 10)))}
                  />
                  <p className="mt-1 text-xs text-muted-foreground">Ao atingir o limite, uma mensagem é exibida na aba Cache local.</p>
                </div>
              </div>
              <div className="flex justify-end">
                <Button onClick={saveCfg} disabled={cfgSaving} data-testid="cfg-save">
                  {cfgSaving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
                  Salvar
                </Button>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      <AlertDialog open={!!purgeTarget} onOpenChange={(o) => !o && setPurgeTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {purgeTarget?.dryRun ? "Simulação (dry-run) — Limpar cache" : "Confirmar limpeza do cache"}
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2 text-sm">
                {purgeTarget && (
                  <>
                    <p><span className="font-mono">{purgeTarget.correlationId}</span></p>
                    <ul className="list-disc space-y-0.5 pl-4">
                      <li>Páginas em cache: <b data-testid="purge-confirm-pages">{purgeTarget.pages}</b></li>
                      <li>Linhas cacheadas: <b>{purgeTarget.rows}</b></li>
                      <li>Bytes estimados: <b data-testid="purge-confirm-bytes">{purgeTarget.bytes.toLocaleString("pt-BR")}</b></li>
                      <li>Mais antiga: {purgeTarget.oldestAt ? new Date(purgeTarget.oldestAt).toLocaleString("pt-BR") : "—"}</li>
                      <li>Mais recente: {purgeTarget.newestAt ? new Date(purgeTarget.newestAt).toLocaleString("pt-BR") : "—"}</li>
                    </ul>
                    <p className="rounded bg-muted p-2 text-xs">
                      Impacto: uma retomada futura precisará re-baixar {purgeTarget.pages} páginas
                      (~{Math.ceil(purgeTarget.bytes / 1024)} KB) do backend.
                    </p>
                    <label className="flex items-center gap-2 text-xs">
                      <Checkbox
                        data-testid="purge-dry-run"
                        checked={purgeTarget.dryRun}
                        onCheckedChange={(v) => setPurgeTarget({ ...purgeTarget, dryRun: v === true })}
                      />
                      Modo dry-run (não executa a exclusão)
                    </label>
                  </>
                )}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              data-testid="purge-confirm"
              onClick={async () => {
                if (!purgeTarget) return;
                if (purgeTarget.dryRun) {
                  toast.info(`Dry-run: nada foi apagado. ${purgeTarget.pages} páginas seriam removidas.`);
                  setPurgeTarget(null);
                  return;
                }
                await purgeCorrelation(purgeTarget.correlationId);
                toast.success(`Cache removido (${purgeTarget.pages} páginas)`);
                setPurgeTarget(null);
                await refreshCache();
              }}
            >
              {purgeTarget?.dryRun ? "Confirmar dry-run" : "Limpar agora"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Sheet open={!!drawer} onOpenChange={(o) => !o && setDrawer(null)}>
        <SheetContent side="right" className="w-full sm:max-w-2xl overflow-y-auto">
          <SheetHeader>
            <SheetTitle>Timeline · {drawer?.correlationId}</SheetTitle>
          </SheetHeader>
          {drawer && (
            <div className="mt-4 space-y-2" data-testid="drawer-events">
              {drawer.events.map((e: any) => (
                <div key={e.id} className="rounded-md border p-3 text-xs">
                  <div className="mb-1 flex items-center gap-2">
                    <Badge variant={PHASE_VARIANT[e.phase] ?? "outline"}>
                      {PHASE_LABEL[e.phase] ?? e.phase}
                    </Badge>
                    <span className="text-muted-foreground">{new Date(e.started_at).toLocaleString("pt-BR")}</span>
                  </div>
                  <div className="grid grid-cols-2 gap-x-3 text-muted-foreground">
                    <span>Páginas entregues: {e.pages_delivered ?? "—"}</span>
                    <span>Páginas esperadas: {e.pages_expected ?? "—"}</span>
                    <span>Retomado de: {e.resumed_from_offset ?? "—"}</span>
                    <span>Linhas: {e.row_count ?? "—"}</span>
                    <span>Bytes: {e.bytes ?? "—"}</span>
                    <span>Status: {e.status}</span>
                  </div>
                  {e.error_message && (
                    <p className="mt-2 rounded bg-destructive/10 p-2 text-destructive">{e.error_message}</p>
                  )}
                </div>
              ))}
            </div>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}
