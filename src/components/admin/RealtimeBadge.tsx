/**
 * MÓDULO INDEPENDENTE — Indicador de conexão em tempo real das tabelas Admin.
 */
import { Radio, WifiOff } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { RealtimeStatus } from "@/hooks/use-realtime-table";

const LABEL: Record<RealtimeStatus, string> = {
  connecting: "Conectando…",
  live: "Tempo real",
  offline: "Sem tempo real",
};

export function RealtimeBadge({ status }: { status: RealtimeStatus }) {
  return (
    <Badge
      variant={status === "live" ? "default" : status === "offline" ? "destructive" : "secondary"}
      className="gap-1"
      aria-live="polite"
    >
      {status === "offline" ? <WifiOff className="h-3 w-3" /> : <Radio className="h-3 w-3" />}
      {LABEL[status]}
    </Badge>
  );
}
