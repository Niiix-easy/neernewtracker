import { useCallback, useRef, useState } from "react";
import { Loader2, Download, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { asyncDownload, type DownloadOptions, type DownloadProgress } from "@/lib/async-download";
import type { CsvColumn } from "@/lib/csv";

export type AsyncDownloadButtonProps<T> = {
  label: string;
  filename: string;
  format: "csv" | "xlsx";
  columns: CsvColumn<T>[];
  getRows: () => Promise<T[] | AsyncIterable<T>> | T[] | AsyncIterable<T>;
  testId?: string;
  variant?: "default" | "outline" | "ghost" | "secondary";
  size?: "default" | "sm" | "lg" | "icon";
};

export function AsyncDownloadButton<T>({
  label,
  filename,
  format,
  columns,
  getRows,
  testId,
  variant = "outline",
  size = "sm",
}: AsyncDownloadButtonProps<T>) {
  const [progress, setProgress] = useState<DownloadProgress | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const busy =
    progress?.phase === "preparing" ||
    progress?.phase === "streaming" ||
    progress?.phase === "packaging";

  const start = useCallback(async () => {
    if (busy) return;
    const ctl = new AbortController();
    abortRef.current = ctl;
    setProgress({ phase: "preparing", processed: 0, message: "Preparando…" });
    try {
      const rows = await getRows();
      const opts: DownloadOptions<T> = {
        filename,
        columns,
        rows,
        format,
        signal: ctl.signal,
        onProgress: setProgress,
      };
      await asyncDownload(opts);
    } catch {
      /* progresso já capturou erro */
    } finally {
      abortRef.current = null;
    }
  }, [busy, columns, filename, format, getRows]);

  const cancel = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  const isError = progress?.phase === "error";
  const isCanceled = progress?.phase === "canceled";

  return (
    <div className="inline-flex flex-col gap-1" data-testid={testId}>
      <div className="flex items-center gap-2">
        <Button variant={variant} size={size} onClick={start} disabled={busy} data-testid={testId && `${testId}-btn`}>
          {busy ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Download className="h-4 w-4 mr-2" />}
          {label}
        </Button>
        {busy && (
          <Button variant="ghost" size="icon" onClick={cancel} aria-label="Cancelar download" data-testid={testId && `${testId}-cancel`}>
            <X className="h-4 w-4" />
          </Button>
        )}
      </div>
      {progress && (
        <div
          role="status"
          aria-live="polite"
          className={`text-xs ${isError ? "text-red-600" : isCanceled ? "text-amber-600" : "text-muted-foreground"}`}
          data-testid={testId && `${testId}-status`}
          data-phase={progress.phase}
        >
          {progress.message}
          {(progress.phase === "streaming" || progress.phase === "packaging") && (
            <div className="mt-1 h-1 w-40 bg-muted rounded overflow-hidden">
              <div
                className="h-full bg-primary animate-pulse"
                style={{ width: progress.phase === "packaging" ? "95%" : "60%" }}
              />
            </div>
          )}
          {(isError || isCanceled) && (
            <Button variant="link" size="sm" onClick={start} className="h-auto p-0 ml-2">
              Tentar novamente
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
