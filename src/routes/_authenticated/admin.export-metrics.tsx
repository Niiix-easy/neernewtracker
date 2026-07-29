import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Activity, AlertTriangle, Download, Link2, Loader2, RefreshCw } from "lucide-react";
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
import { getExportObservability, listRecentCorrelations } from "@/lib/export-metrics.functions";
import { createSignedTrailExport } from "@/lib/trail-export-signed.functions";
import { AlertDeadLettersCard } from "@/components/admin/AlertDeadLettersCard";
import { ExportFailureAlertsCard } from "@/components/admin/ExportFailureAlertsCard";
import { ExportProgressCard } from "@/components/admin/ExportProgressCard";
import { AlertChannelMetricsCard } from "@/components/admin/AlertChannelMetricsCard";
import { ExportIntegrityCard } from "@/components/admin/ExportIntegrityCard";

export const Route = createFileRoute("/_authenticated/admin/export-metrics")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Métricas de exports e falhas — Admin" },
      {
        name: "description",
        content:
          "Falhas persistentes por tipo de erro e correlação, taxa de 429 e de exports truncados, com export em lote por URL assinada.",
      },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: Page,
});

type Metrics = Awaited<ReturnType<typeof getExportObservability>>;
type Correlation = { correlationId: string; lastAt: string; attempts: number };

const fmtBytes = (n: number) =>
  n > 1_048_576 ? `${(n / 1_048_576).toFixed(1)} MB` : `${Math.round(n / 1024)} KB`;

