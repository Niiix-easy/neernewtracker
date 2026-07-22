import { useServerFn } from "@tanstack/react-start";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Download, FileJson, FileSpreadsheet, RefreshCw, Trash2, RotateCcw, Clock, Wifi, WifiOff } from "lucide-react";
import { toast } from "sonner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { supabase } from "@/integrations/supabase/client";
import {
  enqueueAdminExport,
  listAdminExports,
  downloadAdminExport,
  deleteAdminExport,
  retryAdminExport,
} from "@/lib/admin-exports.functions";

type Props = {
  kind: "timeline" | "audit";
  connectionId: string;
  currentParams: Record<string, unknown>;
  itemCount: number;
};

const DOWNLOAD_TTL_HOURS = 24;

function expiryLabel(finishedAt: string | null): { text: string; expired: boolean } {
  if (!finishedAt) return { text: "—", expired: false };
  const finished = new Date(finishedAt).getTime();
  const expiresAt = finished + DOWNLOAD_TTL_HOURS * 3600 * 1000;
  const remainingMs = expiresAt - Date.now();
  if (remainingMs <= 0) return { text: "link expirado", expired: true };
  const hours = Math.floor(remainingMs / 3_600_000);
  const minutes = Math.floor((remainingMs % 3_600_000) / 60_000);
  return { text: `expira em ${hours}h${minutes.toString().padStart(2, "0")}m`, expired: false };
}

export function AsyncExportsPanel({ kind, connectionId, currentParams, itemCount }: Props) {
  const enqueueFn = useServerFn(enqueueAdminExport);
  const listFn = useServerFn(listAdminExports);
  const dlFn = useServerFn(downloadAdminExport);
  const delFn = useServerFn(deleteAdminExport);
  const retryFn = useServerFn(retryAdminExport);
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [retrying, setRetrying] = useState<string | null>(null);
  const [realtime, setRealtime] = useState<"connecting" | "live" | "offline">("connecting");

  const queryKey = ["admin", "exports", kind, connectionId];
  const q = useQuery({
    queryKey,
    queryFn: () => listFn({ data: { connectionId, kind, limit: 20 } }),
    // Polling é fallback quando o Realtime não confirmar conexão em 4s.
    refetchInterval: realtime === "live" ? false : 4000,
  });

  // Realtime via Supabase — inscreve dentro do useEffect para não vazar canais.
  useEffect(() => {
    const channel = supabase
      .channel(`admin-exports-${kind}-${connectionId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "admin_export_jobs",
          filter: `connection_id=eq.${connectionId}`,
        },
        () => {
          // Refetch a lista quando qualquer job da conexão mudar.
          queryClient.invalidateQueries({ queryKey });
        },
      )
      .subscribe((status) => {
        if (status === "SUBSCRIBED") setRealtime("live");
        else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") setRealtime("offline");
      });

    return () => {
      supabase.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connectionId, kind]);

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
      const msg = e instanceof Error ? e.message : "Falha ao baixar";
      if (msg === "download_expired") {
        toast.error("Link expirado — clique em Re-gerar para produzir um novo export.");
      } else {
        toast.error(msg);
      }
    }
  };

  const retry = async (id: string) => {
    setRetrying(id);
    try {
      await retryFn({ data: { id } });
      toast.success("Export reenviado à fila — acompanhando em tempo real.");
      q.refetch();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao re-tentar");
    } finally {
      setRetrying(null);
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

  const rows = (q.data ?? []) as Array<any>;

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <div className="flex items-center gap-2">
          <CardTitle className="text-base">Exports assíncronos</CardTitle>
          <Badge
            variant={realtime === "live" ? "default" : realtime === "offline" ? "destructive" : "secondary"}
            className="text-[10px]"
          >
            {realtime === "live" ? (
              <>
                <Wifi className="mr-1 h-3 w-3" /> tempo real
              </>
            ) : realtime === "offline" ? (
              <>
                <WifiOff className="mr-1 h-3 w-3" /> polling
              </>
            ) : (
              "conectando…"
            )}
          </Badge>
        </div>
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
            Nenhum export gerado ainda. Use os botões acima para gerar CSV/JSON em background — o status atualiza automaticamente.
          </div>
        )}
        <ul className="divide-y">
          {rows.map((r) => {
            const exp = expiryLabel(r.finished_at);
            const isRunning = r.status === "queued" || r.status === "running";
            const failed = r.status === "failed";
            const completed = r.status === "completed";
            return (
              <li key={r.id} className="py-2 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge
                    variant={
                      completed
                        ? "default"
                        : failed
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
                  {completed && (
                    <span
                      className={
                        "flex items-center gap-1 text-xs " +
                        (exp.expired ? "text-red-600" : "text-muted-foreground")
                      }
                    >
                      <Clock className="h-3 w-3" /> {exp.text}
                    </span>
                  )}
                  <div className="ml-auto flex gap-1">
                    {completed && !exp.expired && (
                      <Button size="sm" variant="outline" onClick={() => download(r.id, r.filename)}>
                        <Download className="mr-1 h-3 w-3" /> Baixar
                      </Button>
                    )}
                    {(failed || (completed && exp.expired)) && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={retrying === r.id}
                        onClick={() => retry(r.id)}
                      >
                        <RotateCcw className={"mr-1 h-3 w-3 " + (retrying === r.id ? "animate-spin" : "")} />
                        {failed ? "Re-tentar" : "Re-gerar"}
                      </Button>
                    )}
                    {!isRunning && (
                      <Button size="sm" variant="ghost" onClick={() => remove(r.id)}>
                        <Trash2 className="h-3 w-3" />
                      </Button>
                    )}
                  </div>
                </div>
                {failed && r.error_message && (
                  <div className="mt-1 rounded-md border border-red-200 bg-red-50 p-2 text-xs text-red-700 dark:border-red-900/40 dark:bg-red-950/30 dark:text-red-300">
                    <strong>Motivo:</strong> {r.error_message}
                  </div>
                )}
                {isRunning && (
                  <div className="mt-1 h-1 w-full overflow-hidden rounded bg-muted">
                    <div className="h-full w-1/3 animate-pulse bg-primary" />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}
