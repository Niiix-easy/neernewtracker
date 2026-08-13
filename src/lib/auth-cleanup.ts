import { supabase } from "@/integrations/supabase/client";

/**
 * Script de emergência para limpar o estado de autenticação no navegador.
 * Deve ser chamado se o usuário ficar preso em loops de redirecionamento.
 */
export async function forceSignOut() {
  await supabase.auth.signOut();
  if (typeof window !== "undefined") {
    // Limpa qualquer vestígio de sessão no localStorage
    const keys = Object.keys(localStorage);
    for (const key of keys) {
      if (key.startsWith('sb-') || key.includes('auth-token')) {
        localStorage.removeItem(key);
      }
    }
    window.location.href = "/auth";
  }
}
