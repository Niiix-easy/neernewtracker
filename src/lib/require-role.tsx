/**
 * Guards client-side de permissão.
 *
 * `useRequireRole("admin")` — redireciona quem não tem o papel exigido
 * e mostra toast (comportamento padrão).
 *
 * `useRequireRole("admin", { mode: "deny" })` — NÃO redireciona; retorna
 * `allowed=false` para a página exibir uma tela de "acesso negado". Útil
 * em rotas sensíveis (E2E runs / seeds / segurança) onde queremos que a
 * URL permaneça inalterada e o usuário veja explicitamente o bloqueio.
 *
 * `useRequirePermission("sla.ack")` — RBAC granular (viewer/operator/admin):
 * libera a rota para quem tem a permissão e devolve `can()` para as ações.
 *
 * `<RoleGate role="admin">…</RoleGate>` — esconde blocos.
 * `<PermissionGate permission="sla.resolve">…</PermissionGate>` — idem, por permissão.
 *
 * OBS: guards no cliente são apenas UX. A segurança real vem das RLS
 * policies + `assertPermission()` nas server functions.
 */
import { useEffect, useMemo, type ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { useAuth, type MockUser } from "@/lib/mock-auth";
import {
  adminLevelOf,
  denyMessage,
  hasPermission,
  permissionsFor,
  roleLabel,
  isFullAccessEmail,
  type Permission,
} from "@/lib/admin-rbac";

type Role = MockUser["role"];

type Options = {
  redirectTo?: string;
  mode?: "redirect" | "deny";
};

export function useRequireRole(
  role: Role,
  optionsOrRedirect: Options | string = {},
) {
  const opts: Options =
    typeof optionsOrRedirect === "string"
      ? { redirectTo: optionsOrRedirect }
      : optionsOrRedirect;
  const redirectTo = opts.redirectTo ?? "/resumo";
  const mode = opts.mode ?? "redirect";

  const { user, loading } = useAuth();
  const navigate = useNavigate();

  const fullAccess = user ? isFullAccessEmail(user.email) : false;

  // Painéis do Admin aceitam viewer/operator em modo leitura: quando a rota
  // exige "admin", qualquer nível de Admin passa pelo guard e as ações são
  // filtradas por permissão (useRequirePermission / PermissionGate).
  const allowed = useMemo(() => {
    if (!user) return false;
    if (fullAccess) return true;
    if (role === "admin") return adminLevelOf(user.role) !== null;
    return user.role === role;
  }, [user, role, fullAccess]);


  useEffect(() => {
    if (loading) return;
    if (!user) {
      navigate({ to: "/auth", replace: true });
      return;
    }
    if (!allowed && mode === "redirect") {
      toast.error("Acesso restrito", {
        description: `Sua role atual é "${roleLabel(user.role)}" — necessário "${roleLabel(role)}". Redirecionando para ${redirectTo}.`,
      });
      navigate({ to: redirectTo, replace: true });
    }
  }, [user, loading, role, redirectTo, mode, navigate, allowed]);

  return {
    allowed,
    loading,
    currentRole: user?.role ?? null,
    requiredRole: role,
    redirectTo,
  };
}

/**
 * RBAC granular: valida uma permissão específica do Admin.
 * Retorna `can(permission)` para condicionar botões de ação na página.
 */
export function useRequirePermission(
  permission: Permission,
  optionsOrRedirect: Options | string = { mode: "deny" },
) {
  const opts: Options =
    typeof optionsOrRedirect === "string"
      ? { redirectTo: optionsOrRedirect }
      : optionsOrRedirect;
  const redirectTo = opts.redirectTo ?? "/resumo";
  const mode = opts.mode ?? "deny";

  const { user, loading } = useAuth();
  const navigate = useNavigate();
  const allowed = isFullAccessEmail(user?.email) || hasPermission(user?.role, permission);

  useEffect(() => {
    if (loading) return;
    if (!user) {
      navigate({ to: "/auth", replace: true });
      return;
    }
    if (!allowed && mode === "redirect") {
      toast.error("Acesso restrito", { description: denyMessage(user.role, permission) });
      navigate({ to: redirectTo, replace: true });
    }
  }, [user, loading, allowed, mode, navigate, redirectTo, permission]);

  return {
    allowed,
    loading,
    currentRole: user?.role ?? null,
    permissions: permissionsFor(user?.role),
    can: (p: Permission) => hasPermission(user?.role, p),
    deny: (p: Permission) => denyMessage(user?.role, p),
  };
}

export function RoleGate({
  role,
  children,
  fallback = null,
}: {
  role: Role;
  children: ReactNode;
  fallback?: ReactNode;
}) {
  const { user } = useAuth();
  if (!user || (user.role !== role && !isFullAccessEmail(user.email))) return <>{fallback}</>;
  return <>{children}</>;
}

export function PermissionGate({
  permission,
  children,
  fallback = null,
}: {
  permission: Permission;
  children: ReactNode;
  fallback?: ReactNode;
}) {
  const { user } = useAuth();
  if (!isFullAccessEmail(user?.email) && !hasPermission(user?.role, permission)) return <>{fallback}</>;
  return <>{children}</>;
}

/**
 * Card padronizado de acesso negado para rotas com `mode: "deny"`.
 */
export function AccessDeniedCard({
  title = "Acesso negado",
  description = "Esta área é restrita a administradores. Se você acredita que deveria ter acesso, contate um administrador para solicitar a atribuição do papel adequado.",
}: {
  title?: string;
  description?: string;
}) {
  return (
    <div className="flex min-h-[50vh] items-center justify-center p-6">
      <div className="max-w-md rounded-lg border border-destructive/40 bg-destructive/5 p-6 text-center">
        <div className="mb-2 text-2xl font-semibold text-destructive">
          🔒 {title}
        </div>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
    </div>
  );
}
