import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { ArrowLeft, RefreshCw, Search, FileJson, FileSpreadsheet } from "lucide-react";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useRequireRole, AccessDeniedCard } from "@/lib/require-role";
import { listMarketplaceIntegrationAuditHistory } from "@/lib/marketplace-controls.functions";
import { AsyncExportsPanel } from "@/components/admin/async-exports-panel";

export const Route = createFileRoute("/_authenticated/admin/marketplace-audit-history/$connectionId")({
  head: () => ({
    meta: [
      { title: "Auditoria da integração · NerTracker" },
      { name: "description", content: "Histórico detalhado de auditoria — pausa/retomada, thresholds, destinatários e manutenção." },
    ],
  }),
  component: Page,
});

const WINDOWS = [
  { label: "24h", value: 24 },
  { label: "7d", value: 24 * 7 },
  { label: "30d", value: 24 * 30 },
  { label: "90d", value: 24 * 90 },
];
const ACTIONS = [
  "any",
  "marketplace_autosync_pause",
  "marketplace_autosync_resume",
  "marketplace_autosync_pause_bulk",
  "marketplace_autosync_resume_bulk",
  "marketplace_alert_config_upsert",
  "marketplace_alert_config_delete",
  "marketplace_alert_config_test",
  "marketplace_maintenance_create",
  "marketplace_maintenance_update",
  "marketplace_maintenance_delete",
] as const;

const CATEGORIES = ["any", "pause", "alert", "maintenance", "other"] as const;
const PAGE_SIZES = [20, 50, 100, 200] as const;

function Page() {
  const role = useRequireRole("admin", { mode: "deny" });
  const { connectionId } = Route.useParams();
  const fn = useServerFn(listMarketplaceIntegrationAuditHistory);
  const [action, setAction] = useState<(typeof ACTIONS)[number]>("any");
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]>("any");
  const [actor, setActor] = useState("");
  const [search, setSearch] = useState("");
  const [sinceHours, setSinceHours] = useState(24 * 30);
  const [pageSize, setPageSize] = useState<(typeof PAGE_SIZES)[number]>(50);
  const [page, setPage] = useState(0);

  const filters = {
    connectionId,
    action: action === "any" ? undefined : action,
    category: category === "any" ? undefined : category,
    actor: actor.trim() || undefined,
    search: search || undefined,
    sinceHours,
  };

  const query = useQuery({
    queryKey: ["admin", "marketplace-audit-history", filters, page, pageSize],
    queryFn: () =>
      fn({
        data: { ...filters, limit: pageSize, offset: page * pageSize },
      }),
    enabled: role.allowed,
  });

  const items = query.data?.items ?? [];
  const total = query.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  const exportJson = () => {
    const blob = new Blob([JSON.stringify(items, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `audit-${connectionId}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };
  const exportCsv = () => {
    const headers = ["created_at", "action", "actor_id", "details"];
    const esc = (v: any) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const lines = [headers.join(",")].concat(
      items.map((i: any) => headers.map((h) => esc(i[h])).join(",")),
    );
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `audit-${connectionId}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (!role.allowed) return <AccessDeniedCard />;

  return (
    <div className="space-y-4 p-4 md:p-6">
      <PageHeader
        title="Auditoria detalhada da integração"
        description="Todas as mudanças administrativas registradas (pausa/retomada, thresholds, destinatários, testes de alerta, manutenção)."
      />

      <div className="flex flex-wrap items-center gap-2">
        <Button asChild variant="outline" size="sm">
          <Link to="/admin/marketplace-timeline/$connectionId" params={{ connectionId }}>
            <ArrowLeft className="mr-2 h-4 w-4" /> Voltar à timeline
          </Link>
        </Button>
        <Button variant="outline" size="sm" onClick={() => query.refetch()} disabled={query.isFetching}>
          <RefreshCw className={"mr-2 h-4 w-4 " + (query.isFetching ? "animate-spin" : "")} />
          Atualizar
        </Button>
        <div className="flex-1" />
        <Button variant="outline" size="sm" onClick={exportCsv} disabled={items.length === 0}>
          <FileSpreadsheet className="mr-2 h-4 w-4" /> CSV
        </Button>
        <Button variant="outline" size="sm" onClick={exportJson} disabled={items.length === 0}>
          <FileJson className="mr-2 h-4 w-4" /> JSON
        </Button>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Filtros</CardTitle>
        </CardHeader>
        <CardContent className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div>
            <label className="text-xs text-muted-foreground">Ação</label>
            <Select value={action} onValueChange={(v) => setAction(v as (typeof ACTIONS)[number])}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {ACTIONS.map((a) => <SelectItem key={a} value={a}>{a}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div>
            <label className="text-xs text-muted-foreground">Período</label>
            <Select value={String(sinceHours)} onValueChange={(v) => setSinceHours(Number(v))}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {WINDOWS.map((w) => <SelectItem key={w.value} value={String(w.value)}>{w.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div>
            <label className="text-xs text-muted-foreground">Busca em detalhes</label>
            <div className="relative">
              <Search className="absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                className="pl-8"
                placeholder="ex.: pausa"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">Eventos ({items.length})</CardTitle></CardHeader>
        <CardContent>
          <ol className="relative border-l pl-4 space-y-3">
            {items.map((it: any) => (
              <li key={it.id} className="relative">
                <span className="absolute -left-[9px] top-1.5 h-3 w-3 rounded-full bg-primary" />
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="font-mono text-xs text-muted-foreground">
                    {new Date(it.created_at).toLocaleString("pt-BR")}
                  </span>
                  <Badge variant="outline">{it.action}</Badge>
                  <span className="text-xs text-muted-foreground">by {String(it.actor_id ?? "—").slice(0, 8)}…</span>
                </div>
                {it.details && <div className="mt-1 text-sm">{it.details}</div>}
                {it.payload && (
                  <details className="mt-1 text-xs text-muted-foreground">
                    <summary className="cursor-pointer">payload</summary>
                    <pre className="mt-1 overflow-x-auto rounded bg-muted p-2">{JSON.stringify(it.payload, null, 2)}</pre>
                  </details>
                )}
              </li>
            ))}
            {items.length === 0 && (
              <li className="text-sm text-muted-foreground">Sem eventos no período selecionado.</li>
            )}
          </ol>
        </CardContent>
      </Card>
    </div>
  );
}
