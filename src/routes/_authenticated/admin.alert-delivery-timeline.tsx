import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Activity, Clock, Download, Loader2, RefreshCw, ShieldAlert } from "lucide-react";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { useRequireRole } from "@/lib/require-role";
import { getAlertDeliveryTimeline } from "@/lib/alert-delivery-timeline.functions";
import {
  timelineToCsv,
  timelineToJson,
  timelineExportFilename,
  type TimelineExportFilters,
} from "@/lib/alert-timeline-export";
import { parseTimelineDeepLink } from "@/lib/alert-timeline-deeplink";


export const Route = createFileRoute("/_authenticated/admin/alert-delivery-timeline")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Linha do tempo de entrega de alertas — Admin" },
      {
        name: "description",
        content:
          "Tentativas, códigos HTTP (incluindo 429), atraso entre retentativas e reprocessos manuais ou automáticos por correlation_id e canal.",
      },
      { property: "og:title", content: "Linha do tempo de entrega de alertas" },
      {
        property: "og:description",
        content: "Diagnóstico de entrega de alertas por correlação e canal.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: Page,
});

type Data = Awaited<ReturnType<typeof getAlertDeliveryTimeline>>;

const fmtMs = (n: number | null) =>
  n === null ? "—" : n < 1000 ? `${n} ms` : `${(n / 1000).toFixed(1)} s`;

const STATUS_TONE: Record<string, string> = {
  delivered: "bg-emerald-500/15 text-emerald-600",
  resolved: "bg-emerald-500/15 text-emerald-600",
  retrying: "bg-amber-500/15 text-amber-600",
  dead_letter: "bg-destructive/15 text-destructive",
  failed: "bg-destructive/15 text-destructive",
};

const MODE_LABEL: Record<string, string> = {
  initial: "envio inicial",
  manual_replay: "reprocesso manual",
  auto_replay: "reprocesso automático",
};

