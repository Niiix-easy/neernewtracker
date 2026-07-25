import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, Clock, FileUp, Info, XCircle, Ban } from "lucide-react";
import { listMyPixRequestEvents, listAdminPixRequestEvents } from "@/lib/pix-payments.functions";
import { AsyncDownloadButton } from "@/components/async-download-progress";
import { pixEventColumns, pixEventsFilename, type PixEventRow } from "@/lib/pix-events-export";

const LABELS: Record<string, { label: string; hint: string; icon: React.ComponentType<{ className?: string }>; className: string }> = {
  created:         { label: "Solicitação criada",      hint: "Aguardando envio do comprovante e análise.", icon: Clock,        className: "text-slate-600" },
  proof_submitted: { label: "Comprovante enviado",     hint: "Análise pelo administrador em andamento.",   icon: FileUp,       className: "text-blue-600" },
  approved:        { label: "Aprovado ✓ Assinatura ativada", hint: "Você já pode usar o plano contratado.", icon: CheckCircle2, className: "text-emerald-600" },
  rejected:        { label: "Recusado",                hint: "Confira a nota do administrador abaixo.",     icon: XCircle,      className: "text-red-600" },
  canceled:        { label: "Cancelado",               hint: "Solicitação encerrada.",                      icon: Ban,          className: "text-amber-600" },
  note:            { label: "Nota",                    hint: "Mensagem adicional.",                          icon: Info,         className: "text-slate-500" },
};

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

  if (isLoading) return <div className="text-xs text-muted-foreground p-2">Carregando histórico…</div>;
  if (error) return <div className="text-xs text-red-600 p-2">Erro: {(error as Error).message}</div>;
  const rows = data ?? [];
  const latest = rows[rows.length - 1]?.event_type;

  return (
    <div className="space-y-3" data-testid="pix-events-timeline">
      <div className="rounded-md bg-blue-50 border border-blue-200 p-2 text-xs text-blue-900">
        <strong>Próximo passo:</strong> {nextStep(latest)}
      </div>

      {rows.length > 0 && (
        <div className="flex flex-wrap gap-2" data-testid="pix-events-exports">
          <AsyncDownloadButton
            label="Exportar CSV"
            filename={pixEventsFilename(requestId, "csv")}
            format="csv"
            columns={pixEventColumns}
            getRows={() => rows}
            testId="pix-events-csv"
          />
          <AsyncDownloadButton
            label="Exportar XLSX"
            filename={pixEventsFilename(requestId, "xlsx")}
            format="xlsx"
            columns={pixEventColumns}
            getRows={() => rows}
            testId="pix-events-xlsx"
          />
        </div>
      )}

      {rows.length === 0 ? (
        <div className="text-xs text-muted-foreground p-2">Nenhum evento ainda.</div>
      ) : (
        <ol className="relative border-l border-border pl-4 space-y-3">
          {rows.map((e) => {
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
