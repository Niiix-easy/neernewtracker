/**
 * /admin/deep-links — auditoria dedicada de visualizações via deep link
 * (correlationId). Suporta busca global, filtros de período/provider,
 * ordenação, paginação, e export CSV/JSON.
 */
import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { PageHeader } from "@/components/page-parts";
import { useRequireRole } from "@/lib/require-role";
import { listAttemptViewsPaged } from "@/lib/webhook-admin.functions";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Loader2, Eye, Download, Search, BarChart3 } from "lucide-react";
import { downloadCsv, toCsv, type CsvColumn } from "@/lib/csv";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

type ViewRow = {
  id: string;
  correlationId: string;
  provider: string;
  at: string;
  actorSubject?: string;
  actorEmail?: string;
  userAgent?: string;
  source: "deep_link" | "modal" | "admin_alert";
};
type ViewsResp = { items: ViewRow[]; total: number; page: number; pageSize: number; totalPages: number };

const VIEW_COLUMNS: CsvColumn<ViewRow>[] = [
  { key: "at", header: "Quando", value: (v) => v.at },
  { key: "correlationId", header: "Correlation_ID", value: (v) => v.correlationId },
  { key: "provider", header: "Provider", value: (v) => v.provider },
  { key: "source", header: "Fonte", value: (v) => v.source },
  { key: "actorEmail", header: "Ator_email", value: (v) => v.actorEmail ?? "" },
  { key: "actorSubject", header: "Ator_subject", value: (v) => v.actorSubject ?? "" },
  { key: "userAgent", header: "User_agent", value: (v) => v.userAgent ?? "" },
  { key: "id", header: "View_id", value: (v) => v.id },
];

function sanitizeJsonValue(v: string | number | null | undefined): string | number | null {
  if (v === null || v === undefined) return null;
  if (typeof v !== "string") return v;
  if (v.length > 0 && /^[=+\-@\t\r]/.test(v)) return `'${v}`;
  return v;
}

