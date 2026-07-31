import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { zodValidator, fallback } from "@tanstack/zod-adapter";
import { z } from "zod";
import { useCallback, useEffect, useState, type ReactNode } from "react";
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
import {
  cleanupReprocessHistory,
  getAlertSettingsFn,
  getRetentionStatus,
  listAttemptViewsPaged,
  listReprocessAttemptsPaged,
  setAlertSettingsFn,
} from "@/lib/webhook-admin.functions";
import { toCsv, downloadCsv, type CsvColumn } from "@/lib/csv";
import { copyDeepLink } from "@/lib/deep-link";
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
import { Loader2, Users, ClipboardList, Webhook, ArrowRight, Trash2, Eye, Download, AlertTriangle, Bell, Save, Search, Link2, Activity } from "lucide-react";

const adminSearchSchema = z.object({
  alertsQ: fallback(z.string(), "").default(""),
  alertsSortBy: fallback(z.string(), "count").default("count"),
  alertsSortDir: fallback(z.string(), "desc").default("desc"),
  alertsPage: fallback(z.number().int(), 1).default(1),
});

export const Route = createFileRoute("/_authenticated/admin/")({
  head: () => ({ meta: [{ title: "Admin — NerTracker" }, { name: "robots", content: "noindex" }] }),
  validateSearch: zodValidator(adminSearchSchema),
  component: AdminPage,
});


import { listAllUsers, setUserBanned, deleteUserById, type ManagedUser } from "@/lib/user-management.functions";
import { useAuth } from "@/lib/mock-auth";