function Page() {
  const { allowed, loading } = useRequireRole("admin");
  // Deep link vindo do card de alertas: correlação + motivo (e canal/janela).
  const deep = parseTimelineDeepLink(
    typeof window !== "undefined" ? window.location.search : "",
  );
  const [windowHours, setWindowHours] = useState(deep.windowHours);
  const [channel, setChannel] = useState(deep.channel ?? "all");
  const [correlationId, setCorrelationId] = useState(deep.correlationId ?? "");
  const [reason, setReason] = useState(deep.reason ?? "");

  const [onlyRateLimited, setOnlyRateLimited] = useState(false);
  const [onlyReplays, setOnlyReplays] = useState(false);
  const [data, setData] = useState<Data | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<string | null>(null);

  const load = useCallback(async () => {
    setBusy(true);
    try {
      setData(
        await getAlertDeliveryTimeline({
          data: {
            windowHours,
            channel: channel === "all" ? null : channel,
            correlationId: correlationId.trim() || null,
            reason: reason.trim() || null,
            onlyRateLimited,
            onlyReplays,
            limit: 1000,
          },
        }),
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao carregar a linha do tempo");
    } finally {
      setBusy(false);
    }
  }, [windowHours, channel, correlationId, reason, onlyRateLimited, onlyReplays]);

  const filters: TimelineExportFilters = {
    windowHours,
    channel: channel === "all" ? null : channel,
    correlationId: correlationId.trim() || null,
    reason: reason.trim() || null,
    onlyRateLimited,
    onlyReplays,
  };

  /** Exporta exatamente o recorte visível (mesmos filtros de canal e motivo). */
  function download(ext: "csv" | "json") {
    if (!data?.groups?.length) return toast.error("Nada para exportar com os filtros atuais.");
    const body =
      ext === "csv"
        ? timelineToCsv(data.groups)
        : timelineToJson(data.groups, filters, data.since);
    const blob = new Blob([body], {
      type: ext === "csv" ? "text/csv;charset=utf-8" : "application/json",
    });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = timelineExportFilename(ext, filters);
    a.click();
    URL.revokeObjectURL(a.href);
    toast.success(`Timeline exportada (${ext.toUpperCase()}) — ${data.groups.length} correlações.`);
  }

  useEffect(() => {
    if (allowed) void load();
  }, [allowed, load]);

  if (loading || !allowed) return null;

  const s = data?.summary;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Linha do tempo de entrega de alertas"
        description="Cada tentativa por correlation_id e canal: código HTTP, atraso real entre retries, dead-letter e reprocessos."
      />

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <Activity className="h-4 w-4" /> Filtros
          </CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3 md:grid-cols-5">
          <div className="space-y-1">
            <Label>Janela (horas)</Label>
            <Input
              type="number"
              min={1}
              max={720}
              value={windowHours}
              onChange={(e) => setWindowHours(Math.max(1, Number(e.target.value) || 24))}
            />
          </div>
          <div className="space-y-1">
            <Label>Canal</Label>
            <Select value={channel} onValueChange={setChannel}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos</SelectItem>
                <SelectItem value="webhook">Webhook / Slack</SelectItem>
                <SelectItem value="email">E-mail interno</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label>Motivo (erro contém)</Label>
            <Input
              placeholder="ex.: timeout, 429, connection"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <Label>Correlation ID</Label>
            <Input
              placeholder="filtrar por correlação"
              value={correlationId}
              onChange={(e) => setCorrelationId(e.target.value)}
            />
          </div>
          <div className="flex items-end gap-2">
            <Button onClick={() => void load()} disabled={busy} className="w-full">
              {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
              Atualizar
            </Button>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={onlyRateLimited} onCheckedChange={(v) => setOnlyRateLimited(!!v)} />
            Só com 429
          </label>
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={onlyReplays} onCheckedChange={(v) => setOnlyReplays(!!v)} />
            Só com reprocesso
          </label>
          <div className="flex items-end gap-2 md:col-span-2">
            <Button variant="outline" className="flex-1" onClick={() => download("csv")}>
              <Download className="mr-2 h-4 w-4" /> CSV
            </Button>
            <Button variant="outline" className="flex-1" onClick={() => download("json")}>
              <Download className="mr-2 h-4 w-4" /> JSON
            </Button>
          </div>
        </CardContent>
      </Card>

      {s && (
        <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {[
            ["Correlações", s.groups],
            ["Tentativas", s.attempts],
            ["429", s.rateLimited],
            ["Entregues", s.delivered],
            ["Resolvidos", s.resolved],
            ["Dead-letter", s.deadLettered],
          ].map(([label, value]) => (
            <Card key={label as string}>
              <CardContent className="p-4">
                <p className="text-xs text-muted-foreground">{label}</p>
                <p className="text-2xl font-semibold">{value as number}</p>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <Clock className="h-4 w-4" /> Tentativas por correlação e canal
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {(data?.groups ?? []).length === 0 && (
            <p className="text-sm text-muted-foreground">Nenhuma tentativa na janela selecionada.</p>
          )}
          {(data?.groups ?? []).map((g) => (
            <div key={g.key} className="rounded-lg border">
              <button
                type="button"
                onClick={() => setOpen(open === g.key ? null : g.key)}
                className="flex w-full flex-wrap items-center justify-between gap-2 p-3 text-left hover:bg-muted/40"
              >
                <div className="min-w-0">
                  <p className="truncate font-mono text-sm">{g.correlationId}</p>
                  <p className="text-xs text-muted-foreground">
                    {g.channel} • {g.metrics.join(", ") || "sem métrica"} • {g.totalAttempts} tentativa(s) em {fmtMs(g.totalDurationMs)}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  {g.rateLimited > 0 && (
                    <Badge variant="outline" className="gap-1 text-amber-600">
                      <ShieldAlert className="h-3 w-3" /> {g.rateLimited}× 429
                    </Badge>
                  )}
                  {g.manualReplays > 0 && <Badge variant="outline">{g.manualReplays} manual</Badge>}
                  {g.autoReplays > 0 && <Badge variant="outline">{g.autoReplays} auto</Badge>}
                  <Badge className={STATUS_TONE[g.finalStatus] ?? ""}>{g.finalStatus}</Badge>
                </div>
              </button>

              {open === g.key && (
                <div className="overflow-x-auto border-t">
                  <table className="w-full text-xs">
                    <thead className="bg-muted/40 text-muted-foreground">
                      <tr>
                        <th className="p-2 text-left">#</th>
                        <th className="p-2 text-left">Quando</th>
                        <th className="p-2 text-left">Status</th>
                        <th className="p-2 text-left">HTTP</th>
                        <th className="p-2 text-left">Latência</th>
                        <th className="p-2 text-left">Atraso real</th>
                        <th className="p-2 text-left">Backoff previsto</th>
                        <th className="p-2 text-left">Origem</th>
                        <th className="p-2 text-left">Erro</th>
                      </tr>
                    </thead>
                    <tbody>
                      {g.events.map((e) => (
                        <tr key={e.id} className="border-t">
                          <td className="p-2">{e.attempt_no}</td>
                          <td className="p-2 whitespace-nowrap">
                            {new Date(e.created_at).toLocaleString("pt-BR")}
                          </td>
                          <td className="p-2">{e.status}</td>
                          <td className={`p-2 ${e.isRateLimited ? "font-semibold text-amber-600" : ""}`}>
                            {e.http_status ?? "—"}
                          </td>
                          <td className="p-2">{fmtMs(e.latency_ms)}</td>
                          <td className="p-2">
                            {fmtMs(e.gapMs)}
                            {e.driftMs !== null && (
                              <span className="ml-1 text-muted-foreground">
                                ({e.driftMs >= 0 ? "+" : ""}{Math.round(e.driftMs)} ms)
                              </span>
                            )}
                          </td>
                          <td className="p-2">{fmtMs(e.backoff_ms)}</td>
                          <td className="p-2">{MODE_LABEL[e.mode ?? "initial"] ?? e.mode}</td>
                          <td className="max-w-[280px] truncate p-2 text-muted-foreground">{e.error ?? "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {g.resolvedAt && (
                    <p className="border-t p-2 text-xs text-emerald-600">
                      Dead-letter resolvido em {new Date(g.resolvedAt).toLocaleString("pt-BR")}.
                    </p>
                  )}
                </div>
              )}
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
