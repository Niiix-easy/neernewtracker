/**
 * /assinatura/timeline — timeline detalhada dos eventos de assinatura.
 * - Usuário comum: vê apenas os próprios eventos (RLS via context.supabase).
 * - Admin: pode passar `?userId=<uuid>` para inspecionar outro usuário.
 *   O backend valida a permissão em getSubscriptionTimeline.
 */
import { createFileRoute, useSearch, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Loader2, ArrowLeft } from "lucide-react";
import { toast } from "sonner";

import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { getSubscriptionTimeline } from "@/lib/payments.functions";

type Search = { userId?: string };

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
  }),
  component: TimelinePage,
});

type Data = Awaited<ReturnType<typeof getSubscriptionTimeline>>;

function eventBadge(t: string): "default" | "outline" | "secondary" | "destructive" {
  if (t.includes("failed") || t.includes("deleted")) return "destructive";
  if (t.includes("created")) return "default";
  if (t.includes("updated")) return "secondary";
  return "outline";
}

function TimelinePage() {
  const search = useSearch({ from: "/_authenticated/assinatura/timeline" });
  const fn = useServerFn(getSubscriptionTimeline);
  const [data, setData] = useState<Data | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await fn({ data: { userId: search.userId, limit: 500 } });
      setData(r);
    } catch (e) {
      toast.error("Falha ao carregar timeline", { description: (e as Error).message });
    } finally {
      setLoading(false);
    }
  }, [fn, search.userId]);

  useEffect(() => {
    void load();
  }, [load]);

  const groups = useMemo(() => {
    const map = new Map<string, Data["events"]>();
    for (const ev of data?.events ?? []) {
      const day = new Date(ev.created_at).toLocaleDateString("pt-BR");
      const arr = map.get(day) ?? [];
      arr.push(ev);
      map.set(day, arr);
    }
    return Array.from(map.entries());
  }, [data]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Timeline da assinatura"
        description={
          search.userId
            ? `Inspeção admin — usuário ${data?.email ?? search.userId.slice(0, 8)}`
            : "Histórico completo dos eventos da sua assinatura."
        }
      />

      <div className="flex gap-2">
        <Button asChild variant="outline" size="sm">
          <Link to={search.userId ? "/admin/subscription-events" : "/assinatura"}>
            <ArrowLeft className="mr-2 h-4 w-4" />
            {search.userId ? "Voltar ao painel admin" : "Voltar para assinatura"}
          </Link>
        </Button>
      </div>

      {data?.subscription && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Assinatura atual</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-3 text-sm md:grid-cols-4">
            <div>
              <div className="text-xs text-muted-foreground">Plano</div>
              <div className="font-medium">{data.subscription.plan_slug ?? "—"}</div>
            </div>
            <div>
              <div className="text-xs text-muted-foreground">Status</div>
              <Badge variant="outline">{data.subscription.status ?? "—"}</Badge>
            </div>
            <div>
              <div className="text-xs text-muted-foreground">Renova em</div>
              <div>
                {data.subscription.current_period_end
                  ? new Date(data.subscription.current_period_end).toLocaleDateString("pt-BR")
                  : "—"}
              </div>
            </div>
            <div>
              <div className="text-xs text-muted-foreground">Cancelamento agendado</div>
              <div>{data.subscription.cancel_at_period_end ? "Sim" : "Não"}</div>
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="flex-row items-center justify-between">
          <CardTitle className="text-base">Eventos ({data?.events.length ?? 0})</CardTitle>
          {loading && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
        </CardHeader>
        <CardContent className="space-y-6">
          {groups.length === 0 && !loading && (
            <p className="py-6 text-center text-sm text-muted-foreground">
              Nenhum evento registrado ainda.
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
        </CardContent>
      </Card>
    </div>
  );
}
