/**
 * /admin/offline-cache-metrics — métricas do cache IndexedDB de exports offline.
 *
 * Mostra total de páginas/bytes, distribuição por correlation_id, TTL efetivo
 * e quais itens vão expirar em breve (antes do próximo purge automático).
 */
import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { RefreshCw, Clock } from "lucide-react";
import { PageHeader } from "@/components/page-parts";
import { useRequireRole } from "@/lib/require-role";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import {
  configureCache, getCacheConfig, getPerCorrelationStats, getStorageUsage,
} from "@/lib/offline-export-cache";
import { getOfflineCacheConfig } from "@/lib/offline-cache-settings.functions";

export const Route = createFileRoute("/_authenticated/admin/offline-cache-metrics")({
  head: () => ({
    meta: [
      { title: "Métricas do cache offline — Admin — NerTracker" },
      { name: "description", content: "Total de páginas e bytes salvos no IndexedDB, distribuição por correlação e itens próximos da expiração por TTL." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: Page,
});

function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function fmtDuration(ms: number): string {
  if (ms <= 0) return "expirado";
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}

function Page() {
  const { allowed, loading: checking } = useRequireRole("admin");
  const [usage, setUsage] = useState<Awaited<ReturnType<typeof getStorageUsage>> | null>(null);
  const [stats, setStats] = useState<Awaited<ReturnType<typeof getPerCorrelationStats>>>([]);
  const [ttlDays, setTtlDays] = useState<number>(7);

  const load = useCallback(async () => {
    try {
      const cfg = await getOfflineCacheConfig().catch(() => ({ ttlDays: 7, maxPages: 500 }));
      configureCache({ ttlMs: cfg.ttlDays * 24 * 60 * 60 * 1000, maxPages: cfg.maxPages });
      setTtlDays(cfg.ttlDays);
      setUsage(await getStorageUsage());
      setStats(await getPerCorrelationStats());
    } catch { /* noop */ }
  }, []);

  useEffect(() => { if (allowed) void load(); }, [allowed, load]);

  const expiringSoon = useMemo(
    () => stats.filter((s) => (s.msUntilExpire ?? Infinity) < 24 * 60 * 60 * 1000).slice(0, 20),
    [stats],
  );

  const totalBytes = usage?.totalBytes ?? 0;
  const totalPages = usage?.totalPages ?? 0;
  const maxPages = usage?.maxPages ?? getCacheConfig().maxPages;
  const usagePct = maxPages > 0 ? Math.min(100, (totalPages / maxPages) * 100) : 0;

  if (checking || !allowed) return null;

  return (
    <div>
      <PageHeader
        title="Métricas do cache offline"
        description="Ocupação do IndexedDB, distribuição por correlação e expirações previstas."
        actions={<Button variant="outline" size="sm" onClick={load}><RefreshCw className="mr-2 h-4 w-4" />Atualizar</Button>}
      />

      <div className="grid gap-4 md:grid-cols-4">
        <Card><CardHeader><CardTitle className="text-sm">Páginas</CardTitle></CardHeader>
          <CardContent><p className="text-2xl font-semibold" data-testid="metric-pages">{totalPages}</p>
            <p className="text-xs text-muted-foreground">Limite: {maxPages}</p>
            <Progress className="mt-2" value={usagePct} />
          </CardContent>
        </Card>
        <Card><CardHeader><CardTitle className="text-sm">Bytes salvos</CardTitle></CardHeader>
          <CardContent><p className="text-2xl font-semibold" data-testid="metric-bytes">{fmtBytes(totalBytes)}</p>
            <p className="text-xs text-muted-foreground">Estimativa (JSON serializado)</p>
          </CardContent>
        </Card>
        <Card><CardHeader><CardTitle className="text-sm">Correlations</CardTitle></CardHeader>
          <CardContent><p className="text-2xl font-semibold" data-testid="metric-corrs">{stats.length}</p>
            <p className="text-xs text-muted-foreground">Downloads distintos em cache</p>
          </CardContent>
        </Card>
        <Card><CardHeader><CardTitle className="text-sm">TTL</CardTitle></CardHeader>
          <CardContent><p className="text-2xl font-semibold">{ttlDays}d</p>
            <p className="text-xs text-muted-foreground">Configurável em <Link className="underline" to="/admin/offline-downloads">Downloads offline</Link></p>
          </CardContent>
        </Card>
      </div>

      <Card className="mt-4">
        <CardHeader>
          <CardTitle className="text-base">Distribuição por correlação</CardTitle>
        </CardHeader>
        <CardContent>
          {stats.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">Nenhum item em cache neste navegador.</p>
          ) : (
            <div className="space-y-2">
              {stats.map((s) => {
                const pct = totalBytes > 0 ? (s.bytes / totalBytes) * 100 : 0;
                return (
                  <div key={s.correlationId} data-testid={`dist-row-${s.correlationId}`} className="rounded-md border p-3 text-xs">
                    <div className="mb-2 flex flex-wrap items-center gap-2">
                      <Link
                        to="/admin/offline-downloads"
                        search={{ correlation_id: s.correlationId } as never}
                        className="font-mono underline decoration-dotted"
                      >
                        {s.correlationId}
                      </Link>
                      <Badge variant="secondary">{s.pages} páginas</Badge>
                      <Badge variant="outline">{fmtBytes(s.bytes)}</Badge>
                      <span className="ml-auto flex items-center gap-1 text-muted-foreground">
                        <Clock className="h-3 w-3" />
                        expira em <b>{fmtDuration(s.msUntilExpire ?? 0)}</b>
                      </span>
                    </div>
                    <Progress value={pct} />
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      <Card className="mt-4">
        <CardHeader>
          <CardTitle className="text-base">Itens que expiram nas próximas 24h</CardTitle>
        </CardHeader>
        <CardContent>
          {expiringSoon.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">Nada expirando nas próximas 24 horas.</p>
          ) : (
            <div className="space-y-2" data-testid="expiring-list">
              {expiringSoon.map((s) => (
                <div key={s.correlationId} className="flex items-center gap-3 rounded-md border p-2 text-xs">
                  <Badge variant={((s.msUntilExpire ?? 0) <= 0) ? "destructive" : "outline"}>
                    {fmtDuration(s.msUntilExpire ?? 0)}
                  </Badge>
                  <span className="font-mono truncate">{s.correlationId}</span>
                  <span className="ml-auto text-muted-foreground">{s.pages} páginas · {fmtBytes(s.bytes)}</span>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
