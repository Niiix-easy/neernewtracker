/**
 * Módulo 2 — Visitor Identity: visitantes unificados, devices e sessões.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Loader2, RefreshCw, ChevronRight } from "lucide-react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useRequireRole } from "@/lib/require-role";
import { listVisitors, getVisitorDetail, type VisitorRow } from "@/lib/traffic-intel.functions";

export const Route = createFileRoute("/_authenticated/admin/visitors")({
  head: () => ({
    meta: [
      { title: "Visitor Identity — Admin NerTracker" },
      { name: "description", content: "Visitantes unificados por fingerprint, e-mail, telefone e IDs de mídia." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: VisitorsPage,
});

type Detail = Awaited<ReturnType<typeof getVisitorDetail>>;

function VisitorsPage() {
  const { allowed, loading } = useRequireRole("admin");
  const list = useServerFn(listVisitors);
  const detailFn = useServerFn(getVisitorDetail);
  const [rows, setRows] = useState<VisitorRow[]>([]);
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);

  const load = useCallback(async () => {
    setBusy(true);
    try {
      const res = await list({
        data: { limit: 200, offset: 0, sinceMinutes: 60 * 24 * 30, search: search.trim() || undefined },
      });
      setRows(res.rows);
    } finally {
      setBusy(false);
    }
  }, [list, search]);

  useEffect(() => {
    if (allowed) void load();
  }, [allowed, load]);

  const open = async (id: string) => {
    setSelected(id);
    setDetail(null);
    setDetail(await detailFn({ data: { visitorId: id } }));
  };

  if (loading) return <Loader2 className="h-5 w-5 animate-spin" />;
  if (!allowed) return null;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Visitor Identity"
        description="Unificação do mesmo visitante por fingerprint, e-mail, telefone, pixel_id e IDs de mídia, com devices e sessões."
      />
      <div className="flex flex-wrap gap-2">
        <Input
          className="max-w-xs"
          placeholder="Buscar chave do visitante"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <Button onClick={() => void load()} disabled={busy}>
          {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
          Atualizar
        </Button>
      </div>

      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Visitante</TableHead>
                <TableHead>Origem</TableHead>
                <TableHead className="text-right">Sessões</TableHead>
                <TableHead className="text-right">Eventos</TableHead>
                <TableHead className="text-right">Tempo</TableHead>
                <TableHead className="text-right">Último acesso</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={7} className="py-8 text-center text-sm text-muted-foreground">
                    Nenhum visitante identificado ainda.
                  </TableCell>
                </TableRow>
              )}
              {rows.map((v) => (
                <TableRow key={v.id}>
                  <TableCell className="max-w-[240px] truncate font-mono text-xs">{v.visitor_key}</TableCell>
                  <TableCell>
                    <Badge variant="secondary">{v.last_source ?? "—"}</Badge>
                  </TableCell>
                  <TableCell className="text-right">{v.sessions_count}</TableCell>
                  <TableCell className="text-right">{v.events_count}</TableCell>
                  <TableCell className="text-right">{Math.round(v.total_time_ms / 1000)}s</TableCell>
                  <TableCell className="text-right text-xs text-muted-foreground">
                    {new Date(v.last_seen_at).toLocaleString("pt-BR")}
                  </TableCell>
                  <TableCell className="text-right">
                    <Button size="sm" variant="ghost" onClick={() => void open(v.id)}>
                      <ChevronRight className="h-4 w-4" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {selected && (
        <Card>
          <CardContent className="space-y-4 p-4 text-sm">
            {!detail && <Loader2 className="h-4 w-4 animate-spin" />}
            {detail && (
              <>
                <div>
                  <p className="mb-1 font-medium">Identidades ({detail.identities.length})</p>
                  <div className="flex flex-wrap gap-1">
                    {(detail.identities as Array<Record<string, string>>).map((i, idx: number) => (
                      <Badge key={idx} variant="outline" className="font-mono text-[10px]">
                        {i.kind}: {String(i.value).slice(0, 18)}…
                      </Badge>
                    ))}
                  </div>
                </div>
                <div>
                  <p className="mb-1 font-medium">Devices ({detail.devices.length})</p>
                  {(detail.devices as Array<Record<string, string | null>>).map((d, idx: number) => (
                    <p key={idx} className="text-xs text-muted-foreground">
                      {d.device_type} · {d.browser ?? "?"} · {d.os ?? "?"} · {d.timezone ?? "?"}
                    </p>
                  ))}
                </div>
                <div>
                  <p className="mb-1 font-medium">Sessões ({detail.sessions.length})</p>
                  {(detail.sessions as Array<Record<string, any>>).slice(0, 10).map((s, idx: number) => (
                    <p key={idx} className="text-xs text-muted-foreground">
                      {new Date(s.started_at).toLocaleString("pt-BR")} · {s.source} · {s.events_count} eventos ·{" "}
                      {Math.round((s.duration_ms ?? 0) / 1000)}s · scroll {s.max_scroll_pct}%
                    </p>
                  ))}
                </div>
                <div className="flex gap-4">
                  <p>
                    Score: <strong>{detail.score?.score ?? "—"}</strong> ({detail.score?.tier ?? "—"})
                  </p>
                  <p>
                    Confiança: <strong>{detail.fraud?.trust_score ?? "—"}</strong> ({detail.fraud?.risk_level ?? "—"})
                  </p>
                </div>
              </>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
