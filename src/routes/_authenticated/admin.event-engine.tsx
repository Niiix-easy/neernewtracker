/**
 * Módulo 1 — Event Engine: eventos normalizados de todas as origens.
 */
import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Loader2, RefreshCw, Download } from "lucide-react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useRequireRole } from "@/lib/require-role";
import { listTrackingEvents, type TrackingEventRow } from "@/lib/traffic-intel.functions";
import { toCsv, downloadCsv, type CsvColumn } from "@/lib/csv";
import { TRAFFIC_SOURCES } from "@/lib/event-engine";

export const Route = createFileRoute("/_authenticated/admin/event-engine")({
  head: () => ({
    meta: [
      { title: "Event Engine — Admin NerTracker" },
      { name: "description", content: "Eventos normalizados de todas as origens de tráfego." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: EventEnginePage,
});

const columns: CsvColumn<TrackingEventRow>[] = [
  { key: "occurred_at", header: "Data", value: (r) => r.occurred_at },
  { key: "event_name", header: "Evento", value: (r) => r.event_name },
  { key: "event_category", header: "Categoria", value: (r) => r.event_category },
  { key: "source", header: "Origem", value: (r) => r.source },
  { key: "campaign", header: "Campanha", value: (r) => r.campaign },
  { key: "page_path", header: "Página", value: (r) => r.page_path },
  { key: "value", header: "Valor", value: (r) => r.value },
];


function EventEnginePage() {
  const { allowed, loading } = useRequireRole("admin");
  const list = useServerFn(listTrackingEvents);
  const [rows, setRows] = useState<TrackingEventRow[]>([]);
  const [source, setSource] = useState("");
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    try {
      const res = await list({
        data: {
          limit: 200,
          offset: 0,
          sinceMinutes: 1440,
          source: source || undefined,
          search: search.trim() || undefined,
        },
      });
      setRows(res.rows);
    } finally {
      setBusy(false);
    }
  }, [list, source, search]);

  useEffect(() => {
    if (allowed) void load();
  }, [allowed, load]);

  if (loading) return <Loader2 className="h-5 w-5 animate-spin" />;
  if (!allowed) return null;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Event Engine"
        description="Pipeline unificado: todos os eventos de Meta, Google, TikTok, Pinterest, Taboola, orgânico, e-mail e direto em um formato único."
      />
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Filtros</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <Label htmlFor="src">Origem</Label>
            <select
              id="src"
              className="h-9 rounded-md border bg-background px-2 text-sm"
              value={source}
              onChange={(e) => setSource(e.target.value)}
            >
              <option value="">Todas</option>
              {TRAFFIC_SOURCES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="q">Evento</Label>
            <Input id="q" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="purchase" />
          </div>
          <Button onClick={() => void load()} disabled={busy}>
            {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
            Atualizar
          </Button>
          <Button
            variant="outline"
            onClick={() => downloadCsv("event-engine.csv", toCsv(rows, columns))}
            disabled={!rows.length}
          >
            <Download className="mr-2 h-4 w-4" /> CSV
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Evento</TableHead>
                <TableHead>Categoria</TableHead>
                <TableHead>Origem</TableHead>
                <TableHead>Campanha</TableHead>
                <TableHead>Página</TableHead>
                <TableHead className="text-right">Quando</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={6} className="py-8 text-center text-sm text-muted-foreground">
                    Nenhum evento normalizado ainda. Instale o pixel e envie eventos para /api/public/events.
                  </TableCell>
                </TableRow>
              )}
              {rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="font-medium">{r.event_name}</TableCell>
                  <TableCell>
                    <Badge variant="secondary">{r.event_category}</Badge>
                  </TableCell>
                  <TableCell>
                    <Badge>{r.source}</Badge>
                  </TableCell>
                  <TableCell className="text-sm">{r.campaign ?? "—"}</TableCell>
                  <TableCell className="text-sm">{r.page_path ?? "—"}</TableCell>
                  <TableCell className="text-right text-xs text-muted-foreground">
                    {new Date(r.occurred_at).toLocaleString("pt-BR")}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