export const Route = createFileRoute("/_authenticated/admin/deep-links")({
  head: () => ({
    meta: [
      { title: "Deep links — Admin — NeerTracker" },
      { name: "description", content: "Auditoria de acessos por correlationId." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: DeepLinksPage,
});

function DeepLinksPage() {
  const { allowed, loading: checking } = useRequireRole("admin");
  const [data, setData] = useState<ViewsResp | null>(null);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState<null | "csv" | "json">(null);
  const [provider, setProvider] = useState("all");
  const [source, setSource] = useState<"all" | "deep_link" | "modal" | "admin_alert">("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [q, setQ] = useState("");
  const [sortBy, setSortBy] = useState<"at" | "provider" | "correlationId">("at");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [page, setPage] = useState(1);
  const pageSize = 20;

  const filters = () => ({
    provider: provider !== "all" ? provider : undefined,
    source: source !== "all" ? source : undefined,
    from: from ? new Date(`${from}T00:00:00`).toISOString() : undefined,
    to: to ? new Date(`${to}T23:59:59.999`).toISOString() : undefined,
    q: q.trim() || undefined,
    sortBy,
    sortDir,
  });


  async function load() {
    if (!allowed) return;
    setLoading(true);
    try {
      const r = await listAttemptViewsPaged({ data: { ...filters(), page, pageSize } });
      setData(r);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao carregar");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allowed, provider, source, from, to, q, sortBy, sortDir, page]);

  async function exportAll(format: "csv" | "json") {
    setExporting(format);
    try {
      const all: ViewRow[] = [];
      const size = 200;
      for (let p = 1; p < 100; p++) {
        const r = await listAttemptViewsPaged({ data: { ...filters(), page: p, pageSize: size } });
        all.push(...r.items);
        if (p >= r.totalPages) break;
      }
      const stamp = new Date().toISOString().slice(0, 10);
      const name = `deep_links_${stamp}.${format}`;
      if (format === "csv") {
        downloadCsv(name, toCsv(all, VIEW_COLUMNS));
      } else {
        const out = all.map((r) => {
          const o: Record<string, string | number | null> = {};
          for (const c of VIEW_COLUMNS) o[c.header] = sanitizeJsonValue(c.value(r));
          return o;
        });
        const blob = new Blob([JSON.stringify(out, null, 2)], {
          type: "application/json;charset=utf-8",
        });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      toast.success(`Exportado ${all.length} registro(s).`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao exportar");
    } finally {
      setExporting(null);
    }
  }

  if (checking) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }
  if (!allowed) return null;

  const totalPages = data?.totalPages ?? 1;

  return (
    <div>
      <PageHeader
        title="Deep links"
        description="Auditoria de acessos por correlationId."
      />
      <SummaryPanel filters={filters()} />
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Eye className="h-4 w-4" /> Auditoria de deep links
            </CardTitle>
            <p className="mt-1 text-xs text-muted-foreground">
              Cada abertura de correlationId (deep link, modal ou alerta admin).
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Badge variant="secondary">{data?.total ?? 0} total</Badge>
            <Button
              size="sm"
              variant="outline"
              onClick={() => exportAll("csv")}
              disabled={exporting !== null || (data?.total ?? 0) === 0}
            >
              {exporting === "csv" ? <Loader2 className="mr-2 h-3 w-3 animate-spin" /> : <Download className="mr-2 h-3 w-3" />}
              CSV
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => exportAll("json")}
              disabled={exporting !== null || (data?.total ?? 0) === 0}
            >
              {exporting === "json" ? <Loader2 className="mr-2 h-3 w-3 animate-spin" /> : <Download className="mr-2 h-3 w-3" />}
              JSON
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          <div className="mb-4 grid gap-3 md:grid-cols-6">
            <div className="md:col-span-2">
              <Label className="text-xs">Busca global</Label>
              <div className="relative">
                <Search className="absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-muted-foreground" />
                <Input
                  className="pl-7"
                  placeholder="correlationId, provider…"
                  value={q}
                  onChange={(e) => { setQ(e.target.value); setPage(1); }}
                />
              </div>
            </div>
            <div>
              <Label className="text-xs">Provider</Label>
              <Select value={provider} onValueChange={(v) => { setProvider(v); setPage(1); }}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todos</SelectItem>
                  <SelectItem value="stripe">Stripe</SelectItem>
                  <SelectItem value="hotmart">Hotmart</SelectItem>
                  <SelectItem value="kiwify">Kiwify</SelectItem>
                  <SelectItem value="mercadopago">Mercado Pago</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="text-xs">De</Label>
              <Input type="date" value={from} onChange={(e) => { setFrom(e.target.value); setPage(1); }} />
            </div>
            <div>
              <Label className="text-xs">Até</Label>
              <Input type="date" value={to} onChange={(e) => { setTo(e.target.value); setPage(1); }} />
            </div>
            <div>
              <Label className="text-xs">Fonte</Label>
              <Select value={source} onValueChange={(v) => { setSource(v as typeof source); setPage(1); }}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todas</SelectItem>
                  <SelectItem value="deep_link">deep_link</SelectItem>
                  <SelectItem value="modal">modal</SelectItem>
                  <SelectItem value="admin_alert">admin_alert</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-end">
              <Button size="sm" variant="outline" onClick={() => { setProvider("all"); setSource("all"); setFrom(""); setTo(""); setQ(""); setSortBy("at"); setSortDir("desc"); setPage(1); }}>
                Limpar
              </Button>
            </div>

            <div className="md:col-span-3">
              <Label className="text-xs">Ordenar por</Label>
              <Select value={sortBy} onValueChange={(v) => setSortBy(v as typeof sortBy)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="at">Data</SelectItem>
                  <SelectItem value="provider">Provider</SelectItem>
                  <SelectItem value="correlationId">Correlation ID</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="md:col-span-3">
              <Label className="text-xs">Direção</Label>
              <Select value={sortDir} onValueChange={(v) => setSortDir(v as typeof sortDir)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="desc">Desc</SelectItem>
                  <SelectItem value="asc">Asc</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          {loading ? (
            <div className="flex items-center justify-center py-8"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
          ) : (data?.items.length ?? 0) === 0 ? (
            <div className="py-8 text-center text-sm text-muted-foreground">Nenhum registro com esses filtros.</div>
          ) : (
            <>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Quando</TableHead>
                    <TableHead>Provider</TableHead>
                    <TableHead>Correlation ID</TableHead>
                    <TableHead>Fonte</TableHead>
                    <TableHead>Ator</TableHead>
                    <TableHead>User agent</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data!.items.map((v) => (
                    <TableRow key={v.id}>
                      <TableCell className="text-xs text-muted-foreground">
                        {new Date(v.at).toLocaleString("pt-BR")}
                      </TableCell>
                      <TableCell><Badge variant="secondary">{v.provider}</Badge></TableCell>
                      <TableCell>
                        <Link
                          to="/webhooks"
                          search={{ corr: v.correlationId, source: "admin_alert" }}
                          className="font-mono text-xs text-primary hover:underline"
                        >
                          {v.correlationId}
                        </Link>
                      </TableCell>
                      <TableCell>
                        <Badge variant={v.source === "admin_alert" ? "destructive" : "outline"}>
                          {v.source}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {v.actorEmail ?? v.actorSubject ?? "—"}
                      </TableCell>
                      <TableCell
                        className="max-w-[220px] truncate text-[10px] text-muted-foreground"
                        title={v.userAgent ?? ""}
                      >
                        {v.userAgent ?? "—"}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <div className="mt-3 flex items-center justify-between text-xs text-muted-foreground">
                <div>Página {data!.page} de {totalPages}</div>
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" disabled={page === 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                    Anterior
                  </Button>
                  <Button size="sm" variant="outline" disabled={page >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))}>
                    Próxima
                  </Button>
                </div>
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

type SummaryFilters = {
  provider?: string;
  source?: "deep_link" | "modal" | "admin_alert";
  from?: string;
  to?: string;
  q?: string;
  sortBy?: "at" | "provider" | "correlationId";
  sortDir?: "asc" | "desc";
};

type SummaryBucket = { day: string; total: number } & Record<string, number | string>;

function SummaryPanel({ filters }: { filters: SummaryFilters }) {
  const [loading, setLoading] = useState(false);
  const [groupBy, setGroupBy] = useState<"provider" | "source">("provider");
  const [rows, setRows] = useState<ViewRow[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancel = false;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const acc: ViewRow[] = [];
        const size = 200;
        for (let p = 1; p < 25; p++) {
          const r = await listAttemptViewsPaged({ data: { ...filters, page: p, pageSize: size } });
          acc.push(...r.items);
          if (p >= r.totalPages) break;
        }
        if (!cancel) setRows(acc);
      } catch (e) {
        if (!cancel) setError(e instanceof Error ? e.message : "Falha ao carregar resumo");
      } finally {
        if (!cancel) setLoading(false);
      }
    })();
    return () => {
      cancel = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(filters)]);

  const { data, keys, peak } = (() => {
    const map = new Map<string, SummaryBucket>();
    const keySet = new Set<string>();
    for (const r of rows) {
      const day = r.at.slice(0, 10);
      const key = groupBy === "provider" ? r.provider : r.source;
      keySet.add(key);
      let bucket = map.get(day);
      if (!bucket) {
        bucket = { day, total: 0 };
        map.set(day, bucket);
      }
      bucket[key] = ((bucket[key] as number) ?? 0) + 1;
      bucket.total = (bucket.total as number) + 1;
    }
    const arr = Array.from(map.values()).sort((a, b) => a.day.localeCompare(b.day));
    const peakBucket = arr.reduce<SummaryBucket | null>(
      (best, cur) => (!best || (cur.total as number) > (best.total as number) ? cur : best),
      null,
    );
    return { data: arr, keys: Array.from(keySet).sort(), peak: peakBucket };
  })();

  const palette = ["#2563eb", "#16a34a", "#dc2626", "#ca8a04", "#7c3aed", "#0891b2", "#db2777"];

  return (
    <Card className="mb-4">
      <CardHeader className="flex flex-row items-center justify-between">
        <div>
          <CardTitle className="flex items-center gap-2">
            <BarChart3 className="h-4 w-4" /> Resumo por período
          </CardTitle>
          <p className="mt-1 text-xs text-muted-foreground">
            Visualizações agrupadas por dia — use para identificar picos rapidamente.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {peak && (
            <Badge variant="outline">
              Pico: {new Date(`${peak.day}T00:00:00`).toLocaleDateString("pt-BR")} ({String(peak.total)})
            </Badge>
          )}
          <Select value={groupBy} onValueChange={(v) => setGroupBy(v as "provider" | "source")}>
            <SelectTrigger className="w-[140px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="provider">Por provider</SelectItem>
              <SelectItem value="source">Por fonte</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </CardHeader>
      <CardContent>
        {loading ? (
          <div className="flex items-center justify-center py-10">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        ) : error ? (
          <div className="py-8 text-center text-sm text-destructive">{error}</div>
        ) : data.length === 0 ? (
          <div className="py-8 text-center text-sm text-muted-foreground">
            Sem dados para os filtros atuais.
          </div>
        ) : (
          <div style={{ width: "100%", height: 260 }}>
            <ResponsiveContainer>
              <BarChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" opacity={0.3} />
                <XAxis
                  dataKey="day"
                  tickFormatter={(d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })}
                  fontSize={11}
                />
                <YAxis allowDecimals={false} fontSize={11} />
                <Tooltip
                  labelFormatter={(d) => new Date(`${d}T00:00:00`).toLocaleDateString("pt-BR")}
                />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                {keys.map((k, i) => (
                  <Bar key={k} dataKey={k} stackId="s" fill={palette[i % palette.length]} />
                ))}
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
