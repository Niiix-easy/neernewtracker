/**
 * Auth adapter: interface `useAuth()` preservada, mas backend real (Supabase).
 *
 * O nome do arquivo permanece `mock-auth` apenas para manter a superfície
 * de import estável em todo o app. Sessão, sign-in/up, reset e roles agora
 * usam Lovable Cloud (Supabase Auth + public.user_roles).
 */
import { toast } from "sonner";
import {

  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { supabase } from "@/integrations/supabase/client";
import { highestRole, type AppRole } from "@/lib/admin-rbac";
import { listAllUsers, setUserRole } from "@/lib/user-management.functions";


export type MockUser = {
  id: string;
  name: string;
  email: string;
  role: AppRole;
  plan?: string;
  createdAt: string;
};


type AuthState = {
  user: MockUser | null;
  loading: boolean;
  signIn: (email: string, password: string) => Promise<{ error?: string }>;
  signUp: (name: string, email: string, password: string) => Promise<{ error?: string }>;
  signOut: () => Promise<void>;
  requestPasswordReset: (email: string) => Promise<{ error?: string; token?: string }>;
  resetPassword: (token: string, newPassword: string) => Promise<{ error?: string }>;
  listUsers: () => MockUser[];
  updateUserRole: (userId: string, role: MockUser["role"]) => Promise<{ error?: string }>;
  refreshUsers: () => void;
};

const AuthContext = createContext<AuthState | null>(null);

async function resolveRole(userId: string): Promise<AppRole> {
  const { data, error } = await supabase
    .from("user_roles")
    .select("role")
    .eq("user_id", userId);
  if (error || !data) return "user";
  return highestRole(data.map((r) => r.role as string));
}


function metaName(meta: Record<string, unknown> | null | undefined, email: string) {
  if (!meta) return email.split("@")[0] || "Usuário";
  const n = (meta.name ?? meta.full_name) as unknown;
  if (typeof n === "string" && n.trim()) return n;
  return email.split("@")[0] || "Usuário";
}

async function toMockUser(authUser: {
  id: string;
  email?: string | null;
  created_at?: string;
  user_metadata?: Record<string, unknown> | null;
}): Promise<MockUser> {
  const email = authUser.email ?? "";
  return {
    id: authUser.id,
    name: metaName(authUser.user_metadata ?? null, email),
    email,
    role: await resolveRole(authUser.id),
    createdAt: authUser.created_at ?? new Date().toISOString(),
  };
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<MockUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [managedUsers, setManagedUsers] = useState<MockUser[]>([]);

  useEffect(() => {
    let mounted = true;

    // Fluxo de recuperação de senha: se o link do e-mail cair em uma rota
    // diferente de /reset-password (por Site URL do Supabase apontar para
    // origin), redireciona preservando query/hash antes do onAuthStateChange
    // marcar SIGNED_IN e mandar o usuário para /resumo.
    if (typeof window !== "undefined") {
      const pathname = window.location.pathname;
      const search = new URLSearchParams(window.location.search);
      const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
      const isRecovery =
        search.get("type") === "recovery" || hash.get("type") === "recovery";
      const isRecoveryRoute =
        pathname === "/reset-password" || pathname === "/auth/reset";
      if (isRecovery && !isRecoveryRoute) {
        window.location.replace(
          `/reset-password${window.location.search}${window.location.hash}`,
        );
        return;
      }
    }

    const initSession = async () => {
      try {
        const { data, error } = await supabase.auth.getSession();
        if (!mounted) return;
        if (error) {
          console.error("[auth] Session recovery error:", error.message);
          setLoading(false);
          return;
        }
        if (data.session?.user) {
          const authUser = data.session.user;
          const email = authUser.email ?? "";
          const mockUser: MockUser = {
            id: authUser.id,
            name: metaName(authUser.user_metadata ?? null, email),
            email,
            role: "user" as const,
            plan: (authUser.user_metadata?.plan as string) || "normal",
            createdAt: authUser.created_at ?? new Date().toISOString(),
          };
          setUser(mockUser);
          
          // Agora resolve o papel real
          resolveRole(authUser.id).then((role) => {
            if (mounted) {
              setUser(prev => prev && prev.id === authUser.id ? { ...prev, role } : prev);
            }
          });
        }
      } catch (e) {
        console.error("[auth] Unexpected session recovery error:", e);
      } finally {
        if (mounted) setLoading(false);
      }
    };

    initSession();


    const { data: sub } = supabase.auth.onAuthStateChange(async (event, session) => {
      if (!mounted) return;
      
      console.log("[auth] state change:", event, session?.user?.email);
      

      if (event === "PASSWORD_RECOVERY") {
        if (
          typeof window !== "undefined" &&
          window.location.pathname !== "/reset-password" &&
          window.location.pathname !== "/auth/reset"
        ) {
          window.location.replace("/reset-password");
          return;
        }
        return;
      }

      if (event === "SIGNED_OUT" || !session?.user) {
        // Limpa caches de autenticação em caso de logout para evitar "Failed to fetch" em re-logins
        if (event === "SIGNED_OUT" && typeof window !== "undefined") {
          Object.keys(localStorage)
            .filter(k => k.startsWith('sb-'))
            .forEach(k => localStorage.removeItem(k));
        }
        setUser(null);
        setLoading(false);
        return;
      }


      if (
        typeof window !== "undefined" &&
        (window.location.pathname === "/reset-password" ||
          window.location.pathname === "/auth/reset")
      ) {
        return;
      }

      const authUser = session.user;
      const email = authUser.email ?? "";
      const newUser: MockUser = {
        id: authUser.id,
        email,
        name: metaName(authUser.user_metadata ?? null, email),
        role: "user" as const,
        plan: (authUser.user_metadata?.plan as string) || "normal",
        createdAt: authUser.created_at ?? new Date().toISOString(),
      };

      setUser(newUser);
      setLoading(false);

      resolveRole(authUser.id).then((role) => {
        if (!mounted) return;
        setUser((prev) => (prev && prev.id === authUser.id ? { ...prev, role } : prev));
      });
    });

    return () => {
      mounted = false;
      sub.subscription.unsubscribe();
    };
  }, []);


  const signIn: AuthState["signIn"] = async (email, password) => {
    try {
      // Força limpeza de qualquer estado de rede/cache pendente do Supabase se houver erro de rede anterior
      if (typeof window !== "undefined") {
        const keys = Object.keys(localStorage).filter(k => k.startsWith('sb-'));
        // Não removemos tudo sempre, apenas se o usuário pedir ou se estivermos presos num erro.
        // Aqui apenas logamos para debug se houver falha de rede.
      }
      
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) {
        if (error.message === "Failed to fetch") {
          toast.error("Erro de conexão", { 
            description: "Não foi possível alcançar o servidor de autenticação. Tente recarregar a página." 
          });
        }
        return { error: error.message };
      }
      return {};
    } catch (e: any) {
      return { error: e.message };
    }
  };


  const signUp: AuthState["signUp"] = async (name, email, password) => {
    const { error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: { name },
        emailRedirectTo:
          typeof window !== "undefined" ? window.location.origin : undefined,
      },
    });
    if (error) return { error: error.message };
    return {};
  };

  const signOut: AuthState["signOut"] = async () => {
    await supabase.auth.signOut();
    setUser(null);
  };

  const requestPasswordReset: AuthState["requestPasswordReset"] = async (email) => {
    const redirectTo =
      typeof window !== "undefined"
        ? `${window.location.origin}/reset-password`
        : undefined;
    const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo });
    if (error) return { error: error.message };
    // Nenhum token exposto ao cliente — Supabase envia o link por e-mail.
    return { token: "" };
  };

  const resetPassword: AuthState["resetPassword"] = async (_token, newPassword) => {
    // Fluxo Supabase: o link do e-mail cria uma sessão de recovery
    // (evento PASSWORD_RECOVERY na página /reset-password). Basta chamar
    // updateUser com a nova senha.
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    if (error) return { error: error.message };
    return {};
  };

  const refreshUsers = useCallback(() => {
    listAllUsers({ data: undefined } as never)
      .then((rows) => setManagedUsers(rows as MockUser[]))
      .catch(() => setManagedUsers([]));
  }, []);

  // Carrega lista quando um admin entra.
  useEffect(() => {
    if (user?.role === "admin") refreshUsers();
    else setManagedUsers([]);
  }, [user?.id, user?.role, refreshUsers]);

  const listUsers: AuthState["listUsers"] = () => managedUsers;

  const updateUserRole: AuthState["updateUserRole"] = async (userId, role) => {
    try {
      await setUserRole({ data: { userId, role } });
      refreshUsers();
      return {};
    } catch (e) {
      return { error: e instanceof Error ? e.message : "Falha ao atualizar papel." };
    }
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        signIn,
        signUp,
        signOut,
        requestPasswordReset,
        resetPassword,
        listUsers,
        updateUserRole,
        refreshUsers,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth deve ser usado dentro de <AuthProvider>");
  return ctx;
}
