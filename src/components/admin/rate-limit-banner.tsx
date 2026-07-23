/**
 * Banner reutilizável que exibe contagem regressiva do rate-limit ativo
 * para um `format` (ex.: "csv") junto com o `correlation_id` bloqueado.
 * Fica invisível quando não há bloqueio.
 */
import { AlertTriangle, Copy } from "lucide-react";
import { useExportBlock } from "@/lib/export-rate-limit-store";
import { toast } from "sonner";

export function RateLimitBanner({ format }: { format: string }) {
  const block = useExportBlock(format);
  if (!block) return null;

  const copyId = async () => {
    try {
      await navigator.clipboard.writeText(block.correlationId);
      toast.success("correlation_id copiado.");
    } catch {
      toast.error("Não foi possível copiar.");
    }
  };

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid={`rate-limit-banner-${format}`}
      className="mb-3 flex flex-wrap items-center gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-2 text-xs text-destructive"
    >
      <AlertTriangle className="h-4 w-4 shrink-0" />
      <span>
        Export <b>{format.toUpperCase()}</b> bloqueado por rate-limit.
        {" "}Aguarde{" "}
        <b data-testid={`rate-limit-countdown-${format}`}>{block.remainingSeconds}s</b>
        {" "}para tentar novamente.
      </span>
      <span className="ml-auto flex items-center gap-1">
        <span className="text-muted-foreground">correlation_id:</span>
        <code
          data-testid={`rate-limit-corr-${format}`}
          className="font-mono text-[11px]"
        >
          {block.correlationId}
        </code>
        <button
          type="button"
          onClick={copyId}
          className="rounded p-1 hover:bg-destructive/20"
          aria-label="Copiar correlation_id"
          data-testid={`rate-limit-copy-${format}`}
        >
          <Copy className="h-3 w-3" />
        </button>
      </span>
    </div>
  );
}
