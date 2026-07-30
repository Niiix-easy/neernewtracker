/**
 * MÓDULO INDEPENDENTE — Admin: histórico de envios do rollup
 * (Slack, webhook e notificação interna) com status, payload e erro.
 */
import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Download, Eye, Loader2, RefreshCw, Send } from "lucide-react";
import { toast } from "sonner";
import { useRequireRole } from "@/lib/require-role";
import { OpsExportButtons } from "@/components/admin/OpsExportButtons";
import { notifyExportColumns } from "@/lib/rollup-notify-log";
import {
  channelLabel,
  filterNotifySends,
  notifySendsToCsv,
  prettyPayload,
  summarizeNotifySends,
  type NotifySendRow,
} from "@/lib/rollup-notify-log";
import { listNotifySends, resendNotifySend } from "@/lib/rollup-notify-log.functions";

export const Route = createFileRoute("/_authenticated/admin/rollup-notify-log")({
  head: () => ({
    meta: [
      { title: "Histórico de envios do rollup — Admin NerTracker" },
      {
        name: "description",
        content: "Envios de Slack, webhook e notificação interna do rollup com status de entrega, payload e erro.",
      },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: NotifyLogPage,
});

function NotifyLogPage() {
  const { allowed, loading } = useRequireRole("admin");
  const fetchRows = useServerFn(listNotifySends);
  const resend = useServerFn(resendNotifySend);

  const [rows, setRows] = useState<NotifySendRow[]>([]);
  const [channel, setChannel] = useState("all");
  const [status, setStatus] = useState("all");
  const [search, setSearch] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [busy, setBusy] = useState(false);
  const [detail, setDetail] = useState<NotifySendRow | null>(null);

  const load = useCallback(async () => {
    setBusy(true);
    try {
      const res = await fetchRows({ data: { limit: 300 } });
      if (res.error) toast.error(res.error);
      setRows(res.rows);
    } finally {
      setBusy(false);
    }
  }, [fetchRows]);

  useEffect(() => {
    if (allowed) void load();
  }, [allowed, load]);

  const filtered = useMemo(
    () => filterNotifySends(rows, { channel, status, search, from, to }),
    [rows, channel, status, search, from, to],
  );
  const summary = useMemo(() => summarizeNotifySends(filtered), [filtered]);

  const exportCsv = () => {
    const blob = new Blob([notifySendsToCsv(filtered)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `rollup-envios-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (loading || !allowed) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="space-y-6 p-4 md:p-8">
      <PageHeader
        title="Histórico de envios do rollup"
        description="Todos os avisos enviados por Slack, webhook e notificação interna, com status, conteúdo e erro."
      />

      <Card>
        <CardHeader className="flex-row flex-wrap items-end justify-between gap-4">
          <CardTitle className="text-base">Filtros</CardTitle>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={exportCsv} disabled={filtered.length === 0}>
              <Download className="mr-2 h-4 w-4" /> CSV rápido
            </Button>
            <OpsExportButtons rows={filtered} name="envios-rollup" columns={notifyExportColumns} />
            <Button size="sm" variant="outline" onClick={() => void load()} disabled={busy}>
              <RefreshCw className={`mr-2 h-4 w-4 ${busy ? "animate-spin" : ""}`} /> Atualizar
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div className="space-y-1">
              <Label className="text-xs">Canal</Label>
              <Select value={channel} onValueChange={setChannel}>
                <SelectTrigger className="h-9">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todos</SelectItem>
                  <SelectItem value="slack">Slack</SelectItem>
                  <SelectItem value="webhook">Webhook</SelectItem>
                  <SelectItem value="internal">Notificação interna</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Entrega</Label>
              <Select value={status} onValueChange={setStatus}>
                <SelectTrigger className="h-9">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todas</SelectItem>
                  <SelectItem value="sent">Entregues</SelectItem>
                  <SelectItem value="failed">Com falha</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">De</Label>
              <Input type="date" className="h-9" value={from} onChange={(e) => setFrom(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Até</Label>
              <Input type="date" className="h-9" value={to} onChange={(e) => setTo(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Busca</Label>
              <Input
                className="h-9"
                placeholder="erro, alerta, conteúdo…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-2 text-xs text-muted-foreground">
            <Badge variant="outline">{summary.total} envio(s)</Badge>
            <Badge variant="secondary">{summary.sent} entregue(s)</Badge>
            <Badge variant={summary.failed ? "destructive" : "outline"}>{summary.failed} com falha</Badge>
            <Badge variant="outline">{summary.successRatePct}% de sucesso</Badge>
            {Object.entries(summary.byChannel).map(([c, v]) => (
              <Badge key={c} variant="outline">
                {channelLabel(c)}: {v.sent}/{v.sent + v.failed}
              </Badge>
            ))}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Envios</CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Quando</TableHead>
                <TableHead>Canal</TableHead>
                <TableHead>Tipo</TableHead>
                <TableHead>Entrega</TableHead>
                <TableHead>Erro</TableHead>
                <TableHead className="text-right">Ações</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="whitespace-nowrap text-xs">
                    {new Date(r.created_at).toLocaleString("pt-BR")}
                  </TableCell>
                  <TableCell className="text-xs">{channelLabel(r.channel)}</TableCell>
                  <TableCell className="text-xs">{r.kind}</TableCell>
                  <TableCell>
                    <Badge variant={r.status === "sent" ? "secondary" : "destructive"}>
                      {r.status === "sent" ? "entregue" : "falhou"}
                    </Badge>
                  </TableCell>
                  <TableCell className="max-w-[220px] truncate text-xs text-destructive">{r.error ?? "—"}</TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-1">
                      <Button size="sm" variant="ghost" onClick={() => setDetail(r)}>
                        <Eye className="h-4 w-4" />
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busy}
                        onClick={async () => {
                          setBusy(true);
                          try {
                            const res = await resend({ data: { id: r.id } });
                            if (res.ok) toast.success("Reenviado");
                            else toast.error(res.error ?? "Falha no reenvio");
                            void load();
                          } finally {
                            setBusy(false);
                          }
                        }}
                      >
                        <Send className="h-4 w-4" />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
              {filtered.length === 0 && (
                <TableRow>
                  <TableCell colSpan={6} className="py-8 text-center text-sm text-muted-foreground">
                    Nenhum envio encontrado com os filtros atuais.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog open={!!detail} onOpenChange={(o) => !o && setDetail(null)}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Detalhes do envio</DialogTitle>
          </DialogHeader>
          {detail && (
            <div className="space-y-3 text-sm">
              <div className="grid gap-2 sm:grid-cols-2">
                <p>
                  <span className="text-muted-foreground">Canal:</span> {channelLabel(detail.channel)}
                </p>
                <p>
                  <span className="text-muted-foreground">Entrega:</span> {detail.status}
                </p>
                <p>
                  <span className="text-muted-foreground">Destino:</span> {detail.target ?? "—"}
                </p>
                <p>
                  <span className="text-muted-foreground">Tempo:</span>{" "}
                  {detail.duration_ms === null ? "—" : `${detail.duration_ms}ms`}
                </p>
                <p className="sm:col-span-2">
                  <span className="text-muted-foreground">Alerta:</span> {detail.alert_id ?? "—"}
                </p>
              </div>
              {detail.detail && <p className="rounded-md border p-2 text-xs">{detail.detail}</p>}
              {detail.error && (
                <p className="rounded-md border border-destructive/40 p-2 text-xs text-destructive">{detail.error}</p>
              )}
              <div>
                <p className="mb-1 text-xs text-muted-foreground">Conteúdo enviado</p>
                <pre className="max-h-72 overflow-auto rounded-md bg-muted p-3 text-xs">
                  {prettyPayload(detail.payload)}
                </pre>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
