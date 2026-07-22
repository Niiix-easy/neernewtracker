import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { ArrowLeft, RefreshCw, Search, FileJson, FileSpreadsheet, History, Wrench } from "lucide-react";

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
import { listMarketplaceIntegrationTimeline } from "@/lib/marketplace-controls.functions";
import { AsyncExportsPanel } from "@/components/admin/async-exports-panel";

export const Route = createFileRoute("/_authenticated/admin/marketplace-timeline/$connectionId")({
  head: () => ({
    meta: [
      { title: "Timeline da integração · NerTracker" },
      { name: "description", content: "Histórico cronológico de tentativas e eventos por integração de marketplace." },
    ],
  }),
  component: Page,
});

const CATEGORIES = ["any", "auth", "rate_limit", "timeout", "validation", "network", "other"] as const;
const STATUSES = ["any", "success", "failed", "pending", "running"] as const;
const WINDOWS = [
  { label: "24h", value: 24 },
  { label: "7d", value: 24 * 7 },
  { label: "30d", value: 24 * 30 },
];

function usePersistentState<T>(key: string, initial: T): [T, (v: T) => void] {
  const [state, setState] = useState<T>(() => {
    if (typeof window === "undefined") return initial;
    try {
      const raw = window.localStorage.getItem(key);
      return raw !== null ? (JSON.parse(raw) as T) : initial;
    } catch {
      return initial;
    }
  });
  const set = (v: T) => {
    setState(v);
    if (typeof window !== "undefined") {
      try {
        window.localStorage.setItem(key, JSON.stringify(v));
      } catch {
        /* ignore */
      }
    }
  };
  return [state, set];
}

