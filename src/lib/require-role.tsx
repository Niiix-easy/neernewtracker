/**
 * Guards client-side de permissão.
 *
 * `useRequireRole("admin")` — redireciona quem não tem o papel exigido
 * e mostra toast. `<RoleGate role="admin">…</RoleGate>` — esconde blocos.
 *
 * OBS: guards no cliente são apenas UX. A segurança real virá das RLS
 * policies + `has_role(auth.uid(), 'admin')` quando o Cloud for ativado.
 */
import { useEffect, type ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { useAuth, type MockUser } from "@/lib/mock-auth";

type Role = MockUser["role"];

export function useRequireRole(role: Role, redirectTo: string = "/resumo") {
  const { user, loading } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    if (loading) return;
    if (!user) {
      navigate({ to: "/auth", replace: true });
      return;
    }
    if (user.role !== role) {
      toast.error("Acesso restrito — permissão insuficiente.");
      navigate({ to: redirectTo, replace: true });
    }
  }, [user, loading, role, redirectTo, navigate]);

  return { allowed: !!user && user.role === role, loading };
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
