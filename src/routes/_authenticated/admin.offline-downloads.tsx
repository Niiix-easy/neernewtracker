/**
 * /admin/offline-downloads — trilha e monitoria de downloads offline.
 *
 * Mostra timeline de eventos (started/resumed/canceled/completed/failed)
 * agrupada por correlation_id, com filtros e drawer para JSON completo.
 * Também expõe painel de configuração de destinos webhook (categoria
 * `offline_download` em `alert_destinations`).
 */
import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Loader2, RefreshCw, Trash2 } from "lucide-react";
import { PageHeader } from "@/components/page-parts";
import { useRequireRole } from "@/lib/require-role";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Sheet, SheetContent, SheetHeader, SheetTitle,
} from "@/components/ui/sheet";
import { listOfflineDownloads } from "@/lib/offline-download-events.functions";
import { purgeAll, listCachedCorrelations, purgeCorrelation } from "@/lib/offline-export-cache";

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

function Page() {
  const { allowed, loading: checking } = useRequireRole("admin");
  const [groups, setGroups] = useState<Group[]>([]);
  const [loading, setLoading] = useState(false);
  const [phase, setPhase] = useState<string>("all");
  const [correlationId, setCorrelationId] = useState("");
  const [userEmail, setUserEmail] = useState("");
  const [drawer, setDrawer] = useState<Group | null>(null);
  const [cachedCorrs, setCachedCorrs] = useState<Awaited<ReturnType<typeof listCachedCorrelations>>>([]);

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
    try { setCachedCorrs(await listCachedCorrelations()); } catch {}
  }, []);

  useEffect(() => {
    if (allowed) { void load(); void refreshCache(); }
  }, [allowed, load, refreshCache]);

  // Deep-link via ?correlation_id=
  useEffect(() => {
    if (!allowed) return;
    const url = new URL(window.location.href);
    const cid = url.searchParams.get("correlation_id");
    if (cid) setCorrelationId(cid);
  }, [allowed]);

  if (checking || !allowed) return null;

  return (
    <div>
      <PageHeader
        title="Downloads offline"
        description="Auditoria completa (iniciado, retomado, cancelado, concluído, falha) e configuração de webhooks."
        actions={<Button variant="outline" size="sm" onClick={load}><RefreshCw className="mr-2 h-4 w-4" />Atualizar</Button>}
      />

      <Tabs defaultValue="trail">
        <TabsList>
          <TabsTrigger value="trail">Trilha</TabsTrigger>
          <TabsTrigger value="cache">Cache local</TabsTrigger>
        </TabsList>

        <TabsContent value="trail" className="mt-4 space-y-4">
          <Card>
            <CardHeader><CardTitle className="text-base">Filtros</CardTitle></CardHeader>
            <CardContent className="grid gap-3 md:grid-cols-4">
              <div>
                <Label className="text-xs">Correlation ID</Label>
                <Input value={correlationId} onChange={(e) => setCorrelationId(e.target.value)} placeholder="exp_..." />
              </div>
              <div>
                <Label className="text-xs">Fase</Label>
                <Select value={phase} onValueChange={setPhase}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Todas</SelectItem>
                    {Object.entries(PHASE_LABEL).map(([k, v]) => (
                      <SelectItem key={k} value={k}>{v}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label className="text-xs">Email</Label>
                <Input value={userEmail} onChange={(e) => setUserEmail(e.target.value)} placeholder="usuario@..." />
              </div>
              <div className="flex items-end">
                <Button onClick={load} disabled={loading}>
                  {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Buscar
                </Button>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-4 space-y-2">
              {groups.length === 0 ? (
                <p className="py-8 text-center text-sm text-muted-foreground">Nenhum download offline registrado ainda.</p>
              ) : groups.map((g) => (
                <div
                  key={g.correlationId}
                  className="flex cursor-pointer items-center gap-3 rounded-md border p-3 hover:bg-muted/30"
                  onClick={() => setDrawer(g)}
                >
                  <Badge variant={PHASE_VARIANT[g.latestPhase] ?? "outline"}>
                    {PHASE_LABEL[g.latestPhase] ?? g.latestPhase}
                  </Badge>
                  <div className="flex-1 min-w-0">
                    <p className="truncate font-mono text-xs">{g.correlationId}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {g.actorEmail ?? "—"} · {g.format} · {g.eventCount} eventos · {g.rowCount ?? "?"} linhas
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
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Cache local (IndexedDB)</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" onClick={refreshCache}>
                  <RefreshCw className="mr-2 h-4 w-4" />Atualizar
                </Button>
                <Button
                  variant="destructive" size="sm"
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
                  {cachedCorrs.map((m) => (
                    <div key={m.correlationId} className="flex items-center gap-2 rounded-md border p-2 text-xs">
                      <div className="flex-1">
                        <p className="font-mono">{m.correlationId}</p>
                        <p className="text-muted-foreground">
                          Último toque: {new Date(m.lastTouchedAt).toLocaleString("pt-BR")}
                        </p>
                      </div>
                      <Button
                        size="sm" variant="ghost"
                        onClick={async () => {
                          await purgeCorrelation(m.correlationId);
                          toast.success("Removido do cache");
                          await refreshCache();
                        }}
                      >
                        <Trash2 className="h-4 w-4 text-destructive" />
                      </Button>
                    </div>
                  ))}
                </div>
              )}
              <p className="text-xs text-muted-foreground">
                O cache expira automaticamente após 7 dias. Ele acelera a retomada de downloads
                cancelados mantendo páginas já baixadas por correlation_id + assinatura de filtros.
              </p>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      <Sheet open={!!drawer} onOpenChange={(o) => !o && setDrawer(null)}>
        <SheetContent side="right" className="w-full sm:max-w-2xl overflow-y-auto">
          <SheetHeader>
            <SheetTitle>Timeline · {drawer?.correlationId}</SheetTitle>
          </SheetHeader>
          {drawer && (
            <div className="mt-4 space-y-2">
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
