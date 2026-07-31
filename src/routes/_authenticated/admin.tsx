/**
 * Layout das rotas /admin/*.
 *
 * IMPORTANTE: este arquivo é rota PAI de todas as `admin.*.tsx`. Ele precisa
 * renderizar `<Outlet />` — sem isso, qualquer navegação para /admin/x
 * mostrava apenas o painel administrativo (bug relatado). O conteúdo do
 * painel foi movido para `admin.index.tsx`.
 */
import { createFileRoute, Outlet } from "@tanstack/react-router";
import { Loader2 } from "lucide-react";
import { useRequireRole, AccessDeniedCard } from "@/lib/require-role";

export const Route = createFileRoute("/_authenticated/admin")({
  head: () => ({
    meta: [{ title: "Admin — NerTracker" }, { name: "robots", content: "noindex" }],
  }),
  component: AdminLayout,
});

function AdminLayout() {
  const { allowed, loading } = useRequireRole("admin", { mode: "deny" });

  if (loading) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (!allowed) return <AccessDeniedCard />;

  return <Outlet />;
}
