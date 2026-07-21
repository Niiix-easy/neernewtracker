/**
 * /admin/fiscal-deeplinks-rejected — listagem pesquisável dos deep-links
 * fiscais rejeitados (admin_sensitive_audit, action = deep_link_rejected).
 * Mostra dados já redacted/normalizados via @/lib/fiscal-deeplink e distingue
 * entradas agregadas por rate-limit.
 */
import { createFileRoute } from "@tanstack/react-router";
import { zodValidator, fallback } from "@tanstack/zod-adapter";
import { z } from "zod";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { PageHeader } from "@/components/page-parts";
import { useRequireRole } from "@/lib/require-role";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Loader2, ShieldAlert, Search } from "lucide-react";
import { listFiscalDeepLinksRejected } from "@/lib/fiscal-deeplink-audit.functions";

const searchSchema = z.object({
  q: fallback(z.string(), "").default(""),
  from: fallback(z.string(), "").default(""),
  to: fallback(z.string(), "").default(""),
  agg: fallback(z.boolean(), false).default(false),
  page: fallback(z.number().int(), 1).default(1),
});

export const Route = createFileRoute("/_authenticated/admin/fiscal-deeplinks-rejected")({
  head: () => ({
    meta: [
      { title: "Deep-links fiscais rejeitados — Admin — NerTracker" },
      { name: "description", content: "Auditoria das tentativas de deep-link fiscal inválidas." },
      { name: "robots", content: "noindex" },
    ],
  }),
  validateSearch: zodValidator(searchSchema),
  component: FiscalDeepLinksRejectedPage,
});

type ParsedDetails = {
  aggregated?: boolean;
  received?: Record<string, string>;
  invalid?: Record<string, boolean>;
  reasons?: string[];
  count?: number;
  firstAt?: string;
  lastAt?: string;
  sampleReasons?: string[];
  sampleReceived?: Record<string, string>;
};

function parseDetails(raw: string | null): ParsedDetails {
  if (!raw) return {};
  try { return JSON.parse(raw) as ParsedDetails; } catch { return {}; }
}

