/**
 * Monitor de entregas com filtros (período, marketplace, regra, canal, status),
 * exportação CSV/JSON, dialog de detalhes por tentativa (payload, resposta,
 * timeline de retries) e polling automático para atualização quase em tempo real.
 */
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { RefreshCw, MoonStar, Download, Eye, ArrowUpDown, Search } from "lucide-react";
import { toCsv } from "@/lib/csv";
import {
  listDeliveryAttemptsGrouped,
  listDeliveryAttemptsFiltered,
  exportDeliveryAttempts,
  retryFailedDeliveries,
  previewSilenceWindow,
  getDeliveryAttemptDetails,
  startDeliveryExportJob,
  listDeliveryExportJobs,
  getDeliveryExportContent,
} from "@/lib/notification-prefs.functions";

const POLL_MS = 15_000;

type Filters = {
  days: number;
  platform: string;
  ruleId: string;
  channel: "all" | "slack" | "email" | "push";
  status: "all" | "failed" | "pending" | "success";
};

export function DeliveriesMonitorPanel() {
  const qc = useQueryClient();
  const [filters, setFilters] = useState<Filters>({
    days: 7, platform: "", ruleId: "", channel: "all", status: "all",
  });
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [sortKey, setSortKey] = useState<"created_at" | "channel" | "status" | "attempt" | "platform" | "last_error">("created_at");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");

  const listGroupedFn = useServerFn(listDeliveryAttemptsGrouped);
  const listFn = useServerFn(listDeliveryAttemptsFiltered);
  const exportFn = useServerFn(exportDeliveryAttempts);
  const retryFn = useServerFn(retryFailedDeliveries);

  const serverFilters = useMemo(() => ({
    days: filters.days,
    platform: filters.platform || undefined,
    ruleId: filters.ruleId || undefined,
    channel: filters.channel,
    status: filters.status,
    limit: 1000,
  }), [filters]);

  const groupedQ = useQuery({
    queryKey: ["notif-deliveries-grouped", serverFilters],
    queryFn: () => listGroupedFn({ data: serverFilters }),
    refetchInterval: POLL_MS,
  });

  const listQ = useQuery({
    queryKey: ["notif-deliveries-list", serverFilters],
    queryFn: () => listFn({ data: serverFilters }),
    refetchInterval: POLL_MS,
  });

  const retryM = useMutation({
    mutationFn: (ids: string[]) => retryFn({ data: { ids } }),
    onSuccess: (r) => {
      toast.success(`Reenviadas: ${r.ok}/${r.retried} (${r.failed} falharam)`);
      qc.invalidateQueries({ queryKey: ["notif-deliveries-grouped"] });
      qc.invalidateQueries({ queryKey: ["notif-deliveries-list"] });
    },
    onError: (e: any) => toast.error(e.message),
  });

  const doExport = async (format: "csv" | "json") => {
    try {
      const r = await exportFn({ data: { ...serverFilters, format } });
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
      if (format === "json") {
        const blob = new Blob([JSON.stringify(r.rows, null, 2)], { type: "application/json" });
        triggerDownload(blob, `deliveries-${stamp}.json`);
      } else {
        const csv = toCsv(r.rows as any[], [
          { key: "created_at", header: "created_at", value: (r) => r.created_at },
          { key: "channel", header: "channel", value: (r) => r.channel },
          { key: "status", header: "status", value: (r) => r.status },
          { key: "attempt", header: "attempt", value: (r) => r.attempt },
          { key: "max_attempts", header: "max_attempts", value: (r) => r.max_attempts },
          { key: "platform", header: "platform", value: (r) => r.payload?.platform ?? "" },
          { key: "rule_id", header: "rule_id", value: (r) => r.payload?.rule_id ?? "" },
          { key: "last_error", header: "last_error", value: (r) => r.last_error ?? "" },
          { key: "next_retry_at", header: "next_retry_at", value: (r) => r.next_retry_at ?? "" },
          { key: "evaluation_id", header: "evaluation_id", value: (r) => r.evaluation_id ?? "" },
        ]);
        triggerDownload(new Blob([csv], { type: "text/csv" }), `deliveries-${stamp}.csv`);
      }
      toast.success(`${r.count} registros exportados.`);
    } catch (e: any) {
      toast.error(e.message);
    }
  };

  const groups = groupedQ.data?.groups ?? [];
  const rawItems = (listQ.data ?? []) as any[];

  // Busca + ordenação client-side sobre a lista de tentativas
  const items = useMemo(() => {
    const q = search.trim().toLowerCase();
    let out = q
      ? rawItems.filter((r) => {
          const hay = [
            r.channel, r.status, r.last_error,
            r.payload?.platform, r.payload?.rule_id, r.id, r.evaluation_id,
          ].map((v) => String(v ?? "").toLowerCase()).join(" ");
          return hay.includes(q);
        })
      : rawItems;
    const dir = sortDir === "asc" ? 1 : -1;
    const getVal = (r: any): string | number => {
      switch (sortKey) {
        case "platform": return r.payload?.platform ?? "";
        case "attempt": return Number(r.attempt ?? 0);
        case "last_error": return r.last_error ?? "";
        default: return r[sortKey] ?? "";
      }
    };
    out = [...out].sort((a, b) => {
      const va = getVal(a), vb = getVal(b);
      if (va === vb) return 0;
      return va > vb ? dir : -dir;
    });
    return out;
  }, [rawItems, search, sortKey, sortDir]);

  const toggleSort = (k: typeof sortKey) => {
    if (k === sortKey) setSortDir(sortDir === "asc" ? "desc" : "asc");
    else { setSortKey(k); setSortDir("desc"); }
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center justify-between text-base">
            <span>Filtros</span>
            <Badge variant="outline" className="text-[10px]">Auto-atualiza a cada {POLL_MS / 1000}s</Badge>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid gap-2 md:grid-cols-6">
            <Select value={String(filters.days)} onValueChange={(v) => setFilters({ ...filters, days: Number(v) })}>
              <SelectTrigger><SelectValue placeholder="Período" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="1">24h</SelectItem>
                <SelectItem value="7">7d</SelectItem>
                <SelectItem value="30">30d</SelectItem>
                <SelectItem value="90">90d</SelectItem>
              </SelectContent>
            </Select>
            <Input placeholder="Marketplace (ex: shopify)"
              value={filters.platform} onChange={(e) => setFilters({ ...filters, platform: e.target.value })} />
            <Input placeholder="Rule ID (uuid)"
              value={filters.ruleId} onChange={(e) => setFilters({ ...filters, ruleId: e.target.value })} />
            <Select value={filters.channel} onValueChange={(v: any) => setFilters({ ...filters, channel: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos canais</SelectItem>
                <SelectItem value="slack">Slack</SelectItem>
                <SelectItem value="email">E-mail</SelectItem>
                <SelectItem value="push">Push</SelectItem>
              </SelectContent>
            </Select>
            <Select value={filters.status} onValueChange={(v: any) => setFilters({ ...filters, status: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos status</SelectItem>
                <SelectItem value="success">Sucesso</SelectItem>
                <SelectItem value="failed">Falha</SelectItem>
                <SelectItem value="pending">Pendente</SelectItem>
              </SelectContent>
            </Select>
            <div className="flex gap-1">
              <Button size="sm" variant="outline" onClick={() => { groupedQ.refetch(); listQ.refetch(); }}>
                <RefreshCw className="h-4 w-4" />
              </Button>
              <Button size="sm" variant="outline" onClick={() => doExport("csv")}>
                <Download className="h-4 w-4 mr-1" />CSV
              </Button>
              <Button size="sm" variant="outline" onClick={() => doExport("json")}>
                <Download className="h-4 w-4 mr-1" />JSON
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">Agrupado por regra × plataforma × canal</CardTitle></CardHeader>
        <CardContent>
          {groupedQ.isLoading ? (
            <p className="text-sm text-muted-foreground">Carregando…</p>
          ) : groups.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nenhuma entrega no período.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Plataforma</TableHead>
                  <TableHead>Regra</TableHead>
                  <TableHead>Canal</TableHead>
                  <TableHead className="text-center">Total</TableHead>
                  <TableHead className="text-center">OK</TableHead>
                  <TableHead className="text-center">Falha</TableHead>
                  <TableHead className="text-center">Pending</TableHead>
                  <TableHead>Último erro</TableHead>
                  <TableHead className="text-right">Ações</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {groups.map((g, i) => (
                  <TableRow key={i}>
                    <TableCell className="font-medium">{g.platform}</TableCell>
                    <TableCell className="text-xs font-mono text-muted-foreground">
                      {g.rule_id ? g.rule_id.slice(0, 8) : "—"}
                    </TableCell>
                    <TableCell><Badge variant="outline">{g.channel}</Badge></TableCell>
                    <TableCell className="text-center">{g.total}</TableCell>
                    <TableCell className="text-center text-emerald-600">{g.success}</TableCell>
                    <TableCell className="text-center text-destructive">{g.failed}</TableCell>
                    <TableCell className="text-center text-yellow-600">{g.pending}</TableCell>
                    <TableCell className="max-w-[240px] truncate text-xs text-muted-foreground">
                      {g.last_error ?? "—"}
                    </TableCell>
                    <TableCell className="text-right">
                      <Button size="sm" variant="outline"
                        disabled={g.failed + g.pending === 0 || retryM.isPending}
                        onClick={() => retryM.mutate(g.ids)}>
                        Reenviar
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center justify-between gap-2">
            <span>Tentativas ({items.length})</span>
            <div className="relative w-64">
              <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
              <Input
                className="pl-7 h-8 text-xs"
                placeholder="Buscar canal, status, erro, ID…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
          </CardTitle>
        </CardHeader>
        <CardContent>
          {listQ.isLoading ? (
            <p className="text-sm text-muted-foreground">Carregando…</p>
          ) : items.length === 0 ? (
            <p className="text-sm text-muted-foreground">Sem tentativas com esses filtros.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <SortHead label="Data" active={sortKey === "created_at"} dir={sortDir} onClick={() => toggleSort("created_at")} />
                  <SortHead label="Canal" active={sortKey === "channel"} dir={sortDir} onClick={() => toggleSort("channel")} />
                  <SortHead label="Status" active={sortKey === "status"} dir={sortDir} onClick={() => toggleSort("status")} />
                  <SortHead label="Tent." align="center" active={sortKey === "attempt"} dir={sortDir} onClick={() => toggleSort("attempt")} />
                  <SortHead label="Plataforma" active={sortKey === "platform"} dir={sortDir} onClick={() => toggleSort("platform")} />
                  <SortHead label="Último erro" active={sortKey === "last_error"} dir={sortDir} onClick={() => toggleSort("last_error")} />
                  <TableHead className="text-right">Detalhes</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.slice(0, 200).map((r: any) => (
                  <TableRow key={r.id}>
                    <TableCell className="text-xs">{new Date(r.created_at).toLocaleString("pt-BR")}</TableCell>
                    <TableCell><Badge variant="outline">{r.channel}</Badge></TableCell>
                    <TableCell>
                      <Badge className={
                        r.status === "success" ? "bg-emerald-500/15 text-emerald-600" :
                        r.status === "failed" ? "bg-destructive/15 text-destructive" :
                        "bg-yellow-500/15 text-yellow-600"
                      }>{r.status}</Badge>
                    </TableCell>
                    <TableCell className="text-center text-xs">
                      {r.attempt}/{r.max_attempts}
                    </TableCell>
                    <TableCell className="text-xs">{r.payload?.platform ?? "—"}</TableCell>
                    <TableCell className="max-w-[200px] truncate text-xs text-muted-foreground">
                      {r.last_error ?? "—"}
                    </TableCell>
                    <TableCell className="text-right">
                      <Button size="sm" variant="ghost" onClick={() => setDetailsId(r.id)}>
                        <Eye className="h-4 w-4" />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <AsyncExportPanel filters={serverFilters} />


      <AttemptDetailsDialog
        id={detailsId}
        onClose={() => setDetailsId(null)}
        onRetry={(id) => retryM.mutate([id])}
        getDetailsFn={useServerFn(getDeliveryAttemptDetails)}
      />
    </div>
  );
}

function AttemptDetailsDialog({
  id, onClose, onRetry, getDetailsFn,
}: {
  id: string | null;
  onClose: () => void;
  onRetry: (id: string) => void;
  getDetailsFn: (args: { data: { id: string } }) => Promise<any>;
}) {
  const q = useQuery({
    queryKey: ["delivery-details", id],
    queryFn: () => getDetailsFn({ data: { id: id! } }),
    enabled: !!id,
    refetchInterval: id ? POLL_MS : false,
  });
  const a = q.data?.attempt;
  const timeline = q.data?.timeline ?? [];
  return (
    <Dialog open={!!id} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Detalhes da tentativa</DialogTitle>
        </DialogHeader>
        {q.isLoading ? (
          <p className="text-sm text-muted-foreground">Carregando…</p>
        ) : !a ? (
          <p className="text-sm text-muted-foreground">Sem dados.</p>
        ) : (
          <div className="space-y-4 text-sm">
            <div className="grid grid-cols-2 gap-3">
              <Field label="ID" value={a.id} mono />
              <Field label="Evaluation" value={a.evaluation_id ?? "—"} mono />
              <Field label="Canal" value={a.channel} />
              <Field label="Status" value={a.status} />
              <Field label="Tentativa" value={`${a.attempt}/${a.max_attempts}`} />
              <Field label="Próximo retry" value={a.next_retry_at ? new Date(a.next_retry_at).toLocaleString("pt-BR") : "—"} />
              <Field label="Criado" value={new Date(a.created_at).toLocaleString("pt-BR")} />
              <Field label="Atualizado" value={new Date(a.updated_at).toLocaleString("pt-BR")} />
            </div>

            {a.last_error && (
              <div>
                <div className="text-xs font-semibold mb-1 text-destructive">Último erro / resposta</div>
                <pre className="rounded border bg-destructive/5 p-2 text-xs whitespace-pre-wrap">{a.last_error}</pre>
              </div>
            )}

            <div>
              <div className="text-xs font-semibold mb-1">Payload enviado ao provedor</div>
              <pre className="rounded border bg-muted/40 p-2 text-xs overflow-auto max-h-64">
                {JSON.stringify(a.payload, null, 2)}
              </pre>
            </div>

            <div>
              <div className="text-xs font-semibold mb-2">Timeline ({timeline.length})</div>
              <div className="space-y-1">
                {timeline.map((t: any) => (
                  <div key={t.id} className={`flex items-center gap-2 rounded border p-2 text-xs ${t.id === a.id ? "border-primary" : ""}`}>
                    <Badge variant="outline" className="text-[10px]">#{t.attempt}</Badge>
                    <Badge className={
                      t.status === "success" ? "bg-emerald-500/15 text-emerald-600" :
                      t.status === "failed" ? "bg-destructive/15 text-destructive" :
                      "bg-yellow-500/15 text-yellow-600"
                    }>{t.status}</Badge>
                    <span className="text-muted-foreground">{new Date(t.created_at).toLocaleString("pt-BR")}</span>
                    <span className="text-muted-foreground truncate flex-1">{t.last_error ?? ""}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex gap-2">
              <Button size="sm" onClick={() => onRetry(a.id)} disabled={a.status === "success"}>
                Reenviar agora
              </Button>
              <Button size="sm" variant="outline" onClick={() => {
                navigator.clipboard.writeText(a.id);
                toast.success("ID copiado");
              }}>Copiar ID</Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Field({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div>
      <div className="text-[11px] uppercase text-muted-foreground">{label}</div>
      <div className={mono ? "font-mono text-xs break-all" : "text-sm"}>{value}</div>
    </div>
  );
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click();
  document.body.removeChild(a); URL.revokeObjectURL(url);
}

export function SilencePreviewPanel() {
  const previewFn = useServerFn(previewSilenceWindow);
  const q = useQuery({
    queryKey: ["silence-preview"],
    queryFn: () => previewFn(),
    refetchInterval: POLL_MS,
  });
  const data = q.data;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <MoonStar className="h-4 w-4" />
          Prévia de silêncio — próximos 7 dias
          {data && <Badge variant="outline" className="ml-auto">{data.timezone}</Badge>}
        </CardTitle>
      </CardHeader>
      <CardContent>
        {q.isLoading ? (
          <p className="text-sm text-muted-foreground">Carregando…</p>
        ) : !data ? null : (
          <div className="grid gap-2 md:grid-cols-7">
            {data.days.map((d) => (
              <div
                key={d.date}
                className={`rounded border p-3 text-center text-xs ${
                  d.silenced_full
                    ? "border-destructive/40 bg-destructive/10 text-destructive"
                    : d.silence_range
                      ? "border-yellow-500/40 bg-yellow-500/10"
                      : "border-border bg-muted/30"
                }`}
              >
                <div className="font-semibold capitalize">{d.label}</div>
                <div className="mt-2 text-[11px] text-muted-foreground">
                  {d.silenced_full
                    ? "🔕 dia inteiro"
                    : d.silence_range
                      ? `🌙 ${d.silence_range}`
                      : "🔔 alertas ativos"}
                </div>
              </div>
            ))}
          </div>
        )}
        <p className="mt-3 text-xs text-muted-foreground">
          Auto-atualiza a cada {POLL_MS / 1000}s. Alertas gerados nas janelas em destaque serão suprimidos.
        </p>
      </CardContent>
    </Card>
  );
}

function SortHead({
  label, active, dir, onClick, align,
}: { label: string; active: boolean; dir: "asc" | "desc"; onClick: () => void; align?: "center" | "right" }) {
  return (
    <TableHead className={align === "center" ? "text-center" : align === "right" ? "text-right" : ""}>
      <button
        type="button"
        onClick={onClick}
        className={`inline-flex items-center gap-1 hover:text-foreground ${active ? "text-foreground font-semibold" : "text-muted-foreground"}`}
      >
        {label}
        <ArrowUpDown className={`h-3 w-3 ${active ? "opacity-100" : "opacity-40"}`} />
        {active && <span className="text-[10px]">{dir === "asc" ? "↑" : "↓"}</span>}
      </button>
    </TableHead>
  );
}

function AsyncExportPanel({ filters }: { filters: any }) {
  const qc = useQueryClient();
  const startFn = useServerFn(startDeliveryExportJob);
  const listFn = useServerFn(listDeliveryExportJobs);
  const getFn = useServerFn(getDeliveryExportContent);

  const jobsQ = useQuery({
    queryKey: ["export-jobs"],
    queryFn: () => listFn(),
    refetchInterval: 5_000,
  });

  const startM = useMutation({
    mutationFn: (format: "csv" | "json") => startFn({ data: { ...filters, format } }),
    onSuccess: (r) => {
      toast.success(`Exportação ${r.status === "done" ? "concluída" : "iniciada"} (${r.row_count} linhas).`);
      qc.invalidateQueries({ queryKey: ["export-jobs"] });
    },
    onError: (e: any) => toast.error(e.message),
  });

  const download = async (id: string, format: string) => {
    try {
      const job: any = await getFn({ data: { id } });
      if (!job.content) { toast.error("Sem conteúdo disponível."); return; }
      const mime = format === "json" ? "application/json" : "text/csv";
      const blob = new Blob([job.content], { type: mime });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `deliveries-${id.slice(0, 8)}.${format}`;
      document.body.appendChild(a); a.click();
      document.body.removeChild(a); URL.revokeObjectURL(url);
    } catch (e: any) { toast.error(e.message); }
  };

  const jobs = (jobsQ.data ?? []) as any[];

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base flex items-center justify-between">
          <span>Exportações assíncronas</span>
          <div className="flex gap-1">
            <Button size="sm" variant="outline" onClick={() => startM.mutate("csv")} disabled={startM.isPending}>
              <Download className="h-4 w-4 mr-1" />Novo CSV
            </Button>
            <Button size="sm" variant="outline" onClick={() => startM.mutate("json")} disabled={startM.isPending}>
              <Download className="h-4 w-4 mr-1" />Novo JSON
            </Button>
          </div>
        </CardTitle>
      </CardHeader>
      <CardContent>
        {jobs.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Nenhum job. Use os botões acima para gerar exports que ficam disponíveis mesmo depois de fechar a página.
          </p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Criado</TableHead>
                <TableHead>Formato</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-center">Linhas</TableHead>
                <TableHead>Erro</TableHead>
                <TableHead className="text-right">Download</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {jobs.map((j) => (
                <TableRow key={j.id} data-testid={`export-job-${j.id}`} data-status={j.status}>
                  <TableCell className="text-xs">{new Date(j.created_at).toLocaleString("pt-BR")}</TableCell>
                  <TableCell><Badge variant="outline">{j.format}</Badge></TableCell>
                  <TableCell>
                    <Badge className={
                      j.status === "done" ? "bg-emerald-500/15 text-emerald-600" :
                      j.status === "error" ? "bg-destructive/15 text-destructive" :
                      j.status === "canceled" ? "bg-muted" :
                      "bg-yellow-500/15 text-yellow-600"
                    }>{j.status}</Badge>
                  </TableCell>
                  <TableCell className="text-center text-xs">{j.row_count ?? 0}</TableCell>
                  <TableCell className="max-w-[200px] truncate text-xs text-muted-foreground">{j.error ?? "—"}</TableCell>
                  <TableCell className="text-right space-x-1">
                    <Button size="sm" variant="ghost" disabled={j.status !== "done"} onClick={() => download(j.id, j.format)}>
                      <Download className="h-4 w-4" />
                    </Button>
                    <Button asChild size="sm" variant="ghost">
                      <a href={`/notificacoes/export/${j.id}`}>Abrir</a>
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
