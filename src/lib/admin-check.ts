/**
 * Helper compartilhado para autorização admin nas server functions.
 * Extraído para permitir testes unitários sem depender do runtime TanStack.
 *
 * Uso:
 *   await assertAdmin(context.supabase, context.userId)
 *
 * Lança `Error("Forbidden")` quando o usuário não é admin ou quando o RPC
 * `has_role` falha — mantendo o padrão fail-closed dos endpoints privilegiados.
 */
export type SupabaseRoleClient = {
  rpc: (
    fn: "has_role",
    args: { _user_id: string; _role: "admin" | "moderator" | "user" },
  ) => Promise<{ data: boolean | null; error: { message: string } | null }>;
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
