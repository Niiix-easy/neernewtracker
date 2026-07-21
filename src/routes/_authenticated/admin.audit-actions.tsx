import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Download, FileJson, Loader2, ChevronLeft, ChevronRight, Eye, Copy } from "lucide-react";
import { toast } from "sonner";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useRequireRole } from "@/lib/require-role";
import { listActionAudit } from "@/lib/monitor-admin.functions";
import { toCsv, downloadCsv } from "@/lib/csv";

export const Route = createFileRoute("/_authenticated/admin/audit-actions")({
  head: () => ({
    meta: [
      { title: "Auditoria de ações — NerTracker" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: AuditActionsPage,
});

type Action =
  | "all"
  | "stripe_delivery_reprocess"
  | "monitor_settings_update"
  | "duplicate_alert_threshold_update"
  | "duplicate_alert_window_update"
  | "monitor_shared_secret_update"
  | "webhook_settings_update";

const ACTION_LABEL: Record<Action, string> = {
  all: "Todas",
  stripe_delivery_reprocess: "Reprocessar entrega",
  monitor_settings_update: "Config do monitor",
  duplicate_alert_threshold_update: "Threshold de duplicatas",
  duplicate_alert_window_update: "Janela de duplicatas",
  monitor_shared_secret_update: "Segredo do monitor",
  webhook_settings_update: "Config de webhook",
};

function actionVariant(a: string): "default" | "secondary" | "destructive" | "outline" {
  if (a === "stripe_delivery_reprocess") return "default";
  if (a === "monitor_shared_secret_update") return "destructive";
  return "secondary";
}

/**
 * Transforma o campo `target` ("<tabela>#<uuid>") num link direto para
 * a tela correspondente (delivery, run, etc.). Também considera IDs
 * relevantes no `payload` (ex.: newCorrelationId → filtro na tela de
 * deliveries).
 */
function TargetLink({ target, payload }: { target: string | null; payload: any }) {
  if (!target) return <>—</>;
  const [table, id] = target.split("#");
  if (table === "stripe_webhook_deliveries" && id) {
    const cid = payload?.newCorrelationId as string | undefined;
    const href = cid
      ? `/admin/stripe-deliveries?cid=${encodeURIComponent(cid)}`
      : `/admin/stripe-deliveries?deliveryId=${encodeURIComponent(id)}`;
    return <a href={href} className="text-primary hover:underline">{target}</a>;
  }
  if (table === "monitor_check_runs" && id) {
    return <Link to="/admin/duplicate-monitor/$runId" params={{ runId: id }} className="text-primary hover:underline">{target}</Link>;
  }
  if (table === "monitor_settings") {
    return <Link to="/admin/duplicate-monitor" className="text-primary hover:underline">{target}</Link>;
  }
  return <>{target}</>;
}



function AuditActionsPage() {
  useRequireRole("admin");
  const load = useServerFn(listActionAudit);

  const [action, setAction] = useState<Action>("all");
  const [range, setRange] = useState<"7d" | "30d" | "90d" | "all">("30d");
  const [actorSearch, setActorSearch] = useState("");
  const [targetSearch, setTargetSearch] = useState("");
  const [limit, setLimit] = useState(50);
  const [offset, setOffset] = useState(0);
  const [detail, setDetail] = useState<any | null>(null);

  const { from, to } = useMemo(() => {
    if (range === "all") return { from: undefined, to: undefined };
    const days = range === "7d" ? 7 : range === "30d" ? 30 : 90;
    const now = new Date();
    return {
      from: new Date(now.getTime() - days * 86_400_000).toISOString(),
      to: now.toISOString(),
    };
  }, [range]);

  const q = useQuery({
    queryKey: ["audit-actions", action, from, to, actorSearch, targetSearch, limit, offset],
    queryFn: () =>
      load({
        data: {
          action,
          from,
          to,
          actorSearch: actorSearch || undefined,
          targetSearch: targetSearch || undefined,
          limit,
          offset,
        },
      }),
  });

  const rows = q.data?.rows ?? [];
  const total = q.data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / limit));
  const page = Math.floor(offset / limit) + 1;

  function copy(text: string) {
    navigator.clipboard.writeText(text);
    toast.success("Copiado");
  }

  function exportCsv() {
    if (!rows.length) return toast.error("Nada para exportar");
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const csv = toCsv(rows, [
      { key: "created_at", header: "created_at", value: (r: any) => r.created_at },
      { key: "action", header: "action", value: (r: any) => r.action },
      { key: "actor_id", header: "actor_id", value: (r: any) => r.actor_id ?? "" },
      { key: "route", header: "route", value: (r: any) => r.route ?? "" },
      { key: "target", header: "target", value: (r: any) => r.target ?? "" },
      { key: "details", header: "details", value: (r: any) => r.details ?? "" },
      { key: "payload", header: "payload", value: (r: any) => JSON.stringify(r.payload ?? {}) },
    ]);
    downloadCsv(`audit-actions-${stamp}.csv`, csv);
  }

  function exportJson() {
    if (!rows.length) return toast.error("Nada para exportar");
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const blob = new Blob([JSON.stringify(rows, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `audit-actions-${stamp}.json`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <div className="max-w-6xl mx-auto p-4 md:p-6 space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Auditoria de ações administrativas</h1>
        <p className="text-sm text-muted-foreground">
          Reprocessamentos, alterações de threshold/janela, rotação de segredos e ajustes de configuração —
          com usuário, horário e payload relevante para consulta rápida.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Filtros</CardTitle>
          <CardDescription>Combine ação, período e buscas por autor/alvo para localizar mudanças específicas.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 md:grid-cols-4">
          <div>
            <Label>Ação</Label>
            <Select value={action} onValueChange={(v) => { setAction(v as Action); setOffset(0); }}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {(Object.keys(ACTION_LABEL) as Action[]).map((k) => (
                  <SelectItem key={k} value={k}>{ACTION_LABEL[k]}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label>Período</Label>
            <Select value={range} onValueChange={(v) => { setRange(v as any); setOffset(0); }}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="7d">Últimos 7 dias</SelectItem>
                <SelectItem value="30d">Últimos 30 dias</SelectItem>
                <SelectItem value="90d">Últimos 90 dias</SelectItem>
                <SelectItem value="all">Tudo</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label>Autor (ID)</Label>
            <Input placeholder="uuid…" value={actorSearch} onChange={(e) => { setActorSearch(e.target.value); setOffset(0); }} />
          </div>
          <div>
            <Label>Alvo</Label>
            <Input placeholder="stripe_webhook_deliveries#…" value={targetSearch} onChange={(e) => { setTargetSearch(e.target.value); setOffset(0); }} />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between flex-wrap gap-2">
          <div>
            <CardTitle className="text-base">Registros ({total})</CardTitle>
            <CardDescription>Página {page} de {pageCount}</CardDescription>
          </div>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={exportCsv} disabled={!rows.length}>
              <Download className="h-3 w-3 mr-1" /> CSV
            </Button>
            <Button size="sm" variant="outline" onClick={exportJson} disabled={!rows.length}>
              <FileJson className="h-3 w-3 mr-1" /> JSON
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {q.isLoading ? (
            <div className="p-8 text-center"><Loader2 className="h-5 w-5 animate-spin inline" /></div>
          ) : rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nenhum registro para esses filtros.</p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Quando</TableHead>
                    <TableHead>Ação</TableHead>
                    <TableHead>Autor</TableHead>
                    <TableHead>Alvo</TableHead>
                    <TableHead>Detalhes</TableHead>
                    <TableHead>Rota</TableHead>
                    <TableHead>Ver</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((r: any) => (
                    <TableRow key={r.id}>
                      <TableCell className="whitespace-nowrap text-xs">{new Date(r.created_at).toLocaleString()}</TableCell>
                      <TableCell><Badge variant={actionVariant(r.action)}>{r.action}</Badge></TableCell>
                      <TableCell className="font-mono text-[10px] max-w-[160px] truncate" title={r.actor_id ?? ""}>{r.actor_id ?? "—"}</TableCell>
                      <TableCell className="font-mono text-[10px] max-w-[220px] truncate" title={r.target ?? ""}>
                        <TargetLink target={r.target} payload={r.payload} />
                      </TableCell>
                      <TableCell className="text-xs max-w-[240px] truncate" title={r.details ?? ""}>{r.details ?? "—"}</TableCell>
                      <TableCell className="text-xs">{r.route ?? "—"}</TableCell>
                      <TableCell>
                        <Button size="sm" variant="ghost" onClick={() => setDetail(r)}>
                          <Eye className="h-3 w-3" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
          <div className="flex items-center justify-between mt-4">
            <Select value={String(limit)} onValueChange={(v) => { setLimit(Number(v)); setOffset(0); }}>
              <SelectTrigger className="w-[110px]"><SelectValue /></SelectTrigger>
              <SelectContent>
                {[25, 50, 100, 200].map((n) => <SelectItem key={n} value={String(n)}>{n} / pág</SelectItem>)}
              </SelectContent>
            </Select>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" onClick={() => setOffset(Math.max(0, offset - limit))} disabled={offset === 0}>
                <ChevronLeft className="h-3 w-3" />
              </Button>
              <Button size="sm" variant="outline" onClick={() => setOffset(offset + limit)} disabled={offset + limit >= total}>
                <ChevronRight className="h-3 w-3" />
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      <Dialog open={!!detail} onOpenChange={(o) => !o && setDetail(null)}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{detail?.action}</DialogTitle>
            <DialogDescription>{detail?.created_at ? new Date(detail.created_at).toLocaleString() : ""}</DialogDescription>
          </DialogHeader>
          {detail && (
            <div className="space-y-3 text-sm">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <div className="text-xs text-muted-foreground">Autor</div>
                  <div className="font-mono text-xs break-all">{detail.actor_id ?? "—"}</div>
                </div>
                <div>
                  <div className="text-xs text-muted-foreground">Rota</div>
                  <div className="font-mono text-xs break-all">{detail.route ?? "—"}</div>
                </div>
                <div className="col-span-2">
                  <div className="text-xs text-muted-foreground flex items-center gap-2">
                    Alvo
                    {detail.target && (
                      <Button size="sm" variant="ghost" className="h-5 px-1" onClick={() => copy(detail.target)}>
                        <Copy className="h-3 w-3" />
                      </Button>
                    )}
                  </div>
                  <div className="font-mono text-xs break-all">{detail.target ?? "—"}</div>
                </div>
                <div className="col-span-2">
                  <div className="text-xs text-muted-foreground">Detalhes</div>
                  <div className="text-xs">{detail.details ?? "—"}</div>
                </div>
              </div>
              <div>
                <div className="text-xs text-muted-foreground mb-1">Payload</div>
                <pre className="bg-muted p-3 rounded text-[10px] overflow-auto max-h-80">
{JSON.stringify(detail.payload ?? {}, null, 2)}
                </pre>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
