/**
 * Aba "Entregas" e "Silêncio" adicionadas à página /notificacoes.
 * - Entregas: agrupamento por plataforma × regra × canal com contagem de
 *   sucesso/falha/pending, último erro e botão de reenvio manual.
 * - Silêncio: prévia dos próximos 7 dias no timezone do usuário destacando
 *   janelas suprimidas por quiet_days ou quiet_hours.
 */
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { RefreshCw, MoonStar } from "lucide-react";
import {
  listDeliveryAttemptsGrouped,
  retryFailedDeliveries,
  previewSilenceWindow,
} from "@/lib/notification-prefs.functions";

export function DeliveriesMonitorPanel() {
  const qc = useQueryClient();
  const [days, setDays] = useState(7);
  const listFn = useServerFn(listDeliveryAttemptsGrouped);
  const retryFn = useServerFn(retryFailedDeliveries);

  const q = useQuery({
    queryKey: ["notif-deliveries-grouped", days],
    queryFn: () => listFn({ data: { days } }),
  });

  const retryM = useMutation({
    mutationFn: (ids: string[]) => retryFn({ data: { ids } }),
    onSuccess: (r) => {
      toast.success(`Reenviadas: ${r.ok}/${r.retried} (${r.failed} falharam)`);
      qc.invalidateQueries({ queryKey: ["notif-deliveries-grouped"] });
    },
    onError: (e: any) => toast.error(e.message),
  });

  const groups = q.data?.groups ?? [];

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center justify-between text-base">
          <span>Entregas por regra × plataforma × canal</span>
          <div className="flex items-center gap-2">
            <Select value={String(days)} onValueChange={(v) => setDays(Number(v))}>
              <SelectTrigger className="w-32"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="1">Últimas 24h</SelectItem>
                <SelectItem value="7">Últimos 7d</SelectItem>
                <SelectItem value="30">Últimos 30d</SelectItem>
                <SelectItem value="90">Últimos 90d</SelectItem>
              </SelectContent>
            </Select>
            <Button size="sm" variant="outline" onClick={() => q.refetch()}>
              <RefreshCw className="h-4 w-4" />
            </Button>
          </div>
        </CardTitle>
      </CardHeader>
      <CardContent>
        {q.isLoading ? (
          <p className="text-sm text-muted-foreground">Carregando…</p>
        ) : groups.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nenhuma entrega no período.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Plataforma</TableHead>
                <TableHead>Regra</TableHead>
                <TableHead>Canal</TableHead>
                <TableHead className="text-center">Total</TableHead>
                <TableHead className="text-center">OK</TableHead>
                <TableHead className="text-center">Falha</TableHead>
                <TableHead className="text-center">Pending</TableHead>
                <TableHead>Último erro</TableHead>
                <TableHead className="text-right">Ações</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {groups.map((g, i) => (
                <TableRow key={i}>
                  <TableCell className="font-medium">{g.platform}</TableCell>
                  <TableCell className="text-xs font-mono text-muted-foreground">
                    {g.rule_id ? g.rule_id.slice(0, 8) : "—"}
                  </TableCell>
                  <TableCell><Badge variant="outline">{g.channel}</Badge></TableCell>
                  <TableCell className="text-center">{g.total}</TableCell>
                  <TableCell className="text-center text-emerald-600">{g.success}</TableCell>
                  <TableCell className="text-center text-destructive">{g.failed}</TableCell>
                  <TableCell className="text-center text-yellow-600">{g.pending}</TableCell>
                  <TableCell className="max-w-[240px] truncate text-xs text-muted-foreground">
                    {g.last_error ?? "—"}
                  </TableCell>
                  <TableCell className="text-right">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={g.failed + g.pending === 0 || retryM.isPending}
                      onClick={() => retryM.mutate(g.ids)}
                    >
                      Reenviar
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

export function SilencePreviewPanel() {
  const previewFn = useServerFn(previewSilenceWindow);
  const q = useQuery({ queryKey: ["silence-preview"], queryFn: () => previewFn() });
  const data = q.data;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <MoonStar className="h-4 w-4" />
          Prévia de silêncio — próximos 7 dias
          {data && <Badge variant="outline" className="ml-auto">{data.timezone}</Badge>}
        </CardTitle>
      </CardHeader>
      <CardContent>
        {q.isLoading ? (
          <p className="text-sm text-muted-foreground">Carregando…</p>
        ) : !data ? null : (
          <div className="grid gap-2 md:grid-cols-7">
            {data.days.map((d) => (
              <div
                key={d.date}
                className={`rounded border p-3 text-center text-xs ${
                  d.silenced_full
                    ? "border-destructive/40 bg-destructive/10 text-destructive"
                    : d.silence_range
                      ? "border-yellow-500/40 bg-yellow-500/10"
                      : "border-border bg-muted/30"
                }`}
              >
                <div className="font-semibold capitalize">{d.label}</div>
                <div className="mt-2 text-[11px] text-muted-foreground">
                  {d.silenced_full
                    ? "🔕 dia inteiro"
                    : d.silence_range
                      ? `🌙 ${d.silence_range}`
                      : "🔔 alertas ativos"}
                </div>
              </div>
            ))}
          </div>
        )}
        <p className="mt-3 text-xs text-muted-foreground">
          Alertas gerados nas janelas em destaque serão suprimidos. Ajuste em "Preferências".
        </p>
      </CardContent>
    </Card>
  );
}
