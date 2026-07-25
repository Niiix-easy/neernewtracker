import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, Clock, FileUp, Info, XCircle, Ban, Save, Trash2, Bookmark, Copy, Pencil, Zap, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { listMyPixRequestEvents, listAdminPixRequestEvents } from "@/lib/pix-payments.functions";
import { AsyncDownloadButton } from "@/components/async-download-progress";
import { asyncDownload } from "@/lib/async-download";
import { pixEventColumns, pixEventsFilename, type PixEventRow } from "@/lib/pix-events-export";
import {
  BackgroundExportSchedulerButton,
  BackgroundExportsPanel,
} from "@/components/background-export-scheduler";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import {
  listPixFilterPresets,
  savePixFilterPreset,
  deletePixFilterPreset,
  renamePixFilterPreset,
  duplicatePixFilterPreset,
  subscribePixFilterPresets,
  type PixFilterPreset,
} from "@/lib/pix-filter-presets";
import { getCachedPixEvents, setCachedPixEvents, invalidatePixEventsCache } from "@/lib/pix-events-cache";

const LABELS: Record<string, { label: string; hint: string; icon: React.ComponentType<{ className?: string }>; className: string }> = {
  created:         { label: "Solicitação criada",      hint: "Aguardando envio do comprovante e análise.", icon: Clock,        className: "text-slate-600" },
  proof_submitted: { label: "Comprovante enviado",     hint: "Análise pelo administrador em andamento.",   icon: FileUp,       className: "text-blue-600" },
  approved:        { label: "Aprovado ✓ Assinatura ativada", hint: "Você já pode usar o plano contratado.", icon: CheckCircle2, className: "text-emerald-600" },
  rejected:        { label: "Recusado",                hint: "Confira a nota do administrador abaixo.",     icon: XCircle,      className: "text-red-600" },
  canceled:        { label: "Cancelado",               hint: "Solicitação encerrada.",                      icon: Ban,          className: "text-amber-600" },
  note:            { label: "Nota",                    hint: "Mensagem adicional.",                          icon: Info,         className: "text-slate-500" },
};

const ALL_STATUS = ["created", "proof_submitted", "approved", "rejected", "canceled", "note"] as const;
const PAGE_SIZE = 25;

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