function FiscalDeepLinksRejectedPage() {
  const { allowed, loading: checking } = useRequireRole("admin");
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const [qInput, setQInput] = useState(search.q);

  const setSearch = (patch: Partial<z.infer<typeof searchSchema>>) => {
    void navigate({ to: ".", search: (p: z.infer<typeof searchSchema>) => ({ ...p, ...patch }), replace: true });
  };

  const filters = useMemo(() => ({
    page: search.page,
    pageSize: 25,
    from: search.from ? new Date(`${search.from}T00:00:00`).toISOString() : undefined,
    to: search.to ? new Date(`${search.to}T23:59:59.999`).toISOString() : undefined,
    deliveryId: search.q.trim() || undefined,
    onlyAggregated: search.agg || undefined,
  }), [search]);

  const q = useQuery({
    queryKey: ["fiscal-deeplinks-rejected", filters],
    queryFn: () => listFiscalDeepLinksRejected({ data: filters }),
    enabled: allowed,
  });

  if (checking) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }
  if (!allowed) return null;

  const totalPages = q.data?.totalPages ?? 1;

  return (
    <div>
      <PageHeader
        title="Deep-links fiscais rejeitados"
        description="Tentativas de deep-link do /admin/fiscal-sefaz bloqueadas por validação — dados redacted."
      />
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-3">
          <CardTitle className="flex items-center gap-2">
            <ShieldAlert className="h-4 w-4" /> Auditoria (admin_sensitive_audit)
          </CardTitle>
          <Badge variant="secondary" data-testid="fiscal-rej-total">{q.data?.total ?? 0} total</Badge>
        </CardHeader>
        <CardContent>
          <div className="mb-4 grid gap-3 md:grid-cols-5">
            <div className="md:col-span-2">
              <Label className="text-xs">Buscar por deliveryId (contém)</Label>
              <div className="relative">
                <Search className="absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-muted-foreground" />
                <Input
                  className="pl-7"
                  placeholder="Filtro no campo received.deliveryId…"
                  value={qInput}
                  onChange={(e) => setQInput(e.target.value)}
                  onBlur={() => setSearch({ q: qInput.trim(), page: 1 })}
                  onKeyDown={(e) => { if (e.key === "Enter") setSearch({ q: qInput.trim(), page: 1 }); }}
                  data-testid="fiscal-rej-search"
                />
              </div>
            </div>
            <div>
              <Label className="text-xs">De</Label>
              <Input type="date" value={search.from} onChange={(e) => setSearch({ from: e.target.value, page: 1 })} />
            </div>
            <div>
              <Label className="text-xs">Até</Label>
              <Input type="date" value={search.to} onChange={(e) => setSearch({ to: e.target.value, page: 1 })} />
            </div>
            <div className="flex items-end gap-2">
              <div className="flex items-center gap-2">
                <Checkbox
                  id="onlyAgg"
                  checked={search.agg}
                  onCheckedChange={(v) => setSearch({ agg: Boolean(v), page: 1 })}
                />
                <Label htmlFor="onlyAgg" className="text-xs cursor-pointer">Somente agregadas</Label>
              </div>
              <Button
                size="sm" variant="outline"
                onClick={() => { setQInput(""); setSearch({ q: "", from: "", to: "", agg: false, page: 1 }); }}
              >
                Limpar
              </Button>
            </div>
          </div>

          {q.isLoading ? (
            <div className="flex items-center justify-center py-8">
              <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
            </div>
          ) : q.error ? (
            <div className="py-8 text-center text-sm text-destructive">
              {(() => { toast.error((q.error as Error).message); return (q.error as Error).message; })()}
            </div>
          ) : (q.data?.items.length ?? 0) === 0 ? (
            <div className="py-8 text-center text-sm text-muted-foreground" data-testid="fiscal-rej-empty">
              Nenhuma tentativa rejeitada com esses filtros.
            </div>
          ) : (
            <>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Quando</TableHead>
                    <TableHead>Tipo</TableHead>
                    <TableHead>Received (redacted)</TableHead>
                    <TableHead>Motivos</TableHead>
                    <TableHead>Ator</TableHead>
                    <TableHead>Rota</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {q.data!.items.map((row) => {
                    const d = parseDetails(row.details);
                    const isAgg = Boolean(d.aggregated);
                    const received = isAgg ? (d.sampleReceived ?? {}) : (d.received ?? {});
                    const reasons = isAgg ? (d.sampleReasons ?? []) : (d.reasons ?? []);
                    return (
                      <TableRow key={row.id} data-testid="fiscal-rej-row">
                        <TableCell className="text-xs text-muted-foreground whitespace-nowrap">
                          {new Date(row.created_at).toLocaleString("pt-BR")}
                        </TableCell>
                        <TableCell>
                          {isAgg
                            ? <Badge variant="destructive">agregado · {d.count ?? "?"}</Badge>
                            : <Badge variant="outline">individual</Badge>}
                        </TableCell>
                        <TableCell className="text-xs font-mono max-w-[280px] truncate" title={JSON.stringify(received)}>
                          {Object.keys(received).length === 0
                            ? "—"
                            : Object.entries(received).map(([k, v]) => `${k}=${v}`).join(" · ")}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground max-w-[260px]">
                          <ul className="list-disc pl-4">
                            {reasons.slice(0, 3).map((r, i) => <li key={i}>{r}</li>)}
                            {reasons.length > 3 && <li>+{reasons.length - 3}</li>}
                          </ul>
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {row.actor_email ?? row.actor_id ?? "—"}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground font-mono">
                          {row.route ?? "—"}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
              <div className="mt-3 flex items-center justify-between text-xs text-muted-foreground">
                <div>Página {q.data!.page} de {totalPages}</div>
                <div className="flex gap-2">
                  <Button size="sm" variant="outline"
                    disabled={search.page === 1}
                    onClick={() => setSearch({ page: Math.max(1, search.page - 1) })}>
                    Anterior
                  </Button>
                  <Button size="sm" variant="outline"
                    disabled={search.page >= totalPages}
                    onClick={() => setSearch({ page: Math.min(totalPages, search.page + 1) })}>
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
