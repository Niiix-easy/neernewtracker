import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { KeyRound, RefreshCw, ShieldAlert, CheckCircle2, ExternalLink } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  listMarketplaceConnectionsForReauth,
  MARKETPLACE_PLATFORMS,
} from "@/lib/marketplace-connections.functions";
import { validateMarketplaceCredentials } from "@/lib/marketplace-sync.functions";


export const Route = createFileRoute("/_authenticated/marketplaces/credentials")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Credenciais dos marketplaces — NerTracker" },
      { name: "description", content: "Gerencie e reautorize as credenciais de cada marketplace conectado." },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: Page,
});

// Alguns adapters trazem a expiração dentro de `credentials.expires_at`.
function expirationInfo(cred: any): { at: string | null; expired: boolean; expiringSoon: boolean } {
  const raw = cred?.expires_at ?? cred?.token_expires_at ?? null;
  if (!raw) return { at: null, expired: false, expiringSoon: false };
  const at = new Date(raw);
  if (Number.isNaN(at.getTime())) return { at: null, expired: false, expiringSoon: false };
  const now = Date.now();
  const diff = at.getTime() - now;
  return {
    at: at.toISOString(),
    expired: diff <= 0,
    expiringSoon: diff > 0 && diff < 3 * 24 * 3600 * 1000,
  };
}

function Page() {
  const listFn = useServerFn(listMarketplaceConnectionsForReauth);
  const validateFn = useServerFn(validateMarketplaceCredentials);
  const [busy, setBusy] = useState<string | null>(null);
  const { data, refetch, isFetching } = useQuery({
    queryKey: ["marketplaces", "credentials"],
    queryFn: () => listFn(),
  });

  const rows = data ?? [];

  return (
    <div className="space-y-4 p-4 md:p-6">
      <PageHeader
        title="Credenciais e reautorização"
        description="Valide, monitore validade e reconecte credenciais de cada marketplace."
      />
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle className="text-base">Conexões ({rows.length})</CardTitle>
          <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching}>
            <RefreshCw className={"mr-2 h-4 w-4 " + (isFetching ? "animate-spin" : "")} />
            Atualizar
          </Button>
        </CardHeader>
        <CardContent>
          <div className="rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Plataforma</TableHead>
                  <TableHead>Conta</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Validade</TableHead>
                  <TableHead>Último erro</TableHead>
                  <TableHead className="text-right">Ações</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((c: any) => {
                  const platform = MARKETPLACE_PLATFORMS.find((p) => p.id === c.platform);
                  const exp = expirationInfo((c as any).credentials);
                  const needsReauth = c.status === "error" || exp.expired;
                  return (
                    <TableRow key={c.id}>
                      <TableCell className="font-medium">{platform?.label ?? c.platform}</TableCell>
                      <TableCell>{c.account_label}</TableCell>
                      <TableCell>
                        {c.status === "connected" && !exp.expired ? (
                          <Badge className="bg-emerald-500/15 text-emerald-600">
                            <CheckCircle2 className="mr-1 h-3 w-3" /> conectada
                          </Badge>
                        ) : (
                          <Badge className="bg-red-500/15 text-red-600">
                            <ShieldAlert className="mr-1 h-3 w-3" /> {exp.expired ? "expirada" : c.status}
                          </Badge>
                        )}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {exp.at ? (
                          <span className={exp.expired ? "text-red-600" : exp.expiringSoon ? "text-amber-600" : ""}>
                            {new Date(exp.at).toLocaleString("pt-BR")}
                          </span>
                        ) : (
                          "sem prazo"
                        )}
                      </TableCell>
                      <TableCell className="max-w-[240px] truncate text-xs text-red-600">
                        {c.error_message ?? ""}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-2">
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busy === c.id}
                            onClick={async () => {
                              try {
                                setBusy(c.id);
                                const r = await validateFn({ data: { connectionId: c.id } });
                                if (r.ok) toast.success("Credenciais válidas.");
                                else toast.error(r.error ?? "Falha ao validar.");
                                refetch();
                              } catch (e: any) {
                                toast.error(e?.message ?? "Erro na validação.");
                              } finally {
                                setBusy(null);
                              }
                            }}
                          >
                            <KeyRound className="mr-2 h-4 w-4" /> Testar
                          </Button>
                          <Button
                            asChild
                            size="sm"
                            variant={needsReauth ? "destructive" : "outline"}
                          >
                            <Link to="/marketplaces" search={{ platform: c.platform, connectionId: c.id } as never}>
                              <ExternalLink className="mr-2 h-4 w-4" />
                              {needsReauth ? "Reconectar" : "Editar"}
                            </Link>
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
                {rows.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={6} className="text-center text-sm text-muted-foreground">
                      Nenhuma conexão configurada.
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
