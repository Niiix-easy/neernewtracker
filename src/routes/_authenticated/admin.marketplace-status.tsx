import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { RefreshCw, PlayCircle, AlertTriangle, CheckCircle2, ShieldCheck, ExternalLink, RotateCw, Radio } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useRequireRole, AccessDeniedCard } from "@/lib/require-role";
import {
  listMarketplaceIntegrationStatus,
  triggerMarketplaceSyncNow,
  retryMarketplaceIntegration,
} from "@/lib/marketplace-status.functions";


export const Route = createFileRoute("/_authenticated/admin/marketplace-status")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Status auto-sync marketplaces — Admin" },
      { name: "description", content: "Status por integração da sincronização automática de marketplaces." },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: Page,
});

function Page() {
  const role = useRequireRole("admin", { mode: "deny" });
  const listFn = useServerFn(listMarketplaceIntegrationStatus);
  const triggerFn = useServerFn(triggerMarketplaceSyncNow);
  const retryFn = useServerFn(retryMarketplaceIntegration);
  const [q, setQ] = useState("");
  const [live, setLive] = useState(true);
  const [retrying, setRetrying] = useState<string | null>(null);
  const { data, refetch, isFetching, dataUpdatedAt } = useQuery({
    queryKey: ["admin", "marketplace-status"],
    queryFn: () => listFn(),
    refetchInterval: live ? 5_000 : false,
    enabled: role.allowed,
  });


  const rows = useMemo(() => {
    const all = data?.rows ?? [];
    if (!q.trim()) return all;
    const needle = q.toLowerCase();
    return all.filter((r) =>
      [r.platform, r.account_label, r.status, r.error_message ?? ""].some((v) =>
        (v as string).toLowerCase().includes(needle),
      ),
    );
  }, [data, q]);

  if (!role.allowed) return <AccessDeniedCard />;

  return (
    <div className="space-y-4 p-4 md:p-6">
      <PageHeader
        title="Status de auto-sync por marketplace"
        description="Sincronização automática (a cada 15 minutos via cron) e execuções manuais recentes."
      />
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-2">
          <CardTitle className="text-base flex items-center gap-2">
            Integrações ({rows.length})
            {live && (
              <Badge variant="outline" className="gap-1 text-emerald-600">
                <Radio className="h-3 w-3 animate-pulse" /> Ao vivo
              </Badge>
            )}
            {dataUpdatedAt ? (
              <span className="text-xs text-muted-foreground font-normal">
                atualizado {new Date(dataUpdatedAt).toLocaleTimeString("pt-BR")}
              </span>
            ) : null}
          </CardTitle>
          <div className="flex items-center gap-2">
            <Input placeholder="Buscar..." value={q} onChange={(e) => setQ(e.target.value)} className="w-56" />
            <Button variant="outline" size="sm" onClick={() => setLive((v) => !v)}>
              <Radio className={"mr-2 h-4 w-4 " + (live ? "text-emerald-600" : "")} />
              {live ? "Pausar" : "Ao vivo"}
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link to="/admin/marketplace-credential-audit">
                <ShieldCheck className="mr-2 h-4 w-4" /> Auditoria credenciais
              </Link>
            </Button>
            <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching}>
              <RefreshCw className={"mr-2 h-4 w-4 " + (isFetching ? "animate-spin" : "")} />
              Atualizar
            </Button>
            <Button
              size="sm"
              onClick={async () => {
                await triggerFn();
                toast.success("Auto-sync registrado. Próximo ciclo do cron o processará.");
                refetch();
              }}
            >
              <PlayCircle className="mr-2 h-4 w-4" /> Rodar agora
            </Button>
          </div>
        </CardHeader>


        <CardContent>
          <div className="rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Plataforma</TableHead>
                  <TableHead>Conta</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Última sync</TableHead>
                  <TableHead>Runs 24h</TableHead>
                  <TableHead>Falhas 24h</TableHead>
                  <TableHead>Erro</TableHead>
                  <TableHead>Última run</TableHead>
                  <TableHead className="text-right">Ações</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.connectionId}>
                    <TableCell className="font-medium">{r.platform}</TableCell>
                    <TableCell>{r.account_label}</TableCell>
                    <TableCell>
                      {r.status === "connected" ? (
                        <Badge className="bg-emerald-500/15 text-emerald-600">
                          <CheckCircle2 className="mr-1 h-3 w-3" /> ok
                        </Badge>
                      ) : (
                        <Badge className="bg-red-500/15 text-red-600">
                          <AlertTriangle className="mr-1 h-3 w-3" /> {r.status}
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {r.last_sync_at ? new Date(r.last_sync_at).toLocaleString("pt-BR") : "—"}
                    </TableCell>
                    <TableCell>{r.runs_24h}</TableCell>
                    <TableCell>
                      {r.failures_24h > 0 ? (
                        <Badge variant="destructive">{r.failures_24h} ({r.failure_rate}%)</Badge>
                      ) : (
                        "0"
                      )}
                    </TableCell>
                    <TableCell className="max-w-[280px] truncate text-xs text-red-600">
                      {r.error_message ?? ""}
                    </TableCell>
                    <TableCell>
                      {r.last_run ? (
                        <Button asChild variant="ghost" size="sm">
                          <Link to="/admin/marketplace-sync-run/$runId" params={{ runId: r.last_run.id }}>
                            <ExternalLink className="mr-1 h-3 w-3" /> Ver
                          </Link>
                        </Button>
                      ) : (
                        "—"
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={retrying === r.connectionId}
                        onClick={async () => {
                          setRetrying(r.connectionId);
                          try {
                            const res = await retryFn({ data: { connectionId: r.connectionId } });
                            toast.success(`Retry agendado (run ${String(res.runId).slice(0, 8)}…). Cron processará em breve.`);
                            refetch();
                          } catch (e) {
                            toast.error(e instanceof Error ? e.message : "Falha ao agendar retry");
                          } finally {
                            setRetrying(null);
                          }
                        }}
                      >
                        <RotateCw className={"mr-2 h-3 w-3 " + (retrying === r.connectionId ? "animate-spin" : "")} />
                        Retentar
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
                {rows.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={9} className="text-center text-sm text-muted-foreground">
                      Sem integrações.
                    </TableCell>
                  </TableRow>
                )}


              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
