import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { FileDown, RefreshCw, Search } from "lucide-react";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { supabase } from "@/integrations/supabase/client";
import { useRequireRole, AccessDeniedCard } from "@/lib/require-role";
import { downloadCsv } from "@/lib/csv";

export const Route = createFileRoute("/_authenticated/admin/e2e-rerun-audit")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Auditoria de reexecuções E2E — Admin" },
      { name: "description", content: "Histórico auditável de reexecuções de módulos E2E com falha." },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: Page,
});

type Row = {
  id: string;
  action: string;
  actor_email: string | null;
  target: string | null;
  details: string | null;
  payload: any;
  created_at: string;
};

function Page() {
  const role = useRequireRole("admin", { mode: "deny" });
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(false);
  const [actor, setActor] = useState("");
  const [batch, setBatch] = useState("");
  const [seed, setSeed] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [q, setQ] = useState("");

  async function load() {
    if (!role.allowed) return;
    setLoading(true);
    try {
      let query = supabase
        .from("admin_sensitive_audit")
        .select("id, action, actor_email, target, details, payload, created_at")
        .eq("action", "e2e_rerun")
        .order("created_at", { ascending: false })
        .limit(500);
      if (from) query = query.gte("created_at", new Date(from).toISOString());
      if (to) query = query.lte("created_at", new Date(to).toISOString());
      if (actor) query = query.ilike("actor_email", `%${actor}%`);
      const { data, error } = await query;
      if (error) throw error;
      setRows((data ?? []) as Row[]);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
     
  }, [role.allowed]);

  const filtered = useMemo(() => {
    return rows.filter((r) => {
      const p = r.payload ?? {};
      const b = String(p.batch_id ?? p.batchId ?? "");
      const s = String(p.seed ?? "");
      if (batch && !b.toLowerCase().includes(batch.toLowerCase())) return false;
      if (seed && !s.toLowerCase().includes(seed.toLowerCase())) return false;
      if (q) {
        const needle = q.toLowerCase();
        const bag = [r.actor_email, r.details, r.target, JSON.stringify(p)]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!bag.includes(needle)) return false;
      }
      return true;
    });
  }, [rows, batch, seed, q]);

  function exportCsv() {
    const esc = (v: unknown) => {
      let s = v === null || v === undefined ? "" : String(v);
      if (s.length > 0 && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
      if (/[",\n;]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
      return s;
    };
    const header = ["created_at", "actor_email", "batch_id", "seed", "modules", "details"];
    const lines = [header.join(",")];
    for (const r of filtered) {
      const p = r.payload ?? {};
      lines.push([
        r.created_at,
        r.actor_email ?? "",
        p.batch_id ?? p.batchId ?? "",
        p.seed ?? "",
        Array.isArray(p.modules) ? p.modules.join("|") : "",
        r.details ?? "",
      ].map(esc).join(","));
    }
    downloadCsv(
      `e2e-rerun-audit_${new Date().toISOString().replace(/[:.]/g, "-")}.csv`,
      lines.join("\n"),
    );
  }


  if (!role.allowed) return <AccessDeniedCard />;

  return (
    <div className="space-y-4 p-4 md:p-6">
      <PageHeader
        title="Auditoria de reexecuções E2E"
        description="Filtre por executor, lote (batch_id), seed ou intervalo de datas e exporte para CSV."
      />
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Filtros</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3 md:grid-cols-6">
          <div className="md:col-span-2">
            <Label className="text-xs">Buscar</Label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="módulo, motivo, detalhes..." className="pl-8" />
            </div>
          </div>
          <div>
            <Label className="text-xs">Executor</Label>
            <Input value={actor} onChange={(e) => setActor(e.target.value)} placeholder="email" />
          </div>
          <div>
            <Label className="text-xs">Batch</Label>
            <Input value={batch} onChange={(e) => setBatch(e.target.value)} placeholder="batch_id" />
          </div>
          <div>
            <Label className="text-xs">Seed</Label>
            <Input value={seed} onChange={(e) => setSeed(e.target.value)} placeholder="seed" />
          </div>
          <div>
            <Label className="text-xs">De</Label>
            <Input type="datetime-local" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div>
            <Label className="text-xs">Até</Label>
            <Input type="datetime-local" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
          <div className="md:col-span-6 flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={load} disabled={loading}>
              <RefreshCw className={"mr-2 h-4 w-4 " + (loading ? "animate-spin" : "")} /> Aplicar
            </Button>
            <Button variant="outline" size="sm" onClick={exportCsv} disabled={filtered.length === 0}>
              <FileDown className="mr-2 h-4 w-4" /> Exportar CSV ({filtered.length})
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Eventos ({filtered.length})</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Quando</TableHead>
                  <TableHead>Executor</TableHead>
                  <TableHead>Módulos</TableHead>
                  <TableHead>Batch</TableHead>
                  <TableHead>Seed</TableHead>
                  <TableHead>Motivo/detalhes</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((r) => {
                  const p = r.payload ?? {};
                  const mods: string[] = Array.isArray(p.modules) ? p.modules : [];
                  return (
                    <TableRow key={r.id}>
                      <TableCell className="text-xs">{new Date(r.created_at).toLocaleString("pt-BR")}</TableCell>
                      <TableCell className="text-xs">{r.actor_email ?? "—"}</TableCell>
                      <TableCell>
                        <div className="flex flex-wrap gap-1">
                          {mods.map((m) => (<Badge key={m} variant="outline">{m}</Badge>))}
                        </div>
                      </TableCell>
                      <TableCell className="text-xs">{p.batch_id ?? p.batchId ?? "—"}</TableCell>
                      <TableCell className="text-xs">{p.seed ?? "—"}</TableCell>
                      <TableCell className="max-w-[320px] truncate text-xs">{r.details ?? ""}</TableCell>
                    </TableRow>
                  );
                })}
                {filtered.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={6} className="text-center text-sm text-muted-foreground">
                      Nenhum evento.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
