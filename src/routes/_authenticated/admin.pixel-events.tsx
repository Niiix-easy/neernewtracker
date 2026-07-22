/**
 * Painel admin — Eventos do Pixel em tempo real via Supabase Realtime.
 * - Streaming (postgres_changes) substitui o polling de 5s.
 * - Export CSV completo (todos os campos coletados) com paginação server-side
 *   para listas grandes, respeitando os filtros ativos.
 */
import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Loader2, Download, RefreshCw, Radio, RadioTower } from "lucide-react";
import { PageHeader } from "@/components/page-parts";
import { useRequireRole } from "@/lib/require-role";
import { listPixelEvents, type PixelEventRow } from "@/lib/pixel-events.functions";
import { toCsv, downloadCsv, type CsvColumn } from "@/lib/csv";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";

export const Route = createFileRoute("/_authenticated/admin/pixel-events")({
  head: () => ({
    meta: [
      { title: "Eventos do Pixel — Admin NerTracker" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: PixelEventsPage,
});

type StreamStatus = "idle" | "connecting" | "live" | "error";

function PixelEventsPage() {
  const { allowed, loading } = useRequireRole("admin");
  const list = useServerFn(listPixelEvents);
  const [rows, setRows] = useState<PixelEventRow[]>([]);
  const [key, setKey] = useState("");
  const [event, setEvent] = useState("");
  const [sinceMinutes, setSinceMinutes] = useState(60);
  const [live, setLive] = useState(true);
  const [status, setStatus] = useState<StreamStatus>("idle");
  const [busy, setBusy] = useState(false);
  const [exportProgress, setExportProgress] = useState<{ page: number; total: number } | null>(null);
  const cancelExportRef = useRef(false);

  const filters = useMemo(
    () => ({
      key: key.trim() || undefined,
      event: event.trim() || undefined,
      sinceMinutes,
    }),
    [key, event, sinceMinutes],
  );

  const matches = useCallback(
    (r: PixelEventRow) => {
      if (filters.key && r.pixel_key !== filters.key) return false;
      if (filters.event && r.event !== filters.event) return false;
      const cutoff = Date.now() - filters.sinceMinutes * 60_000;
      if (new Date(r.created_at).getTime() < cutoff) return false;
      return true;
    },
    [filters],
  );

  const refresh = useCallback(async () => {
    setBusy(true);
    try {
      const r = await list({ data: { limit: 200, ...filters } });
      setRows(r.rows);
      if (r.error) toast.error("Erro ao listar", { description: r.error });
    } catch (e) {
      toast.error("Falha", { description: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }, [list, filters]);

  useEffect(() => {
    if (!allowed) return;
    refresh();
  }, [allowed, refresh]);

  // Realtime streaming (substitui o polling de 5s)
  useEffect(() => {
    if (!allowed || !live) {
      setStatus("idle");
      return;
    }
    setStatus("connecting");
    const channel = supabase
      .channel("pixel-events-admin")
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "pixel_events" },
        (payload) => {
          const row = payload.new as PixelEventRow;
          if (!matches(row)) return;
          setRows((prev) => {
            if (prev.some((p) => p.id === row.id)) return prev;
            return [row, ...prev].slice(0, 500);
          });
        },
      )
      .subscribe((s) => {
        if (s === "SUBSCRIBED") setStatus("live");
        else if (s === "CHANNEL_ERROR" || s === "TIMED_OUT") setStatus("error");
      });
    return () => {
      supabase.removeChannel(channel);
    };
  }, [allowed, live, matches]);

  const totals = useMemo(() => {
    const byEvent = new Map<string, number>();
    const byKey = new Map<string, number>();
    for (const r of rows) {
      byEvent.set(r.event, (byEvent.get(r.event) ?? 0) + 1);
      byKey.set(r.pixel_key, (byKey.get(r.pixel_key) ?? 0) + 1);
    }
    return { byEvent, byKey, total: rows.length };
  }, [rows]);

  const csvColumns = useMemo<CsvColumn<PixelEventRow>[]>(
    () => [
      { key: "id", header: "id", value: (r) => r.id ?? "" },
      { key: "created_at", header: "created_at", value: (r) => r.created_at },
      { key: "pixel_key", header: "pixel_key", value: (r) => r.pixel_key },
      { key: "event", header: "event", value: (r) => r.event },
      { key: "vid", header: "vid", value: (r) => r.vid ?? "" },
      { key: "url", header: "url", value: (r) => r.url ?? "" },
      { key: "referrer", header: "referrer", value: (r) => r.referrer ?? "" },
      { key: "utm_source", header: "utm_source", value: (r) => String(r.utm?.utm_source ?? "") },
      { key: "utm_medium", header: "utm_medium", value: (r) => String(r.utm?.utm_medium ?? "") },
      { key: "utm_campaign", header: "utm_campaign", value: (r) => String(r.utm?.utm_campaign ?? "") },
      { key: "utm_content", header: "utm_content", value: (r) => String(r.utm?.utm_content ?? "") },
      { key: "utm_term", header: "utm_term", value: (r) => String(r.utm?.utm_term ?? "") },
      { key: "utm_raw", header: "utm_raw", value: (r) => JSON.stringify(r.utm ?? {}) },
      { key: "props", header: "props", value: (r) => JSON.stringify(r.props ?? {}) },
      { key: "ip_hash", header: "ip_hash", value: (r) => (r as PixelEventRow & { ip_hash?: string }).ip_hash ?? "" },
      { key: "ua", header: "ua", value: (r) => r.ua ?? "" },
    ],
    [],
  );

  const exportCsvSample = () => {
    downloadCsv(
      `pixel-events-sample-${new Date().toISOString().slice(0, 19)}.csv`,
      toCsv(rows, csvColumns),
    );
  };

  // Export CSV paginado (server-side) para listas grandes.
  const exportCsvAll = async () => {
    cancelExportRef.current = false;
    setExportProgress({ page: 0, total: 0 });
    const pageSize = 500;
    const maxPages = 200; // hard limit: 100k linhas
    const acc: PixelEventRow[] = [];
    try {
      for (let page = 0; page < maxPages; page++) {
        if (cancelExportRef.current) {
          toast.info("Export cancelado", { description: `${acc.length} linhas coletadas.` });
          break;
        }
        setExportProgress({ page: page + 1, total: acc.length });
        const r = await list({
          data: { ...filters, limit: pageSize, offset: page * pageSize },
        });
        if (r.error) {
          toast.error("Erro na paginação", { description: r.error });
          break;
        }
        acc.push(...r.rows);
        if (r.rows.length < pageSize) break;
      }
      if (acc.length > 0) {
        downloadCsv(
          `pixel-events-full-${new Date().toISOString().slice(0, 19)}.csv`,
          toCsv(acc, csvColumns),
        );
        toast.success(`Export concluído: ${acc.length} linhas`);
      }
    } catch (e) {
      toast.error("Falha no export", { description: (e as Error).message });
    } finally {
      setExportProgress(null);
    }
  };

  if (loading || !allowed) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Eventos do Pixel"
        description="Streaming em tempo real (Supabase Realtime) dos eventos capturados pelo pixel.js."
      />

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle className="text-base">Filtros</CardTitle>
          <StreamBadge status={status} live={live} />
        </CardHeader>
        <CardContent className="grid gap-3 md:grid-cols-5">
          <div>
            <Label htmlFor="k">Pixel key</Label>
            <Input id="k" value={key} onChange={(e) => setKey(e.target.value)} placeholder="ex.: pk_abc..." />
          </div>
          <div>
            <Label htmlFor="ev">Evento</Label>
            <Input id="ev" value={event} onChange={(e) => setEvent(e.target.value)} placeholder="pageview, click..." />
          </div>
          <div>
            <Label htmlFor="win">Janela (min)</Label>
            <Input
              id="win"
              type="number"
              min={1}
              max={10080}
              value={sinceMinutes}
              onChange={(e) => setSinceMinutes(Math.max(1, Number(e.target.value) || 60))}
            />
          </div>
          <div className="flex items-end gap-2">
            <Button onClick={refresh} disabled={busy} variant="outline" size="sm">
              {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
              Recarregar
            </Button>
            <Button
              onClick={() => setLive((v) => !v)}
              variant={live ? "default" : "outline"}
              size="sm"
            >
              {live ? <RadioTower className="mr-2 h-4 w-4" /> : <Radio className="mr-2 h-4 w-4" />}
              {live ? "Ao vivo" : "Pausado"}
            </Button>
          </div>
          <div className="flex items-end gap-2">
            <Button onClick={exportCsvSample} disabled={rows.length === 0} size="sm" variant="secondary">
              <Download className="mr-2 h-4 w-4" /> CSV amostra
            </Button>
            <Button
              onClick={exportProgress ? () => (cancelExportRef.current = true) : exportCsvAll}
              size="sm"
              variant={exportProgress ? "destructive" : "default"}
            >
              <Download className="mr-2 h-4 w-4" />
              {exportProgress ? `Cancelar (p${exportProgress.page})` : "CSV completo"}
            </Button>
          </div>
        </CardContent>
      </Card>

      {exportProgress && (
        <Card>
          <CardContent className="p-3 text-xs text-muted-foreground">
            Exportando página {exportProgress.page} · {exportProgress.total} linhas acumuladas…
          </CardContent>
        </Card>
      )}

      <div className="grid gap-3 md:grid-cols-3">
        <Card>
          <CardHeader><CardTitle className="text-sm">Total no período</CardTitle></CardHeader>
          <CardContent><div className="text-2xl font-bold">{totals.total}</div></CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="text-sm">Por evento</CardTitle></CardHeader>
          <CardContent className="flex flex-wrap gap-1">
            {[...totals.byEvent.entries()].map(([k, v]) => (
              <Badge key={k} variant="secondary">{k}: {v}</Badge>
            ))}
            {totals.byEvent.size === 0 && <span className="text-xs text-muted-foreground">sem dados</span>}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="text-sm">Por pixel_key</CardTitle></CardHeader>
          <CardContent className="flex flex-wrap gap-1">
            {[...totals.byKey.entries()].map(([k, v]) => (
              <Badge key={k} variant="outline">{k.slice(0, 10)}…: {v}</Badge>
            ))}
            {totals.byKey.size === 0 && <span className="text-xs text-muted-foreground">sem dados</span>}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Últimos eventos ({rows.length})</CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b text-left text-muted-foreground">
                <th className="py-2 pr-3">Quando</th>
                <th className="py-2 pr-3">Evento</th>
                <th className="py-2 pr-3">Key</th>
                <th className="py-2 pr-3">VID</th>
                <th className="py-2 pr-3">URL</th>
                <th className="py-2 pr-3">UTM</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-b align-top">
                  <td className="py-1 pr-3 whitespace-nowrap">{new Date(r.created_at).toLocaleString()}</td>
                  <td className="py-1 pr-3"><Badge variant="secondary">{r.event}</Badge></td>
                  <td className="py-1 pr-3 font-mono">{r.pixel_key.slice(0, 10)}…</td>
                  <td className="py-1 pr-3 font-mono">{(r.vid ?? "").slice(0, 10)}</td>
                  <td className="py-1 pr-3 max-w-[280px] truncate" title={r.url ?? ""}>{r.url ?? ""}</td>
                  <td className="py-1 pr-3 max-w-[220px] truncate">
                    {Object.entries(r.utm ?? {}).map(([k, v]) => `${k}=${v}`).join(" ") || "—"}
                  </td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr><td colSpan={6} className="py-6 text-center text-muted-foreground">
                  Nenhum evento no período. Instale o snippet no site do cliente:{" "}
                  <code>&lt;script async src="/pixel.js" data-pixel-key="SUA_KEY"&gt;&lt;/script&gt;</code>
                </td></tr>
              )}
            </tbody>
          </table>
        </CardContent>
      </Card>
    </div>
  );
}

function StreamBadge({ status, live }: { status: StreamStatus; live: boolean }) {
  if (!live) return <Badge variant="outline">Streaming pausado</Badge>;
  if (status === "live")
    return (
      <Badge className="gap-1"><span className="h-2 w-2 animate-pulse rounded-full bg-green-500" /> Ao vivo</Badge>
    );
  if (status === "connecting") return <Badge variant="secondary">Conectando…</Badge>;
  if (status === "error") return <Badge variant="destructive">Erro no stream</Badge>;
  return <Badge variant="outline">Aguardando</Badge>;
}
