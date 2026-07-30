/**
 * Helper compartilhado para autorização admin nas server functions.
 * Extraído para permitir testes unitários sem depender do runtime TanStack.
 *
 * Uso:
 *   await assertAdmin(context.supabase, context.userId)
 *   await assertPermission(context.supabase, context.userId, "sla.ack")
 *
 * Lança `Error("Forbidden")` (ou a mensagem de RBAC) quando o usuário não tem
 * o papel necessário ou quando o RPC `has_role` falha — mantendo o padrão
 * fail-closed dos endpoints privilegiados.
 */
import {
  denyMessage,
  hasPermission,
  highestRole,
  type AppRole,
  type Permission,
} from "@/lib/admin-rbac";

export type SupabaseRoleClient = {
  rpc: (
    fn: "has_role",
    args: { _user_id: string; _role: AppRole },
  ) => PromiseLike<{ data: boolean | null; error: { message: string } | null }>;
};


export async function isAdmin(
  supabase: SupabaseRoleClient,
  userId: string,
): Promise<boolean> {
  const { data, error } = await supabase.rpc("has_role", {
    _user_id: userId,
    _role: "admin",
  });
  if (error) return false;
  return data === true;
}

export async function assertAdmin(
  supabase: SupabaseRoleClient,
  userId: string,
): Promise<void> {
  const ok = await isAdmin(supabase, userId);
  if (!ok) throw new Error("Forbidden");
}

/**
 * Resolve o maior papel do usuário consultando `has_role` para cada nível.
 * Falhas no RPC resultam em "user" (fail-closed).
 */
export async function resolveAppRole(
  supabase: SupabaseRoleClient,
  userId: string,
): Promise<AppRole> {
  const found: string[] = [];
  for (const role of ["admin", "operator", "viewer"] as const) {
    const { data, error } = await supabase.rpc("has_role", { _user_id: userId, _role: role });
    if (!error && data === true) {
      found.push(role);

      break; // ordem decrescente: o primeiro encontrado já é o maior.
    }
  }
  return highestRole(found);
}

/** Autoriza uma permissão granular do Admin; lança quando negado. */
export async function assertPermission(
  supabase: SupabaseRoleClient,
  userId: string,
  permission: Permission,
): Promise<AppRole> {
  const role = await resolveAppRole(supabase, userId);
  if (!hasPermission(role, permission)) throw new Error(denyMessage(role, permission));
  return role;
}
