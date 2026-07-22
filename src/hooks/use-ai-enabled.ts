/**
 * Hook combinando preferência local do usuário (localStorage) e chave
 * global `ai_enabled` em `public.app_settings`.
 *
 * `enabled` reflete o AND das duas — ambas precisam estar ligadas para o
 * usuário ver a IA ativa. Admins podem desligar globalmente para todos.
 */
import { useCallback, useEffect, useState } from "react";
import { getGlobalAiEnabled, setGlobalAiEnabled, logUserAiToggle } from "@/lib/app-settings.functions";
import { toast } from "sonner";

const LOCAL_KEY = "user.ai_enabled";

function readLocal(): boolean {
  if (typeof window === "undefined") return true;
  const raw = window.localStorage.getItem(LOCAL_KEY);
  if (raw === null) return true;
  return raw === "true";
}

export function useAiEnabled() {
  const [userEnabled, setUserEnabledState] = useState<boolean>(true);
  const [globalEnabled, setGlobalEnabledState] = useState<boolean>(true);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setUserEnabledState(readLocal());
    getGlobalAiEnabled({ data: undefined } as never)
      .then((r) => setGlobalEnabledState(!!r.enabled))
      .catch(() => setGlobalEnabledState(true))
      .finally(() => setLoading(false));
  }, []);

  const setUserEnabled = useCallback((v: boolean) => {
    const previous = readLocal();
    setUserEnabledState(v);
    if (typeof window !== "undefined") {
      window.localStorage.setItem(LOCAL_KEY, String(v));
    }
    // Best-effort — não bloqueia UX se o log falhar.
    logUserAiToggle({ data: { previous, next: v } }).catch(() => {});
    toast.success(v ? "IA ativada para sua conta." : "IA desativada para sua conta.");
  }, []);

  const setGlobal = useCallback(async (v: boolean) => {
    try {
      await setGlobalAiEnabled({ data: { enabled: v } });
      setGlobalEnabledState(v);
      toast.success(v ? "IA ativada globalmente." : "IA desativada globalmente.");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao alterar IA global.");
    }
  }, []);

  return {
    enabled: userEnabled && globalEnabled,
    userEnabled,
    globalEnabled,
    loading,
    setUserEnabled,
    setGlobalEnabled: setGlobal,
  };
}
