import { Link, useRouterState, useNavigate } from "@tanstack/react-router";
import neroLogo from "@/assets/nero-logo.png.asset.json";
import {
  LayoutDashboard,
  Target,
  Activity,
  Wallet,
  Percent,
  Plug,
  Bell,
  Webhook,
  Bot,
  CreditCard,
  Settings,
  ShieldCheck,
  LogOut,
  ShoppingCart,
  Link2,
  Users,
  ClipboardList,
  Database,
  TrendingUp,
  Sliders,
  BellRing,
  History,
  Send,
  Receipt,
  Cable,
  Clock,
  Activity as ActivityIcon,
  Trash,
  ShieldAlert,
  PlayCircle,
  Store,
  Gift,
} from "lucide-react";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";
import { Timer, Languages } from "lucide-react";
import { useAuth } from "@/lib/mock-auth";
import { useI18n } from "@/lib/i18n";
import { isFullAccessEmail } from "@/lib/admin-rbac";

/** Rota → chave de tradução do rótulo (i18n do menu). */
const NAV_KEYS: Record<string, string> = {
  "/resumo": "nav.resumo",
  "/onboarding": "nav.tutorial",
  "/contas": "nav.contas",
  "/vendas": "nav.vendas",
  "/vendas-mp": "nav.vendasMp",
  "/campanhas": "nav.campanhas",
  "/utm-builder": "nav.utm",
  "/eventos": "nav.eventos",
  "/alertas-vendas": "nav.alertas",
  "/convidar": "nav.convidar",
  "/afiliados": "nav.afiliado",
  "/afiliados-ciclos": "nav.ciclos",
  "/despesas": "nav.despesas",
  "/taxas": "nav.taxas",
  "/relatorios-financeiros": "nav.relatorios",
  "/assinatura": "nav.assinatura",
  "/integracoes": "nav.integracoes",
  "/marketplaces": "nav.marketplaces",
  "/notificacoes": "nav.notificacoes",
  "/notificacoes-historico": "nav.historico",
  "/tradutor": "nav.tradutor",
  "/webhooks": "nav.webhooks",
  "/assistente": "nav.assistente",
  "/configuracoes": "nav.configuracoes",
  "/privacidade": "nav.privacidade",
};

const mainItems = [
  { title: "Resumo", url: "/resumo", icon: LayoutDashboard },
  { title: "Tutorial", url: "/onboarding", icon: ClipboardList },
  { title: "Minhas contas", url: "/contas", icon: Store },
  { title: "Vendas", url: "/vendas", icon: ShoppingCart },
  { title: "Vendas Multi-MP", url: "/vendas-mp", icon: TrendingUp },
  { title: "Campanhas", url: "/campanhas", icon: Target },
  { title: "Gerador Ner", url: "/utm-builder", icon: Link2 },
  { title: "Eventos", url: "/eventos", icon: Activity },
  { title: "Alertas de vendas", url: "/alertas-vendas", icon: BellRing },
  { title: "Convidar amigos", url: "/convidar", icon: Users },
  { title: "Afiliado", url: "/afiliados", icon: Gift },
  { title: "Convites e ciclos", url: "/afiliados-ciclos", icon: Timer },
];


const financeItems = [
  { title: "Despesas", url: "/despesas", icon: Wallet },
  { title: "Taxas", url: "/taxas", icon: Percent },
  { title: "Relatórios financeiros", url: "/relatorios-financeiros", icon: Receipt },
  { title: "Assinatura", url: "/assinatura", icon: CreditCard },
];

const configItems = [
  { title: "Integrações", url: "/integracoes", icon: Plug },
  { title: "Marketplaces", url: "/marketplaces", icon: Store },
  { title: "Notificações", url: "/notificacoes", icon: Bell },
  { title: "Histórico de notificações", url: "/notificacoes-historico", icon: History },
  { title: "Tradutor", url: "/tradutor", icon: Languages },
  { title: "Webhooks", url: "/webhooks", icon: Webhook },
  { title: "Assistente IA", url: "/assistente", icon: Bot },
  { title: "Configurações", url: "/configuracoes", icon: Settings },
  { title: "Privacidade & LGPD", url: "/privacidade", icon: Settings },
];

