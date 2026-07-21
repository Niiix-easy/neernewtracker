/**
 * /admin/marketplace-webhooks — inspeciona e reenvia eventos vindos dos
 * marketplaces conectados. Só admin acessa.
 */
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useRequireRole } from "@/lib/require-role";
import {
  listMarketplaceWebhookEvents,
  retryMarketplaceWebhookEvent,
} from "@/lib/marketplace-sync.functions";

export const Route = createFileRoute("/_authenticated/admin/marketplace-webhooks")({
  head: () => ({ meta: [{ title: "Webhooks de marketplaces — Admin" }] }),
  component: MarketplaceWebhooksAdmin,
});

function MarketplaceWebhooksAdmin() {
  const { allowed } = useRequireRole("admin");
  const qc = useQueryClient();
  const listFn = useServerFn(listMarketplaceWebhookEvents);
  const retryFn = useServerFn(retryMarketplaceWebhookEvent);

  const [platform, setPlatform] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [detail, setDetail] = useState<any | null>(null);

  const { data } = useQuery({
    queryKey: ["mp-wh", platform, status, page],
    queryFn: () => listFn({ data: { platform: platform || undefined, status: status || undefined, page, pageSize: 25 } }),
    enabled: allowed,
  });

  const retryMut = useMutation({
    mutationFn: (eventId: string) => retryFn({ data: { eventId } }),
    onSuccess: () => {
      toast.success("Reprocessamento disparado");
      qc.invalidateQueries({ queryKey: ["mp-wh"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (!allowed) return null;

  return (
    <div>
      <PageHeader
        title="Webhooks de marketplaces"
        description="Eventos recebidos, status de assinatura e reenvio manual."
      />

      <div className="mb-4 flex flex-wrap gap-2">
        <Input
          placeholder="Filtrar por plataforma"
          value={platform}
          onChange={(e) => {
            setPage(1);
            setPlatform(e.target.value);
          }}
          className="max-w-xs"
        />
        <Input
          placeholder="Filtrar por status"
          value={status}
          onChange={(e) => {
            setPage(1);
            setStatus(e.target.value);
          }}
          className="max-w-xs"
        />
      </div>

      <Card>
        <CardContent className="p-0">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-xs uppercase text-muted-foreground">
              <tr>
                <th className="p-3 text-left">Data</th>
                <th className="p-3 text-left">Plataforma</th>
                <th className="p-3 text-left">Topic</th>
                <th className="p-3 text-left">Status</th>
                <th className="p-3 text-left">Assinatura</th>
                <th className="p-3 text-right">Ações</th>
              </tr>
            </thead>
            <tbody>
              {(data?.rows ?? []).map((r: any) => (
                <tr key={r.id} className="border-t border-border/60">
                  <td className="p-3">{new Date(r.received_at).toLocaleString("pt-BR")}</td>
                  <td className="p-3 capitalize">{r.platform}</td>
                  <td className="p-3 font-mono text-xs">{r.topic ?? "—"}</td>
                  <td className="p-3">
                    <Badge
                      className={
                        r.status === "signature_invalid"
                          ? "bg-destructive/15 text-destructive"
                          : r.status === "reprocessed"
                          ? "bg-primary/15 text-primary"
                          : "bg-muted text-muted-foreground"
                      }
                    >
                      {r.status}
                    </Badge>
                  </td>
                  <td className="p-3">
                    {r.signature_valid === null ? "—" : r.signature_valid ? "válida" : "inválida"}
                  </td>
                  <td className="p-3 text-right">
                    <Button size="sm" variant="ghost" onClick={() => setDetail(r)}>
                      Detalhes
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="ml-2"
                      disabled={!r.connection_id || retryMut.isPending}
                      onClick={() => retryMut.mutate(r.id)}
                    >
                      Reenviar
                    </Button>
                  </td>
                </tr>
              ))}
              {(data?.rows ?? []).length === 0 && (
                <tr>
                  <td colSpan={6} className="p-8 text-center text-muted-foreground">
                    Nenhum webhook recebido ainda.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </CardContent>
      </Card>

      <div className="mt-4 flex items-center justify-between text-sm">
        <span className="text-muted-foreground">
          Página {page} · Total {data?.total ?? 0}
        </span>
        <div className="flex gap-2">
          <Button size="sm" variant="ghost" disabled={page === 1} onClick={() => setPage((p) => p - 1)}>
            Anterior
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={(data?.rows ?? []).length < 25}
            onClick={() => setPage((p) => p + 1)}
          >
            Próxima
          </Button>
        </div>
      </div>

      <Dialog open={!!detail} onOpenChange={(o) => !o && setDetail(null)}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>Detalhes do webhook</DialogTitle>
          </DialogHeader>
          {detail && (
            <div className="space-y-3 text-xs">
              <div>
                <div className="mb-1 font-semibold">Headers</div>
                <pre className="max-h-40 overflow-auto rounded bg-muted/50 p-3">
                  {JSON.stringify(detail.headers, null, 2)}
                </pre>
              </div>
              <div>
                <div className="mb-1 font-semibold">Payload</div>
                <pre className="max-h-96 overflow-auto rounded bg-muted/50 p-3">
                  {JSON.stringify(detail.payload, null, 2)}
                </pre>
              </div>
              {detail.error_message && (
                <div className="text-destructive">{detail.error_message}</div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
