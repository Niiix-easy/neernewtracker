import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Loader2, ShieldAlert } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { useRequireRole } from "@/lib/require-role";
import { listAuthzEvents } from "@/lib/alert-destinations.functions";

export const Route = createFileRoute("/_authenticated/admin/authz-events")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Eventos de autorização — Admin" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: Page,
});

type Event = {
  id: string;
  at: string;
  actor_email: string | null;
  route: string;
  action: string;
  outcome: "denied" | "error" | "ok";
  reason: string | null;
  ip: string | null;
};

function badge(o: Event["outcome"]) {
  if (o === "denied") return <Badge className="bg-red-500/15 text-red-500 border-red-500/40">Negado</Badge>;
  if (o === "error") return <Badge className="bg-amber-500/15 text-amber-500 border-amber-500/40">Erro</Badge>;
  return <Badge className="bg-emerald-500/15 text-emerald-500 border-emerald-500/40">OK</Badge>;
}

function Page() {
  const { allowed, loading } = useRequireRole("admin");
  const [data, setData] = useState<{ items: Event[]; total: number; totalPages: number } | null>(null);
  const [outcome, setOutcome] = useState<"all" | "denied" | "error" | "ok">("all");
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(false);

  async function load() {
    setBusy(true);
    try {
      const r = await listAuthzEvents({ data: { page, pageSize: 50, outcome } });
      setData(r as any);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao carregar");
    } finally { setBusy(false); }
  }

  useEffect(() => { if (allowed) void load(); }, [allowed, outcome, page]);

  if (loading || !allowed) return null;

  return (
    <div>
      <PageHeader
        title="Eventos de autorização"
        description="Tentativas negadas por RLS, erros de autorização e ações relevantes para troubleshooting."
        actions={
          <div className="flex items-center gap-2">
            <Select value={outcome} onValueChange={(v) => { setPage(1); setOutcome(v as any); }}>
              <SelectTrigger className="w-[160px] h-9"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos</SelectItem>
                <SelectItem value="denied">Negados</SelectItem>
                <SelectItem value="error">Erros</SelectItem>
                <SelectItem value="ok">OK</SelectItem>
              </SelectContent>
            </Select>
            <Button size="sm" variant="outline" onClick={load} disabled={busy}>
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "Atualizar"}
            </Button>
          </div>
        }
      />

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <ShieldAlert className="h-4 w-4" />
            {data?.total ?? 0} evento(s)
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Quando</TableHead>
                <TableHead>Ator</TableHead>
                <TableHead>Rota</TableHead>
                <TableHead>Ação</TableHead>
                <TableHead>Resultado</TableHead>
                <TableHead>Motivo</TableHead>
                <TableHead>IP</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(data?.items ?? []).map((e) => (
                <TableRow key={e.id}>
                  <TableCell className="text-xs">{new Date(e.at).toLocaleString("pt-BR")}</TableCell>
                  <TableCell className="text-xs">{e.actor_email ?? "—"}</TableCell>
                  <TableCell className="font-mono text-xs">{e.route}</TableCell>
                  <TableCell className="text-xs">{e.action}</TableCell>
                  <TableCell>{badge(e.outcome)}</TableCell>
                  <TableCell className="text-xs text-muted-foreground max-w-[280px] truncate">{e.reason ?? "—"}</TableCell>
                  <TableCell className="text-xs text-muted-foreground">{e.ip ?? "—"}</TableCell>
                </TableRow>
              ))}
              {(data?.items ?? []).length === 0 && (
                <TableRow>
                  <TableCell colSpan={7} className="text-center text-sm text-muted-foreground py-6">
                    Nenhum evento no filtro atual.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <div className="mt-4 flex items-center justify-between">
        <span className="text-xs text-muted-foreground">
          Página {page} de {data?.totalPages ?? 1}
        </span>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Anterior</Button>
          <Button size="sm" variant="outline" disabled={!!data && page >= data.totalPages} onClick={() => setPage((p) => p + 1)}>Próxima</Button>
        </div>
      </div>
    </div>
  );
}
