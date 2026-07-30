import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Eraser, Loader2, RefreshCw } from "lucide-react";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useRequireRole } from "@/lib/require-role";
import {
  listE2ePurgeAudit,
  previewE2eSeedData,
  purgeE2eSeedData,
} from "@/lib/e2e-cleanup.functions";

export const Route = createFileRoute("/_authenticated/admin/e2e-cleanup")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Limpeza de dados de teste E2E — Admin" },
      {
        name: "description",
        content:
          "Remove de forma idempotente as tentativas de notificação com origem e2e e os checkpoints de exportação e2e-*, registrando o resultado na auditoria.",
      },
      { property: "og:title", content: "Limpeza de dados de teste E2E" },
      {
        property: "og:description",
        content: "Rotina idempotente de limpeza de dados semeados por testes.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: Page,
});

function Page() {
  const { allowed, loading } = useRequireRole("admin");
  const [preview, setPreview] = useState<{ attempts: number; checkpoints: number } | null>(null);
  const [runs, setRuns] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    try {
      const [p, r] = await Promise.all([previewE2eSeedData(), listE2ePurgeAudit()]);
      setPreview(p);
      setRuns(r as any[]);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao carregar");
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    if (allowed) void load();
  }, [allowed, load]);

  async function purge() {
    setBusy(true);
    try {
      const res = await purgeE2eSeedData({ data: {} });
      toast.success(
        res.status === "noop"
          ? "Nada a remover — base já limpa."
          : `Removidos ${res.attempts_removed} attempts e ${res.checkpoints_removed} checkpoints.`,
      );
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha na limpeza");
    } finally {
      setBusy(false);
    }
  }

  if (loading || !allowed) return null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Limpeza de dados de teste E2E"
        description="Rotina idempotente: remove notification_attempt_log (source = e2e) e export_checkpoints com export_key iniciando em e2e-, registrando o resultado na auditoria."
      />

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <Eraser className="h-4 w-4" /> Pendências
            <Button size="sm" variant="ghost" className="ml-auto" onClick={() => void load()}>
              <RefreshCw className="h-4 w-4" />
            </Button>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap gap-2 text-sm">
            <Badge variant="secondary">attempts e2e: {preview?.attempts ?? 0}</Badge>
            <Badge variant="secondary">checkpoints e2e-*: {preview?.checkpoints ?? 0}</Badge>
          </div>
          <Button onClick={() => void purge()} disabled={busy}>
            {busy ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Eraser className="mr-1 h-4 w-4" />}
            Executar limpeza
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Execuções registradas na auditoria</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {runs.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nenhuma execução registrada.</p>
          ) : (
            runs.map((r) => (
              <div key={r.id} className="rounded border p-3 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={r.payload?.status === "noop" ? "outline" : "secondary"}>
                    {r.payload?.status ?? "—"}
                  </Badge>
                  <span>{r.details}</span>
                  <span className="ml-auto text-muted-foreground">
                    {new Date(r.created_at).toLocaleString()}
                  </span>
                </div>
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}
