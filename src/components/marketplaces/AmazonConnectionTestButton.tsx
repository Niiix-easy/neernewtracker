/**
 * MÓDULO INDEPENDENTE — Botão "Testar conexão" da Amazon (SP-API).
 *
 * Executa o diagnóstico real (LWA + permissões de Orders/Inventory) antes de
 * ativar a integração e mostra o relatório detalhado em um diálogo.
 * Não depende de nenhum outro módulo de marketplace além da server function.
 */
import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Activity, CheckCircle2, Loader2, MinusCircle, XCircle, AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { testAmazonConnection } from "@/lib/amazon-connection-test.functions";
import { checkStatusLabel, type AmazonCheckStatus, type AmazonTestReport } from "@/lib/amazon-connection-test";

function StatusIcon({ status }: { status: AmazonCheckStatus }) {
  if (status === "ok") return <CheckCircle2 className="h-4 w-4 text-primary" />;
  if (status === "warn") return <AlertTriangle className="h-4 w-4 text-yellow-500" />;
  if (status === "fail") return <XCircle className="h-4 w-4 text-destructive" />;
  return <MinusCircle className="h-4 w-4 text-muted-foreground" />;
}

export function AmazonConnectionTestButton({
  connectionId,
  accountLabel,
}: {
  connectionId: string;
  accountLabel: string;
}) {
  const runTest = useServerFn(testAmazonConnection);
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<AmazonTestReport | null>(null);

  async function run() {
    setBusy(true);
    try {
      const res = await runTest({ data: { connectionId } });
      setReport(res);
      if (res.ok) toast.success(res.summary);
      else toast.error(res.summary);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao testar a conexão da Amazon.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button size="sm" variant="outline" disabled={busy} onClick={() => void run()}>
        {busy ? (
          <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
        ) : (
          <Activity className="mr-1 h-3.5 w-3.5" />
        )}
        Testar conexão
      </Button>

      <Dialog open={Boolean(report)} onOpenChange={(o) => !o && setReport(null)}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              Diagnóstico SP-API
              {report && (
                <Badge variant={report.ok ? "default" : "destructive"}>
                  {report.ok ? "Pronta para ativar" : "Requer ajustes"}
                </Badge>
              )}
            </DialogTitle>
            <DialogDescription>
              {accountLabel} · {report ? `${report.durationMs} ms` : ""}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-2">
            {report?.checks.map((c) => (
              <div key={c.id} className="flex items-start gap-3 rounded-md border p-3">
                <StatusIcon status={c.status} />
                <div className="min-w-0">
                  <div className="text-sm font-medium">
                    {c.label}{" "}
                    <span className="text-xs font-normal text-muted-foreground">
                      · {checkStatusLabel(c.status)}
                      {typeof c.durationMs === "number" ? ` · ${c.durationMs} ms` : ""}
                    </span>
                  </div>
                  <p className="break-words text-xs text-muted-foreground">{c.detail}</p>
                </div>
              </div>
            ))}
          </div>

          <DialogFooter className="gap-2 sm:justify-between">
            <span className="text-xs text-muted-foreground">{report?.summary}</span>
            <Button variant="outline" size="sm" disabled={busy} onClick={() => void run()}>
              {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Testar novamente
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
