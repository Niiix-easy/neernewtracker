import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { listManualSyncAudits } from "@/lib/subscription-plans.functions";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { useRequireRole } from "@/lib/require-role";
import { toast } from "sonner";
import { ArrowLeft, Filter, Loader2, RefreshCw, Search, Save, Download, Trash2 } from "lucide-react";
import { downloadCsv, toCsv, type CsvColumn } from "@/lib/csv";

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

type Filters = {
  env: "all" | "sandbox" | "live";
  slug: string;
  reasonQuery: string;
  from: string;
  to: string;
  q: string;
};

const EMPTY: Filters = { env: "all", slug: "", reasonQuery: "", from: "", to: "", q: "" };
const PRESETS_KEY = "admin.planos.auditoria.presets.v1";

function fmt(d: string) {
  try {
    return new Date(d).toLocaleString("pt-BR");
  } catch {
    return d;
  }
}

function loadPresets(): Record<string, Filters> {
  try {
    const raw = localStorage.getItem(PRESETS_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function AuditoriaPage() {
  const { allowed, loading } = useRequireRole("admin");
  const listFn = useServerFn(listManualSyncAudits);
  const navigate = useNavigate();

  const [rows, setRows] = useState<AuditRow[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [f, setF] = useState<Filters>(EMPTY);
  const [presets, setPresets] = useState<Record<string, Filters>>({});
  const [presetName, setPresetName] = useState("");

  useEffect(() => {
    setPresets(loadPresets());
  }, []);

  const load = async (filters: Filters = f) => {
    setLoadingList(true);
    try {
      const args: any = { env: filters.env, limit: 500 };
      if (filters.slug.trim()) args.slug = filters.slug.trim();
      if (filters.reasonQuery.trim()) args.reasonQuery = filters.reasonQuery.trim();
      if (filters.from) args.from = new Date(`${filters.from}T00:00:00`).toISOString();
      if (filters.to) args.to = new Date(`${filters.to}T23:59:59.999`).toISOString();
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

  // Filtro client-side por texto livre (email/ID/motivo/correlation).
  const filtered = useMemo(() => {
    const q = f.q.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) => {
      const d = (r.details ?? {}) as any;
      const hay = [
        r.actor_user_id ?? "",
        r.id,
        r.target_id ?? "",
        d.actor_email ?? "",
        d.slug ?? "",
        d.reason ?? "",
        d.correlation_id ?? "",
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [rows, f.q]);

  const metrics = useMemo(() => {
    const total = filtered.length;
    const blocked = filtered.filter((r) => r.action === "plan_manual_single_sync_blocked").length;
    const ok = total - blocked;
    const successRate = total ? (ok / total) * 100 : 0;
    const durations = filtered
      .map((r) => Number((r.details as any)?.duration_ms))
      .filter((n) => Number.isFinite(n) && n > 0);
    const avgDuration = durations.length
      ? durations.reduce((a, b) => a + b, 0) / durations.length
      : 0;

    const countBy = (key: string) => {
      const m = new Map<string, number>();
      for (const r of filtered) {
        const v = String((r.details as any)?.[key] ?? "").trim();
        if (!v) continue;
        m.set(v, (m.get(v) ?? 0) + 1);
      }
      return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
    };
    return {
      total,
      blocked,
      ok,
      successRate,
      avgDuration,
      topReasons: countBy("reason"),
      topPlans: countBy("slug"),
    };
  }, [filtered]);

  // Timeline: agrupamento por bucket temporal (hora ou dia conforme span).
  const timeline = useMemo(() => {
    if (filtered.length === 0) return { buckets: [] as { label: string; ok: number; blocked: number; ts: number }[], max: 0 };
    const times = filtered.map((r) => new Date(r.created_at).getTime()).sort((a, b) => a - b);
    const span = times[times.length - 1] - times[0];
    const useDay = span > 1000 * 60 * 60 * 24 * 2; // >2 dias => agrupa por dia
    const bucketMs = useDay ? 1000 * 60 * 60 * 24 : 1000 * 60 * 60;
    const map = new Map<number, { ok: number; blocked: number }>();
    for (const r of filtered) {
      const t = new Date(r.created_at).getTime();
      const key = Math.floor(t / bucketMs) * bucketMs;
      const cur = map.get(key) ?? { ok: 0, blocked: 0 };
      if (r.action === "plan_manual_single_sync_blocked") cur.blocked += 1;
      else cur.ok += 1;
      map.set(key, cur);
    }
    const buckets = [...map.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([ts, v]) => ({
        ts,
        ok: v.ok,
        blocked: v.blocked,
        label: useDay
          ? new Date(ts).toLocaleDateString("pt-BR")
          : new Date(ts).toLocaleString("pt-BR", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" }),
      }));
    const max = Math.max(1, ...buckets.map((b) => b.ok + b.blocked));
    return { buckets, max };
  }, [filtered]);

  const savePreset = () => {
    const name = presetName.trim();
    if (!name) {
      toast.error("Informe um nome para o preset.");
      return;
    }
    const next = { ...presets, [name]: { ...f } };
    localStorage.setItem(PRESETS_KEY, JSON.stringify(next));
    setPresets(next);
    setPresetName("");
    toast.success(`Preset "${name}" salvo.`);
  };

  const applyPreset = (name: string) => {
    const p = presets[name];
    if (!p) return;
    setF(p);
    void load(p);
  };

  const removePreset = (name: string) => {
    const next = { ...presets };
    delete next[name];
    localStorage.setItem(PRESETS_KEY, JSON.stringify(next));
    setPresets(next);
  };

  const exportCols: CsvColumn<AuditRow>[] = [
    { key: "created_at", header: "Timestamp", value: (r) => r.created_at },
    { key: "action", header: "Ação", value: (r) => r.action },
    { key: "actor_user_id", header: "Ator (id)", value: (r) => r.actor_user_id ?? "" },
    { key: "actor_email", header: "Ator (email)", value: (r) => (r.details as any)?.actor_email ?? "" },
    { key: "slug", header: "Plano (slug)", value: (r) => (r.details as any)?.slug ?? r.target_id ?? "" },
    { key: "env", header: "Env", value: (r) => (r.details as any)?.env ?? "" },
    { key: "reason", header: "Motivo", value: (r) => (r.details as any)?.reason ?? "" },
    { key: "correlation_id", header: "Correlation ID", value: (r) => (r.details as any)?.correlation_id ?? "" },
    { key: "duration_ms", header: "Duração (ms)", value: (r) => (r.details as any)?.duration_ms ?? "" },
    { key: "id", header: "Audit ID", value: (r) => r.id },
  ];

  const stamp = new Date().toISOString().replace(/[:.]/g, "-");

  const exportCsv = () => {
    if (filtered.length === 0) {
      toast.error("Nada para exportar com os filtros atuais.");
      return;
    }
    downloadCsv(`auditoria-planos-${stamp}.csv`, toCsv(filtered, exportCols));
  };

  const exportJson = () => {
    if (filtered.length === 0) {
      toast.error("Nada para exportar com os filtros atuais.");
      return;
    }
    const payload = {
      exported_at: new Date().toISOString(),
      filters: f,
      metrics,
      rows: filtered,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `auditoria-planos-${stamp}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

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
        <div className="flex gap-2">
          <Button size="sm" variant="outline" onClick={exportCsv} disabled={loadingList}>
            <Download className="mr-1.5 h-3.5 w-3.5" /> CSV
          </Button>
          <Button size="sm" variant="outline" onClick={exportJson} disabled={loadingList}>
            <Download className="mr-1.5 h-3.5 w-3.5" /> JSON
          </Button>
          <Button size="sm" variant="outline" onClick={() => load()} disabled={loadingList}>
            <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${loadingList ? "animate-spin" : ""}`} /> Atualizar
          </Button>
        </div>
      </div>

      {/* Métricas agregadas */}
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-xs text-muted-foreground">Total (filtrado)</CardTitle></CardHeader>
          <CardContent className="text-2xl font-semibold">{metrics.total}</CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-xs text-muted-foreground">Taxa de sucesso</CardTitle></CardHeader>
          <CardContent>
            <div className="text-2xl font-semibold text-emerald-600">{metrics.successRate.toFixed(1)}%</div>
            <div className="mt-1 text-[11px] text-muted-foreground">{metrics.ok} ok · {metrics.blocked} bloqueadas</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-xs text-muted-foreground">Duração média</CardTitle></CardHeader>
          <CardContent>
            <div className="text-2xl font-semibold">{metrics.avgDuration ? `${Math.round(metrics.avgDuration)} ms` : "—"}</div>
            <div className="mt-1 text-[11px] text-muted-foreground">apenas execuções com duração registrada</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-xs text-muted-foreground">Bloqueadas</CardTitle></CardHeader>
          <CardContent className="text-2xl font-semibold text-red-600">{metrics.blocked}</CardContent>
        </Card>
      </div>

      <div className="mb-4 grid grid-cols-1 gap-3 md:grid-cols-2">
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-xs text-muted-foreground">Top motivos</CardTitle></CardHeader>
          <CardContent>
            {metrics.topReasons.length === 0 ? (
              <p className="text-xs text-muted-foreground">Sem motivos registrados.</p>
            ) : (
              <ul className="space-y-1 text-xs">
                {metrics.topReasons.map(([reason, n]) => (
                  <li key={reason} className="flex items-center justify-between gap-2">
                    <span className="truncate" title={reason}>{reason}</span>
                    <Badge variant="secondary">{n}</Badge>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-xs text-muted-foreground">Top planos</CardTitle></CardHeader>
          <CardContent>
            {metrics.topPlans.length === 0 ? (
              <p className="text-xs text-muted-foreground">Sem planos registrados.</p>
            ) : (
              <ul className="space-y-1 text-xs">
                {metrics.topPlans.map(([slug, n]) => (
                  <li key={slug} className="flex items-center justify-between gap-2">
                    <code className="rounded bg-muted px-1 font-mono">{slug}</code>
                    <Badge variant="secondary">{n}</Badge>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Timeline gráfica */}
      <Card className="mb-4">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">Timeline de execuções</CardTitle>
        </CardHeader>
        <CardContent>
          {timeline.buckets.length === 0 ? (
            <p className="py-4 text-center text-xs text-muted-foreground">Sem dados para plotar.</p>
          ) : (
            <div className="flex items-end gap-1 overflow-x-auto pb-2" style={{ minHeight: 120 }}>
              {timeline.buckets.map((b) => {
                const totalH = ((b.ok + b.blocked) / timeline.max) * 100;
                const okH = b.ok + b.blocked ? (b.ok / (b.ok + b.blocked)) * totalH : 0;
                const blH = totalH - okH;
                return (
                  <div
                    key={b.ts}
                    className="flex min-w-[24px] flex-col items-center gap-1"
                    title={`${b.label} · ${b.ok} ok · ${b.blocked} bloqueadas`}
                  >
                    <div className="flex h-24 w-6 flex-col-reverse overflow-hidden rounded bg-muted/40">
                      <div className="w-full bg-emerald-500" style={{ height: `${okH}%` }} />
                      <div className="w-full bg-red-500" style={{ height: `${blH}%` }} />
                    </div>
                    <span className="max-w-[48px] truncate text-[9px] text-muted-foreground">{b.label}</span>
                  </div>
                );
              })}
            </div>
          )}
          <div className="mt-2 flex gap-3 text-[11px] text-muted-foreground">
            <span className="flex items-center gap-1"><span className="inline-block h-2 w-2 rounded bg-emerald-500" /> executadas</span>
            <span className="flex items-center gap-1"><span className="inline-block h-2 w-2 rounded bg-red-500" /> bloqueadas</span>
          </div>
        </CardContent>
      </Card>

      <Card className="mb-4">
        <CardHeader className="pb-3">
          <CardTitle className="text-sm">
            <Filter className="mr-1.5 inline h-3.5 w-3.5" /> Filtros
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-6">
            <div>
              <Label className="text-xs">Ambiente</Label>
              <div className="mt-1 flex gap-1">
                {(["all", "sandbox", "live"] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setF((s) => ({ ...s, env: t }))}
                    className={`rounded-full border px-3 py-1 text-xs transition ${
                      f.env === t ? "border-primary bg-primary text-primary-foreground" : "border-input bg-background hover:bg-muted"
                    }`}
                  >
                    {t === "all" ? "Todos" : t}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <Label htmlFor="a-slug" className="text-xs">Plano (slug)</Label>
              <Input id="a-slug" value={f.slug} onChange={(e) => setF((s) => ({ ...s, slug: e.target.value }))} placeholder="ex.: pro_monthly" className="h-9" />
            </div>
            <div>
              <Label htmlFor="a-reason" className="text-xs">Motivo contém</Label>
              <Input id="a-reason" value={f.reasonQuery} onChange={(e) => setF((s) => ({ ...s, reasonQuery: e.target.value }))} placeholder="ex.: correção" className="h-9" />
            </div>
            <div>
              <Label htmlFor="a-from" className="text-xs">De</Label>
              <Input id="a-from" type="date" value={f.from} onChange={(e) => setF((s) => ({ ...s, from: e.target.value }))} className="h-9" />
            </div>
            <div>
              <Label htmlFor="a-to" className="text-xs">Até</Label>
              <Input id="a-to" type="date" value={f.to} onChange={(e) => setF((s) => ({ ...s, to: e.target.value }))} className="h-9" />
            </div>
            <div>
              <Label htmlFor="a-q" className="text-xs">Busca livre</Label>
              <Input
                id="a-q"
                value={f.q}
                onChange={(e) => setF((s) => ({ ...s, q: e.target.value }))}
                placeholder="email, ID, motivo, correlation…"
                className="h-9"
              />
            </div>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" onClick={() => load()} disabled={loadingList}>
              <Search className="mr-1.5 h-3.5 w-3.5" /> Aplicar filtros
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setF(EMPTY);
                setTimeout(() => load(EMPTY), 0);
              }}
              disabled={loadingList}
            >
              Limpar
            </Button>
          </div>

          {/* Presets */}
          <div className="mt-4 rounded-md border border-dashed p-3">
            <div className="mb-2 text-xs font-medium">Presets de filtros</div>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                value={presetName}
                onChange={(e) => setPresetName(e.target.value)}
                placeholder="nome do preset (ex.: live-bloqueadas)"
                className="h-8 max-w-[260px] text-xs"
              />
              <Button size="sm" variant="outline" onClick={savePreset}>
                <Save className="mr-1.5 h-3.5 w-3.5" /> Salvar atual
              </Button>
              {Object.keys(presets).length > 0 && (
                <div className="flex flex-wrap items-center gap-1">
                  {Object.keys(presets).map((n) => (
                    <span key={n} className="inline-flex items-center gap-1 rounded-full border bg-muted/40 pl-2 pr-1 text-xs">
                      <button className="hover:underline" onClick={() => applyPreset(n)}>{n}</button>
                      <button
                        aria-label={`Remover preset ${n}`}
                        className="rounded-full p-0.5 text-muted-foreground hover:text-destructive"
                        onClick={() => removePreset(n)}
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
            <p className="mt-2 text-[10px] text-muted-foreground">
              Presets ficam salvos neste navegador e são reaplicados na tabela e nos exports CSV/JSON.
            </p>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm">Registros ({filtered.length}{filtered.length !== rows.length ? ` de ${rows.length}` : ""})</CardTitle>
        </CardHeader>
        <CardContent>
          {loadingList ? (
            <div className="flex items-center justify-center py-8 text-muted-foreground">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Carregando…
            </div>
          ) : filtered.length === 0 ? (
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
                  {filtered.map((r) => {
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
                        <td className="py-2 pr-3 font-mono" title={d.actor_email ?? r.actor_user_id ?? ""}>
                          {d.actor_email ?? ((r.actor_user_id ?? "").slice(0, 8) || "—")}
                        </td>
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
