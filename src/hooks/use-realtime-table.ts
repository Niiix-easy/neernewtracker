/**
 * MÓDULO INDEPENDENTE — Atualização em tempo real de tabelas do Admin.
 *
 * Assina alterações (postgres_changes) das tabelas informadas e chama o
 * callback com um pequeno atraso (debounce), evitando rajadas de refetch.
 * Retorna o estado da conexão para exibir o indicador na UI.
 */
import { useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";

export type RealtimeStatus = "connecting" | "live" | "offline";

export function useRealtimeTable(
  tables: string[],
  onChange: () => void,
  options: { enabled?: boolean; debounceMs?: number } = {},
): { status: RealtimeStatus } {
  const { enabled = true, debounceMs = 600 } = options;
  const [status, setStatus] = useState<RealtimeStatus>("connecting");
  const cbRef = useRef(onChange);
  cbRef.current = onChange;
  const key = tables.join(",");

  useEffect(() => {
    if (!enabled || !key) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const fire = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => cbRef.current(), debounceMs);
    };

    const channel = supabase.channel(`admin-live-${key}`);
    for (const table of key.split(",")) {
      channel.on("postgres_changes", { event: "*", schema: "public", table }, fire);
    }
    channel.subscribe((s) => {
      if (s === "SUBSCRIBED") setStatus("live");
      else if (s === "CHANNEL_ERROR" || s === "TIMED_OUT" || s === "CLOSED") setStatus("offline");
      else setStatus("connecting");
    });

    return () => {
      if (timer) clearTimeout(timer);
      void supabase.removeChannel(channel);
    };
  }, [key, enabled, debounceMs]);

  return { status };
}
