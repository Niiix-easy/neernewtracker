import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { toast } from "sonner";
import { Download, RefreshCw, Trash2 } from "lucide-react";
import { recordRetentionAlertAudit } from "@/lib/retention-alert-audit.functions";
import {

  deleteRetentionExportJob,
  downloadRetentionExportJob,
  formatBytes,
  isJobExpired,
  listRetentionExportJobs,
  purgeExpiredRetentionExportJobs,
  type RetentionExportJobRow,
} from "@/lib/retention-export-center.functions";

/**
 * MÓDULO INDEPENDENTE (UI) — Central de jobs de exportação assíncrona:
 * status, tamanho, expiração e reenvio do download para filtros grandes.
 */
export function RetentionExportCenter() {
  const [rows, setRows] = useState<RetentionExportJobRow[]>([]);
  const [busy, setBusy] = useState(false);

  const reload = async () => {
    try {
      const res = await listRetentionExportJobs({ data: { limit: 50 } });
      setRows(res.rows ?? []);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao listar jobs de exportação.");
    }
  };

  useEffect(() => {
    void reload();
  }, []);

  const download = async (id: string) => {
    setBusy(true);
    try {
      const res = await downloadRetentionExportJob({ data: { id } });
      if (!res.ok) {
        toast.error(
          res.reason === "expired"
            ? "Este download expirou. Gere a exportação novamente."
            : "Conteúdo indisponível para este job.",
        );
        return;
      }
      const blob = new Blob([res.content], { type: res.mimeType });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = res.filename;
      a.click();
      URL.revokeObjectURL(url);
      void recordRetentionAlertAudit({
        data: {
          action: "export_download",
          correlationId: rows.find((j) => j.id === id)?.correlation_id ?? null,
          targetIds: [id],
          details: `arquivo ${res.filename}`,
          payload: {},
        },
      });
      toast.success("Download reenviado.");
      await reload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha no download.");
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: string) => {
    try {
      await deleteRetentionExportJob({ data: { id } });
      await reload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao remover job.");
    }
  };

  const purge = async () => {
    setBusy(true);
    try {
      const res = await purgeExpiredRetentionExportJobs();
      toast.success(`${res.purged} job(s) expirado(s) limpos.`);
      await reload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha na limpeza.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">Central de exportações assíncronas</CardTitle>
        <CardDescription>
          Histórico dos jobs com status, tamanho, expiração e reenvio do download.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => void reload()}>
            <RefreshCw className="mr-2 h-4 w-4" /> Atualizar
          </Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => void purge()}>
            Limpar expirados
          </Button>
        </div>

        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nenhum job de exportação registrado.</p>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Correlation id</TableHead>
                  <TableHead>Formato</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Linhas</TableHead>
                  <TableHead>Tamanho</TableHead>
                  <TableHead>Expira</TableHead>
                  <TableHead>Downloads</TableHead>
                  <TableHead className="text-right">Ações</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((j) => {
                  const expired = isJobExpired(j);
                  return (
                    <TableRow key={j.id}>
                      <TableCell className="font-mono text-xs">{j.correlation_id}</TableCell>
                      <TableCell className="text-xs uppercase">
                        {j.format} · {j.scope}
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant={
                            j.status === "done" && !expired
                              ? "default"
                              : j.status === "error"
                                ? "destructive"
                                : "secondary"
                          }
                          className="text-[10px]"
                        >
                          {expired && j.status === "done" ? "expirado" : j.status}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-xs">{j.rows_count}</TableCell>
                      <TableCell className="text-xs">{formatBytes(j.size_bytes)}</TableCell>
                      <TableCell className="text-xs">
                        {new Date(j.expires_at).toLocaleString("pt-BR")}
                      </TableCell>
                      <TableCell className="text-xs">{j.download_count}</TableCell>
                      <TableCell className="space-x-1 text-right">
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={busy || expired || j.status !== "done"}
                          onClick={() => void download(j.id)}
                        >
                          <Download className="h-3 w-3" />
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => void remove(j.id)}>
                          <Trash2 className="h-3 w-3" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export default RetentionExportCenter;
