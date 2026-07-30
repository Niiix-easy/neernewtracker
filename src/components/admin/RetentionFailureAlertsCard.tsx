/**
 * MÓDULO INDEPENDENTE (UI) — Alertas automáticos de falha do cron
 * retention-cleanup no dashboard admin.
 *
 * Deriva os alertas do histórico (status error/partial), mostra correlation id
 * e erro resumido, com link direto para o detalhe da execução e ack local.
 */
import { useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { AlertTriangle, BellOff, ExternalLink, ShieldCheck } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  buildRetentionAlerts,
  readAckedKeys,
  retentionAlertHeadline,
  writeAckedKeys,
} from "@/lib/retention-alerts";
import type { RetentionRunRow } from "@/lib/retention-metrics";

export function RetentionFailureAlertsCard({ rows }: { rows: RetentionRunRow[] }) {
  const [acked, setAcked] = useState<string[]>(() => readAckedKeys());

  const alerts = useMemo(
    () => buildRetentionAlerts(rows, { ackedKeys: acked, windowHours: 72 }),
    [rows, acked],
  );

  const ack = (keys: string[]) => {
    const next = [...new Set([...acked, ...keys])];
    setAcked(next);
    writeAckedKeys(next);
  };

  if (!alerts.length) {
    return (
      <Card className="border-emerald-500/30">
        <CardContent className="flex items-center gap-2 p-4 text-sm text-muted-foreground">
          <ShieldCheck className="h-4 w-4 text-emerald-500" />
          Nenhuma falha do cron retention-cleanup nas últimas 72h.
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="border-destructive/50">
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-base">
          <span className="flex items-center gap-2 text-destructive">
            <AlertTriangle className="h-4 w-4" /> {retentionAlertHeadline(alerts)}
          </span>
          <Button variant="outline" size="sm" onClick={() => ack(alerts.map((a) => a.key))}>
            <BellOff className="mr-1 h-3.5 w-3.5" /> Reconhecer todos
          </Button>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        {alerts.map((a) => (
          <div
            key={a.key}
            className="flex flex-wrap items-start justify-between gap-2 rounded-md border p-3"
          >
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={a.severity === "error" ? "destructive" : "secondary"}>
                  {a.severity === "error" ? "Falha" : "Parcial"}
                </Badge>
                <span className="text-xs text-muted-foreground">
                  {new Date(a.at).toLocaleString("pt-BR")} · {a.source} · {a.durationMs} ms ·{" "}
                  {a.tablesFailed} tabela(s) com erro
                </span>
              </div>
              <p className="font-mono text-[11px] text-muted-foreground">{a.correlationId}</p>
              <p className="break-words text-sm">{a.summary}</p>
            </div>
            <div className="flex shrink-0 gap-2">
              <Button variant="outline" size="sm" asChild>
                <Link to="/admin/retention-runs/$runId" params={{ runId: a.runId }}>
                  <ExternalLink className="mr-1 h-3.5 w-3.5" /> Detalhes
                </Link>
              </Button>
              <Button variant="ghost" size="sm" onClick={() => ack([a.key])}>
                <BellOff className="mr-1 h-3.5 w-3.5" /> Ok
              </Button>
            </div>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
