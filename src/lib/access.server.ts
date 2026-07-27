/**
 * Guarda de escrita no servidor: bloqueia qualquer mutação/integração para
 * usuários com acesso de convite (somente leitura por 15 minutos).
 */
import { computeAccess, type AccessInfo, type SubscriptionLike } from "@/lib/access";

export async function getAccessForUser(userId: string): Promise<AccessInfo> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data } = await supabaseAdmin
    .from("user_subscriptions")
    .select("provider, status, current_period_end, metadata")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return computeAccess((data ?? null) as SubscriptionLike);
}

/** Lança quando o usuário não pode escrever. Use no início de cada mutação. */
export async function assertWriteAccess(userId: string): Promise<void> {
  const access = await getAccessForUser(userId);
  if (access.readOnly) {
    throw new Error(
      "Acesso somente leitura (convite de afiliado): esta ação e as integrações estão bloqueadas.",
    );
  }
}
