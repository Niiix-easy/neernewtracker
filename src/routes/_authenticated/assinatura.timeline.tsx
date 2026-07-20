/**
 * /assinatura/timeline — timeline paginada e filtrável dos eventos de assinatura.
 * - Usuário comum: vê apenas os próprios eventos (RLS via context.supabase).
 * - Admin: pode passar `?userId=<uuid>` ou buscar por `?email=` para inspecionar
 *   outro usuário. O backend valida a permissão em getSubscriptionTimeline.
 * - Filtros: tipo de evento, período (from/to).
 * - Paginação: cursor keyset (created_at + id), botão "Carregar mais".
 * - Export: CSV/JSON respeitando filtros/dados carregados.
 * - Offline: banner + cache do último payload em localStorage para leitura.
 */
import { createFileRoute, useSearch, useNavigate, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Loader2, ArrowLeft, Download, WifiOff, Search } from "lucide-react";
import { toast } from "sonner";

import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import { getSubscriptionTimeline } from "@/lib/payments.functions";
import { toCsv, downloadCsv, type CsvColumn } from "@/lib/csv";
import { logSensitiveAction } from "@/lib/admin-audit";
import { useAuth } from "@/lib/mock-auth";

type Search = {
  userId?: string;
  email?: string;
  eventType?: string;
  from?: string;
  to?: string;
};

export const Route = createFileRoute("/_authenticated/assinatura/timeline")({
  head: () => ({
    meta: [
      { title: "Timeline da assinatura — NerTracker" },
      { name: "description", content: "Histórico completo de eventos da assinatura." },
      { name: "robots", content: "noindex" },
    ],
  }),
  validateSearch: (s: Record<string, unknown>): Search => ({
    userId: typeof s.userId === "string" ? s.userId : undefined,
    email: typeof s.email === "string" ? s.email : undefined,
    eventType: typeof s.eventType === "string" ? s.eventType : undefined,
    from: typeof s.from === "string" ? s.from : undefined,
    to: typeof s.to === "string" ? s.to : undefined,
  }),
  component: TimelinePage,
});

type Data = Awaited<ReturnType<typeof getSubscriptionTimeline>>;
type Ev = Data["events"][number];

const EVENT_TYPES = [
  "all",
  "checkout.session.completed",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "invoice.payment_failed",
  "invoice.payment_succeeded",
  "notification_retry",
];

function eventBadge(t: string): "default" | "outline" | "secondary" | "destructive" {
  if (t.includes("failed") || t.includes("deleted")) return "destructive";
  if (t.includes("created")) return "default";
  if (t.includes("updated")) return "secondary";
  return "outline";
}

const CACHE_KEY = "nertracker:timeline:last";