function AdminPage() {
  // Guard client-side — a proteção real virá de `has_role(auth.uid(), 'admin')`.
  const { allowed, loading, currentRole, requiredRole, redirectTo } = useRequireRole("admin");
  const { user: currentUser } = useAuth();
  const [recentUsers, setRecentUsers] = useState<ManagedUser[]>([]);
  const [usersLoading, setUsersLoading] = useState(false);
  const [pendingUserId, setPendingUserId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<ManagedUser | null>(null);
  const [confirmBlock, setConfirmBlock] = useState<ManagedUser | null>(null);
  const [actionReason, setActionReason] = useState("");

  const refreshRecentUsers = useCallback(async () => {
    if (!allowed) return;
    setUsersLoading(true);
    try {
      const all = await listAllUsers();
      // 5 mais recentes por createdAt desc.
      const sorted = [...all].sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
      );
      setRecentUsers(sorted.slice(0, 5));
    } catch (e) {
      toast.error("Falha ao carregar usuários", {
        description: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setUsersLoading(false);
    }
  }, [allowed]);

  useEffect(() => {
    void refreshRecentUsers();
  }, [refreshRecentUsers]);

  async function handleBlock() {
    const u = confirmBlock;
    if (!u) return;
    const reason = actionReason.trim();
    setConfirmBlock(null);
    setActionReason("");
    if (currentUser?.id === u.id) {
      toast.error("Você não pode bloquear a si mesmo.");
      return;
    }
    setPendingUserId(u.id);
    try {
      await setUserBanned({ data: { userId: u.id, banned: true, reason: reason || undefined } });
      toast.success(`${u.name} bloqueado.`, {
        duration: 8000,
        description: reason ? `Motivo: ${reason}` : undefined,
        action: {
          label: "Desfazer",
          onClick: async () => {
            try {
              await setUserBanned({ data: { userId: u.id, banned: false, reason: "unblock via undo" } });
              toast.success(`Bloqueio de ${u.name} desfeito.`);
              void refreshRecentUsers();
            } catch (err) {
              const msg = err instanceof Error ? err.message : "Falha ao desfazer.";
              toast.error(msg === "Forbidden" ? "Sem permissão para esta ação." : msg);
            }
          },
        },
      });
      void refreshRecentUsers();
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      toast.error(msg === "Forbidden" ? "Sem permissão para bloquear usuários." : "Falha ao bloquear usuário", {
        description: msg === "Forbidden" ? undefined : msg,
      });
    } finally {
      setPendingUserId(null);
    }
  }

  async function handleDelete() {
    const u = confirmDelete;
    if (!u) return;
    const reason = actionReason.trim();
    setConfirmDelete(null);
    setActionReason("");
    setPendingUserId(u.id);
    try {
      await deleteUserById({ data: { userId: u.id, reason: reason || undefined } });
      toast.success(`${u.name} excluído.`, {
        description: reason ? `Motivo: ${reason}` : undefined,
      });
      void refreshRecentUsers();
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      toast.error(msg === "Forbidden" ? "Sem permissão para excluir usuários." : "Falha ao excluir usuário", {
        description: msg === "Forbidden" ? undefined : msg,
      });
    } finally {
      setPendingUserId(null);
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (!allowed) {
    const debugInfo = `role: ${currentRole ?? "nenhuma"} | required: ${requiredRole} | redirect: ${redirectTo} | url: ${typeof window !== "undefined" ? window.location.pathname : ""}`;
    const copyDebug = async () => {
      try {
        await navigator.clipboard.writeText(debugInfo);
        toast.success("Info copiada", { description: debugInfo });
      } catch {
        toast.error("Falha ao copiar");
      }
    };
    return (
      <div className="flex min-h-[40vh] items-center justify-center p-6">
        <div
          role="alert"
          data-testid="admin-access-denied"
          className="max-w-md rounded-lg border border-destructive/40 bg-destructive/5 p-6 text-center"
        >
          <div className="mb-2 text-2xl font-semibold text-destructive">🔒 Acesso negado</div>
          <p className="text-sm text-muted-foreground">
            Role detectada: <strong>{currentRole ?? "nenhuma (não autenticado)"}</strong>.
            <br />
            Necessário: <strong>{requiredRole}</strong>.
            <br />
            Redirecionando para <code>{redirectTo}</code>…
          </p>
          <Button
            size="sm"
            variant="outline"
            className="mt-4"
            data-testid="admin-access-denied-copy"
            onClick={copyDebug}
          >
            Copiar role e rota (debug)
          </Button>
        </div>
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
        <AdminNavCard
          to="/admin/deep-links"
          icon={<Eye className="h-5 w-5" />}
          title="Deep links"
          desc="Auditoria de acessos por correlationId."
        />
        <AdminNavCard
          to="/admin/alert-destinations"
          icon={<Bell className="h-5 w-5" />}
          title="Destinos de alerta"
          desc="Slack, e-mail, severidade e cooldown por integração."
        />
        <AdminNavCard
          to="/admin/authz-events"
          icon={<AlertTriangle className="h-5 w-5" />}
          title="Eventos de autorização"
          desc="Negações de RLS e falhas de policy."
        />
        <AdminNavCard
          to="/admin/apis"
          icon={<Webhook className="h-5 w-5" />}
          title="APIs & Integrações"
          desc="Status, incidentes e reexecução."
        />
        <AdminNavCard
          to="/admin/stripe-setup"
          icon={<Webhook className="h-5 w-5" />}
          title="Configurar Stripe LIVE"
          desc="Onde colocar STRIPE_LIVE_API_KEY e webhook secret."
        />
        <AdminNavCard
          to="/admin/stripe-deliveries"
          icon={<Webhook className="h-5 w-5" />}
          title="Stripe deliveries"
          desc="Últimas entregas com filtros por event/correlation id."
        />
        <AdminNavCard
          to="/admin/duplicate-monitor"
          icon={<Bell className="h-5 w-5" />}
          title="Monitor de duplicatas"
          desc="Janela, threshold e secret do monitor."
        />
        <AdminNavCard
          to="/admin/pwa-diagnostics"
          icon={<AlertTriangle className="h-5 w-5" />}
          title="Diagnóstico PWA"
          desc="Checklist, service worker, caches e limpeza forçada."
        />
        <AdminNavCard
          to="/admin/pixel-events"
          icon={<Eye className="h-5 w-5" />}
          title="Eventos do Pixel"
          desc="Cliques, pageviews e UTMs em tempo real + export CSV."
        />
        <AdminNavCard
          to="/admin/audit-actions"
          icon={<Bell className="h-5 w-5" />}
          title="Auditoria de ações"
          desc="Reprocessos e mudanças de config, com filtros e paginação."
        />
        <AdminNavCard
          to="/admin/fiscal-sefaz"
          icon={<Webhook className="h-5 w-5" />}
          title="Fiscal / SEFAZ"
          desc="Focus NFe — configuração, teste e documentos."
        />
        <AdminNavCard
          to="/admin/fiscal-deeplinks-rejected"
          icon={<AlertTriangle className="h-5 w-5" />}
          title="Deep-links fiscais rejeitados"
          desc="Auditoria (redacted) das tentativas inválidas com filtros por data e deliveryId."
        />
        <AdminNavCard
          to="/admin/retention"
          icon={<Trash2 className="h-5 w-5" />}
          title="Retenção e limpeza"
          desc="Períodos automáticos de expiração por tabela."
        />
        <AdminNavCard
          to="/admin/retention-runs"
          icon={<Activity className="h-5 w-5" />}
          title="Execuções do cleanup"
          desc="Logs estruturados e métricas de sucesso/erro do cron de retenção."
        />

        <AdminNavCard
          to="/admin/module-health"
          icon={<AlertTriangle className="h-5 w-5" />}
          title="Saúde dos módulos"
          desc="Status em tempo real (SSE) de SEFAZ, Slack, Cron e outros. Teste de isolamento."
        />
        <AdminNavCard
          to="/admin/e2e-runs"
          icon={<ClipboardList className="h-5 w-5" />}
          title="Execuções E2E"
          desc="Progresso item a item dos testes end-to-end com diagnóstico automático."
        />
        <AdminNavCard
          to="/admin/e2e-seeds"
          icon={<Trash2 className="h-5 w-5" />}
          title="Seeds E2E"
          desc="Criar, resetar e exportar os dados usados pelas suítes autenticadas."
        />
        <AdminNavCard
          to="/admin/notification-queue"
          icon={<AlertTriangle className="h-5 w-5" />}
          title="Fila de notificações"
          desc="Pendentes, erros, faixas de tentativas e última execução do job."
        />
        <AdminNavCard
          to="/admin/security-findings"
          icon={<AlertTriangle className="h-5 w-5" />}
          title="Security findings"
          desc="Dashboard de achados, PDF de auditoria e re-scan sob demanda."
        />
        <AdminNavCard
          to="/admin/security-exceptions"
          icon={<AlertTriangle className="h-5 w-5" />}
          title="Exceções de segurança"
          desc="Achados não aplicáveis com justificativa, allowlist, linha de base e avisos de novos achados."
        />
        <AdminNavCard
          to="/admin/api-catalog"
          icon={<Link2 className="h-5 w-5" />}
          title="Catálogo de APIs"
          desc="Todos os endpoints HTTP da aplicação com métodos, auth e copiar URL."
        />
        <AdminNavCard
          to="/admin/assinaturas"
          icon={<Users className="h-5 w-5" />}
          title="Assinaturas"
          desc="Cancelar, reativar e trocar de plano de qualquer usuário."
        />
        <AdminNavCard
          to="/admin/pagamentos-pix"
          icon={<Users className="h-5 w-5" />}
          title="Pagamentos PIX"
          desc="Aprove ou recuse solicitações manuais de PIX e ative assinaturas."
        />
        <AdminNavCard
          to="/admin/planos-promocionais"
          icon={<Bell className="h-5 w-5" />}
          title="Planos promocionais"
          desc="Ative o plano gratuito em janelas de datas comemorativas."
        />
        <AdminNavCard
          to="/admin/offline-downloads"
          icon={<Download className="h-5 w-5" />}
          title="Downloads offline"
          desc="Trilha (iniciado/retomado/cancelado/concluído) e webhooks."
        />
        <AdminNavCard
          to="/admin/offline-cache-metrics"
          icon={<Download className="h-5 w-5" />}
          title="Métricas de cache offline"
          desc="Uso do IndexedDB por correlação, bytes e itens que vão expirar por TTL."
        />


      </div>

      <AlertSettingsPanel />

      <CorrelationAlertsPanel />

      <RetentionPanel />

      <AttemptViewsPanel />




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
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle>Usuários recentes</CardTitle>
          <Button asChild size="sm" variant="outline">
            <Link to="/admin/usuarios">
              <Users className="mr-1 h-3.5 w-3.5" /> Gerenciar todos
            </Link>
          </Button>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Nome</TableHead>
                <TableHead>E-mail</TableHead>
                <TableHead>Role</TableHead>
                <TableHead className="text-right">Cadastro</TableHead>
                <TableHead className="text-right">Ações</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody data-testid="admin-recent-users-body">
              {usersLoading && recentUsers.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} className="p-6 text-center text-sm text-muted-foreground">
                    <Loader2 className="mx-auto h-4 w-4 animate-spin" />
                  </TableCell>
                </TableRow>
              ) : recentUsers.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} className="p-6 text-center text-sm text-muted-foreground">
                    Nenhum usuário encontrado.
                  </TableCell>
                </TableRow>
              ) : (
                recentUsers.map((u) => {
                  const isSelf = currentUser?.id === u.id;
                  const canAct = allowed && !isSelf && pendingUserId !== u.id;
                  return (
                    <TableRow key={u.id} data-testid={`admin-recent-user-row-${u.id}`}>
                      <TableCell className="font-medium">
                        {u.name}
                        {isSelf && (
                          <Badge variant="outline" className="ml-2 text-[10px]">você</Badge>
                        )}
                      </TableCell>
                      <TableCell className="text-muted-foreground">{u.email}</TableCell>
                      <TableCell>
                        <Badge className={u.role === "admin" ? "bg-primary/15 text-primary" : "bg-muted"}>
                          {u.role}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right text-xs text-muted-foreground">
                        {new Date(u.createdAt).toLocaleDateString("pt-BR")}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-2">
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={!canAct}
                            onClick={() => { setActionReason(""); setConfirmBlock(u); }}
                            data-testid={`admin-recent-user-block-${u.id}`}
                            title={isSelf ? "Não é possível bloquear a si mesmo" : "Bloquear usuário"}
                          >
                            {pendingUserId === u.id ? (
                              <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                            ) : (
                              <Trash2 className="mr-1 h-3 w-3 rotate-90" />
                            )}
                            Bloquear
                          </Button>
                          <Button
                            size="sm"
                            variant="destructive"
                            disabled={!canAct}
                            onClick={() => { setActionReason(""); setConfirmDelete(u); }}
                            data-testid={`admin-recent-user-delete-${u.id}`}
                            title={isSelf ? "Não é possível excluir a si mesmo" : "Excluir usuário"}
                          >
                            <Trash2 className="mr-1 h-3 w-3" />
                            Excluir
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <AlertDialog open={!!confirmDelete} onOpenChange={(o) => { if (!o) { setConfirmDelete(null); setActionReason(""); } }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Excluir usuário?</AlertDialogTitle>
            <AlertDialogDescription>
              {confirmDelete
                ? `Esta ação removerá permanentemente ${confirmDelete.name} (${confirmDelete.email}) e não pode ser desfeita.`
                : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-2 py-2">
            <Label htmlFor="admin-delete-reason" className="text-xs">Motivo (registrado na auditoria)</Label>
            <Input
              id="admin-delete-reason"
              value={actionReason}
              onChange={(e) => setActionReason(e.target.value)}
              placeholder="Ex.: solicitação LGPD, conta duplicada…"
              maxLength={500}
              data-testid="admin-recent-user-delete-reason"
            />
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction onClick={handleDelete} data-testid="admin-recent-user-delete-confirm">
              Excluir
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={!!confirmBlock} onOpenChange={(o) => { if (!o) { setConfirmBlock(null); setActionReason(""); } }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Bloquear usuário?</AlertDialogTitle>
            <AlertDialogDescription>
              {confirmBlock
                ? `${confirmBlock.name} (${confirmBlock.email}) não poderá mais acessar. Você pode desfazer no toast.`
                : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-2 py-2">
            <Label htmlFor="admin-block-reason" className="text-xs">Motivo (registrado na auditoria)</Label>
            <Input
              id="admin-block-reason"
              value={actionReason}
              onChange={(e) => setActionReason(e.target.value)}
              placeholder="Ex.: abuso, spam, investigação…"
              maxLength={500}
              data-testid="admin-recent-user-block-reason"
            />
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction onClick={handleBlock} data-testid="admin-recent-user-block-confirm">
              Bloquear
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>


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
  const navigate = useNavigate();
  const handleClick = (e: React.MouseEvent) => {
    // Deixa cmd/ctrl/middle-click abrir em nova aba via <Link>.
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || (e as unknown as { button: number }).button === 1) {
      return;
    }
    // Força a navegação programática para evitar casos em que o <Link>
    // não dispara (hydratação parcial, overlays interceptando o click).
    e.preventDefault();
    try {
      console.info("[admin-nav] click", { to, title });
    } catch {}
    try {
      navigate({ to: to as never });
    } catch (err) {
      // Fallback final: full page reload.
      toast.error("Abrindo módulo…", { description: `${title} (${to})` });
      window.location.assign(to);
      void err;
    }
  };
  return (
    <Link
      to={to as never}
      onClick={handleClick}
      data-testid={`admin-nav-${to.replace(/^\/+/, "").replace(/\//g, "-")}`}
      className="block rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
    >
      <Card className="h-full cursor-pointer transition-colors hover:border-primary/40 hover:bg-accent/30">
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
          <ArrowRight className="mt-1 h-4 w-4 shrink-0 text-muted-foreground" />
        </CardContent>
      </Card>
    </Link>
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

type ViewsResp = Awaited<ReturnType<typeof listAttemptViewsPaged>>;
type ViewRow = ViewsResp["items"][number];

const VIEW_COLUMNS: CsvColumn<ViewRow>[] = [
  { key: "at", header: "Quando", value: (v) => v.at },
  { key: "provider", header: "Provider", value: (v) => v.provider },
  { key: "correlationId", header: "Correlation_id", value: (v) => v.correlationId },
  { key: "source", header: "Fonte", value: (v) => v.source },
  { key: "actorEmail", header: "Ator_email", value: (v) => v.actorEmail ?? "" },
  { key: "actorSubject", header: "Ator_subject", value: (v) => v.actorSubject ?? "" },
  { key: "userAgent", header: "User_agent", value: (v) => v.userAgent ?? "" },
  { key: "id", header: "View_id", value: (v) => v.id },
];

function sanitizeJsonValue(v: string | number | null | undefined): string | number | null {
  if (v === null || v === undefined) return null;
  if (typeof v !== "string") return v;
  if (v.length > 0 && /^[=+\-@\t\r]/.test(v)) return `'${v}`;
  return v;
}

function AttemptViewsPanel() {
  const [data, setData] = useState<ViewsResp | null>(null);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState<null | "csv" | "json">(null);
  const [provider, setProvider] = useState("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [q, setQ] = useState("");
  const [sortBy, setSortBy] = useState<"at" | "provider" | "correlationId">("at");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [page, setPage] = useState(1);
  const pageSize = 10;

  const filters = () => ({
    provider: provider !== "all" ? provider : undefined,
    from: from ? new Date(`${from}T00:00:00`).toISOString() : undefined,
    to: to ? new Date(`${to}T23:59:59.999`).toISOString() : undefined,
    q: q.trim() || undefined,
    sortBy,
    sortDir,
  });

  async function load() {
    setLoading(true);
    try {
      const r = await listAttemptViewsPaged({ data: { ...filters(), page, pageSize } });
      setData(r);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [provider, from, to, q, sortBy, sortDir, page]);

  async function fetchAllFiltered(): Promise<ViewRow[]> {
    const all: ViewRow[] = [];
    const size = 200;
    for (let p = 1; p < 100; p++) {
      const r = await listAttemptViewsPaged({ data: { ...filters(), page: p, pageSize: size } });
      all.push(...r.items);
      if (p >= r.totalPages) break;
    }
    return all;
  }

  async function exportViews(format: "csv" | "json") {
    setExporting(format);
    try {
      const rows = await fetchAllFiltered();
      const stamp = new Date().toISOString().slice(0, 10);
      const name = `webhook_views_${stamp}.${format}`;
      if (format === "csv") {
        downloadCsv(name, toCsv(rows, VIEW_COLUMNS));
      } else {
        const out = rows.map((r) => {
          const o: Record<string, string | number | null> = {};
          for (const c of VIEW_COLUMNS) o[c.header] = sanitizeJsonValue(c.value(r));
          return o;
        });
        const blob = new Blob([JSON.stringify(out, null, 2)], {
          type: "application/json;charset=utf-8",
        });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      toast.success(`Exportado ${rows.length} visualização(ões) (${format.toUpperCase()}).`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao exportar");
    } finally {
      setExporting(null);
    }
  }

  const totalPages = data?.totalPages ?? 1;

  return (
    <Card className="mt-6">
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle className="flex items-center gap-2">
          <Eye className="h-4 w-4" />
          Visualizações por correlationId
        </CardTitle>
        <div className="flex items-center gap-2">
          <Badge variant="secondary">{data?.total ?? 0} total</Badge>
          <Button
            size="sm"
            variant="outline"
            onClick={() => exportViews("csv")}
            disabled={exporting !== null || (data?.total ?? 0) === 0}
          >
            {exporting === "csv" ? (
              <Loader2 className="mr-2 h-3 w-3 animate-spin" />
            ) : (
              <Download className="mr-2 h-3 w-3" />
            )}
            CSV
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => exportViews("json")}
            disabled={exporting !== null || (data?.total ?? 0) === 0}
          >
            {exporting === "json" ? (
              <Loader2 className="mr-2 h-3 w-3 animate-spin" />
            ) : (
              <Download className="mr-2 h-3 w-3" />
            )}
            JSON
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        <div className="mb-4 grid gap-3 md:grid-cols-6">
          <div className="md:col-span-2">
            <Label className="text-xs">Busca (correlationId, provider)</Label>
            <div className="relative">
              <Search className="absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-muted-foreground" />
              <Input
                className="pl-7"
                placeholder="rp_stripe_..."
                value={q}
                onChange={(e) => { setQ(e.target.value); setPage(1); }}
              />
            </div>
          </div>
          <div>
            <Label className="text-xs">Provider</Label>
            <Select value={provider} onValueChange={(v) => { setProvider(v); setPage(1); }}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos</SelectItem>
                <SelectItem value="stripe">Stripe</SelectItem>
                <SelectItem value="hotmart">Hotmart</SelectItem>
                <SelectItem value="kiwify">Kiwify</SelectItem>
                <SelectItem value="mercadopago">Mercado Pago</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label className="text-xs">De</Label>
            <Input type="date" value={from} onChange={(e) => { setFrom(e.target.value); setPage(1); }} />
          </div>
          <div>
            <Label className="text-xs">Até</Label>
            <Input type="date" value={to} onChange={(e) => { setTo(e.target.value); setPage(1); }} />
          </div>
          <div className="flex items-end">
            <Button size="sm" variant="outline" onClick={() => { setProvider("all"); setFrom(""); setTo(""); setQ(""); setSortBy("at"); setSortDir("desc"); setPage(1); }}>
              Limpar
            </Button>
          </div>
          <div className="md:col-span-3">
            <Label className="text-xs">Ordenar por</Label>
            <Select value={sortBy} onValueChange={(v) => setSortBy(v as typeof sortBy)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="at">Data</SelectItem>
                <SelectItem value="provider">Provider</SelectItem>
                <SelectItem value="correlationId">Correlation ID</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="md:col-span-3">
            <Label className="text-xs">Direção</Label>
            <Select value={sortDir} onValueChange={(v) => setSortDir(v as typeof sortDir)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="desc">Desc</SelectItem>
                <SelectItem value="asc">Asc</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>


        {loading ? (
          <div className="flex items-center justify-center py-8"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
        ) : (data?.items.length ?? 0) === 0 ? (
          <div className="py-8 text-center text-sm text-muted-foreground">Nenhuma visualização registrada com esses filtros.</div>
        ) : (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Quando</TableHead>
                  <TableHead>Provider</TableHead>
                  <TableHead>Correlation ID</TableHead>
                  <TableHead>Fonte</TableHead>
                  <TableHead>Ator</TableHead>
                  <TableHead>User agent</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data!.items.map((v) => (
                  <TableRow key={v.id}>
                    <TableCell className="text-xs text-muted-foreground">
                      {new Date(v.at).toLocaleString("pt-BR")}
                    </TableCell>
                    <TableCell><Badge variant="secondary">{v.provider}</Badge></TableCell>
                    <TableCell>
                      <Link
                        to="/webhooks"
                        search={{ corr: v.correlationId }}
                        className="font-mono text-xs text-primary hover:underline"
                      >
                        {v.correlationId}
                      </Link>
                    </TableCell>
                    <TableCell>
                      <Badge variant={v.source === "deep_link" ? "default" : "outline"}>
                        {v.source}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {v.actorEmail ?? v.actorSubject ?? "—"}
                    </TableCell>
                    <TableCell
                      className="max-w-[220px] truncate text-[10px] text-muted-foreground"
                      title={v.userAgent ?? ""}
                    >
                      {v.userAgent ?? "—"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <div className="mt-3 flex items-center justify-between text-xs text-muted-foreground">
              <div>Página {data!.page} de {totalPages}</div>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" disabled={page === 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                  Anterior
                </Button>
                <Button size="sm" variant="outline" disabled={page >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))}>
                  Próxima
                </Button>
              </div>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

// ---------- AlertSettingsPanel ----------

function AlertSettingsPanel() {
  const [providerFailureThreshold, setProviderFailureThreshold] = useState(3);
  const [correlationFailureThreshold, setCorrelationFailureThreshold] = useState(2);
  const [windowMinutes, setWindowMinutes] = useState(15);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  async function load() {
    setLoading(true);
    try {
      const s = await getAlertSettingsFn();
      setProviderFailureThreshold(s.providerFailureThreshold);
      setCorrelationFailureThreshold(s.correlationFailureThreshold);
      setWindowMinutes(Math.max(1, Math.round(s.windowMs / 60000)));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao carregar alertas");
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { void load(); }, []);

  // Limites derivados do schema server-side (webhook-admin.functions.ts):
  // thresholds 1..1000; windowMs 60_000..86_400_000 → 1..1440 min.
  const errProvider =
    !Number.isInteger(providerFailureThreshold) || providerFailureThreshold < 1 || providerFailureThreshold > 1000
      ? "Use um número inteiro entre 1 e 1000."
      : "";
  const errCorrelation =
    !Number.isInteger(correlationFailureThreshold) || correlationFailureThreshold < 1 || correlationFailureThreshold > 1000
      ? "Use um número inteiro entre 1 e 1000."
      : "";
  const errWindow =
    !Number.isInteger(windowMinutes) || windowMinutes < 1 || windowMinutes > 1440
      ? "Use um número inteiro entre 1 e 1440 minutos."
      : "";
  const invalid = !!(errProvider || errCorrelation || errWindow);

  async function save() {
    if (invalid) {
      toast.error("Corrija os campos destacados antes de salvar.");
      return;
    }
    setSaving(true);
    try {
      const s = await setAlertSettingsFn({
        data: {
          providerFailureThreshold,
          correlationFailureThreshold,
          windowMs: windowMinutes * 60_000,
        },
      });
      setProviderFailureThreshold(s.providerFailureThreshold);
      setCorrelationFailureThreshold(s.correlationFailureThreshold);
      setWindowMinutes(Math.max(1, Math.round(s.windowMs / 60000)));
      toast.success("Configuração de alertas salva.");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao salvar alertas");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Bell className="h-4 w-4" /> Alertas de reprocessamento
        </CardTitle>
        <p className="text-xs text-muted-foreground">
          Define quantas falhas dentro da janela disparam alerta em /webhooks e nesta tela.
          Limites: thresholds 1–1000, janela 1–1440 min.
        </p>
      </CardHeader>
      <CardContent>
        {loading ? (
          <div className="flex items-center justify-center py-4"><Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /></div>
        ) : (
          <div className="grid gap-3 md:grid-cols-4">
            <div>
              <Label className="text-xs">Falhas por provider</Label>
              <Input
                type="number" min={1} max={1000} step={1}
                aria-invalid={!!errProvider}
                value={providerFailureThreshold}
                onChange={(e) => setProviderFailureThreshold(parseInt(e.target.value, 10))}
              />
              {errProvider && <p className="mt-1 text-[11px] text-destructive">{errProvider}</p>}
            </div>
            <div>
              <Label className="text-xs">Falhas por correlationId</Label>
              <Input
                type="number" min={1} max={1000} step={1}
                aria-invalid={!!errCorrelation}
                value={correlationFailureThreshold}
                onChange={(e) => setCorrelationFailureThreshold(parseInt(e.target.value, 10))}
              />
              {errCorrelation && <p className="mt-1 text-[11px] text-destructive">{errCorrelation}</p>}
            </div>
            <div>
              <Label className="text-xs">Janela (min)</Label>
              <Input
                type="number" min={1} max={1440} step={1}
                aria-invalid={!!errWindow}
                value={windowMinutes}
                onChange={(e) => setWindowMinutes(parseInt(e.target.value, 10))}
              />
              {errWindow && <p className="mt-1 text-[11px] text-destructive">{errWindow}</p>}
            </div>
            <div className="flex items-end">
              <Button size="sm" onClick={save} disabled={saving || invalid} title={invalid ? "Corrija os erros primeiro" : ""}>
                {saving ? <Loader2 className="mr-2 h-3 w-3 animate-spin" /> : <Save className="mr-2 h-3 w-3" />}
                Salvar
              </Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}


// ---------- CorrelationAlertsPanel ----------

type AlertItem = {
  correlationId: string;
  provider: string;
  count: number;
  lastAt: string;
};

const ALERT_COLUMNS: CsvColumn<AlertItem>[] = [
  { key: "correlationId", header: "Correlation_id", value: (a) => a.correlationId },
  { key: "provider", header: "Provider", value: (a) => a.provider },
  { key: "count", header: "Falhas", value: (a) => a.count },
  { key: "lastAt", header: "Ultima_em", value: (a) => a.lastAt },
];

function CorrelationAlertsPanel() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const q = search.alertsQ;
  const sortBy = search.alertsSortBy as "count" | "lastAt" | "provider" | "correlationId";
  const sortDir = search.alertsSortDir as "asc" | "desc";
  const page = search.alertsPage;

  const setSearch = useCallback(
    (patch: Partial<z.infer<typeof adminSearchSchema>>) => {
      void navigate({
        search: (prev: z.infer<typeof adminSearchSchema>) => ({ ...prev, ...patch }),
        replace: true,
      });
    },
    [navigate],
  );

  const [items, setItems] = useState<AlertItem[]>([]);
  const [threshold, setThreshold] = useState(2);
  const [windowMs, setWindowMs] = useState(15 * 60 * 1000);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState<null | "csv" | "json">(null);
  const pageSize = 10;

  async function load() {
    setLoading(true);
    try {
      const s = await getAlertSettingsFn();
      setThreshold(s.correlationFailureThreshold);
      setWindowMs(s.windowMs);
      const cutoff = new Date(Date.now() - s.windowMs).toISOString();
      const r = await listReprocessAttemptsPaged({
        data: { status: "failed", from: cutoff, page: 1, pageSize: 200, sortBy: "at", sortDir: "desc" },
      });
      const map = new Map<string, AlertItem>();
      for (const a of r.items) {
        const cur = map.get(a.correlationId);
        if (cur) { cur.count++; if (a.at > cur.lastAt) cur.lastAt = a.at; }
        else map.set(a.correlationId, { correlationId: a.correlationId, provider: a.provider, count: 1, lastAt: a.at });
      }
      const list = [...map.values()].filter((x) => x.count >= s.correlationFailureThreshold);
      setItems(list);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao carregar alertas");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void load(); }, []);

  const filtered = (() => {
    const needle = q.trim().toLowerCase();
    let list = needle
      ? items.filter((x) =>
          x.correlationId.toLowerCase().includes(needle) || x.provider.toLowerCase().includes(needle),
        )
      : items.slice();
    const dir = sortDir === "asc" ? 1 : -1;
    list = list.sort((a, b) => {
      const av: string | number =
        sortBy === "count" ? a.count : sortBy === "provider" ? a.provider : sortBy === "correlationId" ? a.correlationId : a.lastAt;
      const bv: string | number =
        sortBy === "count" ? b.count : sortBy === "provider" ? b.provider : sortBy === "correlationId" ? b.correlationId : b.lastAt;
      if (av < bv) return -1 * dir;
      if (av > bv) return 1 * dir;
      return 0;
    });
    return list;
  })();

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const pg = Math.min(page, totalPages);
  const pageItems = filtered.slice((pg - 1) * pageSize, pg * pageSize);


  function exportAlerts(format: "csv" | "json") {
    setExporting(format);
    try {
      const rows = filtered;
      const stamp = new Date().toISOString().slice(0, 10);
      const name = `correlation_alerts_${stamp}.${format}`;
      if (format === "csv") {
        downloadCsv(name, toCsv(rows, ALERT_COLUMNS));
      } else {
        const out = rows.map((r) => {
          const o: Record<string, string | number | null> = {};
          for (const c of ALERT_COLUMNS) o[c.header] = sanitizeJsonValue(c.value(r));
          return o;
        });
        const blob = new Blob([JSON.stringify(out, null, 2)], {
          type: "application/json;charset=utf-8",
        });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      toast.success(`Exportado ${rows.length} alerta(s) (${format.toUpperCase()}).`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao exportar");
    } finally {
      setExporting(null);
    }
  }

  return (
    <Card className="mt-6 border-destructive/40">
      <CardHeader className="flex flex-row items-center justify-between">
        <div>
          <CardTitle className="flex items-center gap-2 text-destructive">
            <AlertTriangle className="h-4 w-4" /> Correlations com falhas repetidas
          </CardTitle>
          <p className="mt-1 text-xs text-muted-foreground">
            Janela {Math.round(windowMs / 60000)} min · limite {threshold} falha(s) · {filtered.length} alerta(s)
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={() => exportAlerts("csv")}
            disabled={exporting !== null || filtered.length === 0}
          >
            {exporting === "csv" ? <Loader2 className="mr-2 h-3 w-3 animate-spin" /> : <Download className="mr-2 h-3 w-3" />}
            CSV
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => exportAlerts("json")}
            disabled={exporting !== null || filtered.length === 0}
          >
            {exporting === "json" ? <Loader2 className="mr-2 h-3 w-3 animate-spin" /> : <Download className="mr-2 h-3 w-3" />}
            JSON
          </Button>
          <Button size="sm" variant="outline" onClick={load} disabled={loading}>
            {loading ? <Loader2 className="h-3 w-3 animate-spin" /> : "Atualizar"}
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        <div className="mb-3 grid gap-3 md:grid-cols-4">
          <div className="md:col-span-2">
            <Label className="text-xs">Busca (correlationId, provider)</Label>
            <div className="relative">
              <Search className="absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-muted-foreground" />
              <Input
                className="pl-7"
                placeholder="rp_stripe_… ou stripe"
                value={q}
                onChange={(e) => setSearch({ alertsQ: e.target.value, alertsPage: 1 })}

              />
            </div>
          </div>
          <div>
            <Label className="text-xs">Ordenar por</Label>
            <Select value={sortBy} onValueChange={(v) => setSearch({ alertsSortBy: v, alertsPage: 1 })}>

              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="count">Falhas</SelectItem>
                <SelectItem value="lastAt">Última</SelectItem>
                <SelectItem value="provider">Provider</SelectItem>
                <SelectItem value="correlationId">Correlation ID</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label className="text-xs">Direção</Label>
            <Select value={sortDir} onValueChange={(v) => setSearch({ alertsSortDir: v, alertsPage: 1 })}>

              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="desc">Desc</SelectItem>
                <SelectItem value="asc">Asc</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        {pageItems.length === 0 ? (
          <div className="py-4 text-center text-sm text-muted-foreground">Nenhum alerta ativo.</div>
        ) : (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Correlation ID</TableHead>
                  <TableHead>Provider</TableHead>
                  <TableHead>Falhas</TableHead>
                  <TableHead>Última</TableHead>
                  <TableHead className="text-right">Ação</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {pageItems.map((it) => (
                  <TableRow key={it.correlationId}>
                    <TableCell className="font-mono text-xs">{it.correlationId}</TableCell>
                    <TableCell><Badge variant="secondary">{it.provider}</Badge></TableCell>
                    <TableCell><Badge variant="destructive">{it.count}</Badge></TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {new Date(it.lastAt).toLocaleString("pt-BR")}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex items-center justify-end gap-2">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => copyDeepLink(it.correlationId)}
                          title="Copiar deep link"
                        >
                          <Link2 className="h-3 w-3" />
                        </Button>
                        <Link
                          to="/webhooks"
                          search={{ corr: it.correlationId, source: "admin_alert" }}
                          className="text-xs text-primary hover:underline"
                        >
                          Abrir <ArrowRight className="ml-1 inline h-3 w-3" />
                        </Link>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {totalPages > 1 && (
              <div className="mt-3 flex items-center justify-between text-xs text-muted-foreground">
                <div>Página {pg} de {totalPages}</div>
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" disabled={pg === 1} onClick={() => setSearch({ alertsPage: Math.max(1, pg - 1) })}>
                    Anterior
                  </Button>
                  <Button size="sm" variant="outline" disabled={pg >= totalPages} onClick={() => setSearch({ alertsPage: Math.min(totalPages, pg + 1) })}>
                    Próxima
                  </Button>

                </div>
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>

  );
}
