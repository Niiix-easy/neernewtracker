import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { listManualSyncAudits } from "@/lib/subscription-plans.functions";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { useRequireRole } from "@/hooks/useRequireRole";
import { toast } from "sonner";
import { ArrowLeft, Filter, Loader2, RefreshCw, Search } from "lucide-react";

export const Route = createFileRoute("/_authenticated/admin/planos/auditoria")({
  head: () => ({
    meta: [
      { title: "Auditoria de re-sincronizações manuais · Admin" },
      { name: "description", content: "Trilha de auditoria de re-sincronizações manuais de planos com Stripe." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: AuditoriaPage,
});

type AuditRow = {
  id: string;
  actor_user_id: string | null;
  action: "plan_manual_single_sync" | "plan_manual_single_sync_blocked" | string;
  target_id: string | null;
  details: Record<string, any> | null;
  created_at: string;
};

function fmt(d: string) {
  try {
    return new Date(d).toLocaleString("pt-BR");
  } catch {
    return d;
  }
}

function AuditoriaPage() {
  const { allowed, loading } = useRequireRole("admin");
  const listFn = useServerFn(listManualSyncAudits);
  const navigate = useNavigate();

  const [rows, setRows] = useState<AuditRow[]>([]);
  const [loadingList, setLoadingList] = useState(true);

  const [env, setEnv] = useState<"all" | "sandbox" | "live">("all");
  const [slug, setSlug] = useState("");
  const [reasonQuery, setReasonQuery] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

  const load = async () => {
    setLoadingList(true);
    try {
      const args: any = { env, limit: 500 };
      if (slug.trim()) args.slug = slug.trim();
      if (reasonQuery.trim()) args.reasonQuery = reasonQuery.trim();
      if (from) args.from = new Date(`${from}T00:00:00`).toISOString();
      if (to) args.to = new Date(`${to}T23:59:59.999`).toISOString();
      const r = (await listFn({ data: args })) as { rows: AuditRow[] };
      setRows(r.rows ?? []);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setLoadingList(false);
    }
  };

  useEffect(() => {
    if (allowed) void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allowed]);

  const summary = useMemo(() => {
    const total = rows.length;
    const blocked = rows.filter((r) => r.action === "plan_manual_single_sync_blocked").length;
    const live = rows.filter((r) => (r.details as any)?.env === "live").length;
    return { total, blocked, live };
  }, [rows]);

  if (loading || !allowed) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl p-4 md:p-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Button size="sm" variant="ghost" asChild>
            <Link to="/admin/planos">
              <ArrowLeft className="mr-1.5 h-4 w-4" /> Voltar aos planos
            </Link>
          </Button>
          <h1 className="text-xl font-semibold">Auditoria · re-sincronizações manuais</h1>
        </div>
        <Button size="sm" variant="outline" onClick={load} disabled={loadingList}>
          <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${loadingList ? "animate-spin" : ""}`} /> Atualizar
        </Button>
      </div>

      <div className="mb-4 grid grid-cols-3 gap-3">
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-xs text-muted-foreground">Total</CardTitle></CardHeader>
          <CardContent className="text-2xl font-semibold">{summary.total}</CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-xs text-muted-foreground">Bloqueadas</CardTitle></CardHeader>
          <CardContent className="text-2xl font-semibold text-red-600">{summary.blocked}</CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-xs text-muted-foreground">Em live</CardTitle></CardHeader>
          <CardContent className="text-2xl font-semibold">{summary.live}</CardContent>
        </Card>
      </div>

      <Card className="mb-4">
        <CardHeader className="pb-3">
          <CardTitle className="text-sm">
            <Filter className="mr-1.5 inline h-3.5 w-3.5" /> Filtros
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-5">
            <div>
              <Label className="text-xs">Ambiente</Label>
              <div className="mt-1 flex gap-1">
                {(["all", "sandbox", "live"] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setEnv(t)}
                    className={`rounded-full border px-3 py-1 text-xs transition ${
                      env === t ? "border-primary bg-primary text-primary-foreground" : "border-input bg-background hover:bg-muted"
                    }`}
                  >
                    {t === "all" ? "Todos" : t}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <Label htmlFor="a-slug" className="text-xs">Plano (slug)</Label>
              <Input id="a-slug" value={slug} onChange={(e) => setSlug(e.target.value)} placeholder="ex.: pro_monthly" className="h-9" />
            </div>
            <div>
              <Label htmlFor="a-reason" className="text-xs">Motivo contém</Label>
              <Input id="a-reason" value={reasonQuery} onChange={(e) => setReasonQuery(e.target.value)} placeholder="ex.: correção" className="h-9" />
            </div>
            <div>
              <Label htmlFor="a-from" className="text-xs">De</Label>
              <Input id="a-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="h-9" />
            </div>
            <div>
              <Label htmlFor="a-to" className="text-xs">Até</Label>
              <Input id="a-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} className="h-9" />
            </div>
          </div>
          <div className="mt-3 flex gap-2">
            <Button size="sm" onClick={load} disabled={loadingList}>
              <Search className="mr-1.5 h-3.5 w-3.5" /> Aplicar filtros
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setEnv("all");
                setSlug("");
                setReasonQuery("");
                setFrom("");
                setTo("");
                setTimeout(load, 0);
              }}
              disabled={loadingList}
            >
              Limpar
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm">Registros ({rows.length})</CardTitle>
        </CardHeader>
        <CardContent>
          {loadingList ? (
            <div className="flex items-center justify-center py-8 text-muted-foreground">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Carregando…
            </div>
          ) : rows.length === 0 ? (
            <p className="py-6 text-center text-xs text-muted-foreground">Nenhum registro encontrado com os filtros atuais.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b text-left text-[11px] uppercase text-muted-foreground">
                    <th className="py-2 pr-3">Quando</th>
                    <th className="py-2 pr-3">Ação</th>
                    <th className="py-2 pr-3">Plano</th>
                    <th className="py-2 pr-3">Env</th>
                    <th className="py-2 pr-3">Ator</th>
                    <th className="py-2 pr-3">Motivo</th>
                    <th className="py-2 pr-3">Correlation</th>
                    <th className="py-2 pr-3"></th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const d = (r.details ?? {}) as any;
                    const blocked = r.action === "plan_manual_single_sync_blocked";
                    return (
                      <tr key={r.id} className="border-b last:border-0 hover:bg-muted/40">
                        <td className="py-2 pr-3 whitespace-nowrap">{fmt(r.created_at)}</td>
                        <td className="py-2 pr-3">
                          {blocked ? (
                            <Badge variant="destructive" className="text-[10px]">bloqueado</Badge>
                          ) : (
                            <Badge className="text-[10px]">executado</Badge>
                          )}
                        </td>
                        <td className="py-2 pr-3 font-mono">{d.slug ?? r.target_id ?? "—"}</td>
                        <td className="py-2 pr-3">
                          <Badge variant="outline" className="text-[10px]">{d.env ?? "—"}</Badge>
                        </td>
                        <td className="py-2 pr-3 font-mono">{(r.actor_user_id ?? "").slice(0, 8) || "—"}</td>
                        <td className="py-2 pr-3 max-w-[220px] truncate" title={d.reason ?? ""}>
                          {d.reason ?? <span className="text-muted-foreground">—</span>}
                        </td>
                        <td className="py-2 pr-3 font-mono text-[10px]">{d.correlation_id ? String(d.correlation_id).slice(0, 8) : "—"}</td>
                        <td className="py-2 pr-3">
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() =>
                              navigate({
                                to: "/admin/planos",
                                search: { audit: r.id, slug: d.slug ?? undefined } as any,
                              })
                            }
                          >
                            Abrir no histórico
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
