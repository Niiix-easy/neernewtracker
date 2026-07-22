import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Download, FileJson, FileSpreadsheet, RefreshCw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  enqueueAdminExport,
  listAdminExports,
  downloadAdminExport,
  deleteAdminExport,
} from "@/lib/admin-exports.functions";

type Props = {
  kind: "timeline" | "audit";
  connectionId: string;
  currentParams: Record<string, unknown>;
  itemCount: number;
};

export function AsyncExportsPanel({ kind, connectionId, currentParams, itemCount }: Props) {
  const enqueueFn = useServerFn(enqueueAdminExport);
  const listFn = useServerFn(listAdminExports);
  const dlFn = useServerFn(downloadAdminExport);
  const delFn = useServerFn(deleteAdminExport);
  const [busy, setBusy] = useState(false);

  const q = useQuery({
    queryKey: ["admin", "exports", kind, connectionId],
    queryFn: () => listFn({ data: { connectionId, kind, limit: 20 } }),
    refetchInterval: (query) => {
      const rows = (query.state.data ?? []) as Array<{ status: string }>;
      return rows.some((r) => r.status === "queued" || r.status === "running") ? 2000 : 15000;
    },
  });

  const enqueue = async (format: "csv" | "json") => {
    setBusy(true);
    try {
      await enqueueFn({ data: { kind, format, params: { ...currentParams, connectionId } } });
      toast.success(`Export ${format.toUpperCase()} enfileirado — ${itemCount} linhas.`);
      q.refetch();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao enfileirar");
    } finally {
      setBusy(false);
    }
  };

  const download = async (id: string, filename: string) => {
    try {
      const out = await dlFn({ data: { id } });
      if (!out.content) throw new Error("empty");
      const bin = atob(out.content);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const blob = new Blob([bytes], {
        type: out.format === "csv" ? "text/csv;charset=utf-8;" : "application/json",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao baixar");
    }
  };

  const remove = async (id: string) => {
    if (!confirm("Remover este export?")) return;
    try {
      await delFn({ data: { id } });
      q.refetch();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao remover");
    }
  };

  const rows = q.data ?? [];

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle className="text-base">Exports assíncronos</CardTitle>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => enqueue("csv")} disabled={busy}>
            <FileSpreadsheet className="mr-2 h-4 w-4" /> Gerar CSV
          </Button>
          <Button variant="outline" size="sm" onClick={() => enqueue("json")} disabled={busy}>
            <FileJson className="mr-2 h-4 w-4" /> Gerar JSON
          </Button>
          <Button variant="ghost" size="sm" onClick={() => q.refetch()}>
            <RefreshCw className={"h-4 w-4 " + (q.isFetching ? "animate-spin" : "")} />
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        {rows.length === 0 && (
          <div className="text-sm text-muted-foreground">
            Nenhum export gerado ainda. Use os botões acima para gerar CSV/JSON em background.
          </div>
        )}
        <ul className="divide-y">
          {rows.map((r: any) => (
            <li key={r.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
              <Badge
                variant={
                  r.status === "completed"
                    ? "default"
                    : r.status === "failed"
                      ? "destructive"
                      : "secondary"
                }
              >
                {r.status}
              </Badge>
              <span className="font-mono text-xs">{r.format.toUpperCase()}</span>
              <span className="text-xs text-muted-foreground">
                {new Date(r.created_at).toLocaleString("pt-BR")}
              </span>
              <span className="text-xs text-muted-foreground">
                {r.row_count} linhas · {(r.size_bytes / 1024).toFixed(1)} KB
              </span>
              {r.error_message && (
                <span className="text-xs text-red-600 break-all">{r.error_message}</span>
              )}
              <div className="ml-auto flex gap-1">
                {r.status === "completed" && (
                  <Button size="sm" variant="outline" onClick={() => download(r.id, r.filename)}>
                    <Download className="mr-1 h-3 w-3" /> Baixar
                  </Button>
                )}
                <Button size="sm" variant="ghost" onClick={() => remove(r.id)}>
                  <Trash2 className="h-3 w-3" />
                </Button>
              </div>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