// Módulos administrativos recentes que ainda não apareciam no menu.
const adminExtraItems = [
  { title: "Security findings", url: "/admin/security-findings", icon: ShieldAlert },
  { title: "Exceções de segurança", url: "/admin/security-exceptions", icon: ShieldAlert },
  { title: "Preferências de aviso", url: "/admin/security-notify-prefs", icon: BellRing },
  { title: "Diff de segurança", url: "/admin/security-diff-run", icon: History },
  { title: "Retenção e limpeza", url: "/admin/retention", icon: Trash },
  { title: "Execuções do cleanup", url: "/admin/retention-runs", icon: ActivityIcon },
  { title: "Alertas de retenção", url: "/admin/retention-alerts", icon: BellRing },
  { title: "Fila de notificações", url: "/admin/notification-queue", icon: Send },
  { title: "Saúde dos módulos", url: "/admin/module-health", icon: ActivityIcon },
  { title: "Catálogo de APIs", url: "/admin/api-catalog", icon: Cable },
  { title: "Assinaturas", url: "/admin/assinaturas", icon: CreditCard },
  { title: "Pagamentos PIX", url: "/admin/pagamentos-pix", icon: Receipt },
  { title: "Planos promocionais", url: "/admin/planos-promocionais", icon: Gift },
  { title: "Downloads offline", url: "/admin/offline-downloads", icon: Database },
  { title: "Cache offline", url: "/admin/offline-cache-metrics", icon: Database },
  { title: "Execuções E2E", url: "/admin/e2e-runs", icon: PlayCircle },
  { title: "Seeds E2E", url: "/admin/e2e-seeds", icon: ClipboardList },
  { title: "Monitor de exports", url: "/admin/export-monitor", icon: ActivityIcon },
  { title: "Histórico de exports", url: "/admin/export-history", icon: History },
  { title: "Diagnóstico PWA", url: "/admin/pwa-diagnostics", icon: Sliders },
  { title: "Fiscal / SEFAZ", url: "/admin/fiscal-sefaz", icon: Receipt },
  { title: "Monitor de duplicatas", url: "/admin/duplicate-monitor", icon: ShieldAlert },
  { title: "Stripe LIVE", url: "/admin/stripe-setup", icon: CreditCard },
  { title: "Deep links", url: "/admin/deep-links", icon: Link2 },
  { title: "Eventos do Pixel", url: "/admin/pixel-events", icon: Activity },
  { title: "Status marketplaces", url: "/admin/marketplace-status", icon: Store },
  { title: "Manutenção marketplaces", url: "/admin/marketplace-maintenance", icon: Store },
];