function Page() {
  const role = useRequireRole("admin", { mode: "deny" });
  const { connectionId } = Route.useParams();
  const fn = useServerFn(listMarketplaceIntegrationTimeline);
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]>("any");
  const [status, setStatus] = useState<(typeof STATUSES)[number]>("any");
  const [search, setSearch] = useState("");
  const [sinceHours, setSinceHours] = useState(24 * 7);
  const [limit] = useState(200);
  // Filtros dedicados ao drawer de eventos suprimidos em janelas de manutenção —
  // persistidos por conexão para sobreviver a navegação/reload.
  const ns = `admin-timeline:suppressed:${connectionId}`;
  const [suppressedCategory, setSuppressedCategory] = usePersistentState<(typeof CATEGORIES)[number]>(
    `${ns}:category`,
    "any",
  );
  const [suppressedSearch, setSuppressedSearch] = usePersistentState<string>(`${ns}:search`, "");
  const [suppressedPageSize, setSuppressedPageSize] = usePersistentState<number>(`${ns}:pageSize`, 20);
  const [suppressedPageByWindow, setSuppressedPageByWindow] = useState<Record<string, number>>({});


  const query = useQuery({
    queryKey: ["admin", "marketplace-timeline", connectionId, category, status, search, sinceHours],
    queryFn: () => fn({ data: { connectionId, category, status, search: search || undefined, sinceHours, limit } }),
    enabled: role.allowed,
  });

  const items = (query.data?.items ?? []) as any[];
  const conn = query.data?.connection as any;
  const windows = (query.data?.maintenanceWindows ?? []) as Array<{
    id: string;
    starts_at: string;
    ends_at: string;
    reason: string | null;
    suppress_alerts: boolean;
    suppress_retries: boolean;
  }>;

  // Combina eventos + marcadores de janela (start/end) em uma linha do tempo única.
  const merged = useMemo(() => {
    type Row =
      | ({ __type: "event" } & any)
      | { __type: "window-start" | "window-end"; id: string; at: string; window: (typeof windows)[number] };
    const rows: Row[] = items.map((it) => ({ __type: "event", ...it }));
    for (const w of windows) {
      rows.push({ __type: "window-start", id: `${w.id}-start`, at: w.starts_at, window: w });
      rows.push({ __type: "window-end", id: `${w.id}-end`, at: w.ends_at, window: w });
    }
    rows.sort((a, b) => {
      const at = a.__type === "event" ? a.started_at : a.at;
      const bt = b.__type === "event" ? b.started_at : b.at;
      return bt.localeCompare(at);
    });
    return rows;
  }, [items, windows]);

  const counts = useMemo(() => {
    const c = { failed: 0, success: 0, recovery: 0, suppressed: 0 };
    for (const it of items) {
      if (it.status === "failed") c.failed++;
      else if (it.status === "success") c.success++;
      if (it.event === "recovery") c.recovery++;
      if (it.in_maintenance) c.suppressed++;
    }
    return c;
  }, [items]);

  // Agrupa eventos suprimidos por janela de manutenção.
  const suppressedByWindow = useMemo(() => {
    const map = new Map<string, any[]>();
    for (const w of windows) map.set(w.id, []);
    for (const it of items) {
      if (!it.in_maintenance) continue;
      for (const w of windows) {
        if (it.started_at >= w.starts_at && it.started_at <= w.ends_at) {
          map.get(w.id)?.push(it);
          break;
        }
      }
    }
    return map;
  }, [items, windows]);

  const filterSuppressed = (list: any[]) => {
    return list.filter((it) => {
      if (suppressedCategory !== "any") {
        const cat = it.category || (it.status === "failed" ? "other" : "");
        if (cat !== suppressedCategory) return false;
      }
      if (suppressedSearch.trim()) {
        const needle = suppressedSearch.toLowerCase();
        const hay = `${it.error_message ?? ""} ${it.kind ?? ""} ${it.status ?? ""}`.toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
  };


  const exportJson = () => {
    const blob = new Blob([JSON.stringify({ connection: conn, items, generatedAt: new Date().toISOString() }, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `timeline-${connectionId}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };
  const exportCsv = () => {
    const headers = ["started_at", "status", "event", "category", "kind", "attempt", "max_attempts", "duration_ms", "error_message"];
    const esc = (v: any) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const lines = [headers.join(",")].concat(
      items.map((i: any) => headers.map((h) => esc(i[h])).join(",")),
    );
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `timeline-${connectionId}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (!role.allowed) return <AccessDeniedCard />;

  return (
    <div className="space-y-4 p-4 md:p-6">
      <PageHeader
        title={`Timeline · ${conn?.platform ?? "integração"}${conn?.account_label ? ` · ${conn.account_label}` : ""}`}
        description="Todos os eventos cronológicos (tentativas, erros e recuperações) da integração."
      />

      <div className="flex flex-wrap items-center gap-2">
        <Button asChild variant="outline" size="sm">
          <Link to="/admin/marketplace-status">
            <ArrowLeft className="mr-2 h-4 w-4" /> Voltar ao status
          </Link>
        </Button>
        <Button asChild variant="outline" size="sm">
          <Link to="/admin/marketplace-audit-history/$connectionId" params={{ connectionId }}>
            <History className="mr-2 h-4 w-4" /> Auditoria
          </Link>
        </Button>
        <Button asChild variant="outline" size="sm">
          <Link to="/admin/marketplace-maintenance" search={{ connectionId } as any}>
            <Wrench className="mr-2 h-4 w-4" /> Manutenção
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
        <CardContent className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <div>
            <label className="text-xs text-muted-foreground">Categoria</label>
            <Select value={category} onValueChange={(v) => setCategory(v as (typeof CATEGORIES)[number])}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {CATEGORIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div>
            <label className="text-xs text-muted-foreground">Status</label>
            <Select value={status} onValueChange={(v) => setStatus(v as (typeof STATUSES)[number])}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {STATUSES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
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
            <label className="text-xs text-muted-foreground">Busca no erro</label>
            <div className="relative">
              <Search className="absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                className="pl-8"
                placeholder="ex.: timeout"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
          </div>
        </CardContent>
      </Card>

      <div className="grid grid-cols-4 gap-2 text-sm">
        <Card><CardContent className="pt-4">Falhas: <strong>{counts.failed}</strong></CardContent></Card>
        <Card><CardContent className="pt-4">Sucessos: <strong>{counts.success}</strong></CardContent></Card>
        <Card><CardContent className="pt-4">Recuperações: <strong>{counts.recovery}</strong></CardContent></Card>
        <Card><CardContent className="pt-4">Suprimidos: <strong>{counts.suppressed}</strong></CardContent></Card>
      </div>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-2">
          <CardTitle className="text-base">
            Eventos ({items.length}) · Janelas de manutenção ({windows.length})
          </CardTitle>
          {counts.suppressed > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-muted-foreground">Filtro dos suprimidos:</span>
              <Select
                value={suppressedCategory}
                onValueChange={(v) => setSuppressedCategory(v as (typeof CATEGORIES)[number])}
              >
                <SelectTrigger className="h-8 w-36 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {CATEGORIES.map((c) => (
                    <SelectItem key={c} value={c}>{c}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <div className="relative">
                <Search className="absolute left-2 top-2 h-3 w-3 text-muted-foreground" />
                <Input
                  className="h-8 w-40 pl-7 text-xs"
                  placeholder="erro/kind"
                  value={suppressedSearch}
                  onChange={(e) => setSuppressedSearch(e.target.value)}
                />
              </div>
              <Select
                value={String(suppressedPageSize)}
                onValueChange={(v) => setSuppressedPageSize(Number(v))}
              >
                <SelectTrigger className="h-8 w-24 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {[10, 20, 50, 100].map((n) => (
                    <SelectItem key={n} value={String(n)}>{n} / pág.</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

        </CardHeader>
        <CardContent>
          <ol className="relative border-l pl-4 space-y-3">
            {merged.map((row: any) => {
              if (row.__type === "window-start" || row.__type === "window-end") {
                const isStart = row.__type === "window-start";
                const w = row.window;
                const suppressed = isStart ? (suppressedByWindow.get(w.id) ?? []) : [];
                const filtered = isStart ? filterSuppressed(suppressed) : [];
                return (
                  <li key={row.id} className="relative">
                    <span className="absolute -left-[11px] top-1 flex h-5 w-5 items-center justify-center rounded-full bg-blue-500/20 text-blue-700 dark:text-blue-300">
                      <Wrench className="h-3 w-3" />
                    </span>
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <span className="font-mono text-xs text-muted-foreground">
                        {new Date(row.at).toLocaleString("pt-BR")}
                      </span>
                      <Badge variant="outline" className="border-blue-500 text-blue-700 dark:text-blue-300">
                        {isStart ? "Início da manutenção" : "Fim da manutenção"}
                      </Badge>
                      {w.suppress_retries && <Badge variant="secondary">retries suprimidos</Badge>}
                      {w.suppress_alerts && <Badge variant="secondary">alertas suprimidos</Badge>}
                      <span className="text-xs text-muted-foreground">
                        {new Date(w.starts_at).toLocaleString("pt-BR")} →{" "}
                        {new Date(w.ends_at).toLocaleString("pt-BR")}
                      </span>
                      {isStart && suppressed.length > 0 && (
                        <Badge variant="secondary" className="text-[10px]">
                          {suppressed.length} evento(s) suprimido(s)
                        </Badge>
                      )}
                    </div>
                    {w.reason && (
                      <div className="mt-1 text-xs text-muted-foreground">{w.reason}</div>
                    )}
                    {isStart && suppressed.length > 0 && (() => {
                      const page = suppressedPageByWindow[w.id] ?? 1;
                      const totalPages = Math.max(1, Math.ceil(filtered.length / suppressedPageSize));
                      const clampedPage = Math.min(page, totalPages);
                      const startIdx = (clampedPage - 1) * suppressedPageSize;
                      const pageRows = filtered.slice(startIdx, startIdx + suppressedPageSize);
                      const setPage = (p: number) =>
                        setSuppressedPageByWindow((prev) => ({ ...prev, [w.id]: p }));
                      return (
                        <details className="mt-2 rounded-md border border-blue-500/30 bg-blue-500/5 p-2">
                          <summary className="cursor-pointer text-xs font-medium text-blue-700 dark:text-blue-300">
                            Ver eventos suprimidos ({filtered.length}/{suppressed.length})
                          </summary>
                          <ul className="mt-2 divide-y divide-blue-500/20">
                            {pageRows.map((s) => (
                              <li key={s.id} className="py-1.5">
                                <div className="flex flex-wrap items-center gap-2 text-xs">
                                  <span className="font-mono text-muted-foreground">
                                    {new Date(s.started_at).toLocaleString("pt-BR")}
                                  </span>
                                  <Badge variant={s.status === "failed" ? "destructive" : "outline"} className="text-[10px]">
                                    {s.status}
                                  </Badge>
                                  {s.category && (
                                    <Badge variant="secondary" className="text-[10px]">{s.category}</Badge>
                                  )}
                                  <span className="text-muted-foreground">
                                    {s.kind} · tentativa {s.attempt}/{s.max_attempts}
                                  </span>
                                  <Button asChild variant="ghost" size="sm" className="ml-auto h-6 text-[10px]">
                                    <Link to="/admin/marketplace-sync-run/$runId" params={{ runId: s.id }}>
                                      Ver run
                                    </Link>
                                  </Button>
                                </div>
                                {s.error_message && (
                                  <div className="mt-0.5 break-all text-[11px] text-red-600">
                                    {s.error_message}
                                  </div>
                                )}
                              </li>
                            ))}
                            {filtered.length === 0 && (
                              <li className="py-1.5 text-xs text-muted-foreground">
                                Nenhum evento corresponde aos filtros atuais.
                              </li>
                            )}
                          </ul>
                          {filtered.length > suppressedPageSize && (
                            <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                              <span>
                                Página {clampedPage}/{totalPages} · {filtered.length} evento(s)
                              </span>
                              <div className="flex items-center gap-1">
                                <Button
                                  variant="outline"
                                  size="sm"
                                  className="h-6 px-2 text-[10px]"
                                  disabled={clampedPage <= 1}
                                  onClick={() => setPage(clampedPage - 1)}
                                >
                                  Anterior
                                </Button>
                                <Button
                                  variant="outline"
                                  size="sm"
                                  className="h-6 px-2 text-[10px]"
                                  disabled={clampedPage >= totalPages}
                                  onClick={() => setPage(clampedPage + 1)}
                                >
                                  Próxima
                                </Button>
                              </div>
                            </div>
                          )}
                        </details>
                      );
                    })()}

                  </li>
                );
              }
              const it = row;
              return (
                <li
                  key={it.id}
                  className={"relative " + (it.in_maintenance ? "opacity-70" : "")}
                >
                  <span
                    className={
                      "absolute -left-[9px] top-1.5 h-3 w-3 rounded-full " +
                      (it.status === "failed"
                        ? "bg-red-500"
                        : it.event === "recovery"
                          ? "bg-amber-500"
                          : it.status === "success"
                            ? "bg-emerald-500"
                            : "bg-muted-foreground")
                    }
                  />
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="font-mono text-xs text-muted-foreground">
                      {new Date(it.started_at).toLocaleString("pt-BR")}
                    </span>
                    <Badge variant={it.status === "failed" ? "destructive" : "outline"}>
                      {it.status}
                    </Badge>
                    {it.category && <Badge variant="secondary">{it.category}</Badge>}
                    {it.in_maintenance && (
                      <Badge variant="outline" className="border-blue-500 text-blue-700 dark:text-blue-300">
                        <Wrench className="mr-1 h-3 w-3" /> suprimido (manutenção)
                      </Badge>
                    )}
                    <span className="text-xs text-muted-foreground">
                      tentativa {it.attempt}/{it.max_attempts} · {it.kind}
                    </span>
                    <Button asChild variant="ghost" size="sm" className="ml-auto">
                      <Link to="/admin/marketplace-sync-run/$runId" params={{ runId: it.id }}>
                        Ver run
                      </Link>
                    </Button>
                  </div>
                  {it.error_message && (
                    <div className="mt-1 text-xs text-red-600 break-all">{it.error_message}</div>
                  )}
                </li>
              );
            })}
            {merged.length === 0 && (
              <li className="text-sm text-muted-foreground">Sem eventos no período selecionado.</li>
            )}
          </ol>
        </CardContent>
      </Card>

      <AsyncExportsPanel
        kind="timeline"
        connectionId={connectionId}
        currentParams={{ category, status, search: search || undefined, sinceHours, limit }}
        itemCount={items.length}
      />

      <AsyncExportsPanel
        kind="suppressed"
        connectionId={connectionId}
        currentParams={{
          category: suppressedCategory,
          search: suppressedSearch || undefined,
          sinceHours,
          limit,
        }}
        itemCount={counts.suppressed}
      />

    </div>
  );
}
