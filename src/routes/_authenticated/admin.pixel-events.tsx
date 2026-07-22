/**
 * Painel admin — eventos do Pixel em tempo real (polling 5s).
 * Filtro por pixel_key/event, janela temporal, export CSV do conjunto atual.
 */
import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Loader2, Download, RefreshCw } from "lucide-react";
import { PageHeader } from "@/components/page-parts";
import { useRequireRole } from "@/lib/require-role";
import { listPixelEvents, type PixelEventRow } from "@/lib/pixel-events.functions";
import { toCsv, downloadCsv, type CsvColumn } from "@/lib/csv";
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

function PixelEventsPage() {
  const { allowed, loading } = useRequireRole("admin");
  const list = useServerFn(listPixelEvents);
  const [rows, setRows] = useState<PixelEventRow[]>([]);
  const [key, setKey] = useState("");
  const [event, setEvent] = useState("");
  const [sinceMinutes, setSinceMinutes] = useState(60);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    setBusy(true);
    try {
      const r = await list({
        data: {
          limit: 200,
          key: key.trim() || undefined,
          event: event.trim() || undefined,
          sinceMinutes,
        },
      });
      setRows(r.rows);
      if (r.error) toast.error("Erro ao listar", { description: r.error });
    } catch (e) {
      toast.error("Falha", { description: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }, [list, key, event, sinceMinutes]);

  useEffect(() => {
    if (!allowed) return;
    refresh();
  }, [allowed, refresh]);

  useEffect(() => {
    if (!autoRefresh || !allowed) return;
    const t = setInterval(refresh, 5000);
    return () => clearInterval(t);
  }, [autoRefresh, allowed, refresh]);

  const totals = useMemo(() => {
    const byEvent = new Map<string, number>();
    const byKey = new Map<string, number>();
    for (const r of rows) {
      byEvent.set(r.event, (byEvent.get(r.event) ?? 0) + 1);
      byKey.set(r.pixel_key, (byKey.get(r.pixel_key) ?? 0) + 1);
    }
    return { byEvent, byKey, total: rows.length };
  }, [rows]);

  const exportCsv = () => {
    const cols: CsvColumn<PixelEventRow>[] = [
      { key: "created_at", header: "created_at", value: (r) => r.created_at },
      { key: "pixel_key", header: "pixel_key", value: (r) => r.pixel_key },
      { key: "event", header: "event", value: (r) => r.event },
      { key: "vid", header: "vid", value: (r) => r.vid ?? "" },
      { key: "url", header: "url", value: (r) => r.url ?? "" },
      { key: "referrer", header: "referrer", value: (r) => r.referrer ?? "" },
      { key: "utm_source", header: "utm_source", value: (r) => String(r.utm?.utm_source ?? "") },
      { key: "utm_medium", header: "utm_medium", value: (r) => String(r.utm?.utm_medium ?? "") },
      { key: "utm_campaign", header: "utm_campaign", value: (r) => String(r.utm?.utm_campaign ?? "") },
      { key: "props", header: "props", value: (r) => JSON.stringify(r.props ?? {}) },
      { key: "ua", header: "ua", value: (r) => r.ua ?? "" },
    ];
    downloadCsv(`pixel-events-${new Date().toISOString().slice(0, 19)}.csv`, toCsv(rows, cols));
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
        description="Rastreamento em tempo real dos eventos capturados pelo pixel.js (pageview, click, custom)."
      />

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Filtros</CardTitle>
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
              Atualizar
            </Button>
            <Button
              onClick={() => setAutoRefresh((v) => !v)}
              variant={autoRefresh ? "default" : "outline"}
              size="sm"
            >
              {autoRefresh ? "Auto 5s: ON" : "Auto 5s: OFF"}
            </Button>
          </div>
          <div className="flex items-end">
            <Button onClick={exportCsv} disabled={rows.length === 0} size="sm">
              <Download className="mr-2 h-4 w-4" /> CSV amostra
            </Button>
          </div>
        </CardContent>
      </Card>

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
