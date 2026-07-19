import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { PageHeader, MetricCard, MockNotice } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useRequireRole } from "@/lib/require-role";
import { cleanupReprocessHistory, getRetentionStatus, listAttemptViewsPaged } from "@/lib/webhook-admin.functions";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Loader2, Users, ClipboardList, Webhook, ArrowRight, Trash2, Eye } from "lucide-react";



export const Route = createFileRoute("/_authenticated/admin")({
  head: () => ({ meta: [{ title: "Admin — NeerTracker" }, { name: "robots", content: "noindex" }] }),
  component: AdminPage,
});

const users = [
  { name: "Admin Demo", email: "admin@neertracker.local", plan: "pro", projects: 4, joined: "2026-05-12" },
  { name: "Usuário Demo", email: "demo@neertracker.local", plan: "free", projects: 1, joined: "2026-07-01" },
  { name: "Ana Souza", email: "ana@exemplo.com", plan: "pro", projects: 2, joined: "2026-06-04" },
  { name: "Bruno Lima", email: "bruno@exemplo.com", plan: "free", projects: 1, joined: "2026-06-22" },
];

function AdminPage() {
  // Guard client-side — a proteção real virá de `has_role(auth.uid(), 'admin')`.
  const { allowed, loading } = useRequireRole("admin");

  if (loading || !allowed) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        title="Painel administrativo"
        description="Métricas da plataforma e gestão de usuários."
      />
      <MockNotice />

      <div className="grid gap-4 md:grid-cols-4">
        <MetricCard label="Usuários totais" value="1.284" delta="+42 no mês" positive />
        <MetricCard label="Assinantes Pro" value="217" delta="+8" positive />
        <MetricCard label="Eventos rastreados (30d)" value="4,2M" delta="+11%" positive />
        <MetricCard label="MRR" value="R$ 21.049" delta="+R$ 776" positive />
      </div>

      <div className="mt-6 grid gap-4 md:grid-cols-3">
        <AdminNavCard
          to="/admin/usuarios"
          icon={<Users className="h-5 w-5" />}
          title="Usuários"
          desc="Ver e alterar roles (admin/user)."
        />
        <AdminNavCard
          to="/admin/auditoria"
          icon={<ClipboardList className="h-5 w-5" />}
          title="Auditoria"
          desc="Histórico completo de alterações administrativas."
        />
        <AdminNavCard
          to="/webhooks"
          icon={<Webhook className="h-5 w-5" />}
          title="Webhooks"
          desc="Inspeção, reprocessamento e simulação."
        />
      </div>

      <RetentionPanel />


      <Card className="mt-6">
        <CardHeader><CardTitle>APIs administrativas</CardTitle></CardHeader>
        <CardContent className="space-y-2 text-xs">
          <p className="text-muted-foreground">
            Enquanto o Cloud não estiver ativo, os endpoints exigem
            <code className="mx-1 rounded bg-muted px-1 py-0.5 font-mono">x-admin-token</code>
            e devolvem esqueleto/documentação. Depois passam por RLS
            <code className="mx-1 rounded bg-muted px-1 py-0.5 font-mono">has_role(auth.uid(), 'admin')</code>.
          </p>
          <ul className="space-y-1 font-mono">
            <li><Badge variant="secondary">GET</Badge> <code>/api/admin</code> — índice</li>
            <li><Badge variant="secondary">GET</Badge> <code>/api/admin/users</code></li>
            <li><Badge variant="secondary">GET</Badge> <code>/api/admin/audit</code></li>
            <li><Badge variant="secondary">GET</Badge> <code>/api/public/webhooks/:provider</code></li>
            <li><Badge variant="secondary">POST</Badge> <code>/api/public/webhooks/:provider?action=reprocess&amp;id=…</code></li>
          </ul>
        </CardContent>
      </Card>

      <Card className="mt-6">
        <CardHeader><CardTitle>Usuários recentes</CardTitle></CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Nome</TableHead>
                <TableHead>E-mail</TableHead>
                <TableHead>Plano</TableHead>
                <TableHead className="text-right">Projetos</TableHead>
                <TableHead className="text-right">Cadastro</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {users.map((u) => (
                <TableRow key={u.email}>
                  <TableCell className="font-medium">{u.name}</TableCell>
                  <TableCell className="text-muted-foreground">{u.email}</TableCell>
                  <TableCell>
                    <Badge className={u.plan === "pro" ? "bg-primary/15 text-primary" : "bg-muted"}>
                      {u.plan}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-right">{u.projects}</TableCell>
                  <TableCell className="text-right text-xs text-muted-foreground">
                    {new Date(u.joined).toLocaleDateString("pt-BR")}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}

function AdminNavCard({
  to,
  icon,
  title,
  desc,
}: {
  to: string;
  icon: ReactNode;
  title: string;
  desc: string;
}) {
  return (
    <Card className="transition-colors hover:border-primary/40">
      <CardContent className="flex items-start justify-between gap-3 p-4">
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-primary/15 text-primary">
            {icon}
          </div>
          <div>
            <div className="text-sm font-medium">{title}</div>
            <div className="text-xs text-muted-foreground">{desc}</div>
          </div>
        </div>
        <Button asChild size="sm" variant="ghost">
          <Link to={to}>
            Abrir <ArrowRight className="ml-1 h-3.5 w-3.5" />
          </Link>
        </Button>
      </CardContent>
    </Card>
  );
}

type RetentionState = Awaited<ReturnType<typeof getRetentionStatus>>;

function RetentionPanel() {
  const [state, setState] = useState<RetentionState | null>(null);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);

  async function load() {
    setLoading(true);
    try {
      const s = await getRetentionStatus();
      setState(s);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [lastRun, setLastRun] = useState<{ removed: number; at: string } | null>(null);

  async function runCleanup() {
    setRunning(true);
    setConfirmOpen(false);
    try {
      const res = await cleanupReprocessHistory();
      toast.success(`Limpeza concluída — ${res.removed} registro(s) removido(s).`);
      setLastRun({ removed: res.removed, at: new Date().toISOString() });
      await load();
    } catch (e) {
      toast.error("Falha ao executar limpeza.");
      console.error(e);
    } finally {
      setRunning(false);
    }
  }

  const days = state ? Math.round(state.retentionMs / 86_400_000) : 30;
  const last = state?.lastRunAt ? new Date(state.lastRunAt).toLocaleString("pt-BR") : "—";
  const next = state?.nextScheduledAt ? new Date(state.nextScheduledAt).toLocaleString("pt-BR") : "—";

  return (
    <Card className="mt-6">
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle>Política de retenção — webhooks</CardTitle>
        <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
          <AlertDialogTrigger asChild>
            <Button size="sm" variant="outline" disabled={running || loading}>
              {running ? (
                <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />
              ) : (
                <Trash2 className="mr-2 h-3.5 w-3.5" />
              )}
              {running ? "Executando…" : "Executar limpeza agora"}
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Executar limpeza agora?</AlertDialogTitle>
              <AlertDialogDescription>
                Isso remove permanentemente as tentativas de reprocessamento com
                mais de {days} dias. A operação é irreversível.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={running}>Cancelar</AlertDialogCancel>
              <AlertDialogAction onClick={runCleanup} disabled={running}>
                Confirmar
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </CardHeader>
      <CardContent>
        {loading || !state ? (
          <div className="flex items-center justify-center py-6">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        ) : (
          <>
            <div className="grid gap-3 md:grid-cols-4">
              <RetentionStat label="Janela de retenção" value={`${days} dias`} />
              <RetentionStat label="Registros ativos" value={String(state.attemptsTotal)} />
              <RetentionStat
                label="Última execução"
                value={last}
                sub={state.lastRemoved != null ? `${state.lastRemoved} removido(s)` : undefined}
              />
              <RetentionStat label="Próxima execução (agendada)" value={next} sub="A cada 1h" />
            </div>
            {lastRun && (
              <div className="mt-3 rounded-md border border-primary/40 bg-primary/5 p-3 text-xs">
                Última execução manual: <strong>{lastRun.removed}</strong> registro(s)
                removido(s) em {new Date(lastRun.at).toLocaleString("pt-BR")}.
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}


function RetentionStat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-md border border-border/60 bg-card/40 p-3">
      <div className="text-xs uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className="mt-1 text-sm font-medium">{value}</div>
      {sub && <div className="text-[11px] text-muted-foreground">{sub}</div>}
    </div>
  );
}
