import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import {
  requestLgpdExport,
  requestLgpdDelete,
  listLgpdRequests,
} from "@/lib/lgpd.functions";

export const Route = createFileRoute("/_authenticated/privacidade")({
  head: () => ({
    meta: [{ title: "Privacidade & LGPD — NerTracker" }],
  }),
  component: PrivacyPage,
});

function PrivacyPage() {
  const doExport = useServerFn(requestLgpdExport);
  const doDelete = useServerFn(requestLgpdDelete);
  const doList = useServerFn(listLgpdRequests);
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState<string | null>(null);

  async function refresh() {
    try {
      setRows(await doList());
    } catch (e: any) {
      toast.error(e?.message ?? "Falha ao carregar solicitações");
    }
  }
  useEffect(() => {
    void refresh();
  }, []);

  async function onExport() {
    setLoading("export");
    try {
      const r = await doExport();
      if ("url" in r && r.url) {
        window.open(r.url, "_blank", "noopener");
        toast.success("Exportação pronta. Link expira em 15 min.");
      } else {
        toast.error(("error" in r && r.error) || "Falha ao exportar");
      }
      await refresh();
    } finally {
      setLoading(null);
    }
  }

  async function onDelete() {
    if (!window.confirm("Excluir permanentemente sua conta e anonimizar dados?")) return;
    setLoading("delete");
    try {
      const r = await doDelete();
      if (r.ok) {
        toast.success("Conta excluída. Você será desconectado.");
        setTimeout(() => (window.location.href = "/"), 1500);
      } else {
        toast.error(r.error || "Falha ao excluir");
      }
    } finally {
      setLoading(null);
    }
  }

  return (
    <div>
      <PageHeader
        title="Privacidade & LGPD"
        description="Solicite a exportação ou exclusão dos seus dados. Links de download expiram em 15 minutos."
      />
      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Exportar meus dados</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm text-muted-foreground">
              Baixe um arquivo JSON com suas assinaturas, eventos e solicitações.
            </p>
            <Button disabled={loading === "export"} onClick={onExport}>
              {loading === "export" ? "Gerando..." : "Solicitar exportação"}
            </Button>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Excluir minha conta</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm text-muted-foreground">
              Sua conta será removida e assinaturas ativas serão canceladas. Dados exigidos por lei
              serão anonimizados.
            </p>
            <Button
              variant="destructive"
              disabled={loading === "delete"}
              onClick={onDelete}
            >
              {loading === "delete" ? "Processando..." : "Solicitar exclusão"}
            </Button>
          </CardContent>
        </Card>
      </div>

      <Card className="mt-6">
        <CardHeader>
          <CardTitle>Histórico de solicitações</CardTitle>
        </CardHeader>
        <CardContent>
          {rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nenhuma solicitação.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-muted-foreground">
                    <th className="py-2">Tipo</th>
                    <th>Status</th>
                    <th>Solicitado</th>
                    <th>Expira</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id} className="border-t">
                      <td className="py-2">{r.kind === "export" ? "Exportação" : "Exclusão"}</td>
                      <td>
                        <Badge variant={r.status === "failed" ? "destructive" : "secondary"}>
                          {r.status}
                        </Badge>
                      </td>
                      <td>{new Date(r.requested_at).toLocaleString()}</td>
                      <td>
                        {r.download_expires_at
                          ? new Date(r.download_expires_at).toLocaleString()
                          : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