function Page() {
  const { allowed, loading } = useRequireRole("admin");
  const [windowHours, setWindowHours] = useState(24);
  const [granularity, setGranularity] = useState<"hour" | "day">("hour");
  const [errorType, setErrorType] = useState<string>("all");
  const [correlationId, setCorrelationId] = useState("");
  const [minCount, setMinCount] = useState(1);
  const [data, setData] = useState<Metrics | null>(null);
  const [busy, setBusy] = useState(false);

  const [correlations, setCorrelations] = useState<Correlation[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [offset, setOffset] = useState(0);
  const [limit, setLimit] = useState(5000);
  const [format, setFormat] = useState<"csv" | "json">("csv");
  const [includeArchive, setIncludeArchive] = useState(false);
  const [signing, setSigning] = useState(false);
  const [link, setLink] = useState<{ url: string; expiresAt: string; count: number } | null>(null);

  const load = useCallback(async () => {
    setBusy(true);
    try {
      const res = await getExportObservability({
        data: {
          windowHours,
          granularity,
          correlationId: correlationId.trim() || null,
          errorType: errorType === "all" ? null : errorType,
          minCount,
          format: null,
        },
      });
      setData(res);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao carregar métricas");
    } finally {
      setBusy(false);
    }
  }, [windowHours, granularity, correlationId, errorType, minCount]);

  useEffect(() => {
    if (!allowed) return;
    void load();
    void listRecentCorrelations({ data: { limit: 50 } })
      .then((r) => setCorrelations(r as Correlation[]))
      .catch(() => undefined);
  }, [allowed, load]);

  const maxBucket = useMemo(
    () => Math.max(1, ...(data?.series ?? []).map((s) => s.total)),
    [data],
  );

  async function generateLink() {
    if (selected.length === 0) {
      toast.error("Selecione ao menos um correlation_id.");
      return;
    }
    setSigning(true);
    try {
      const res = await createSignedTrailExport({
        data: {
          correlationIds: selected,
          offset,
          limit,
          format,
          includeArchive,
          from: null,
          to: null,
          sources: [],
          errorTypes: errorType === "all" ? [] : [errorType],
          search: null,
          ttlSeconds: 900,
          resume: false,
        },
      });
      const url = `${window.location.origin}${res.path}`;
      setLink({ url, expiresAt: res.expiresAt, count: res.correlationIds.length });
      toast.success(`Link assinado gerado para ${res.correlationIds.length} correlação(ões).`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao gerar link assinado");
    } finally {
      setSigning(false);
    }
  }

  if (loading || !allowed) return null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Métricas de exports e falhas"
        description="Falhas persistentes por tipo de erro e correlação, taxa de 429 e de exports truncados, e download em lote por URL assinada (streaming)."
      />

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Activity className="h-4 w-4" /> Filtros
          </CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3 md:grid-cols-6">
          <div>
            <Label>Janela (horas)</Label>
            <Input
              type="number" min={1} max={720} value={windowHours}
              onChange={(e) => setWindowHours(Number(e.target.value) || 24)}
            />
          </div>
          <div>
            <Label>Granularidade</Label>
            <Select value={granularity} onValueChange={(v) => setGranularity(v as "hour" | "day")}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="hour">Por hora</SelectItem>
                <SelectItem value="day">Por dia</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label>Tipo de erro</Label>
            <Select value={errorType} onValueChange={setErrorType}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {["all", "network", "timeout", "auth", "validation", "rate_limit", "server", "unknown", "none"].map((t) => (
                  <SelectItem key={t} value={t}>{t}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="md:col-span-2">
            <Label>Correlation ID</Label>
            <Input
              placeholder="opcional" value={correlationId}
              onChange={(e) => setCorrelationId(e.target.value)}
            />
          </div>
          <div className="flex items-end gap-2">
            <div className="flex-1">
              <Label>Mín. ocorrências</Label>
              <Input
                type="number" min={1} max={100} value={minCount}
                onChange={(e) => setMinCount(Number(e.target.value) || 1)}
              />
            </div>
            <Button onClick={() => void load()} disabled={busy} data-testid="metrics-refresh">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
            </Button>
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-4 md:grid-cols-4">
        <Stat label="Tentativas de export" value={String(data?.rates.total ?? 0)} />
        <Stat
          label="Taxa de 429"
          value={`${data?.rates.rateLimitedPct ?? 0}%`}
          hint={`${data?.rates.rateLimited ?? 0} bloqueios`}
          danger={(data?.rates.rateLimitedPct ?? 0) > 10}
        />
        <Stat
          label="Exports truncados"
          value={`${data?.rates.truncatedPct ?? 0}%`}
          hint={`${data?.rates.truncated ?? 0} de ${data?.rates.allowed ?? 0}`}
          danger={(data?.rates.truncatedPct ?? 0) > 20}
        />
        <Stat
          label="Volume exportado"
          value={fmtBytes(data?.rates.totalBytes ?? 0)}
          hint={`${data?.rates.totalRows ?? 0} linhas`}
        />
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <AlertTriangle className="h-4 w-4" /> Falhas persistentes por tipo de erro e correlação
            <Badge variant="secondary">{data?.failuresTotal ?? 0}</Badge>
          </CardTitle>
        </CardHeader>
        <CardContent>
          {(data?.failures.length ?? 0) === 0 ? (
            <p className="text-sm text-muted-foreground">Nenhuma falha no período selecionado.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-muted-foreground">
                  <tr>
                    <th className="py-1 pr-3">Tipo</th>
                    <th className="py-1 pr-3">Correlation ID</th>
                    <th className="py-1 pr-3">Ocorrências</th>
                    <th className="py-1 pr-3">Última</th>
                    <th className="py-1" />
                  </tr>
                </thead>
                <tbody>
                  {data!.failures.map((f) => (
                    <tr key={`${f.errorType}:${f.correlationId}`} className="border-t">
                      <td className="py-1 pr-3"><Badge variant="outline">{f.errorType}</Badge></td>
                      <td className="py-1 pr-3 font-mono text-xs break-all">{f.correlationId}</td>
                      <td className="py-1 pr-3">{f.count}</td>
                      <td className="py-1 pr-3 text-xs text-muted-foreground">
                        {new Date(f.lastAt).toLocaleString()}
                      </td>
                      <td className="py-1">
                        <Button
                          size="sm" variant="ghost"
                          onClick={() =>
                            setSelected((s) =>
                              s.includes(f.correlationId) ? s : [...s, f.correlationId],
                            )
                          }
                        >
                          + lote
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Tendência de exports</CardTitle>
        </CardHeader>
        <CardContent className="space-y-1">
          {(data?.series.length ?? 0) === 0 && (
            <p className="text-sm text-muted-foreground">Sem exports no período.</p>
          )}
          {data?.series.map((s) => (
            <div key={s.bucket} className="flex items-center gap-2 text-xs">
              <span className="w-32 shrink-0 font-mono text-muted-foreground">{s.bucket}</span>
              <div className="h-3 flex-1 rounded bg-muted overflow-hidden flex">
                <div className="h-full bg-primary" style={{ width: `${(s.total / maxBucket) * 100}%` }} />
              </div>
              <span className="w-40 shrink-0 text-muted-foreground">
                {s.total} · 429: {s.rateLimited} · trunc: {s.truncated}
              </span>
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Download className="h-4 w-4" /> Export em lote (URL assinada, streaming)
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 md:grid-cols-5">
            <div>
              <Label>Formato</Label>
              <Select value={format} onValueChange={(v) => setFormat(v as "csv" | "json")}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="csv">CSV</SelectItem>
                  <SelectItem value="json">JSON</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Offset (tentativas)</Label>
              <Input type="number" min={0} value={offset} onChange={(e) => setOffset(Number(e.target.value) || 0)} />
            </div>
            <div>
              <Label>Limite</Label>
              <Input type="number" min={1} max={50000} value={limit} onChange={(e) => setLimit(Number(e.target.value) || 1000)} />
            </div>
            <div className="flex items-end gap-2">
              <Checkbox
                id="inc-archive"
                checked={includeArchive}
                onCheckedChange={(c) => setIncludeArchive(c === true)}
              />
              <Label htmlFor="inc-archive" className="text-xs">Incluir arquivo</Label>
            </div>
            <div className="flex items-end">
              <Button onClick={() => void generateLink()} disabled={signing} data-testid="signed-export-btn">
                {signing ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Link2 className="h-4 w-4 mr-2" />}
                Gerar link ({selected.length})
              </Button>
            </div>
          </div>

          <div className="max-h-60 overflow-y-auto rounded border p-2 space-y-1">
            {correlations.length === 0 && (
              <p className="text-sm text-muted-foreground">Nenhuma correlação recente.</p>
            )}
            {correlations.map((c) => (
              <label key={c.correlationId} className="flex items-center gap-2 text-xs">
                <Checkbox
                  checked={selected.includes(c.correlationId)}
                  onCheckedChange={(v) =>
                    setSelected((s) =>
                      v === true ? [...new Set([...s, c.correlationId])] : s.filter((x) => x !== c.correlationId),
                    )
                  }
                />
                <span className="font-mono break-all">{c.correlationId}</span>
                <span className="text-muted-foreground">· {c.attempts} tentativas</span>
              </label>
            ))}
          </div>

          {link && (
            <div className="rounded border p-3 text-xs space-y-2" data-testid="signed-export-link">
              <p className="text-muted-foreground">
                {link.count} correlação(ões) · expira em {new Date(link.expiresAt).toLocaleTimeString()}
              </p>
              <div className="flex gap-2">
                <Input readOnly value={link.url} className="font-mono text-[11px]" />
                <Button size="sm" variant="outline" onClick={() => navigator.clipboard.writeText(link.url)}>
                  Copiar
                </Button>
                <Button size="sm" asChild>
                  <a href={link.url} download>Baixar</a>
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <ExportProgressCard selected={selected} format={format} includeArchive={includeArchive} />

      <ExportIntegrityCard />

      <AlertChannelMetricsCard windowHours={windowHours} />

      <ExportFailureAlertsCard />

      <AlertDeadLettersCard />
    </div>
  );
}

function Stat({ label, value, hint, danger }: { label: string; value: string; hint?: string; danger?: boolean }) {
  return (
    <Card>
      <CardContent className="pt-6">
        <p className="text-xs text-muted-foreground">{label}</p>
        <p className={`text-2xl font-semibold ${danger ? "text-destructive" : ""}`}>{value}</p>
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      </CardContent>
    </Card>
  );
}