function useFilterPresets(): PixFilterPreset[] {
  return useSyncExternalStore(
    (cb) => subscribePixFilterPresets(cb),
    () => listPixFilterPresets(),
    () => [],
  );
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
  const cached = useMemo(() => getCachedPixEvents(scope, requestId), [scope, requestId]);
  const { data, isLoading, error, refetch, isFetching } = useQuery({
    queryKey: ["pix-events", scope, requestId],
    queryFn: async () => {
      const rows = (await fn({ data: { requestId } })) as PixEventRow[];
      setCachedPixEvents(scope, requestId, rows);
      return rows;
    },
    initialData: cached,
    staleTime: 30_000,
    refetchInterval: refetchInterval || false,
  });

  const handleRefresh = async () => {
    invalidatePixEventsCache(scope, requestId);
    await refetch();
    toast.success("Timeline atualizada");
  };

  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [selectedStatus, setSelectedStatus] = useState<Set<string>>(new Set(ALL_STATUS));
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [activePresetId, setActivePresetId] = useState<string>("");
  const presets = useFilterPresets();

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

  useEffect(() => { setVisibleCount(PAGE_SIZE); }, [from, to, selectedStatus, requestId]);

  const toggleStatus = (s: string) =>
    setSelectedStatus((cur) => {
      const n = new Set(cur);
      if (n.has(s)) n.delete(s); else n.add(s);
      return n;
    });

  const saveCurrentPreset = () => {
    const suggested = `Preset ${new Date().toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}`;
    const name = window.prompt("Nome do preset de filtros PIX", suggested);
    if (!name) return;
    try {
      const p = savePixFilterPreset({ name, from, to, statuses: Array.from(selectedStatus) });
      setActivePresetId(p.id);
      toast.success(`Preset "${name.trim()}" salvo`);
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const applyPreset = (p: PixFilterPreset) => {
    setFrom(p.from ?? "");
    setTo(p.to ?? "");
    setSelectedStatus(new Set(p.statuses.length ? p.statuses : ALL_STATUS));
    setActivePresetId(p.id);
    toast.info(`Preset "${p.name}" aplicado`);
  };

  const removePreset = (id: string, name: string) => {
    deletePixFilterPreset(id);
    if (activePresetId === id) setActivePresetId("");
    toast.success(`Preset "${name}" removido`);
  };

  const renamePreset = (p: PixFilterPreset) => {
    const name = window.prompt("Novo nome do preset", p.name);
    if (!name || name.trim() === p.name) return;
    try {
      renamePixFilterPreset(p.id, name);
      toast.success(`Preset renomeado para "${name.trim()}"`);
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const duplicatePreset = (p: PixFilterPreset) => {
    try {
      const copy = duplicatePixFilterPreset(p.id);
      toast.success(`Preset duplicado: "${copy.name}"`);
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const exportNow = async (format: "csv" | "xlsx") => {
    if (filtered.length === 0) { toast.error("Nada a exportar com o filtro atual"); return; }
    const preset = presets.find((p) => p.id === activePresetId);
    if (preset) toast.info(`Exportando com preset "${preset.name}"`);
    try {
      await asyncDownload<PixEventRow>({
        filename: pixEventsFilename(requestId, format),
        format,
        columns: pixEventColumns,
        rows: filtered,
      });
      toast.success(`Exportação ${format.toUpperCase()} concluída (${filtered.length} eventos)`);
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  if (isLoading && !cached) return <div className="text-xs text-muted-foreground p-2">Carregando histórico…</div>;
  if (error) return <div className="text-xs text-red-600 p-2">Erro: {(error as Error).message}</div>;
  const latest = rows[rows.length - 1]?.event_type;
  const visible = filtered.slice(0, visibleCount);
  const remaining = filtered.length - visible.length;

  return (
    <div className="space-y-3" data-testid="pix-events-timeline">
      <div className="flex items-center gap-2">
        <div className="rounded-md bg-blue-50 border border-blue-200 p-2 text-xs text-blue-900 flex-1">
          <strong>Próximo passo:</strong> {nextStep(latest)}
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={handleRefresh}
          disabled={isFetching}
          data-testid="pix-events-refresh"
          aria-label="Atualizar timeline forçando recarga do servidor"
          title="Limpa o cache local e recarrega os eventos"
        >
          <RefreshCw className={`h-3.5 w-3.5 mr-1 ${isFetching ? "animate-spin" : ""}`} />
          Atualizar
        </Button>
      </div>

      {rows.length > 0 && (
        <div className="rounded-md border p-2 space-y-2 bg-muted/30" data-testid="pix-events-filters">
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <Label htmlFor={`pix-from-${requestId}`} className="text-xs">De</Label>
              <Input id={`pix-from-${requestId}`} type="date" value={from} onChange={(e) => { setFrom(e.target.value); setActivePresetId(""); }} className="h-8" data-testid="pix-filter-from" />
            </div>
            <div>
              <Label htmlFor={`pix-to-${requestId}`} className="text-xs">Até</Label>
              <Input id={`pix-to-${requestId}`} type="date" value={to} onChange={(e) => { setTo(e.target.value); setActivePresetId(""); }} className="h-8" data-testid="pix-filter-to" />
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {ALL_STATUS.map((s) => (
                <label key={s} className="inline-flex items-center gap-1">
                  <Checkbox
                    checked={selectedStatus.has(s)}
                    onCheckedChange={() => { toggleStatus(s); setActivePresetId(""); }}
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

          <div className="flex flex-wrap items-center gap-2 pt-1 border-t" data-testid="pix-filter-presets">
            <span className="text-xs text-muted-foreground inline-flex items-center gap-1">
              <Bookmark className="h-3.5 w-3.5" /> Presets:
            </span>
            <select
              className="h-7 text-xs border rounded px-1 bg-background"
              value={activePresetId}
              onChange={(e) => {
                const p = presets.find((x) => x.id === e.target.value);
                if (p) applyPreset(p);
                else setActivePresetId("");
              }}
              data-testid="pix-filter-preset-select"
              aria-label="Selecionar preset de filtros PIX"
            >
              <option value="">— selecionar —</option>
              {presets.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
            {presets.length === 0 ? (
              <span className="text-xs text-muted-foreground italic">nenhum salvo</span>
            ) : (
              presets.map((p) => (
                <span key={p.id} className="inline-flex items-center gap-0.5 border rounded px-1 py-0.5 text-xs bg-background" data-testid={`pix-filter-preset-${p.id}`}>
                  <button
                    className="hover:underline"
                    onClick={() => applyPreset(p)}
                    data-testid={`pix-filter-preset-apply-${p.id}`}
                    title={`De: ${p.from || "—"} · Até: ${p.to || "—"} · ${p.statuses.length} status`}
                  >
                    {p.name}
                  </button>
                  <button
                    onClick={() => renamePreset(p)}
                    aria-label={`Renomear preset ${p.name}`}
                    className="text-muted-foreground hover:text-foreground"
                    data-testid={`pix-filter-preset-rename-${p.id}`}
                    title="Renomear"
                  >
                    <Pencil className="h-3 w-3" />
                  </button>
                  <button
                    onClick={() => duplicatePreset(p)}
                    aria-label={`Duplicar preset ${p.name}`}
                    className="text-muted-foreground hover:text-foreground"
                    data-testid={`pix-filter-preset-duplicate-${p.id}`}
                    title="Duplicar"
                  >
                    <Copy className="h-3 w-3" />
                  </button>
                  <button
                    onClick={() => removePreset(p.id, p.name)}
                    aria-label={`Remover preset ${p.name}`}
                    className="text-muted-foreground hover:text-destructive"
                    data-testid={`pix-filter-preset-delete-${p.id}`}
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </span>
              ))
            )}
            <Button variant="outline" size="sm" onClick={saveCurrentPreset} data-testid="pix-filter-preset-save" className="h-7 text-xs">
              <Save className="h-3.5 w-3.5 mr-1" /> Salvar filtros
            </Button>
          </div>

          <div className="flex flex-wrap gap-2" data-testid="pix-events-exports">
            <Button
              variant="default"
              size="sm"
              className="h-8 text-xs"
              onClick={() => exportNow("csv")}
              data-testid="pix-events-export-now-csv"
              aria-label="Exportar CSV agora com o preset atual"
            >
              <Zap className="h-3.5 w-3.5 mr-1" /> Exportar agora (CSV)
            </Button>
            <Button
              variant="default"
              size="sm"
              className="h-8 text-xs"
              onClick={() => exportNow("xlsx")}
              data-testid="pix-events-export-now-xlsx"
              aria-label="Exportar XLSX agora com o preset atual"
            >
              <Zap className="h-3.5 w-3.5 mr-1" /> Exportar agora (XLSX)
            </Button>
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
        <>
          <ol className="relative border-l border-border pl-4 space-y-3" data-testid="pix-events-list">
            {visible.map((e) => {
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
          {remaining > 0 && (
            <div className="flex justify-center pt-1">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setVisibleCount((c) => c + PAGE_SIZE)}
                data-testid="pix-events-load-more"
                aria-label={`Carregar mais ${Math.min(PAGE_SIZE, remaining)} eventos`}
              >
                Mostrar mais {Math.min(PAGE_SIZE, remaining)} de {remaining} restantes
              </Button>
            </div>
          )}
          <div className="text-[10px] text-muted-foreground text-center" data-testid="pix-events-pagination-info" aria-live="polite">
            Exibindo {visible.length} de {filtered.length}
          </div>
        </>
      )}
    </div>
  );
}
