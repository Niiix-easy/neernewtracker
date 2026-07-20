/**
 * Painel de cooldowns ativos com atualização em tempo real via
 * Supabase Realtime (`webhook_notifications_sent` INSERT) e polling
 * leve como fallback (60s). Tick local a cada 1s atualiza o contador
 * de "tempo restante" sem re-consulta.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { RefreshCw, Radio, Timer } from "lucide-react";
import { getActiveCooldownsFn } from "@/lib/webhook-alerts.functions";
import { supabase } from "@/integrations/supabase/client";

type Cooldown = Awaited<ReturnType<typeof getActiveCooldownsFn>>[number];

function fmtRemaining(ms: number): string {
  if (ms <= 0) return "expirado";
  const s = Math.floor(ms / 1000);
  const m = Math.floor(s / 60);
  const r = s % 60;
  return m > 0 ? `${m}m ${String(r).padStart(2, "0")}s` : `${r}s`;
}

export function CooldownLivePanel({ pollMs = 60_000 }: { pollMs?: number }) {
  const [items, setItems] = useState<Cooldown[]>([]);
  const [loading, setLoading] = useState(false);
  const [lastLoad, setLastLoad] = useState<Date | null>(null);
  const [realtime, setRealtime] = useState<"connecting" | "live" | "polling">("connecting");
  const [, setTick] = useState(0);
  const timerRef = useRef<number | null>(null);
  const debounceRef = useRef<number | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await getActiveCooldownsFn();
      setItems(data);
      setLastLoad(new Date());
    } catch {
      // silencioso — painel é secundário
    } finally { setLoading(false); }
  }, []);

  const scheduleReload = useCallback(() => {
    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(() => void load(), 400);
  }, [load]);

  useEffect(() => {
    void load();
    const poll = window.setInterval(() => void load(), pollMs);
    const tick = window.setInterval(() => setTick((n) => n + 1), 1000);
    timerRef.current = poll;

    // Realtime: reage a novos INSERTs em webhook_notifications_sent
    // e mantém polling como fallback caso a conexão caia.
    const channel = supabase.channel("cooldown-live")
      .on("postgres_changes",
        { event: "INSERT", schema: "public", table: "webhook_notifications_sent" },
        () => scheduleReload(),
      )
      .subscribe((status) => {
        if (status === "SUBSCRIBED") setRealtime("live");
        else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") setRealtime("polling");
      });

    return () => {
      window.clearInterval(poll);
      window.clearInterval(tick);
      if (debounceRef.current) window.clearTimeout(debounceRef.current);
      void supabase.removeChannel(channel);
    };
  }, [load, pollMs, scheduleReload]);

  const now = Date.now();
  const active = items.map((c) => ({ ...c, remaining: new Date(c.expiresAt).getTime() - now }))
    .filter((c) => c.remaining > 0)
    .sort((a, b) => a.remaining - b.remaining);

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0">
        <CardTitle className="flex items-center gap-2">
          <Timer className="h-4 w-4" /> Cooldowns ativos
          <Badge variant="outline">{active.length}</Badge>
          {realtime === "live" ? (
            <Badge className="bg-emerald-600 gap-1"><Radio className="h-3 w-3 animate-pulse" />realtime</Badge>
          ) : realtime === "polling" ? (
            <Badge variant="outline">polling ({Math.round(pollMs / 1000)}s)</Badge>
          ) : (
            <Badge variant="outline">conectando…</Badge>
          )}
        </CardTitle>
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          {lastLoad && <span>atualizado {lastLoad.toLocaleTimeString("pt-BR")}</span>}
          <Button variant="ghost" size="sm" onClick={() => void load()} disabled={loading}>
            <RefreshCw className={`h-3 w-3 ${loading ? "animate-spin" : ""}`} />
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Tipo</TableHead>
              <TableHead>Canal</TableHead>
              <TableHead>Provider</TableHead>
              <TableHead>IP</TableHead>
              <TableHead>Último envio</TableHead>
              <TableHead className="text-right">Tempo restante</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {active.length === 0 ? (
              <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground text-sm">
                Nenhum cooldown ativo. Alertas novos serão enviados imediatamente.
              </TableCell></TableRow>
            ) : active.map((c) => (
              <TableRow key={`${c.ruleId}-${c.channel}`}>
                <TableCell className="font-mono text-xs">{c.kind}</TableCell>
                <TableCell><Badge variant="outline">{c.channel}</Badge></TableCell>
                <TableCell>{c.provider ?? <span className="text-muted-foreground">todos</span>}</TableCell>
                <TableCell className="font-mono text-xs">{c.ip ?? "—"}</TableCell>
                <TableCell className="text-xs">{new Date(c.lastSentAt).toLocaleTimeString("pt-BR")}</TableCell>
                <TableCell className="text-right font-mono">
                  <Badge variant={c.remaining < 60_000 ? "outline" : "default"}>
                    {fmtRemaining(c.remaining)}
                  </Badge>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
