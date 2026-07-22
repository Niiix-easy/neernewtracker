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
 * `<RoleGate role="admin">…</RoleGate>` — esconde blocos.
 *
 * OBS: guards no cliente são apenas UX. A segurança real vem das RLS
 * policies + `has_role(auth.uid(), 'admin')` nas server functions.
 */
import { useEffect, type ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { useAuth, type MockUser } from "@/lib/mock-auth";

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

  useEffect(() => {
    if (loading) return;
    if (!user) {
      navigate({ to: "/auth", replace: true });
      return;
    }
    if (user.role !== role && mode === "redirect") {
      toast.error("Acesso restrito", {
        description: `Sua role atual é "${user.role}" — necessário "${role}". Redirecionando para ${redirectTo}.`,
      });
      navigate({ to: redirectTo, replace: true });
    }
  }, [user, loading, role, redirectTo, mode, navigate]);

  return {
    allowed: !!user && user.role === role,
    loading,
    currentRole: user?.role ?? null,
    requiredRole: role,
    redirectTo,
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
  if (!user || user.role !== role) return <>{fallback}</>;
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
