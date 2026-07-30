/**
 * MÓDULO INDEPENDENTE — Admin: histórico de ack e resolução de alertas de SLA.
 *
 * Paginação e ordenação no servidor (períodos grandes sem travar a tela),
 * auditoria completa de cada ação (usuário, IP, navegador e fuso) e ações
 * em lote de reconhecer/resolver respeitando o RBAC.
 */
import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  ChevronLeft,
  ChevronRight,
  Loader2,
  RefreshCw,
  History,
  CheckCheck,
  ShieldCheck,
  Info,
} from "lucide-react";
import { toast } from "sonner";
import { AccessDeniedCard, useRequirePermission } from "@/lib/require-role";
import { rollupKindLabel } from "@/lib/sla-profiles";
import { triggerLabel, type SlaAlertRow } from "@/lib/sla-alerts";
import { listSlaAlertHistoryPage, listSlaHistoryProfiles } from "@/lib/sla-history.functions";
import { bulkHandleSlaAlerts, previewBulkSlaAlerts } from "@/lib/sla-bulk-actions.functions";
import {
  auditOf,
  handleTimeMinutes,
  handledAt,
  historyNote,
  localHandledAt,
  summarizeHistory,
} from "@/lib/sla-history";
import {
  defaultHistoryQuery,
  PAGE_SIZES,
  pageLabel,
  SORT_KEYS,
  sortKeyLabel,
  type HistoryQuery,
  type SortKey,
} from "@/lib/sla-history-query";
import {
  detectBrowserTimezone,
  formatInTimezone,
  offsetLabel,
  shortUserAgent,
  sourceLabel,
} from "@/lib/sla-action-audit";
import {
  BULK_MAX,
  selectableIds,
  summarizeBulkResult,
  toggleAllVisible,
  toggleSelection,
  summarizePreview,
  validateBulkNote,
  type BulkAction,
  type BulkPreview,
} from "@/lib/sla-bulk-actions";
import { SlaHistoryExportButtons } from "@/components/admin/sla-history-export-buttons";
import { OpsExportButtons } from "@/components/admin/OpsExportButtons";

