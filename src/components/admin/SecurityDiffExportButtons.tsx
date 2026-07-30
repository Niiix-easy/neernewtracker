/**
 * MÓDULO INDEPENDENTE — Botões de exportação do relatório antes/depois (diff)
 * dos achados de segurança. Recebe as entradas já carregadas pela página e
 * gera CSV/JSON no browser.
 */
import { Download, FileJson } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  buildDiffCsv,
  buildDiffJson,
  diffFilename,
  downloadDiffFile,
  fixedInternalIds,
  severityChanges,
  type DiffEntryLike,
} from "@/lib/security-diff-export";

export function SecurityDiffExportButtons({
  entries,
  allowlist,
  missing,
  summary,
  correlationId,
}: {
  entries: DiffEntryLike[] | null | undefined;
  allowlist?: string[];
  missing?: string[];
  summary?: Record<string, number>;
  correlationId?: string | null;
}) {
  const list = entries ?? [];
  const fixed = fixedInternalIds(list);
  const sevChanges = severityChanges(list);
  const disabled = list.length === 0;

  const onCsv = () => {
    downloadDiffFile(diffFilename("csv"), buildDiffCsv(list), "text/csv;charset=utf-8");
    toast.success(`CSV do diff gerado (${list.length} achado(s)).`);
  };

  const onJson = () => {
    const payload = buildDiffJson({ entries: list, allowlist, missing, summary, correlationId });
    downloadDiffFile(diffFilename("json"), JSON.stringify(payload, null, 2), "application/json");
    toast.success(`JSON do diff gerado (${fixed.length} corrigido(s)).`);
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button variant="outline" size="sm" onClick={onCsv} disabled={disabled}>
        <Download className="mr-1 h-3.5 w-3.5" /> Diff CSV
      </Button>
      <Button variant="outline" size="sm" onClick={onJson} disabled={disabled}>
        <FileJson className="mr-1 h-3.5 w-3.5" /> Diff JSON
      </Button>
      <Badge variant="secondary">{fixed.length} corrigido(s)</Badge>
      <Badge variant="outline">{sevChanges.length} mudança(s) de severidade</Badge>
      {correlationId && (
        <span className="font-mono text-[11px] text-muted-foreground">{correlationId}</span>
      )}
    </div>
  );
}