export function AppSidebar() {
  const { state } = useSidebar();
  const collapsed = state === "collapsed";
  const currentPath = useRouterState({ select: (r) => r.location.pathname });
  const { user, signOut } = useAuth();
  const { t } = useI18n();
  const navigate = useNavigate();

  const isActive = (p: string) => currentPath === p;

  const renderGroup = (label: string, items: typeof mainItems) => (
    <SidebarGroup>
      {!collapsed && <SidebarGroupLabel>{label}</SidebarGroupLabel>}
      <SidebarGroupContent>
        <SidebarMenu>
          {items.map((item) => (
            <SidebarMenuItem key={item.url}>
              <SidebarMenuButton asChild isActive={isActive(item.url)}>
                <Link to={item.url} className="flex items-center gap-2">
                  <item.icon className="h-4 w-4 shrink-0" />
                  {!collapsed && <span>{NAV_KEYS[item.url] ? t(NAV_KEYS[item.url]) : item.title}</span>}
                </Link>
              </SidebarMenuButton>
            </SidebarMenuItem>
          ))}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  );

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <div className="flex items-center gap-2 px-2 py-1.5">
          <img src={neroLogo.url} alt="NerTracker" className="h-8 w-auto" />
          {!collapsed && (
            <div className="leading-tight">
              <div className="font-semibold text-sm">NerTracker</div>
              <div className="text-[10px] text-muted-foreground uppercase tracking-wider">
                Ner · Atribuição · ROAS
              </div>
            </div>
          )}
        </div>
      </SidebarHeader>

      <SidebarContent>
        {renderGroup("Análise", mainItems)}
        {renderGroup("Financeiro", financeItems)}
        {renderGroup("Configuração", configItems)}

        {(user?.role === "admin" || (user && isFullAccessEmail(user.email))) && (
          <SidebarGroup>
            {!collapsed && <SidebarGroupLabel>Admin</SidebarGroupLabel>}
            <SidebarGroupContent>
              <SidebarMenu>
                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/admin")}>
                    <Link to="/admin" className="flex items-center gap-2">
                      <ShieldCheck className="h-4 w-4 shrink-0" />
                      {!collapsed && <span>Painel Admin</span>}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/admin/usuarios")}>
                    <Link to="/admin/usuarios" className="flex items-center gap-2">
                      <Users className="h-4 w-4 shrink-0" />
                      {!collapsed && <span>Usuários</span>}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/admin/planos")}>
                    <Link to="/admin/planos" className="flex items-center gap-2">
                      <CreditCard className="h-4 w-4 shrink-0" />
                      {!collapsed && <span>Planos</span>}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/admin/auditoria")}>
                    <Link to="/admin/auditoria" className="flex items-center gap-2">
                      <ClipboardList className="h-4 w-4 shrink-0" />
                      {!collapsed && <span>Auditoria</span>}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/admin/webhook-storage")}>
                    <Link to="/admin/webhook-storage" className="flex items-center gap-2">
                      <Database className="h-4 w-4 shrink-0" />
                      {!collapsed && <span>Webhook Storage</span>}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/admin/webhook-trends")}>
                    <Link to="/admin/webhook-trends" className="flex items-center gap-2">
                      <TrendingUp className="h-4 w-4 shrink-0" />
                      {!collapsed && <span>Webhook Trends</span>}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/admin/webhook-alerts")}>
                    <Link to="/admin/webhook-alerts" className="flex items-center gap-2">
                      <BellRing className="h-4 w-4 shrink-0" />
                      {!collapsed && <span>Webhook Alerts</span>}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/admin/webhook-replays")}>
                    <Link to="/admin/webhook-replays" className="flex items-center gap-2">
                      <History className="h-4 w-4 shrink-0" />
                      {!collapsed && <span>Webhook Replays</span>}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/admin/webhook-notifications")}>
                    <Link to="/admin/webhook-notifications" className="flex items-center gap-2">
                      <Send className="h-4 w-4 shrink-0" />
                      {!collapsed && <span>Notificações</span>}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/admin/alert-audit")}>
                    <Link to="/admin/alert-audit" className="flex items-center gap-2">
                      <History className="h-4 w-4 shrink-0" />
                      {!collapsed && <span>Auditoria de alertas</span>}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/admin/webhook-settings")}>
                    <Link to="/admin/webhook-settings" className="flex items-center gap-2">
                      <Sliders className="h-4 w-4 shrink-0" />
                      {!collapsed && <span>Webhook Settings</span>}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/admin/subscription-events")}>
                    <Link to="/admin/subscription-events" className="flex items-center gap-2">
                      <Receipt className="h-4 w-4 shrink-0" />
                      {!collapsed && <span>Eventos de assinatura</span>}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/admin/apis")}>
                    <Link to="/admin/apis" className="flex items-center gap-2">
                      <Cable className="h-4 w-4 shrink-0" />
                      {!collapsed && <span>APIs & Integrações</span>}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/admin/webhook-events")}>
                    <Link to="/admin/webhook-events" className="flex items-center gap-2">
                      <PlayCircle className="h-4 w-4 shrink-0" />
                      {!collapsed && <span>Webhook Events</span>}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/admin/cron-health")}>
                    <Link to="/admin/cron-health" className="flex items-center gap-2">
                      <Clock className="h-4 w-4 shrink-0" />
                      {!collapsed && <span>Saúde dos Jobs</span>}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/admin/telemetry-health")}>
                    <Link to="/admin/telemetry-health" className="flex items-center gap-2">
                      <ActivityIcon className="h-4 w-4 shrink-0" />
                      {!collapsed && <span>Saúde Telemetria</span>}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/admin/lgpd-cleanup")}>
                    <Link to="/admin/lgpd-cleanup" className="flex items-center gap-2">
                      <Trash className="h-4 w-4 shrink-0" />
                      {!collapsed && <span>LGPD Cleanup</span>}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/admin/audit-sensitive")}>
                    <Link to="/admin/audit-sensitive" className="flex items-center gap-2">
                      <ShieldAlert className="h-4 w-4 shrink-0" />
                      {!collapsed && <span>Auditoria sensível</span>}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/admin/stripe-deliveries")}>
                    <Link to="/admin/stripe-deliveries" className="flex items-center gap-2">
                      <Receipt className="h-4 w-4 shrink-0" />
                      {!collapsed && <span>Stripe deliveries</span>}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/admin/stripe-batch-jobs")}>
                    <Link to="/admin/stripe-batch-jobs" className="flex items-center gap-2">
                      <History className="h-4 w-4 shrink-0" />
                      {!collapsed && <span>Batch jobs (Stripe)</span>}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/admin/marketplace-webhooks")}>
                    <Link to="/admin/marketplace-webhooks" className="flex items-center gap-2">
                      <Store className="h-4 w-4 shrink-0" />
                      {!collapsed && <span>Webhooks MP</span>}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/admin/export-metrics")}>
                    <Link to="/admin/export-metrics" className="flex items-center gap-2">
                      <Activity className="h-4 w-4 shrink-0" />
                      {!collapsed && <span>Métricas exports</span>}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/admin/alert-delivery-timeline")}>
                    <Link to="/admin/alert-delivery-timeline" className="flex items-center gap-2">
                      <Activity className="h-4 w-4 shrink-0" />
                      {!collapsed && <span>Timeline alertas</span>}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/admin/alert-thresholds")}>
                    <Link to="/admin/alert-thresholds" className="flex items-center gap-2">
                      <Sliders className="h-4 w-4 shrink-0" />
                      {!collapsed && <span>Limites de alerta</span>}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/admin/acoes-auditoria")}>
                    <Link to="/admin/acoes-auditoria" className="flex items-center gap-2">
                      <Activity className="h-4 w-4 shrink-0" />
                      {!collapsed && <span>Auditoria de ações</span>}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/admin/e2e-cleanup")}>
                    <Link to="/admin/e2e-cleanup" className="flex items-center gap-2">
                      <Sliders className="h-4 w-4 shrink-0" />
                      {!collapsed && <span>Limpeza E2E</span>}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>

                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/admin/event-engine")}>
                    <Link to="/admin/event-engine" className="flex items-center gap-2">
                      <Activity className="h-4 w-4 shrink-0" />
                      {!collapsed && <span>Event Engine</span>}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/admin/visitors")}>
                    <Link to="/admin/visitors" className="flex items-center gap-2">
                      <Activity className="h-4 w-4 shrink-0" />
                      {!collapsed && <span>Visitantes</span>}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/admin/campaign-metrics")}>
                    <Link to="/admin/campaign-metrics" className="flex items-center gap-2">
                      <Activity className="h-4 w-4 shrink-0" />
                      {!collapsed && <span>Campanhas e sessões</span>}
                    </Link>
                  </SidebarMenuButton>

                </SidebarMenuItem>

                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/admin/rollup-health")}>
                    <Link to="/admin/rollup-health" className="flex items-center gap-2">
                      <Activity className="h-4 w-4 shrink-0" />
                      {!collapsed && <span>Saúde do rollup</span>}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>

                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/admin/rollup-alerts")}>
                    <Link to="/admin/rollup-alerts" className="flex items-center gap-2">
                      <Activity className="h-4 w-4 shrink-0" />
                      {!collapsed && <span>Alertas do rollup</span>}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>

                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/admin/rollup-retries")}>
                    <Link to="/admin/rollup-retries" className="flex items-center gap-2">
                      <Activity className="h-4 w-4 shrink-0" />
                      {!collapsed && <span>Retentativas</span>}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>

                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/admin/rollup-notify")}>
                    <Link to="/admin/rollup-notify" className="flex items-center gap-2">
                      <Activity className="h-4 w-4 shrink-0" />
                      {!collapsed && <span>Notificações do rollup</span>}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>

                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/admin/recon-daily")}>
                    <Link to="/admin/recon-daily" className="flex items-center gap-2">
                      <Activity className="h-4 w-4 shrink-0" />
                      {!collapsed && <span>Reconciliação diária</span>}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>

                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/admin/rollup-sla")}>
                    <Link to="/admin/rollup-sla" className="flex items-center gap-2">
                      <Activity className="h-4 w-4 shrink-0" />
                      {!collapsed && <span>SLA do rollup</span>}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>

                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/admin/rollup-notify-log")}>
                    <Link to="/admin/rollup-notify-log" className="flex items-center gap-2">
                      <Activity className="h-4 w-4 shrink-0" />
                      {!collapsed && <span>Histórico de envios</span>}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>

                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/admin/retry-log")}>
                    <Link to="/admin/retry-log" className="flex items-center gap-2">
                      <Activity className="h-4 w-4 shrink-0" />
                      {!collapsed && <span>Trilha de retentativas</span>}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>

                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/admin/ops-status")}>
                    <Link to="/admin/ops-status" className="flex items-center gap-2">
                      <Activity className="h-4 w-4 shrink-0" />
                      {!collapsed && <span>Status da operação</span>}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>

                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/admin/jobs-health")}>
                    <Link to="/admin/jobs-health" className="flex items-center gap-2">
                      <Activity className="h-4 w-4 shrink-0" />
                      {!collapsed && <span>Saúde dos jobs</span>}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>



                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/admin/sla-config")}>
                    <Link to="/admin/sla-config" className="flex items-center gap-2">
                      <Activity className="h-4 w-4 shrink-0" />
                      {!collapsed && <span>Configurações de SLA</span>}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>

                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/admin/sla-alerts")}>
                    <Link to="/admin/sla-alerts" className="flex items-center gap-2">
                      <Activity className="h-4 w-4 shrink-0" />
                      {!collapsed && <span>Alertas de SLA</span>}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>

                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/admin/sla-history")}>
                    <Link to="/admin/sla-history" className="flex items-center gap-2">
                      <Activity className="h-4 w-4 shrink-0" />
                      {!collapsed && <span>Histórico de correções</span>}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>

                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/admin/sla-simulator")}>
                    <Link to="/admin/sla-simulator" className="flex items-center gap-2">
                      <Activity className="h-4 w-4 shrink-0" />
                      {!collapsed && <span>Simulador de SLA</span>}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>



                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/admin/recon-fix-audit")}>
                    <Link to="/admin/recon-fix-audit" className="flex items-center gap-2">
                      <Activity className="h-4 w-4 shrink-0" />
                      {!collapsed && <span>Auditoria “Corrigir agora”</span>}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>



                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/admin/campaign-incremental")}>
                    <Link to="/admin/campaign-incremental" className="flex items-center gap-2">
                      <Activity className="h-4 w-4 shrink-0" />
                      {!collapsed && <span>Recálculo incremental</span>}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>

                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/admin/campaign-exports")}>
                    <Link to="/admin/campaign-exports" className="flex items-center gap-2">
                      <Activity className="h-4 w-4 shrink-0" />
                      {!collapsed && <span>Exportações de campanha</span>}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>

                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/admin/campaign-reconciliation")}>
                    <Link to="/admin/campaign-reconciliation" className="flex items-center gap-2">
                      <Activity className="h-4 w-4 shrink-0" />
                      {!collapsed && <span>Reconciliação</span>}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>


                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/admin/fraud-shield")}>
                    <Link to="/admin/fraud-shield" className="flex items-center gap-2">
                      <Sliders className="h-4 w-4 shrink-0" />
                      {!collapsed && <span>Fraud Shield</span>}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/admin/visitor-scores")}>
                    <Link to="/admin/visitor-scores" className="flex items-center gap-2">
                      <Activity className="h-4 w-4 shrink-0" />
                      {!collapsed && <span>Visitor Score</span>}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>



                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={isActive("/admin/pwa-settings")}>
                    <Link to="/admin/pwa-settings" className="flex items-center gap-2">
                      <Sliders className="h-4 w-4 shrink-0" />
                      {!collapsed && <span>PWA</span>}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        )}

        {user?.role === "admin" && renderGroup("Admin · Segurança & Ops", adminExtraItems)}
      </SidebarContent>

      <SidebarFooter>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              onClick={async () => {
                await signOut();
                navigate({ to: "/auth", replace: true });
              }}
            >
              <LogOut className="h-4 w-4" />
              {!collapsed && <span>Sair</span>}
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
    </Sidebar>
  );
}