export const Route = createFileRoute("/_authenticated/admin/sla-history")({
  head: () => ({
    meta: [
      { title: "Histórico de correções de SLA — Admin NerTracker" },
      {
        name: "description",
        content:
          "Histórico auditável de reconhecimento e resolução de alertas de SLA, com paginação no servidor e ações em lote.",
      },
      { property: "og:title", content: "Histórico de correções de SLA — Admin NerTracker" },
      { property: "og:description", content: "Auditoria de ack e resolução de alertas de SLA com ações em lote." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: SlaHistoryPage,
});

function SlaHistoryPage() {
  const { allowed, loading, can } = useRequirePermission("admin.view");
  const fetchPage = useServerFn(listSlaAlertHistoryPage);
  const fetchProfiles = useServerFn(listSlaHistoryProfiles);
  const bulkFn = useServerFn(bulkHandleSlaAlerts);
  const previewFn = useServerFn(previewBulkSlaAlerts);

  const [query, setQuery] = useState<HistoryQuery>(() => defaultHistoryQuery());
  const [rows, setRows] = useState<SlaAlertRow[]>([]);
  const [total, setTotal] = useState(0);
  const [pages, setPages] = useState(1);
  const [profiles, setProfiles] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [detail, setDetail] = useState<SlaAlertRow | null>(null);
  const [bulk, setBulk] = useState<{ action: BulkAction; note: string } | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [preview, setPreview] = useState<BulkPreview | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);

  const patch = useCallback((p: Partial<HistoryQuery>) => {
    // Qualquer mudança de filtro volta para a primeira página.
    setQuery((q) => ({ ...q, ...p, page: p.page ?? 1 }));
  }, []);

  const load = useCallback(async () => {
    setBusy(true);
    try {
      const res = await fetchPage({ data: query });
      if (res.error) toast.error(res.error);
      setRows(res.rows);
      setTotal(res.total);
      setPages(res.pages);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao carregar o histórico.");
    } finally {
      setBusy(false);
    }
  }, [fetchPage, query]);

  useEffect(() => {
    if (allowed) void load();
  }, [allowed, load]);

  useEffect(() => {
    if (!allowed) return;
    void fetchProfiles()
      .then((r) => setProfiles(r.profiles))
      .catch(() => setProfiles([]));
  }, [allowed, fetchProfiles]);

  const summary = useMemo(() => summarizeHistory(rows), [rows]);
  const bulkAction: BulkAction = bulk?.action ?? "resolve";
  const visibleSelectable = useMemo(() => selectableIds(rows, bulkAction), [rows, bulkAction]);
  const allVisibleChecked =
    visibleSelectable.length > 0 && visibleSelectable.every((id) => selected.includes(id));

  const columns = useMemo(
    () => [
      { key: "created_at", label: "Alerta aberto em", value: (r: SlaAlertRow) => r.created_at },
      { key: "handled_at", label: "Tratado em (UTC)", value: (r: SlaAlertRow) => handledAt(r) },
      { key: "handled_at_local", label: "Tratado em (fuso do operador)", value: (r: SlaAlertRow) => localHandledAt(r) },
      { key: "state", label: "Estado", value: (r: SlaAlertRow) => (r.resolved ? "resolvido" : "reconhecido") },
      { key: "profile_name", label: "Perfil", value: (r: SlaAlertRow) => r.profile_name },
      { key: "rollup_kind", label: "Tipo", value: (r: SlaAlertRow) => rollupKindLabel(r.rollup_kind) },
      { key: "severity", label: "Gravidade", value: (r: SlaAlertRow) => r.severity },
      { key: "trigger", label: "Disparo", value: (r: SlaAlertRow) => triggerLabel(r.trigger) },
      { key: "condition", label: "Condição", value: (r: SlaAlertRow) => r.condition },
      { key: "note", label: "Observação", value: (r: SlaAlertRow) => historyNote(r) },
      { key: "handle_minutes", label: "Tempo até correção (min)", value: (r: SlaAlertRow) => handleTimeMinutes(r) },
      { key: "acknowledged_by", label: "Reconhecido por (id)", value: (r: SlaAlertRow) => r.acknowledged_by ?? "" },
      { key: "resolved_by", label: "Resolvido por (id)", value: (r: SlaAlertRow) => r.resolved_by ?? "" },
      { key: "actor_email", label: "E-mail do responsável", value: (r: SlaAlertRow) => auditOf(r).email ?? "" },
      { key: "origin_ip", label: "Origem (IP)", value: (r: SlaAlertRow) => auditOf(r).ip ?? "" },
      { key: "user_agent", label: "User agent", value: (r: SlaAlertRow) => auditOf(r).userAgent ?? "" },
      { key: "timezone", label: "Fuso horário", value: (r: SlaAlertRow) => auditOf(r).timezone ?? "" },
      { key: "tz_offset", label: "Offset", value: (r: SlaAlertRow) => offsetLabel(auditOf(r).tzOffsetMinutes) },
      { key: "action_source", label: "Origem da ação", value: (r: SlaAlertRow) => sourceLabel(auditOf(r).source) },
    ],
    [],
  );

  async function loadPreview() {
    if (!bulk) return;
    const ids = selected.slice(0, BULK_MAX);
    if (ids.length === 0) {
      toast.error("Selecione ao menos um alerta.");
      return;
    }
    setPreviewBusy(true);
    try {
      const res = await previewFn({ data: { ids, action: bulk.action } });
      setPreview(res);
      if (res.error) toast.error(res.error);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao gerar a prévia.");
    } finally {
      setPreviewBusy(false);
    }
  }

  async function runBulk() {
    if (!bulk) return;
    const noteError = validateBulkNote(bulk.note, bulk.action);
    if (noteError) {
      toast.error(noteError);
      return;
    }
    const ids = selected.slice(0, BULK_MAX);
    if (ids.length === 0) {
      toast.error("Selecione ao menos um alerta.");
      return;
    }
    setBulkBusy(true);
    try {
      const tz = detectBrowserTimezone();
      const res = await bulkFn({
        data: {
          ids,
          action: bulk.action,
          note: bulk.note,
          timezone: tz.timezone ?? undefined,
          tzOffsetMinutes: tz.tzOffsetMinutes ?? undefined,
        },
      });
      if (res.error) toast.error(res.error);
      else toast.success(summarizeBulkResult(res));
      setBulk(null);
      setPreview(null);
      setSelected([]);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha na ação em lote.");
    } finally {
      setBulkBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }
  if (!allowed)
    return (
      <AccessDeniedCard description="O histórico de correções de SLA é restrito a visualizadores, operadores e administradores." />
    );

  return (
    <div className="space-y-6 p-4 md:p-6">
      <PageHeader
        title="Histórico de correções de SLA"
        description="O que foi reconhecido e resolvido, por quem, de onde, em qual fuso e com qual observação."
      />

      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" onClick={() => void load()} disabled={busy}>
          {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
          Atualizar
        </Button>
        <Button asChild variant="ghost" size="sm">
          <Link to="/admin/sla-alerts">Ver alertas em aberto</Link>
        </Button>
        {can("sla.ack") && (
          <Button
            variant="secondary"
            size="sm"
            disabled={selected.length === 0}
            onClick={() => { setPreview(null); setBulk({ action: "ack", note: "" }); }}
          >
            <CheckCheck className="mr-2 h-4 w-4" /> Reconhecer selecionados ({selected.length})
          </Button>
        )}
        {can("sla.resolve") && (
          <Button
            size="sm"
            disabled={selected.length === 0}
            onClick={() => { setPreview(null); setBulk({ action: "resolve", note: "" }); }}
          >
            <ShieldCheck className="mr-2 h-4 w-4" /> Resolver selecionados ({selected.length})
          </Button>
        )}
        {selected.length > 0 && (
          <Button variant="ghost" size="sm" onClick={() => setSelected([])}>
            Limpar seleção
          </Button>
        )}
        {can("export.run") ? (
          <>
            <OpsExportButtons rows={rows} name="sla-historico-correcoes" columns={columns} />
            <SlaHistoryExportButtons query={query as unknown as Record<string, unknown>} disabled={busy} />
          </>
        ) : (
          <span className="text-xs text-muted-foreground">
            Exportação disponível para operadores e administradores.
          </span>
        )}
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <History className="h-4 w-4" /> Resumo da página atual
          </CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <Metric label="Registros no filtro" value={String(total)} />
          <Metric label="Resolvidos (página)" value={String(summary.resolved)} />
          <Metric label="Só reconhecidos (página)" value={String(summary.acknowledgedOnly)} />
          <Metric
            label="Tempo médio (min)"
            value={summary.avgHandleMinutes === null ? "—" : String(summary.avgHandleMinutes)}
          />
          <Metric
            label="Pior tempo (min)"
            value={summary.worstHandleMinutes === null ? "—" : String(summary.worstHandleMinutes)}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Filtros e ordenação</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-3 lg:grid-cols-4">
          <div className="space-y-1">
            <Label>Estado</Label>
            <Select value={query.state} onValueChange={(v) => patch({ state: v as HistoryQuery["state"] })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos</SelectItem>
                <SelectItem value="acknowledged">Reconhecidos</SelectItem>
                <SelectItem value="resolved">Resolvidos</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label>Gravidade</Label>
            <Select value={query.severity} onValueChange={(v) => patch({ severity: v as HistoryQuery["severity"] })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todas</SelectItem>
                <SelectItem value="warning">warning</SelectItem>
                <SelectItem value="critical">critical</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label>Perfil</Label>
            <Select
              value={query.profile || "__all"}
              onValueChange={(v) => patch({ profile: v === "__all" ? "" : v })}
            >
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="__all">Todos</SelectItem>
                {profiles.map((p) => (
                  <SelectItem key={p} value={p}>{p}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label>Ordenar por</Label>
            <div className="flex gap-2">
              <Select value={query.sortKey} onValueChange={(v) => patch({ sortKey: v as SortKey })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {SORT_KEYS.map((k) => (
                    <SelectItem key={k} value={k}>{sortKeyLabel(k)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={query.sortDir} onValueChange={(v) => patch({ sortDir: v as "asc" | "desc" })}>
                <SelectTrigger className="w-[110px]"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="desc">↓ Desc</SelectItem>
                  <SelectItem value="asc">↑ Asc</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-1">
            <Label htmlFor="from">De</Label>
            <Input id="from" type="date" value={query.from} onChange={(e) => patch({ from: e.target.value })} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="to">Até</Label>
            <Input id="to" type="date" value={query.to} onChange={(e) => patch({ to: e.target.value })} />
          </div>
          <div className="space-y-1">
            <Label>Registros por página</Label>
            <Select value={String(query.pageSize)} onValueChange={(v) => patch({ pageSize: Number(v) })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {PAGE_SIZES.map((s) => (
                  <SelectItem key={s} value={String(s)}>{s}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1 md:col-span-2 lg:col-span-1">
            <Label htmlFor="search">Busca (perfil, condição, observação ou e-mail)</Label>
            <Input
              id="search"
              value={query.search}
              placeholder="ex.: atraso médio, correção manual, admin@…"
              onChange={(e) => patch({ search: e.target.value })}
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-base">{pageLabel(query.page, total, query.pageSize)}</CardTitle>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={busy || query.page <= 1}
              onClick={() => setQuery((q) => ({ ...q, page: Math.max(1, q.page - 1) }))}
            >
              <ChevronLeft className="h-4 w-4" /> Anterior
            </Button>
            <span className="text-xs text-muted-foreground">
              Página {query.page} de {pages}
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={busy || query.page >= pages}
              onClick={() => setQuery((q) => ({ ...q, page: Math.min(pages, q.page + 1) }))}
            >
              Próxima <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-[36px]">
                  <Checkbox
                    aria-label="Selecionar todos da página"
                    checked={allVisibleChecked}
                    disabled={visibleSelectable.length === 0}
                    onCheckedChange={(c) =>
                      setSelected((s) => toggleAllVisible(s, visibleSelectable, Boolean(c)))
                    }
                  />
                </TableHead>
                <TableHead>Tratado em</TableHead>
                <TableHead>Estado</TableHead>
                <TableHead>Perfil</TableHead>
                <TableHead>Gravidade</TableHead>
                <TableHead>Responsável</TableHead>
                <TableHead>Origem</TableHead>
                <TableHead>Observação</TableHead>
                <TableHead className="text-right">Tempo (min)</TableHead>
                <TableHead className="w-[70px] text-right">Detalhes</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {busy && rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={10} className="text-center text-sm text-muted-foreground">
                    Carregando…
                  </TableCell>
                </TableRow>
              )}
              {!busy && rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={10} className="text-center text-sm text-muted-foreground">
                    Nenhuma correção registrada com os filtros atuais.
                  </TableCell>
                </TableRow>
              )}
              {rows.map((r) => {
                const a = auditOf(r);
                return (
                  <TableRow key={r.id}>
                    <TableCell>
                      <Checkbox
                        aria-label={`Selecionar alerta ${r.profile_name}`}
                        checked={selected.includes(r.id)}
                        onCheckedChange={() => setSelected((s) => toggleSelection(s, r.id))}
                      />
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-xs">
                      {localHandledAt(r)}
                      <div className="text-[10px] text-muted-foreground">
                        {a.timezone ?? "UTC"} · {offsetLabel(a.tzOffsetMinutes)}
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge variant={r.resolved ? "default" : "secondary"}>
                        {r.resolved ? "Resolvido" : "Reconhecido"}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-sm">
                      {r.profile_name}
                      <div className="text-xs text-muted-foreground">{rollupKindLabel(r.rollup_kind)}</div>
                    </TableCell>
                    <TableCell>
                      <Badge variant={r.severity === "critical" ? "destructive" : "outline"}>{r.severity}</Badge>
                    </TableCell>
                    <TableCell className="max-w-[200px] text-xs">
                      <span className="block truncate">{a.email ?? r.resolved_by ?? r.acknowledged_by ?? "—"}</span>
                      <span className="text-[10px] text-muted-foreground">{sourceLabel(a.source)}</span>
                    </TableCell>
                    <TableCell className="text-xs">
                      <span className="block font-mono text-[11px]">{a.ip ?? "—"}</span>
                      <span className="text-[10px] text-muted-foreground">{shortUserAgent(a.userAgent)}</span>
                    </TableCell>
                    <TableCell className="max-w-[220px] text-xs text-muted-foreground">
                      {historyNote(r) || "—"}
                    </TableCell>
                    <TableCell className="text-right text-xs">{handleTimeMinutes(r) ?? "—"}</TableCell>
                    <TableCell className="text-right">
                      <Button variant="ghost" size="icon" aria-label="Ver auditoria" onClick={() => setDetail(r)}>
                        <Info className="h-4 w-4" />
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog open={Boolean(bulk)} onOpenChange={(o) => { if (!o) { setBulk(null); setPreview(null); } }}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>
              {bulkAction === "resolve" ? "Resolver em lote" : "Reconhecer em lote"}
            </DialogTitle>
            <DialogDescription>
              {selected.length} alerta(s) selecionado(s). Máximo de {BULK_MAX} por vez. A ação fica registrada com
              seu usuário, IP, navegador e fuso horário.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="bulk-note">
              Observação {bulkAction === "resolve" ? "(obrigatória)" : "(opcional)"}
            </Label>
            <Textarea
              id="bulk-note"
              rows={4}
              maxLength={500}
              value={bulk?.note ?? ""}
              placeholder="ex.: rollup reprocessado após correção do agendamento"
              onChange={(e) => setBulk((b) => (b ? { ...b, note: e.target.value } : b))}
            />
          </div>
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <Label>Prévia da ação</Label>
              <Button variant="outline" size="sm" onClick={() => void loadPreview()} disabled={previewBusy}>
                {previewBusy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Info className="mr-2 h-4 w-4" />}
                {preview ? "Recalcular prévia" : "Gerar prévia"}
              </Button>
            </div>
            {!preview ? (
              <p className="text-xs text-muted-foreground">
                Gere a prévia para ver exatamente quais alertas serão alterados e quais serão ignorados antes de
                confirmar.
              </p>
            ) : (
              <div className="space-y-2 rounded-md border p-3">
                <p className="text-sm font-medium">{summarizePreview(preview)}</p>
                <div className="max-h-56 space-y-1 overflow-y-auto text-xs">
                  {preview.willChange.map((i) => (
                    <div key={`c-${i.id}`} className="flex items-start gap-2">
                      <Badge variant="default" className="shrink-0">Alterar</Badge>
                      <span className="text-muted-foreground">
                        <strong className="text-foreground">{i.profileName}</strong> · {i.state} · {i.reason}
                      </span>
                    </div>
                  ))}
                  {preview.willSkip.map((i) => (
                    <div key={`s-${i.id}`} className="flex items-start gap-2">
                      <Badge variant="secondary" className="shrink-0">Ignorar</Badge>
                      <span className="text-muted-foreground">
                        <strong className="text-foreground">{i.profileName}</strong> · {i.state} · {i.reason}
                      </span>
                    </div>
                  ))}
                  {preview.missing.map((id) => (
                    <div key={`m-${id}`} className="flex items-start gap-2">
                      <Badge variant="destructive" className="shrink-0">Não encontrado</Badge>
                      <span className="text-muted-foreground">{id}</span>
                    </div>
                  ))}
                </div>
                <p className="text-[11px] text-muted-foreground">
                  Execuções idênticas repetidas em menos de 2 minutos são deduplicadas e ações simultâneas do mesmo
                  usuário são bloqueadas — tudo registrado no log de auditoria.
                </p>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => { setBulk(null); setPreview(null); }} disabled={bulkBusy}>
              Cancelar
            </Button>
            <Button
              onClick={() => void runBulk()}
              disabled={bulkBusy || previewBusy || !preview || preview.willChange.length === 0}
            >
              {bulkBusy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Confirmar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(detail)} onOpenChange={(o) => !o && setDetail(null)}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Auditoria da correção</DialogTitle>
            <DialogDescription>{detail?.condition}</DialogDescription>
          </DialogHeader>
          {detail && (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Perfil" value={detail.profile_name} />
              <Field label="Tipo" value={rollupKindLabel(detail.rollup_kind)} />
              <Field label="Alerta aberto em (UTC)" value={new Date(detail.created_at).toISOString()} />
              <Field label="Tempo até correção" value={`${handleTimeMinutes(detail) ?? "—"} min`} />
              <Field
                label="Reconhecido em"
                value={formatInTimezone(detail.acknowledged_at, detail.ack_timezone ?? null)}
              />
              <Field
                label="Resolvido em"
                value={formatInTimezone(detail.resolved_at, detail.resolve_timezone ?? null)}
              />
              <Field label="Reconhecido por" value={detail.ack_actor_email ?? detail.acknowledged_by ?? "—"} />
              <Field label="Resolvido por" value={detail.resolve_actor_email ?? detail.resolved_by ?? "—"} />
              <Field label="IP do ack" value={detail.ack_ip ?? "—"} />
              <Field label="IP da resolução" value={detail.resolve_ip ?? "—"} />
              <Field
                label="Fuso do ack"
                value={`${detail.ack_timezone ?? "—"} · ${offsetLabel(detail.ack_tz_offset_minutes ?? null)}`}
              />
              <Field
                label="Fuso da resolução"
                value={`${detail.resolve_timezone ?? "—"} · ${offsetLabel(detail.resolve_tz_offset_minutes ?? null)}`}
              />
              <Field label="Origem do ack" value={sourceLabel(detail.ack_source)} />
              <Field label="Origem da resolução" value={sourceLabel(detail.resolve_source)} />
              <div className="sm:col-span-2">
                <Field label="User agent do ack" value={detail.ack_user_agent ?? "—"} />
              </div>
              <div className="sm:col-span-2">
                <Field label="User agent da resolução" value={detail.resolve_user_agent ?? "—"} />
              </div>
              <div className="sm:col-span-2">
                <Field label="Observação do ack" value={detail.ack_note ?? "—"} />
              </div>
              <div className="sm:col-span-2">
                <Field label="Observação da resolução" value={detail.resolution_note ?? "—"} />
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border p-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-xl font-semibold">{value}</div>
    </div>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border p-2">
      <div className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className="break-words text-sm">{value}</div>
    </div>
  );
}
