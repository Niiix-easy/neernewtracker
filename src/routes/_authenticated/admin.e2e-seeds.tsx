import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Loader2, Database, Trash2, RefreshCw, Download, Play } from "lucide-react";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { useRequireRole, AccessDeniedCard } from "@/lib/require-role";
import {
  getE2ESeedsStatus,
  createE2ESeeds,
  clearE2ESeeds,
  resetE2ESeeds,
  exportE2ESeeds,
} from "@/lib/e2e-seeds.functions";

export const Route = createFileRoute("/_authenticated/admin/e2e-seeds")({
  head: () => ({
    meta: [
      { title: "Seeds E2E — NerTracker" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: E2ESeedsPage,
});

type Counts = {
  marketplace_connections: number;
  marketplace_orders: number;
  fiscal_documents: number;
  user_notification_preferences: number;
};

function E2ESeedsPage() {
  const { allowed, loading } = useRequireRole("admin", { mode: "deny" });
  const status = useServerFn(getE2ESeedsStatus);
  const create = useServerFn(createE2ESeeds);
  const clear = useServerFn(clearE2ESeeds);
  const reset = useServerFn(resetE2ESeeds);
  const exp = useServerFn(exportE2ESeeds);
  const [counts, setCounts] = useState<Counts | null>(null);
  const [busy, setBusy] = useState<null | string>(null);

  async function refresh() {
    try {
      const r = await status();
      setCounts(r.counts);
    } catch (e: any) {
      toast.error(`Falha ao consultar seeds: ${e?.message ?? e}`);
    }
  }

  useEffect(() => {
    if (allowed) void refresh();
  }, [allowed]);

  async function run(name: string, fn: () => Promise<any>, ok: string) {
    setBusy(name);
    try {
      const r = await fn();
      if (r?.counts) setCounts(r.counts);
      toast.success(ok);
    } catch (e: any) {
      toast.error(`Falha: ${e?.message ?? e}`);
    } finally {
      setBusy(null);
    }
  }

  async function download() {
    setBusy("export");
    try {
      const r = await exp();
      const blob = new Blob([JSON.stringify(r, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `e2e-seeds-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      toast.success("Export gerado.");
    } catch (e: any) {
      toast.error(`Falha: ${e?.message ?? e}`);
    } finally {
      setBusy(null);
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }
  if (!allowed) {
    return (
      <AccessDeniedCard description="A gestão de seeds E2E é restrita a administradores. RLS e authorization no servidor bloqueiam qualquer criação/limpeza de dados sem o papel adequado." />
    );
  }

  const rows: [keyof Counts, string][] = [
    ["marketplace_connections", "Conexões de marketplace"],
    ["marketplace_orders", "Pedidos de marketplace"],
    ["fiscal_documents", "Documentos fiscais"],
    ["user_notification_preferences", "Preferências de notificação"],
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Seeds E2E"
        description="Cria, limpa e reexporta o conjunto mínimo de dados usados pelos testes end-to-end autenticados. As linhas são marcadas com o selo e2e-seed e ficam isoladas do dado real."
      />

      <Card>
        <CardHeader>
          <CardTitle>Status atual (selo: e2e-seed)</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3 md:grid-cols-4">
          {rows.map(([k, label]) => (
            <div key={k} className="rounded-md border p-3">
              <div className="text-xs uppercase tracking-wide text-muted-foreground">{label}</div>
              <div className="mt-1 text-2xl font-semibold">
                {counts ? counts[k] : "—"}
              </div>
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Ações</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          <Button onClick={() => run("create", create, "Seeds criados/atualizados.")} disabled={!!busy}>
            {busy === "create" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Play className="mr-2 h-4 w-4" />}
            Criar/atualizar seeds
          </Button>

          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button variant="secondary" disabled={!!busy}>
                <RefreshCw className="mr-2 h-4 w-4" /> Reset (limpar + recriar)
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Resetar seeds E2E?</AlertDialogTitle>
                <AlertDialogDescription>
                  Todas as linhas com o selo <code>e2e-seed</code> serão removidas e recriadas do zero.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancelar</AlertDialogCancel>
                <AlertDialogAction
                  onClick={async () => {
                    await run("reset", async () => {
                      const a = await reset();
                      const b = await create();
                      return b ?? a;
                    }, "Seeds resetados.");
                  }}
                >
                  Confirmar reset
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>

          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button variant="destructive" disabled={!!busy}>
                <Trash2 className="mr-2 h-4 w-4" /> Limpar seeds
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Remover todas as linhas de seed?</AlertDialogTitle>
                <AlertDialogDescription>
                  A operação afeta apenas linhas marcadas com o selo <code>e2e-seed</code>. Dados reais não são tocados.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancelar</AlertDialogCancel>
                <AlertDialogAction
                  onClick={() =>
                    run("clear", () => clear({ data: { confirm: true } }), "Seeds removidos.")
                  }
                >
                  Remover
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>

          <Button variant="outline" onClick={download} disabled={!!busy}>
            {busy === "export" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Download className="mr-2 h-4 w-4" />}
            Exportar JSON
          </Button>

          <Button variant="ghost" onClick={refresh} disabled={!!busy}>
            <Database className="mr-2 h-4 w-4" /> Recontar
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Como usar</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm text-muted-foreground">
          <p>1. Faça login no preview com o usuário admin (mesma sessão dos testes).</p>
          <p>2. Clique em <strong>Criar/atualizar seeds</strong> antes de rodar as suítes de marketplaces / fiscal / notificações.</p>
          <p>3. Após os testes, use <strong>Limpar seeds</strong> ou <strong>Reset</strong> para deixar o ambiente estável para a próxima execução.</p>
          <p>4. <strong>Exportar JSON</strong> gera um snapshot para anexar como evidência no relatório de E2E.</p>
        </CardContent>
      </Card>
    </div>
  );
}
