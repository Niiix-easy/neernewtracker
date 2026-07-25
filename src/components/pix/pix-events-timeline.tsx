import { useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, Clock, FileUp, Info, XCircle, Ban } from "lucide-react";
import { listMyPixRequestEvents, listAdminPixRequestEvents } from "@/lib/pix-payments.functions";
import { AsyncDownloadButton } from "@/components/async-download-progress";
import { pixEventColumns, pixEventsFilename, type PixEventRow } from "@/lib/pix-events-export";
import {
  BackgroundExportSchedulerButton,
  BackgroundExportsPanel,
} from "@/components/background-export-scheduler";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";

const LABELS: Record<string, { label: string; hint: string; icon: React.ComponentType<{ className?: string }>; className: string }> = {
  created:         { label: "Solicitação criada",      hint: "Aguardando envio do comprovante e análise.", icon: Clock,        className: "text-slate-600" },
  proof_submitted: { label: "Comprovante enviado",     hint: "Análise pelo administrador em andamento.",   icon: FileUp,       className: "text-blue-600" },
  approved:        { label: "Aprovado ✓ Assinatura ativada", hint: "Você já pode usar o plano contratado.", icon: CheckCircle2, className: "text-emerald-600" },
  rejected:        { label: "Recusado",                hint: "Confira a nota do administrador abaixo.",     icon: XCircle,      className: "text-red-600" },
  canceled:        { label: "Cancelado",               hint: "Solicitação encerrada.",                      icon: Ban,          className: "text-amber-600" },
  note:            { label: "Nota",                    hint: "Mensagem adicional.",                          icon: Info,         className: "text-slate-500" },
};

const ALL_STATUS = ["created", "proof_submitted", "approved", "rejected", "canceled", "note"] as const;

function nextStep(latest?: string) {
  switch (latest) {
    case "created":         return "Envie o comprovante do PIX para acelerar a análise.";
    case "proof_submitted": return "Aguardando aprovação do administrador (normalmente < 24h).";
    case "approved":        return "Assinatura ativa. Nenhuma ação necessária.";
    case "rejected":        return "Você pode abrir uma nova solicitação corrigindo o comprovante.";
    case "canceled":        return "Você pode abrir uma nova solicitação a qualquer momento.";
    default:                return "Aguardando primeiro evento…";
  }
}

export function PixEventsTimeline({
  requestId,
  scope = "user",
  refetchInterval = 15_000,
}: {
  requestId: string;
  scope?: "user" | "admin";
  refetchInterval?: number | false;
}) {
  const fn = useServerFn(scope === "admin" ? listAdminPixRequestEvents : listMyPixRequestEvents);
  const { data, isLoading, error } = useQuery({
    queryKey: ["pix-events", scope, requestId],
    queryFn: () => fn({ data: { requestId } }) as Promise<PixEventRow[]>,
    refetchInterval: refetchInterval || false,
  });

  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [selectedStatus, setSelectedStatus] = useState<Set<string>>(new Set(ALL_STATUS));

  const rows = data ?? [];
  const filtered = useMemo(() => {
    const fromTs = from ? new Date(from + "T00:00:00").getTime() : -Infinity;
    const toTs = to ? new Date(to + "T23:59:59.999").getTime() : Infinity;
    return rows.filter((r) => {
      const t = new Date(r.created_at).getTime();
      if (t < fromTs || t > toTs) return false;
      if (!selectedStatus.has(r.event_type)) return false;
      return true;
    });
  }, [rows, from, to, selectedStatus]);

  const toggleStatus = (s: string) =>
    setSelectedStatus((cur) => {
      const n = new Set(cur);
      if (n.has(s)) n.delete(s); else n.add(s);
      return n;
    });

  if (isLoading) return <div className="text-xs text-muted-foreground p-2">Carregando histórico…</div>;
  if (error) return <div className="text-xs text-red-600 p-2">Erro: {(error as Error).message}</div>;
  const latest = rows[rows.length - 1]?.event_type;

  return (
    <div className="space-y-3" data-testid="pix-events-timeline">
      <div className="rounded-md bg-blue-50 border border-blue-200 p-2 text-xs text-blue-900">
        <strong>Próximo passo:</strong> {nextStep(latest)}
      </div>

      {rows.length > 0 && (
        <div className="rounded-md border p-2 space-y-2 bg-muted/30" data-testid="pix-events-filters">
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <Label htmlFor={`pix-from-${requestId}`} className="text-xs">De</Label>
              <Input id={`pix-from-${requestId}`} type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="h-8" data-testid="pix-filter-from" />
            </div>
            <div>
              <Label htmlFor={`pix-to-${requestId}`} className="text-xs">Até</Label>
              <Input id={`pix-to-${requestId}`} type="date" value={to} onChange={(e) => setTo(e.target.value)} className="h-8" data-testid="pix-filter-to" />
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {ALL_STATUS.map((s) => (
                <label key={s} className="inline-flex items-center gap-1">
                  <Checkbox
                    checked={selectedStatus.has(s)}
                    onCheckedChange={() => toggleStatus(s)}
                    data-testid={`pix-filter-status-${s}`}
                  />
                  <span>{LABELS[s]?.label ?? s}</span>
                </label>
              ))}
            </div>
            <div className="ml-auto text-xs text-muted-foreground" data-testid="pix-filter-count" aria-live="polite">
              {filtered.length}/{rows.length}
            </div>
          </div>

          <div className="flex flex-wrap gap-2" data-testid="pix-events-exports">
            <AsyncDownloadButton
              label="Exportar CSV"
              filename={pixEventsFilename(requestId, "csv")}
              format="csv"
              columns={pixEventColumns}
              getRows={() => filtered}
              testId="pix-events-csv"
            />
            <AsyncDownloadButton
              label="Exportar XLSX"
              filename={pixEventsFilename(requestId, "xlsx")}
              format="xlsx"
              columns={pixEventColumns}
              getRows={() => filtered}
              testId="pix-events-xlsx"
            />
            <BackgroundExportSchedulerButton
              filenameBase={`pix-eventos-${requestId.slice(0, 8)}`}
              format="csv"
              columns={pixEventColumns}
              getRows={() => filtered}
              label="Agendar CSV"
            />
            <BackgroundExportSchedulerButton
              filenameBase={`pix-eventos-${requestId.slice(0, 8)}`}
              format="xlsx"
              columns={pixEventColumns}
              getRows={() => filtered}
              label="Agendar XLSX"
            />
          </div>

          <BackgroundExportsPanel />
        </div>
      )}

      {filtered.length === 0 ? (
        <div className="text-xs text-muted-foreground p-2">Nenhum evento no filtro aplicado.</div>
      ) : (
        <ol className="relative border-l border-border pl-4 space-y-3">
          {filtered.map((e) => {
            const meta = LABELS[e.event_type] ?? LABELS.note;
            const Icon = meta.icon;
            return (
              <li key={e.id} className="relative" data-event-type={e.event_type}>
                <span className={`absolute -left-[22px] top-0 bg-background rounded-full ${meta.className}`}>
                  <Icon className="h-4 w-4" />
                </span>
                <div className="text-xs">
                  <div className="flex items-center gap-2">
                    <span className={`font-medium ${meta.className}`}>{meta.label}</span>
                    <span className="text-muted-foreground">{new Date(e.created_at).toLocaleString("pt-BR")}</span>
                  </div>
                  {e.message && <div className="mt-0.5 text-foreground">{e.message}</div>}
                  <div className="mt-0.5 text-muted-foreground">{meta.hint}</div>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
