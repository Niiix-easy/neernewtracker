import { createFileRoute, Outlet, useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { AppSidebar } from "@/components/app-sidebar";
import { NotificationsBell } from "@/components/notifications-bell";
import { ReadOnlyBanner } from "@/components/read-only-banner";
import { useAuth } from "@/lib/mock-auth";
import { PwaInstallButton } from "@/components/pwa-install-button";
import { LocaleCurrencySwitcher } from "@/components/locale-currency-switcher";
import { ThemeToggle } from "@/components/theme-toggle";
import { AiToggleButton } from "@/components/ai-toggle-button";
import { ModuleTutorial } from "@/components/module-tutorial";
import { Loader2 } from "lucide-react";

export const Route = createFileRoute("/_authenticated")({
  // ssr:false porque a sessão mock vive em localStorage (não existe no server).
  // Quando o Cloud for ativado, essa flag continua correta pra Supabase Auth.
  ssr: false,
  head: () => ({
    meta: [
      // Nenhuma rota autenticada deve ser indexada por buscadores.
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: AuthenticatedLayout,
});

function AuthenticatedLayout() {
  const { user, loading } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    if (!loading && !user) {
      console.log("[auth] No user in layout, redirecting to /auth");
      navigate({ to: "/auth", replace: true });
    }
  }, [loading, user, navigate]);

  if (loading || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <SidebarProvider>
      <div className="flex min-h-screen w-full bg-background">
        <AppSidebar />
        <div className="flex flex-1 flex-col">
          <header className="flex h-14 items-center gap-3 border-b border-border/60 bg-background/60 px-4 backdrop-blur">
            <SidebarTrigger />
            <div className="flex-1" />
            <div className="flex items-center gap-3 text-sm">
              <LocaleCurrencySwitcher />
              <PwaInstallButton />
              <ThemeToggle />
              <AiToggleButton />
              <NotificationsBell />
              <div className="text-right leading-tight">
                <div className="font-medium">{user.name}</div>
                <div className="text-xs text-muted-foreground">{user.email}</div>
              </div>
              <div className="flex h-8 w-8 items-center justify-center rounded-full bg-primary/15 text-sm font-semibold text-primary">
                {user.name.charAt(0).toUpperCase()}
              </div>
            </div>
          </header>
          <main className="flex-1 p-6">
            <ReadOnlyBanner />
            <ModuleTutorial />
            <Outlet />
          </main>
        </div>
      </div>
    </SidebarProvider>
  );
}