function TimelinePage() {
  const search = useSearch({ from: "/_authenticated/assinatura/timeline" });
  const navigate = useNavigate({ from: "/_authenticated/assinatura/timeline" });
  const fn = useServerFn(getSubscriptionTimeline);

  const [events, setEvents] = useState<Ev[]>([]);
  const [meta, setMeta] = useState<Pick<Data, "email" | "subscription" | "userId"> | null>(null);
  const [cursor, setCursor] = useState<Data["nextCursor"]>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [offline, setOffline] = useState(
    typeof navigator !== "undefined" ? !navigator.onLine : false,
  );
  const [fromCache, setFromCache] = useState(false);

  // Filtros locais (form) - sincronizados com URL
  const [eventType, setEventType] = useState(search.eventType ?? "all");
  const [from, setFrom] = useState(search.from ?? "");
  const [to, setTo] = useState(search.to ?? "");
  const [emailQ, setEmailQ] = useState(search.email ?? "");
  const [userIdQ, setUserIdQ] = useState(search.userId ?? "");

  const abortRef = useRef<AbortController | null>(null);

  const load = useCallback(
    async (opts: { append?: boolean } = {}) => {
      const isAppend = !!opts.append;
      if (isAppend) setLoadingMore(true);
      else setLoading(true);
      abortRef.current?.abort();
      const ac = new AbortController();
      abortRef.current = ac;
      try {
        const r = await fn({
          data: {
            userId: search.userId,
            email: search.userId ? undefined : search.email,
            eventType: search.eventType && search.eventType !== "all" ? search.eventType : undefined,
            from: search.from ? new Date(`${search.from}T00:00:00`).toISOString() : undefined,
            to: search.to ? new Date(`${search.to}T23:59:59`).toISOString() : undefined,
            cursor: isAppend && cursor ? cursor : undefined,
            limit: 50,
          },
        });
        if (ac.signal.aborted) return;
        setFromCache(false);
        setMeta({ email: r.email, subscription: r.subscription, userId: r.userId });
        setEvents((prev) => (isAppend ? [...prev, ...r.events] : r.events));
        setCursor(r.nextCursor);
        try {
          localStorage.setItem(
            CACHE_KEY,
            JSON.stringify({ at: Date.now(), key: JSON.stringify(search), payload: r }),
          );
        } catch { /* quota */ }
      } catch (e) {
        // fallback offline: tenta cache
        if (!isAppend) {
          try {
            const raw = localStorage.getItem(CACHE_KEY);
            if (raw) {
              const parsed = JSON.parse(raw) as { key: string; payload: Data };
              if (parsed.key === JSON.stringify(search)) {
                setFromCache(true);
                setMeta({
                  email: parsed.payload.email,
                  subscription: parsed.payload.subscription,
                  userId: parsed.payload.userId,
                });
                setEvents(parsed.payload.events);
                setCursor(parsed.payload.nextCursor);
                toast.warning("Sem rede — exibindo dados em cache.");
                return;
              }
            }
          } catch { /* ignore */ }
        }
        toast.error("Falha ao carregar timeline", { description: (e as Error).message });
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [fn, search, cursor],
  );

  // Reload when URL search muda
  useEffect(() => {
    setEvents([]);
    setCursor(null);
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search.userId, search.email, search.eventType, search.from, search.to]);

  useEffect(() => {
    const on = () => setOffline(false);
    const off = () => setOffline(true);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);

  const applyFilters = () => {
    void navigate({
      search: (prev: Search) => ({
        ...prev,
        eventType: eventType !== "all" ? eventType : undefined,
        from: from || undefined,
        to: to || undefined,
        email: userIdQ ? undefined : emailQ || undefined,
        userId: userIdQ || undefined,
      }),
    });
  };

  const clearFilters = () => {
    setEventType("all"); setFrom(""); setTo(""); setEmailQ(""); setUserIdQ("");
    void navigate({ search: () => ({}) });
  };

  const groups = useMemo(() => {
    const map = new Map<string, Ev[]>();
    for (const ev of events) {
      const day = new Date(ev.created_at).toLocaleDateString("pt-BR");
      const arr = map.get(day) ?? [];
      arr.push(ev);
      map.set(day, arr);
    }
    return Array.from(map.entries());
  }, [events]);

  const columns: CsvColumn<Ev>[] = useMemo(() => [
    { key: "created_at", header: "created_at", value: (r) => r.created_at },
    { key: "event_type", header: "event_type", value: (r) => r.event_type },
    { key: "status", header: "status", value: (r) => r.status ?? "" },
    { key: "plan_slug", header: "plan_slug", value: (r) => r.plan_slug ?? "" },
    { key: "amount_cents", header: "amount_cents", value: (r) => r.amount_cents ?? "" },
    { key: "currency", header: "currency", value: (r) => r.currency ?? "" },
    { key: "reason", header: "reason", value: (r) => r.reason ?? "" },
    { key: "stripe_event_id", header: "stripe_event_id", value: (r) => r.stripe_event_id ?? "" },
    { key: "stripe_subscription_id", header: "stripe_subscription_id", value: (r) => r.stripe_subscription_id ?? "" },
  ], []);

  const filenameBase = useMemo(() => {
    const who = meta?.email?.replace(/[^\w.-]+/g, "_") ?? meta?.userId?.slice(0, 8) ?? "me";
    const ts = new Date().toISOString().slice(0, 10);
    return `timeline_${who}_${ts}`;
  }, [meta]);

  const auth = useAuth();
  const actor = { id: auth.user?.id ?? null, email: auth.user?.email ?? null };

  const exportCsv = () => {
    logSensitiveAction({
      action: "export_csv",
      actorId: actor.id,
      actorEmail: actor.email,
      route: "/assinatura/timeline",
      target: meta?.email ?? meta?.userId ?? null,
      details: `rows=${events.length}`,
    });
    downloadCsv(`${filenameBase}.csv`, toCsv(events, columns));
  };
  const exportJson = () => {
    logSensitiveAction({
      action: "export_json",
      actorId: actor.id,
      actorEmail: actor.email,
      route: "/assinatura/timeline",
      target: meta?.email ?? meta?.userId ?? null,
      details: `rows=${events.length}`,
    });
    const blob = new Blob([JSON.stringify({ meta, events }, null, 2)], {
      type: "application/json;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `${filenameBase}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  // Auditar acesso cross-user (?userId= ou ?email=) uma vez por combinação.
  useEffect(() => {
    if ((search.userId || search.email) && auth.user?.role === "admin") {
      logSensitiveAction({
        action: "cross_user_access",
        actorId: actor.id,
        actorEmail: actor.email,
        route: "/assinatura/timeline",
        target: search.userId ?? search.email ?? null,
        details: `qs=${JSON.stringify({ userId: search.userId, email: search.email })}`,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search.userId, search.email]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Timeline da assinatura"
        description={
          search.userId || search.email
            ? `Inspeção admin — ${meta?.email ?? search.email ?? search.userId?.slice(0, 8) ?? "—"}`
            : "Histórico completo dos eventos da sua assinatura."
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        <Button asChild variant="outline" size="sm">
          <Link to={search.userId || search.email ? "/admin/subscription-events" : "/assinatura"}>
            <ArrowLeft className="mr-2 h-4 w-4" />
            {search.userId || search.email ? "Voltar ao painel admin" : "Voltar para assinatura"}
          </Link>
        </Button>
        <div className="ml-auto flex gap-2">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm" variant="outline" disabled={events.length === 0}>
                <Download className="mr-2 h-4 w-4" /> Exportar
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={exportCsv}>CSV</DropdownMenuItem>
              <DropdownMenuItem onClick={exportJson}>JSON</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {(offline || fromCache) && (
        <div className="flex items-center gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-900/40 dark:bg-amber-950/40 dark:text-amber-200">
          <WifiOff className="h-4 w-4" />
          {offline
            ? "Você está offline. Exibindo o último snapshot sincronizado."
            : "Dados carregados do cache local (última sessão)."}
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Filtros</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid gap-3 md:grid-cols-6">
            <div className="space-y-1 md:col-span-2">
              <Label>Email (admin)</Label>
              <div className="relative">
                <Search className="pointer-events-none absolute left-2 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  className="pl-8"
                  placeholder="user@dominio.com"
                  value={emailQ}
                  onChange={(e) => setEmailQ(e.target.value)}
                />
              </div>
            </div>
            <div className="space-y-1 md:col-span-2">
              <Label>User ID (admin)</Label>
              <Input
                placeholder="uuid"
                value={userIdQ}
                onChange={(e) => setUserIdQ(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label>Tipo</Label>
              <Select value={eventType} onValueChange={setEventType}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {EVENT_TYPES.map((t) => (
                    <SelectItem key={t} value={t}>{t === "all" ? "Todos" : t}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label>De</Label>
              <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label>Até</Label>
              <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
            </div>
            <div className="flex items-end gap-2 md:col-span-6">
              <Button onClick={applyFilters} disabled={loading}>
                {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Aplicar
              </Button>
              <Button variant="ghost" onClick={clearFilters}>Limpar</Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {meta?.subscription && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Assinatura atual</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-3 text-sm md:grid-cols-4">
            <div>
              <div className="text-xs text-muted-foreground">Plano</div>
              <div className="font-medium">{meta.subscription.plan_slug ?? "—"}</div>
            </div>
            <div>
              <div className="text-xs text-muted-foreground">Status</div>
              <Badge variant="outline">{meta.subscription.status ?? "—"}</Badge>
            </div>
            <div>
              <div className="text-xs text-muted-foreground">Renova em</div>
              <div>
                {meta.subscription.current_period_end
                  ? new Date(meta.subscription.current_period_end).toLocaleDateString("pt-BR")
                  : "—"}
              </div>
            </div>
            <div>
              <div className="text-xs text-muted-foreground">Cancelamento agendado</div>
              <div>{meta.subscription.cancel_at_period_end ? "Sim" : "Não"}</div>
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="flex-row items-center justify-between">
          <CardTitle className="text-base">Eventos ({events.length}{cursor ? "+" : ""})</CardTitle>
          {loading && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
        </CardHeader>
        <CardContent className="space-y-6">
          {groups.length === 0 && !loading && (
            <p className="py-6 text-center text-sm text-muted-foreground">
              Nenhum evento encontrado com os filtros atuais.
            </p>
          )}
          {groups.map(([day, evs]) => (
            <div key={day} className="space-y-3">
              <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                {day}
              </div>
              <ol className="relative space-y-4 border-l pl-4">
                {evs.map((ev) => (
                  <li key={ev.id} className="relative">
                    <span className="absolute -left-[21px] top-1.5 h-3 w-3 rounded-full border-2 border-background bg-primary" />
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant={eventBadge(ev.event_type)}>{ev.event_type}</Badge>
                      {ev.status && <Badge variant="outline">{ev.status}</Badge>}
                      {ev.plan_slug && (
                        <span className="text-xs text-muted-foreground">plano: {ev.plan_slug}</span>
                      )}
                      {ev.amount_cents != null && (
                        <span className="text-xs text-muted-foreground">
                          {(ev.amount_cents / 100).toLocaleString("pt-BR", {
                            style: "currency",
                            currency: ev.currency ?? "BRL",
                          })}
                        </span>
                      )}
                      <span className="ml-auto text-xs text-muted-foreground">
                        {new Date(ev.created_at).toLocaleTimeString("pt-BR")}
                      </span>
                    </div>
                    {ev.reason && (
                      <p className="mt-1 text-xs text-muted-foreground">{ev.reason}</p>
                    )}
                  </li>
                ))}
              </ol>
            </div>
          ))}

          {cursor && (
            <div className="flex justify-center pt-2">
              <Button
                variant="outline"
                onClick={() => void load({ append: true })}
                disabled={loadingMore || offline}
              >
                {loadingMore && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Carregar mais
              </Button>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
