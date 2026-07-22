import { useServerFn } from "@tanstack/react-start";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Download,
  FileJson,
  FileSpreadsheet,
  RefreshCw,
  Trash2,
  RotateCcw,
  Clock,
  Wifi,
  WifiOff,
  X,
  History,
  Info,
  Copy,
  Eye,
  Link2,
  Hash,
  CalendarClock,
  ArrowUpDown,
  Bookmark,
  Save,
  Columns3,
  ListTree,
  FileDown,
} from "lucide-react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "sonner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import {
  enqueueAdminExport,
  listAdminExports,
  downloadAdminExport,
  deleteAdminExport,
  retryAdminExport,
  cancelAdminExport,
  getAdminExportDetails,
  bulkCancelAdminExports,
  bulkRetryAdminExports,
  enqueueExportsAuditExport,
} from "@/lib/admin-exports.functions";

type Props = {
  kind: "timeline" | "audit" | "suppressed";
  connectionId: string;
  currentParams: Record<string, unknown>;
  itemCount: number;
};

const DOWNLOAD_TTL_HOURS = 24;
const MAX_AUDIT_DAYS = 365;
const AUDIT_ROW_LIMIT_HINT = 5000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function expiryLabel(
  finishedAt: string | null,
  now: number = Date.now(),
): { text: string; expired: boolean; warning: boolean; remainingMs: number } {
  if (!finishedAt) return { text: "—", expired: false, warning: false, remainingMs: 0 };
  const finished = new Date(finishedAt).getTime();
  const expiresAt = finished + DOWNLOAD_TTL_HOURS * 3600 * 1000;
  const remainingMs = expiresAt - now;
  if (remainingMs <= 0) return { text: "link expirado", expired: true, warning: false, remainingMs: 0 };
  const hours = Math.floor(remainingMs / 3_600_000);
  const minutes = Math.floor((remainingMs % 3_600_000) / 60_000);
  const seconds = Math.floor((remainingMs % 60_000) / 1000);
  const warning = remainingMs < 60 * 60 * 1000; // < 1h
  const text =
    hours > 0
      ? `expira em ${hours}h${minutes.toString().padStart(2, "0")}m`
      : minutes > 0
        ? `expira em ${minutes}m${seconds.toString().padStart(2, "0")}s`
        : `expira em ${seconds}s`;
  return { text, expired: false, warning, remainingMs };
}

function useNow(intervalMs: number = 30_000): number {
  const [now, setNow] = useState<number>(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}

function usePersistedState<T>(key: string, initial: T, parse?: (raw: string) => T): [T, React.Dispatch<React.SetStateAction<T>>] {
  const [value, setValue] = useState<T>(() => {
    if (typeof window === "undefined") return initial;
    try {
      const raw = window.localStorage.getItem(key);
      if (raw === null) return initial;
      return parse ? parse(raw) : (JSON.parse(raw) as T);
    } catch {
      return initial;
    }
  });
  useEffect(() => {
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* quota / privacy mode */
    }
  }, [key, value]);
  return [value, setValue];
}

/**
 * Sincroniza um valor persistido também com a query string, para deep-link
 * compartilhável. Namespaced pelo `kind` para evitar colisão quando múltiplos
 * painéis coexistem na mesma rota.
 */
function useUrlSync(
  ns: string,
  entries: Record<string, unknown>,
  apply: (parsed: Record<string, string>) => void,
) {
  // Aplica valores da URL na montagem (uma vez)
  const applied = useRef(false);
  useEffect(() => {
    if (applied.current || typeof window === "undefined") return;
    applied.current = true;
    const sp = new URLSearchParams(window.location.search);
    const parsed: Record<string, string> = {};
    let any = false;
    sp.forEach((v, k) => {
      if (k.startsWith(`${ns}.`)) {
        parsed[k.slice(ns.length + 1)] = v;
        any = true;
      }
    });
    if (any) apply(parsed);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Escreve estado atual na URL a cada mudança relevante (replaceState)
  useEffect(() => {
    if (typeof window === "undefined") return;
    const sp = new URLSearchParams(window.location.search);
    // limpa chaves do namespace antes de reescrever
    Array.from(sp.keys())
      .filter((k) => k.startsWith(`${ns}.`))
      .forEach((k) => sp.delete(k));
    for (const [k, v] of Object.entries(entries)) {
      if (v === undefined || v === null || v === "") continue;
      if (Array.isArray(v)) {
        if (v.length === 0) continue;
        sp.set(`${ns}.${k}`, v.join(","));
      } else if (typeof v === "boolean") {
        sp.set(`${ns}.${k}`, v ? "1" : "0");
      } else {
        sp.set(`${ns}.${k}`, String(v));
      }
    }
    const url = `${window.location.pathname}${sp.toString() ? "?" + sp.toString() : ""}${window.location.hash}`;
    window.history.replaceState(null, "", url);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(entries)]);
}

async function downloadFromRow(dlFn: any, id: string, filename: string) {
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
}

async function fetchExportText(dlFn: any, id: string): Promise<{ text: string; format: "csv" | "json" }> {
  const out = await dlFn({ data: { id } });
  if (!out.content) throw new Error("empty");
  const bin = atob(out.content);
  // decode as UTF-8 (compatível com BOM opcional)
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const text = new TextDecoder("utf-8").decode(bytes).replace(/^\ufeff/, "");
  return { text, format: out.format };
}

/** Gera e baixa um blob client-side a partir de um array de objetos. */
function downloadClientSide(rows: any[], filename: string, format: "csv" | "json", columns?: string[]) {
  let content = "";
  if (format === "json") {
    const filtered = columns && columns.length > 0
      ? rows.map((r) => Object.fromEntries(columns.map((c) => [c, r?.[c]])))
      : rows;
    content = JSON.stringify(filtered, null, 2);
  } else {
    const cols = columns && columns.length > 0
      ? columns
      : Array.from(rows.reduce((s: Set<string>, r) => {
          Object.keys(r ?? {}).forEach((k) => s.add(k));
          return s;
        }, new Set<string>()));
    const esc = (v: any) => {
      if (v === null || v === undefined) return "";
      const s = typeof v === "object" ? JSON.stringify(v) : String(v);
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    content = [cols.join(","), ...rows.map((r) => cols.map((c) => esc(r?.[c])).join(","))].join("\n");
  }
  const blob = new Blob([content], {
    type: format === "csv" ? "text/csv;charset=utf-8;" : "application/json",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

// -------- Versionamento e migração automática de presets salvos ---------
// Sempre que os campos das colunas / filtros mudarem, incremente a versão.
// A migração preenche defaults ausentes e descarta colunas/status desconhecidos
// para evitar inconsistências ao rehidratar do localStorage.
export const PRESET_VERSION = 2;
export const ATTEMPT_COL_KEYS = [
  "attempt",
  "status",
  "started_at",
  "ended_at",
  "duration_ms",
  "triggered_by",
  "error_message",
] as const;
export const ATTEMPT_STATUS_KEYS = ["completed", "failed", "canceled", "running", "queued"] as const;
type DrawerPresetV = {
  name: string;
  txSearch: string;
  txSort: "asc" | "desc";
  txStatusArr: string[];
  auditSearch: string;
  previewLimit: number;
  version: number;
};
type AttemptsPresetV = {
  name: string;
  search: string;
  page: number;
  statuses: string[];
  cols: string[];
  version: number;
};
export function migrateDrawerPreset(p: any): DrawerPresetV {
  return {
    name: String(p?.name ?? "(sem nome)"),
    txSearch: typeof p?.txSearch === "string" ? p.txSearch : "",
    txSort: p?.txSort === "asc" ? "asc" : "desc",
    txStatusArr: Array.isArray(p?.txStatusArr) ? p.txStatusArr.map(String) : [],
    auditSearch: typeof p?.auditSearch === "string" ? p.auditSearch : "",
    previewLimit: Math.max(1, Number(p?.previewLimit) || 20),
    version: PRESET_VERSION,
  };
}
export function migrateAttemptsPreset(p: any): AttemptsPresetV {
  const valid = new Set<string>(ATTEMPT_COL_KEYS as readonly string[]);
  const validStatus = new Set<string>(ATTEMPT_STATUS_KEYS as readonly string[]);
  const cols = Array.isArray(p?.cols)
    ? (p.cols as unknown[]).map(String).filter((k) => valid.has(k))
    : [];
  const statuses = Array.isArray(p?.statuses)
    ? (p.statuses as unknown[]).map(String).filter((s) => validStatus.has(s))
    : [];
  return {
    name: String(p?.name ?? "(sem nome)"),
    search: typeof p?.search === "string" ? p.search : "",
    page: Math.max(0, Number(p?.page) || 0),
    statuses,
    cols: cols.length > 0 ? cols : [...ATTEMPT_COL_KEYS],
    version: PRESET_VERSION,
  };
}
function parseDrawerPresets(raw: string): DrawerPresetV[] {
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.map(migrateDrawerPreset) : [];
  } catch {
    return [];
  }
}
function parseAttemptsPresets(raw: string): AttemptsPresetV[] {
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.map(migrateAttemptsPreset) : [];
  } catch {
    return [];
  }
}
export function parseAttemptCols(raw: string): string[] {
  try {
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [...ATTEMPT_COL_KEYS];
    const valid = new Set<string>(ATTEMPT_COL_KEYS as readonly string[]);
    const kept = (arr as unknown[]).map(String).filter((k) => valid.has(k));
    return kept.length > 0 ? kept : [...ATTEMPT_COL_KEYS];
  } catch {
    return [...ATTEMPT_COL_KEYS];
  }
}
export function renderAttemptsContent(rows: any[], format: "csv" | "json", columns: string[]): string {
  if (format === "json") {
    const projected = columns.length
      ? rows.map((r) => Object.fromEntries(columns.map((c) => [c, r?.[c]])))
      : rows;
    return JSON.stringify(projected, null, 2);
  }
  const cols = columns.length
    ? columns
    : Array.from(
        rows.reduce((s: Set<string>, r) => {
          Object.keys(r ?? {}).forEach((k) => s.add(k));
          return s;
        }, new Set<string>()),
      );
  const esc = (v: any) => {
    if (v === null || v === undefined) return "";
    const s = typeof v === "object" ? JSON.stringify(v) : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [cols.join(","), ...rows.map((r) => cols.map((c) => esc(r?.[c])).join(","))].join("\n");
}

/**
 * Rehidrata a seleção de tentativas persistida no localStorage, respeitando a
 * janela de expiração (`finished_at + 24h`). Retorna [] quando o payload é
 * inválido, pertence a outro job ou expirou.
 */
export function hydrateSelectedAttempts(raw: string | null, jobId: string, now: number): number[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      parsed.jobId === jobId &&
      typeof parsed.expiresAt === "number" &&
      parsed.expiresAt > now &&
      Array.isArray(parsed.ids)
    ) {
      return parsed.ids.map(Number).filter(Number.isFinite);
    }
  } catch {
    /* ignore */
  }
  return [];
}







export function AsyncExportsPanel({ kind, connectionId, currentParams, itemCount }: Props) {
  const enqueueFn = useServerFn(enqueueAdminExport);
  const listFn = useServerFn(listAdminExports);
  const dlFn = useServerFn(downloadAdminExport);
  const delFn = useServerFn(deleteAdminExport);
  const retryFn = useServerFn(retryAdminExport);
  const cancelFn = useServerFn(cancelAdminExport);
  const detailsFn = useServerFn(getAdminExportDetails);
  const bulkCancelFn = useServerFn(bulkCancelAdminExports);
  const bulkRetryFn = useServerFn(bulkRetryAdminExports);
  const enqueueAuditFn = useServerFn(enqueueExportsAuditExport);
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [retrying, setRetrying] = useState<string | null>(null);
  const [canceling, setCanceling] = useState<string | null>(null);
  const [realtime, setRealtime] = useState<"connecting" | "live" | "offline">("connecting");
  const storageKey = `admin-exports:mine:${kind}:${connectionId}`;
  const [mineOnly, setMineOnly] = useState<boolean>(() => {
    if (typeof window === "undefined") return true;
    const raw = window.localStorage.getItem(storageKey);
    return raw === null ? true : raw === "1";
  });
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const notifiedRef = useRef<Map<string, string>>(new Map());
  const persistBase = `admin-exports:${kind}:${connectionId}`;
  const now = useNow(30_000);
  // Feed de terminações não vistas (badge no header) — id + status + filename.
  type TerminalEvent = {
    id: string;
    status: "completed" | "failed" | "canceled";
    filename: string;
    finishedAt: string | null;
    at: number;
  };
  const [terminalUnread, setTerminalUnread] = useState<TerminalEvent[]>([]);
  const [terminalOpen, setTerminalOpen] = useState(false);
  // Filtro/janela/ordenação/busca do painel — persistidos por painel (kind+conn).
  const [terminalStatusFilter, setTerminalStatusFilter] = usePersistedState<"all" | "completed" | "failed" | "canceled">(
    `${persistBase}:terminalStatus`,
    "all",
  );
  const [terminalWindowMin, setTerminalWindowMin] = usePersistedState<number>(
    `${persistBase}:terminalWindow`,
    60,
  );
  const [terminalSort, setTerminalSort] = usePersistedState<"recent" | "jobid" | "filename">(
    `${persistBase}:terminalSort`,
    "recent",
  );
  const [terminalSearch, setTerminalSearch] = usePersistedState<string>(
    `${persistBase}:terminalSearch`,
    "",
  );
  // Seleção múltipla de terminações para reexecução em lote (persistida).
  const [terminalSelectedArr, setTerminalSelectedArr] = usePersistedState<string[]>(
    `${persistBase}:terminalSelected`,
    [],
  );
  const terminalSelected = useMemo(() => new Set(terminalSelectedArr), [terminalSelectedArr]);
  const setTerminalSelected: React.Dispatch<React.SetStateAction<Set<string>>> = (updater) => {
    setTerminalSelectedArr((prevArr) => {
      const prev = new Set(prevArr);
      const next = typeof updater === "function" ? (updater as (p: Set<string>) => Set<string>)(prev) : updater;
      return Array.from(next);
    });
  };
  // Prune de seleções persistidas: remove chaves cujos jobs não estão mais
  // no feed atual (expiraram/foram limpos). Notifica quantos foram descartados.
  const pruneNotifiedRef = useRef(false);
  useEffect(() => {
    if (terminalSelectedArr.length === 0) {
      pruneNotifiedRef.current = false;
      return;
    }
    const validKeys = new Set(terminalUnread.map((t) => `${t.id}:${t.at}`));
    const stillValid = terminalSelectedArr.filter((k) => validKeys.has(k));
    const removed = terminalSelectedArr.length - stillValid.length;
    if (removed > 0) {
      setTerminalSelectedArr(stillValid);
      if (!pruneNotifiedRef.current) {
        pruneNotifiedRef.current = true;
        toast.message(
          `${removed} seleção(ões) descartada(s)`,
          { description: "Jobs expirados ou não encontrados no feed atual." },
        );
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [terminalUnread]);
  // Confirmação de reexecução: aceita 1 ou N itens (bulk quando length > 1).
  const [retryConfirm, setRetryConfirm] = useState<TerminalEvent[] | null>(null);
  // Progresso do download em lote (sequencial).
  const [bulkDownloadBusy, setBulkDownloadBusy] = useState(false);
  const [terminalBatchProgress, setTerminalBatchProgress] = useState<{ done: number; total: number; totalOriginal: number } | null>(null);
  const bulkCancelRef = useRef<boolean>(false);
  // Fila persistida do download em lote — permite retomar após erro/reload.
  type QueueItem = { id: string; filename: string; at: number };
  const [bulkQueue, setBulkQueue] = usePersistedState<QueueItem[]>(
    `${persistBase}:bulkQueue`,
    [],
  );
  // Falhas persistidas com detalhamento por jobId (mensagem/erro + timestamp).
  type BulkFailure = { id: string; filename: string; reason: string; at: number };
  const [bulkFailures, setBulkFailures] = usePersistedState<BulkFailure[]>(
    `${persistBase}:bulkFailures`,
    [],
  );
  // Histórico auditável de rodadas do batch (cada "Tentar novamente falhas"
  // ou download em lote gera 1 entrada). Persistido para revisão entre
  // sessões — útil para saber quais jobs já foram reprocessados e o
  // resultado por jobId em cada rodada.
  type BulkRunEntry = {
    at: number;
    kind: "batch" | "retry-failed";
    totalOriginal: number;
    succeeded: string[];
    failed: { id: string; reason: string }[];
    canceled: string[];
  };
  const [bulkRunHistory, setBulkRunHistory] = usePersistedState<BulkRunEntry[]>(
    `${persistBase}:bulkRunHistory`,
    [],
  );
  const [bulkHistoryOpen, setBulkHistoryOpen] = useState(false);
  // Rastreia jobs recém-reexecutados para emitir toasts intermediários
  // (queued/running) até o próximo estado terminal.
  const retryTrackedRef = useRef<Map<string, string>>(new Map());

  function cancelBulkDownload() {
    if (!bulkDownloadBusy) return;
    bulkCancelRef.current = true;
    const done = terminalBatchProgress?.done ?? 0;
    toast.message("Cancelando download em lote…", {
      description: `${done} job(s) concluídos até o momento. A fila restante fica salva para retomar.`,
    });
  }

  // Baixa sequencialmente o export completo de uma lista de terminações,
  // consumindo a fila persistida item a item. Falhas param a fila e ficam
  // registradas em `bulkFailures` para retry seletivo. Cancelamento e
  // recarregamento preservam os itens pendentes.
  async function downloadTerminalBatch(seed: TerminalEvent[] | null, opts?: { kind?: "batch" | "retry-failed" }) {
    if (bulkDownloadBusy) return;
    const kind: "batch" | "retry-failed" = opts?.kind ?? "batch";
    // Se veio `seed`, inicia nova fila; caso contrário, retoma a fila existente.
    let queue: QueueItem[];
    if (seed && seed.length > 0) {
      queue = seed.map((s) => ({ id: s.id, filename: s.filename, at: s.at }));
      setBulkQueue(queue);
      // Limpa falhas antigas ao começar batch novo (não em retry-failed).
      if (kind === "batch") setBulkFailures([]);
    } else {
      queue = bulkQueue;
    }
    if (queue.length === 0) return;
    const totalOriginal = queue.length;
    bulkCancelRef.current = false;
    setBulkDownloadBusy(true);
    setTerminalBatchProgress({ done: 0, total: queue.length, totalOriginal });
    const succeeded: string[] = [];
    const failedNow: BulkFailure[] = [];
    let processed = 0;
    while (queue.length > 0) {
      if (bulkCancelRef.current) break;
      const it = queue[0];
      const label = `#${it.id.slice(0, 8)} (${processed + 1}/${totalOriginal})`;
      try {
        toast.message(`Baixando ${label}…`, { description: it.filename });
        await downloadFromRow(dlFn, it.id, it.filename);
        succeeded.push(it.id);
        toast.success(`Baixado ${label}`, { description: it.filename });
      } catch (e) {
        const reason = e instanceof Error ? e.message : String(e);
        failedNow.push({ id: it.id, filename: it.filename, reason, at: Date.now() });
        toast.error(`Falha ao baixar ${label}`, { description: reason });
      }
      // Remove item da fila persistida (sucesso OU falha — falha vai para bulkFailures).
      queue = queue.slice(1);
      setBulkQueue(queue);
      processed += 1;
      setTerminalBatchProgress({ done: processed, total: queue.length, totalOriginal });
    }
    setBulkDownloadBusy(false);
    bulkCancelRef.current = false;
    if (failedNow.length > 0) {
      setBulkFailures((prev) => [...prev, ...failedNow]);
    }
    const canceledCount = queue.length; // itens restantes = cancelados
    const canceledIds = queue.map((q) => q.id);
    // Registra rodada no histórico auditável (últimas 50).
    setBulkRunHistory((prev) => [
      {
        at: Date.now(),
        kind,
        totalOriginal,
        succeeded,
        failed: failedNow.map((f) => ({ id: f.id, reason: f.reason })),
        canceled: canceledIds,
      },
      ...prev,
    ].slice(0, 50));
    const fmt = (ids: string[]) => ids.map((id) => `#${id.slice(0, 8)}`).join(", ") || "—";
    toast.success(
      `Batch: ${succeeded.length} sucesso, ${failedNow.length} falha, ${canceledCount} pendente(s).`,
      {
        description:
          `Sucesso: ${fmt(succeeded)}\n` +
          `Falha: ${fmt(failedNow.map((f) => f.id))}\n` +
          (canceledCount > 0 ? `Pendentes (retomáveis): ${canceledCount}` : ""),
        duration: 10000,
      },
    );
    setTimeout(() => setTerminalBatchProgress(null), 1200);
  }

  function retryFailedDownloads() {
    if (bulkDownloadBusy || bulkFailures.length === 0) return;
    const seed: TerminalEvent[] = bulkFailures.map((f) => ({
      id: f.id, filename: f.filename, at: f.at, status: "completed" as const,
    })) as unknown as TerminalEvent[];
    // Limpa falhas antes do retry para que a próxima rodada acumule só as novas.
    setBulkFailures([]);
    void downloadTerminalBatch(seed, { kind: "retry-failed" });
  }

  function clearBulkFailures() {
    setBulkFailures([]);
  }
  function clearBulkQueue() {
    setBulkQueue([]);
  }


  // Seleção múltipla + drawer + diálogos de auditoria e ações em lote
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [detailsId, setDetailsId] = usePersistedState<string | null>(`${persistBase}:detailsId`, null);
  const [bulkDialog, setBulkDialog] = useState<null | { action: "cancel" | "retry"; ids: string[] }>(null);
  const [bulkReasons, setBulkReasons] = useState<Record<string, string>>({});
  const [bulkBusy, setBulkBusy] = useState(false);
  const [auditDialogOpen, setAuditDialogOpen] = useState(false);
  const [auditSinceDays, setAuditSinceDays] = usePersistedState<number>(`${persistBase}:auditSinceDays`, 30);
  const [auditActorId, setAuditActorId] = usePersistedState<string>(`${persistBase}:auditActorId`, "");
  const [auditStatusesArr, setAuditStatusesArr] = usePersistedState<string[]>(`${persistBase}:auditStatuses`, []);
  const [auditKindsArr, setAuditKindsArr] = usePersistedState<string[]>(`${persistBase}:auditKinds`, []);
  const auditStatuses = useMemo(() => new Set(auditStatusesArr), [auditStatusesArr]);
  const auditKinds = useMemo(() => new Set(auditKindsArr), [auditKindsArr]);
  const setAuditStatuses = (fn: (prev: Set<string>) => Set<string>) =>
    setAuditStatusesArr(Array.from(fn(new Set(auditStatusesArr))));
  const setAuditKinds = (fn: (prev: Set<string>) => Set<string>) =>
    setAuditKindsArr(Array.from(fn(new Set(auditKindsArr))));
  const [auditBusy, setAuditBusy] = useState(false);

  // Drawer: paginação/busca/ordenação/filtros de transições e auditoria (persistidos)
  const [txSearch, setTxSearch] = usePersistedState<string>(`${persistBase}:txSearch`, "");
  const [txPage, setTxPage] = usePersistedState<number>(`${persistBase}:txPage`, 0);
  const [txSort, setTxSort] = usePersistedState<"asc" | "desc">(`${persistBase}:txSort`, "desc");
  const [txStatusArr, setTxStatusArr] = usePersistedState<string[]>(`${persistBase}:txStatuses`, []);
  const txStatusFilter = useMemo(() => new Set(txStatusArr), [txStatusArr]);
  const [auditSearch, setAuditSearch] = usePersistedState<string>(`${persistBase}:auditSearch`, "");
  const [auditPage, setAuditPage] = usePersistedState<number>(`${persistBase}:auditPage`, 0);
  const PAGE_SIZE = 10;

  // Preview do conteúdo (primeiras linhas) e cache por id
  const [previewFor, setPreviewFor] = useState<{ id: string; filename: string } | null>(null);
  const [previewCache, setPreviewCache] = useState<Record<string, { text: string; format: "csv" | "json" }>>({});
  const [previewBusy, setPreviewBusy] = useState(false);
  const [previewLimit, setPreviewLimit] = usePersistedState<number>(`${persistBase}:previewLimit`, 20);
  // Busca client-side dentro da amostra da prévia (rowsData filtrada por texto).
  const [previewSearch, setPreviewSearch] = useState<string>("");
  // Busca client-side dentro da amostra do diálogo de "prévia do download".
  const [selectedPreviewSearch, setSelectedPreviewSearch] = useState<string>("");
  // Nome de arquivo editável para o download da amostra filtrada / completa.
  // Sincronizado quando o diálogo abre (via effect) e resetado ao fechar.
  const [sampleFilename, setSampleFilename] = useState<string>("");

  // Presets nomeados para filtros/ordenação do drawer + limite da prévia
  type DrawerPreset = {
    name: string;
    txSearch: string;
    txSort: "asc" | "desc";
    txStatusArr: string[];
    auditSearch: string;
    previewLimit: number;
  };
  const [presets, setPresets] = usePersistedState<DrawerPreset[]>(
    `${persistBase}:presets`,
    [],
    parseDrawerPresets as (raw: string) => DrawerPreset[],
  );
  const applyPreset = (p: DrawerPreset) => {
    setTxSearch(p.txSearch);
    setTxSort(p.txSort);
    setTxStatusArr(p.txStatusArr);
    setAuditSearch(p.auditSearch);
    setPreviewLimit(p.previewLimit);
    setTxPage(0);
    setAuditPage(0);
    toast.success(`Preset "${p.name}" aplicado.`);
  };
  const saveCurrentPreset = () => {
    const name = window.prompt("Nome do preset:");
    if (!name?.trim()) return;
    const snapshot: DrawerPreset = {
      name: name.trim(),
      txSearch,
      txSort,
      txStatusArr: [...txStatusArr],
      auditSearch,
      previewLimit,
    };
    setPresets((prev) => {
      const filtered = prev.filter((p) => p.name !== snapshot.name);
      return [...filtered, snapshot];
    });
    toast.success(`Preset "${snapshot.name}" salvo.`);
  };
  const deletePreset = (name: string) => {
    if (!confirm(`Remover preset "${name}"?`)) return;
    setPresets((prev) => prev.filter((p) => p.name !== name));
  };

  // Seleção de colunas na prévia (chaves derivadas do arquivo, persistidas por job)
  const [previewCols, setPreviewCols] = useState<Record<string, string[]>>({});
  const togglePreviewCol = (jobId: string, col: string) => {
    setPreviewCols((prev) => {
      const cur = new Set(prev[jobId] ?? []);
      if (cur.has(col)) cur.delete(col);
      else cur.add(col);
      return { ...prev, [jobId]: Array.from(cur) };
    });
  };

  // Histórico de tentativas: busca, paginação, seleção e progresso de ações em lote
  const [attemptsSearch, setAttemptsSearch] = usePersistedState<string>(`${persistBase}:attemptsSearch`, "");
  const [attemptsPage, setAttemptsPage] = usePersistedState<number>(`${persistBase}:attemptsPage`, 0);
  const [selectedAttempts, setSelectedAttempts] = useState<Set<number>>(new Set());
  // Prévia CSV/JSON das tentativas selecionadas antes de confirmar o download.
  const [selectedPreview, setSelectedPreview] = useState<null | {
    format: "csv" | "json";
    rows: Array<Record<string, unknown>>;
    filename: string;
  }>(null);
  const ATTEMPTS_PAGE_SIZE = 5;
  // Filtros por status das tentativas (completed/failed/canceled/running/queued)
  const [attemptsStatusArr, setAttemptsStatusArr] = usePersistedState<string[]>(
    `${persistBase}:attemptsStatuses`,
    [],
  );
  const attemptsStatusFilter = useMemo(() => new Set(attemptsStatusArr), [attemptsStatusArr]);
  const toggleAttemptStatus = (s: string) => {
    setAttemptsStatusArr(
      attemptsStatusArr.includes(s)
        ? attemptsStatusArr.filter((x) => x !== s)
        : [...attemptsStatusArr, s],
    );
    setAttemptsPage(0);
  };
  // Colunas configuráveis para o CSV/JSON das tentativas
  const ATTEMPT_COL_DEFS: { key: string; label: string }[] = [
    { key: "attempt", label: "#Tentativa" },
    { key: "status", label: "Status" },
    { key: "started_at", label: "Data/hora início" },
    { key: "ended_at", label: "Data/hora fim" },
    { key: "duration_ms", label: "Duração (ms)" },
    { key: "triggered_by", label: "Fonte" },
    { key: "error_message", label: "Mensagem de erro" },
  ];
  const [attemptsColsArr, setAttemptsColsArr] = usePersistedState<string[]>(
    `${persistBase}:attemptsCols`,
    ATTEMPT_COL_DEFS.map((c) => c.key),
    parseAttemptCols,
  );
  const attemptsCols = useMemo(() => new Set(attemptsColsArr), [attemptsColsArr]);
  const toggleAttemptCol = (k: string) =>
    setAttemptsColsArr(
      attemptsColsArr.includes(k) ? attemptsColsArr.filter((x) => x !== k) : [...attemptsColsArr, k],
    );
  const projectAttempt = (a: {
    n: number;
    startedAt: string;
    endedAt: string | null;
    status: string;
    errorMessage: string | null;
    triggeredBy: string | null;
  }) => {
    const durMs = a.endedAt ? new Date(a.endedAt).getTime() - new Date(a.startedAt).getTime() : null;
    const full: Record<string, unknown> = {
      attempt: a.n,
      status: a.status,
      started_at: a.startedAt,
      ended_at: a.endedAt,
      duration_ms: durMs,
      triggered_by: a.triggeredBy,
      error_message: a.errorMessage,
    };
    const out: Record<string, unknown> = {};
    for (const c of ATTEMPT_COL_DEFS) if (attemptsCols.has(c.key)) out[c.key] = full[c.key];
    return out;
  };

  // Presets nomeados para o histórico de tentativas (busca/página/status/colunas)
  type AttemptsPreset = {
    name: string;
    search: string;
    page: number;
    statuses: string[];
    cols: string[];
  };
  const [attemptsPresets, setAttemptsPresets] = usePersistedState<AttemptsPreset[]>(
    `${persistBase}:attemptsPresets`,
    [],
    parseAttemptsPresets as (raw: string) => AttemptsPreset[],
  );
  const applyAttemptsPreset = (p: AttemptsPreset) => {
    setAttemptsSearch(p.search);
    setAttemptsPage(p.page);
    setAttemptsStatusArr([...p.statuses]);
    setAttemptsColsArr([...p.cols]);
    toast.success(`Preset "${p.name}" aplicado.`);
  };
  const saveAttemptsPreset = () => {
    const name = window.prompt("Nome do preset de tentativas:");
    if (!name?.trim()) return;
    const snap: AttemptsPreset = {
      name: name.trim(),
      search: attemptsSearch,
      page: attemptsPage,
      statuses: [...attemptsStatusArr],
      cols: [...attemptsColsArr],
    };
    setAttemptsPresets((prev) => [...prev.filter((x) => x.name !== snap.name), snap]);
    toast.success(`Preset "${snap.name}" salvo.`);
  };
  const deleteAttemptsPreset = (name: string) => {
    if (!confirm(`Remover preset "${name}"?`)) return;
    setAttemptsPresets((prev) => prev.filter((p) => p.name !== name));
  };

  // Dialog para personalizar nome de arquivo antes de baixar página atual
  const [filenameDialog, setFilenameDialog] = useState<null | {
    format: "csv" | "json";
    filename: string;
    rows: Array<Record<string, unknown>>;
  }>(null);

  // Drawer de detalhes de uma tentativa individual (payload completo)
  const [attemptDetailsFor, setAttemptDetailsFor] = useState<null | {
    n: number;
    startedAt: string;
    endedAt: string | null;
    status: string;
    errorMessage: string | null;
    triggeredBy: string | null;
  }>(null);
  const [bulkProgress, setBulkProgress] = useState<null | {
    total: number;
    ok: number;
    fail: number;
    canceled: number;
    currentId?: string;
    errors: Array<{ id: string; message: string }>;
  }>(null);
  // Confirmação explícita antes de re-tentar/cancelar em lote (checkbox)
  const [bulkConfirmed, setBulkConfirmed] = useState(false);

  /**
   * Copia um link que restaura o preset atual do drawer (busca/ordenação/
   * status das transições + limite da prévia). O destino aplica os
   * parâmetros via useUrlSync na montagem, sem precisar salvar o preset.
   */
  const copyPresetLink = async () => {
    if (typeof window === "undefined") return;
    const sp = new URLSearchParams();
    if (txSearch) sp.set(`${urlNs}.tx`, txSearch);
    sp.set(`${urlNs}.txs`, txSort);
    if (txStatusArr.length) sp.set(`${urlNs}.txst`, txStatusArr.join(","));
    sp.set(`${urlNs}.pl`, String(previewLimit));
    if (detailsId) sp.set(`${urlNs}.details`, detailsId);
    const url = `${window.location.origin}${window.location.pathname}?${sp.toString()}${window.location.hash}`;
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Link do preset copiado.", {
        description: "Ao abrir o link, filtros/ordenação e limite da prévia serão restaurados.",
      });
    } catch {
      toast.error("Falha ao copiar link do preset.");
    }
  };

  // Sincroniza estado persistido com a URL para deep-link compartilhável
  const urlNs = `ae_${kind}`;
  useUrlSync(
    urlNs,
    {
      mine: mineOnly,
      details: detailsId ?? "",
      tx: txSearch,
      txp: txPage,
      txs: txSort,
      txst: txStatusArr,
      au: auditSearch,
      aup: auditPage,
      d: auditSinceDays,
      actor: auditActorId,
      st: auditStatusesArr,
      kd: auditKindsArr,
      pl: previewLimit,
      ats: attemptsSearch,
      atp: attemptsPage,
      atst: attemptsStatusArr,
      atc: attemptsColsArr,
    },
    (p) => {
      if (p.mine !== undefined) setMineOnly(p.mine === "1");
      if (p.details) setDetailsId(p.details);
      if (p.tx !== undefined) setTxSearch(p.tx);
      if (p.txp !== undefined) setTxPage(Math.max(0, Number(p.txp) || 0));
      if (p.txs !== undefined) setTxSort(p.txs === "asc" ? "asc" : "desc");
      if (p.txst !== undefined) setTxStatusArr(p.txst ? p.txst.split(",").filter(Boolean) : []);
      if (p.au !== undefined) setAuditSearch(p.au);
      if (p.aup !== undefined) setAuditPage(Math.max(0, Number(p.aup) || 0));
      if (p.d !== undefined) setAuditSinceDays(Math.max(1, Number(p.d) || 30));
      if (p.actor !== undefined) setAuditActorId(p.actor);
      if (p.st !== undefined) setAuditStatusesArr(p.st ? p.st.split(",").filter(Boolean) : []);
      if (p.kd !== undefined) setAuditKindsArr(p.kd ? p.kd.split(",").filter(Boolean) : []);
      if (p.pl !== undefined) setPreviewLimit(Math.max(1, Number(p.pl) || 20));
      if (p.ats !== undefined) setAttemptsSearch(p.ats);
      if (p.atp !== undefined) setAttemptsPage(Math.max(0, Number(p.atp) || 0));
      if (p.atst !== undefined) setAttemptsStatusArr(p.atst ? p.atst.split(",").filter(Boolean) : []);
      if (p.atc !== undefined && p.atc)
        setAttemptsColsArr(p.atc.split(",").filter(Boolean));
    },
  );


  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => setCurrentUserId(data.user?.id ?? null));
  }, []);

  useEffect(() => {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(storageKey, mineOnly ? "1" : "0");
    }
  }, [mineOnly, storageKey]);

  const queryKey = ["admin", "exports", kind, connectionId, mineOnly];
  const q = useQuery({
    queryKey,
    queryFn: () => listFn({ data: { connectionId, kind, limit: 20, mine: mineOnly } }),
    refetchInterval: realtime === "live" ? false : 4000,
  });

  const detailsQuery = useQuery({
    queryKey: ["admin", "export-details", detailsId],
    queryFn: () => detailsFn({ data: { id: detailsId as string } }),
    enabled: !!detailsId,
    refetchInterval: (dq) => {
      const s = (dq.state.data as any)?.job?.status;
      return s === "running" || s === "queued" ? 3000 : false;
    },
  });

  useEffect(() => {
    const rows = (q.data ?? []) as any[];
    for (const r of rows) {
      const key = `${r.id}:${r.status}:${r.finished_at ?? ""}`;
      if (notifiedRef.current.get(r.id) === key) continue;
      const prev = notifiedRef.current.get(r.id);
      notifiedRef.current.set(r.id, key);
      if (currentUserId && r.user_id && r.user_id !== currentUserId) continue;
      if (!prev) continue;
      const isTerminal = r.status === "failed" || r.status === "canceled" || r.status === "completed";
      const shortId = String(r.id).slice(0, 8);
      const idAndStatus = `Job #${shortId} · status: ${r.status}`;
      // Progresso em tempo real para jobs recém-reexecutados: emite toast em
      // cada transição (queued/running) e libera o rastreio ao terminar.
      const tracked = retryTrackedRef.current.get(r.id);
      if (tracked && tracked !== r.status && (r.status === "queued" || r.status === "running")) {
        retryTrackedRef.current.set(r.id, r.status);
        toast.info(`Reexecução em andamento — #${shortId}`, {
          description: `Estado atual: ${r.status}.`,
          duration: 3500,
        });
      }
      if (isTerminal && tracked) {
        retryTrackedRef.current.delete(r.id);
        toast[r.status === "completed" ? "success" : r.status === "failed" ? "error" : "info"](
          `Reexecução ${r.status} — #${shortId}`,
          { description: `Job ${r.id}`, duration: 5000 },
        );
      }
      if (isTerminal) {
        setTerminalUnread((cur) => {
          if (cur.some((t) => t.id === r.id && t.status === r.status)) return cur;
          const next: TerminalEvent = {
            id: r.id,
            status: r.status,
            filename: r.filename ?? `${r.kind}/${r.format}`,
            finishedAt: r.finished_at ?? null,
            at: Date.now(),
          };
          return [next, ...cur].slice(0, 20);
        });
      }
      const copyIdAction = {
        label: "Copiar ID",
        onClick: () => {
          navigator.clipboard?.writeText(String(r.id));
          toast.success("Job ID copiado.");
        },
      };
      if (r.status === "failed") {
        toast.error(`Export ${r.kind}/${r.format} falhou — #${shortId}`, {
          description: `${idAndStatus}${r.error_message ? ` · ${r.error_message}` : ""}`,
          duration: 12000,
          action: { label: "Re-tentar", onClick: () => retry(r.id) },
          cancel: copyIdAction,
        });
      } else if (r.status === "canceled") {
        toast.warning(`Export ${r.kind}/${r.format} cancelado — #${shortId}`, {
          description: `${idAndStatus}${r.error_message ? ` · ${r.error_message}` : ""}`,
          duration: 8000,
          cancel: copyIdAction,
        });
      } else if (r.status === "completed") {
        const exp = expiryLabel(r.finished_at);
        if (exp.expired) {
          toast.warning(`Link expirou — #${shortId} (${r.filename})`, {
            description: `${idAndStatus} · Clique em Re-gerar para produzir um novo export.`,
            duration: 10000,
            action: { label: "Re-gerar", onClick: () => retry(r.id) },
            cancel: copyIdAction,
          });
        } else {
          toast.success(`Export pronto — #${shortId} (${r.filename})`, {
            description: `${idAndStatus} · ${r.row_count} linhas · ${exp.text}`,
            duration: 10000,
            action: {
              label: "Baixar",
              onClick: () => {
                downloadFromRow(dlFn, r.id, r.filename).catch((e) =>
                  toast.error(e instanceof Error ? e.message : "Falha ao baixar"),
                );
              },
            },
            cancel: copyIdAction,
          });
        }
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q.data, currentUserId]);

  useEffect(() => {
    const invalidate = () => {
      queryClient.invalidateQueries({ queryKey });
      if (detailsId) queryClient.invalidateQueries({ queryKey: ["admin", "export-details", detailsId] });
    };
    const channels: any[] = [];

    // 1) jobs deste contexto (connection_id) — para timeline/audit/suppressed
    const chConn = supabase
      .channel(`admin-exports-${kind}-${connectionId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "admin_export_jobs",
          filter: `connection_id=eq.${connectionId}`,
        },
        invalidate,
      )
      .subscribe((status) => {
        if (status === "SUBSCRIBED") setRealtime("live");
        else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") setRealtime("offline");
      });
    channels.push(chConn);

    // 2) jobs do usuário atual (inclui exports_audit com connection_id=null)
    if (currentUserId) {
      const chUser = supabase
        .channel(`admin-exports-user-${currentUserId}-${kind}`)
        .on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: "admin_export_jobs",
            filter: `user_id=eq.${currentUserId}`,
          },
          invalidate,
        )
        .subscribe();
      channels.push(chUser);
    }

    return () => {
      for (const ch of channels) supabase.removeChannel(ch);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connectionId, kind, mineOnly, detailsId, currentUserId]);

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
      await downloadFromRow(dlFn, id, filename);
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
    const reason = window.prompt("Motivo da re-tentativa (opcional):", "") ?? undefined;
    setRetrying(id);
    // Marca o job como "rastreado" para emitir toasts intermediários
    // (queued/running) até o próximo estado terminal.
    retryTrackedRef.current.set(id, "pending");
    try {
      await retryFn({ data: { id, reason: reason || undefined } });
      const shortId = String(id).slice(0, 8);
      toast.info(`Reexecução enfileirada — #${shortId}`, {
        description: `Job ${id} · aguardando estados: queued → running → conclusão.`,
        duration: 6000,
      });
      q.refetch();
    } catch (e) {
      retryTrackedRef.current.delete(id);
      toast.error(e instanceof Error ? e.message : "Falha ao re-tentar");
    } finally {
      setRetrying(null);
    }
  };


  const cancel = async (id: string) => {
    const reason = window.prompt("Motivo do cancelamento (opcional):", "") ?? undefined;
    if (reason === undefined) return;
    setCanceling(id);
    try {
      await cancelFn({ data: { id, reason: reason || undefined } });
      toast.success("Cancelamento registrado.");
      q.refetch();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao cancelar");
    } finally {
      setCanceling(null);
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

  /**
   * Copia um link compartilhável do painel: quando `id` for informado, abre o
   * drawer daquele job automaticamente no destino. A URL preserva o namespace
   * `ae_<kind>` para não colidir com outros painéis na mesma rota.
   */
  const copyShareLink = async (id?: string, opts?: { finishedAt?: string | null }) => {
    if (typeof window === "undefined") return;
    const sp = new URLSearchParams(window.location.search);
    if (id) sp.set(`${urlNs}.details`, id);
    const url = `${window.location.origin}${window.location.pathname}?${sp.toString()}${window.location.hash}`;
    try {
      await navigator.clipboard.writeText(url);
      const exp = opts?.finishedAt ? expiryLabel(opts.finishedAt).text : null;
      toast.success("Link copiado.", { description: exp ? `Download ${exp}.` : "Link do painel copiado." });
    } catch {
      toast.error("Falha ao copiar link.");
    }
  };

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(`${label} copiado.`);
    } catch {
      toast.error(`Falha ao copiar ${label.toLowerCase()}.`);
    }
  };
  const expiresAtIso = (finishedAt: string | null): string | null => {
    if (!finishedAt) return null;
    return new Date(new Date(finishedAt).getTime() + DOWNLOAD_TTL_HOURS * 3600 * 1000).toISOString();
  };

  const openPreview = async (id: string, filename: string) => {
    setPreviewFor({ id, filename });
    if (previewCache[id]) return;
    setPreviewBusy(true);
    try {
      const out = await fetchExportText(dlFn, id);
      setPreviewCache((p) => ({ ...p, [id]: out }));
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Falha ao carregar prévia";
      toast.error(msg === "download_expired" ? "Link expirado — clique em Re-gerar para produzir um novo export." : msg);
      setPreviewFor(null);
    } finally {
      setPreviewBusy(false);
    }
  };

  const rows = (q.data ?? []) as Array<any>;

  // Métricas agregadas dos últimos N jobs (atualizadas em tempo real via q.data).
  const metrics = useMemo(() => {
    const total = rows.length;
    const by: Record<string, number> = { completed: 0, failed: 0, canceled: 0, running: 0, queued: 0 };
    let sumMs = 0, sumN = 0;
    const perStatus: Record<string, { sum: number; n: number }> = {};
    for (const r of rows) {
      const st = String(r.status || "");
      if (by[st] != null) by[st] += 1;
      const start = r.started_at ? new Date(r.started_at).getTime() : (r.created_at ? new Date(r.created_at).getTime() : null);
      const end = r.finished_at ? new Date(r.finished_at).getTime() : null;
      if (start && end && end >= start) {
        const d = end - start;
        sumMs += d; sumN += 1;
        (perStatus[st] ??= { sum: 0, n: 0 }).sum += d;
        perStatus[st].n += 1;
      }
    }
    const terminal = by.completed + by.failed + by.canceled;
    const successRate = terminal > 0 ? (by.completed / terminal) * 100 : 0;
    const failureRate = terminal > 0 ? (by.failed / terminal) * 100 : 0;
    const avgMs = sumN > 0 ? sumMs / sumN : 0;
    const avgPerStatus = Object.fromEntries(
      Object.entries(perStatus).map(([k, v]) => [k, v.n ? v.sum / v.n : 0]),
    );
    return { total, by, successRate, failureRate, avgMs, avgPerStatus };
  }, [rows]);

  const fmtDur = (ms: number) => {
    if (!ms || !isFinite(ms)) return "—";
    if (ms < 1000) return `${Math.round(ms)}ms`;
    const s = ms / 1000;
    if (s < 60) return `${s.toFixed(1)}s`;
    const m = s / 60;
    if (m < 60) return `${m.toFixed(1)}min`;
    return `${(m / 60).toFixed(1)}h`;
  };

  // Selection helpers
  const toggleRow = (id: string, checked: boolean) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  };
  const selectableIds = useMemo(
    () => rows.filter((r) => !currentUserId || r.user_id === currentUserId).map((r) => r.id),
    [rows, currentUserId],
  );
  const cancelableSelected = useMemo(
    () => rows.filter((r) => selected.has(r.id) && (r.status === "queued" || r.status === "running")),
    [rows, selected],
  );
  const retryableSelected = useMemo(
    () =>
      rows.filter(
        (r) =>
          selected.has(r.id) && (r.status === "failed" || r.status === "canceled" || r.status === "completed"),
      ),
    [rows, selected],
  );

  const openBulk = (action: "cancel" | "retry") => {
    const ids = action === "cancel" ? cancelableSelected.map((r) => r.id) : retryableSelected.map((r) => r.id);
    if (ids.length === 0) {
      toast.error(`Nenhum job selecionado é elegível para ${action === "cancel" ? "cancelar" : "re-tentar"}.`);
      return;
    }
    const initial: Record<string, string> = {};
    ids.forEach((id) => (initial[id] = ""));
    setBulkReasons(initial);
    setBulkConfirmed(false);
    setBulkDialog({ action, ids });
  };

  const submitBulk = async () => {
    if (!bulkDialog) return;
    setBulkBusy(true);
    const action = bulkDialog.action;
    const ids = bulkDialog.ids;
    setBulkProgress({ total: ids.length, ok: 0, fail: 0, canceled: 0, errors: [] });
    const fn = action === "cancel" ? bulkCancelFn : bulkRetryFn;
    try {
      // Processa item a item para conseguirmos exibir progresso em tempo real
      // (contagem de sucesso/falha/cancelamento) e o job atual sendo tratado.
      for (const id of ids) {
        setBulkProgress((prev) => (prev ? { ...prev, currentId: id } : prev));
        const reason = bulkReasons[id]?.trim() || undefined;
        try {
          const out: any = await fn({ data: { items: [{ id, reason }] } });
          const res = (out?.results ?? [])[0];
          if (res?.ok) {
            setBulkProgress((prev) =>
              prev
                ? {
                    ...prev,
                    ok: prev.ok + 1,
                    canceled: action === "cancel" ? prev.canceled + 1 : prev.canceled,
                  }
                : prev,
            );
          } else {
            const message = res?.error ?? "erro desconhecido";
            setBulkProgress((prev) =>
              prev ? { ...prev, fail: prev.fail + 1, errors: [...prev.errors, { id, message }] } : prev,
            );
          }
        } catch (err) {
          const message = err instanceof Error ? err.message : "falha na chamada";
          setBulkProgress((prev) =>
            prev ? { ...prev, fail: prev.fail + 1, errors: [...prev.errors, { id, message }] } : prev,
          );
        }
      }
      // Snapshot final para o toast (funcional-safe pois setState é assíncrono)
      let okFinal = 0;
      let failFinal = 0;
      setBulkProgress((prev) => {
        if (prev) {
          okFinal = prev.ok;
          failFinal = prev.fail;
        }
        return prev;
      });
      // aguarda o flush do state acima
      await new Promise((r) => setTimeout(r, 0));
      if (failFinal === 0) toast.success(`${okFinal} job(s) processado(s).`);
      else toast.warning(`${okFinal} ok · ${failFinal} com erro. Veja detalhes no painel de progresso.`);
      q.refetch();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha na ação em lote");
    } finally {
      setBulkBusy(false);
    }
  };

  /** Fecha o diálogo de lote e limpa o painel de progresso. */
  const closeBulk = () => {
    setBulkDialog(null);
    setSelected(new Set());
    setBulkProgress(null);
    setBulkConfirmed(false);
  };

  // Validação client-side dos filtros do export de auditoria
  const auditValidation = useMemo(() => {
    const errors: string[] = [];
    const warnings: string[] = [];
    if (!Number.isFinite(auditSinceDays) || auditSinceDays < 1) {
      errors.push("Informe um intervalo válido (mínimo 1 dia).");
    } else if (auditSinceDays > MAX_AUDIT_DAYS) {
      errors.push(`Intervalo máximo é ${MAX_AUDIT_DAYS} dias.`);
    } else if (auditSinceDays > 90) {
      warnings.push(
        `Intervalo grande (${auditSinceDays} dias) pode ultrapassar o limite do servidor (~${AUDIT_ROW_LIMIT_HINT} linhas). Se falhar, reduza o intervalo ou filtre por status/tipo.`,
      );
    }
    const actor = auditActorId.trim();
    if (actor && !UUID_RE.test(actor)) {
      errors.push("Ator deve ser um UUID válido (ou deixe em branco).");
    }
    return { errors, warnings, ok: errors.length === 0 };
  }, [auditSinceDays, auditActorId]);

  const submitAuditExport = async (format: "csv" | "json") => {
    if (!auditValidation.ok) {
      toast.error(auditValidation.errors[0]);
      return;
    }
    setAuditBusy(true);
    try {
      await enqueueAuditFn({
        data: {
          format,
          sinceHours: Math.max(1, auditSinceDays) * 24,
          actorId: auditActorId.trim() || undefined,
          statuses: auditStatuses.size > 0 ? (Array.from(auditStatuses) as any) : undefined,
          exportKinds: auditKinds.size > 0 ? (Array.from(auditKinds) as any) : undefined,
        },
      });
      toast.success(`Export ${format.toUpperCase()} do histórico de auditoria enfileirado.`);
      setAuditDialogOpen(false);
      q.refetch();
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Falha ao enfileirar auditoria";
      const overLimit = /limit|too many|max.*rows|exceed/i.test(msg);
      toast.error(msg, {
        description: overLimit
          ? `Reduza o intervalo (< ${auditSinceDays} dias), informe um ator específico ou filtre por status/tipo para ficar abaixo de ~${AUDIT_ROW_LIMIT_HINT} linhas.`
          : undefined,
        duration: 10000,
      });
    } finally {
      setAuditBusy(false);
    }
  };






  const details: any = detailsQuery.data;

  // Rehidrata seleção de tentativas ao abrir o drawer, respeitando a expiração
  // do link (finished_at + 24h). Persiste as mudanças enquanto a seleção estiver
  // dentro da janela — se expirou, limpa o storage e a seleção.
  useEffect(() => {
    if (!detailsId) {
      setSelectedAttempts(new Set());
      return;
    }
    try {
      const raw = window.localStorage.getItem(`${persistBase}:selectedAttempts`);
      const ids = hydrateSelectedAttempts(raw, detailsId, Date.now());
      if (ids.length > 0) setSelectedAttempts(new Set(ids));
      else if (raw) window.localStorage.removeItem(`${persistBase}:selectedAttempts`);
    } catch {
      /* ignore */
    }
  }, [detailsId, persistBase]);
  useEffect(() => {
    if (!detailsId) return;
    try {
      if (selectedAttempts.size === 0) {
        window.localStorage.removeItem(`${persistBase}:selectedAttempts`);
        return;
      }
      const finishedAt = details?.job?.finished_at ?? null;
      const base = finishedAt ? new Date(finishedAt).getTime() : Date.now();
      const expiresAt = base + DOWNLOAD_TTL_HOURS * 3600 * 1000;
      if (expiresAt <= Date.now()) {
        window.localStorage.removeItem(`${persistBase}:selectedAttempts`);
        return;
      }
      window.localStorage.setItem(
        `${persistBase}:selectedAttempts`,
        JSON.stringify({ jobId: detailsId, ids: Array.from(selectedAttempts), expiresAt }),
      );
    } catch {
      /* ignore */
    }
  }, [selectedAttempts, detailsId, details?.job?.finished_at, persistBase]);


  return (
    <>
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
            {terminalUnread.length > 0 && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-6 gap-1 px-2 text-[10px]"
                title="Ver terminações recentes"
                onClick={() => setTerminalOpen((o) => !o)}
                data-testid="exports-terminal-unread"
              >
                <Badge variant="destructive" className="px-1 text-[10px]">
                  {terminalUnread.length}
                </Badge>
                <span className="text-muted-foreground">novos</span>
              </Button>
            )}
            <div className="ml-3 flex items-center gap-2">
              <Switch id={`mine-${kind}`} checked={mineOnly} onCheckedChange={setMineOnly} />
              <Label htmlFor={`mine-${kind}`} className="text-xs text-muted-foreground">
                Só os meus
              </Label>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => enqueue("csv")} disabled={busy}>
              <FileSpreadsheet className="mr-2 h-4 w-4" /> Gerar CSV
            </Button>
            <Button variant="outline" size="sm" onClick={() => enqueue("json")} disabled={busy}>
              <FileJson className="mr-2 h-4 w-4" /> Gerar JSON
            </Button>
            <Button variant="secondary" size="sm" onClick={() => setAuditDialogOpen(true)}>
              <History className="mr-2 h-4 w-4" /> Exportar auditoria
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => copyShareLink()}
              title="Copiar link com filtros/paginação atuais"
            >
              <Link2 className="h-4 w-4" />
            </Button>
            <Button variant="ghost" size="sm" onClick={() => q.refetch()}>
              <RefreshCw className={"h-4 w-4 " + (q.isFetching ? "animate-spin" : "")} />
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {/* Métricas agregadas dos últimos jobs (tempo real). */}
          <div
            data-testid="exports-metrics"
            className="mb-4 grid grid-cols-2 gap-2 rounded-md border bg-muted/30 p-3 text-xs sm:grid-cols-4"
          >
            <div>
              <div className="text-muted-foreground">Últimos jobs</div>
              <div className="font-semibold" data-testid="exports-metrics-total">{metrics.total}</div>
            </div>
            <div>
              <div className="text-muted-foreground">Taxa de sucesso</div>
              <div className="font-semibold text-emerald-600" data-testid="exports-metrics-success">
                {metrics.successRate.toFixed(1)}%
              </div>
            </div>
            <div>
              <div className="text-muted-foreground">Taxa de falha</div>
              <div className="font-semibold text-red-600" data-testid="exports-metrics-failure">
                {metrics.failureRate.toFixed(1)}%
              </div>
            </div>
            <div>
              <div className="text-muted-foreground">Tempo médio</div>
              <div className="font-semibold" data-testid="exports-metrics-avg" title={
                Object.entries(metrics.avgPerStatus).map(([k, v]) => `${k}: ${fmtDur(v as number)}`).join(" · ") || "sem dados"
              }>
                {fmtDur(metrics.avgMs)}
              </div>
            </div>
          </div>

          {terminalOpen && terminalUnread.length > 0 && (() => {
            const cutoff = Date.now() - terminalWindowMin * 60_000;
            const searchTerm = terminalSearch.trim().toLowerCase();
            const filtered = terminalUnread
              .filter(
                (t) =>
                  t.at >= cutoff &&
                  (terminalStatusFilter === "all" || t.status === terminalStatusFilter) &&
                  (searchTerm === "" ||
                    t.id.toLowerCase().includes(searchTerm) ||
                    t.filename.toLowerCase().includes(searchTerm)),
              )
              .slice()
              .sort((a, b) => {
                if (terminalSort === "jobid") return a.id.localeCompare(b.id);
                if (terminalSort === "filename") return a.filename.localeCompare(b.filename);
                return b.at - a.at; // recent
              });
            const filteredIds = new Set(filtered.map((f) => `${f.id}:${f.at}`));
            const markFilteredRead = () =>
              setTerminalUnread((prev) => prev.filter((t) => !filteredIds.has(`${t.id}:${t.at}`)));
            return (
              <div
                className="mb-3 space-y-2 rounded-md border bg-muted/30 p-2 text-xs"
                data-testid="exports-terminal-panel"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">Terminações recentes ({filtered.length}/{terminalUnread.length})</span>
                  <Select value={terminalStatusFilter} onValueChange={(v) => setTerminalStatusFilter(v as any)}>
                    <SelectTrigger className="h-7 w-32 text-[11px]" data-testid="exports-terminal-status">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">Todos</SelectItem>
                      <SelectItem value="completed">Concluídos</SelectItem>
                      <SelectItem value="failed">Falha</SelectItem>
                      <SelectItem value="canceled">Cancelado</SelectItem>
                    </SelectContent>
                  </Select>
                  <Select value={String(terminalWindowMin)} onValueChange={(v) => setTerminalWindowMin(Number(v))}>
                    <SelectTrigger className="h-7 w-32 text-[11px]" data-testid="exports-terminal-window">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="15">Últimos 15 min</SelectItem>
                      <SelectItem value="60">Última hora</SelectItem>
                      <SelectItem value="360">Últimas 6 horas</SelectItem>
                      <SelectItem value="1440">Últimas 24 horas</SelectItem>
                    </SelectContent>
                  </Select>
                  <Select value={terminalSort} onValueChange={(v) => setTerminalSort(v as any)}>
                    <SelectTrigger className="h-7 w-36 text-[11px]" data-testid="exports-terminal-sort">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="recent">Mais recentes</SelectItem>
                      <SelectItem value="jobid">Por Job ID</SelectItem>
                      <SelectItem value="filename">Por arquivo</SelectItem>
                    </SelectContent>
                  </Select>
                  <Input
                    value={terminalSearch}
                    onChange={(e) => setTerminalSearch(e.target.value)}
                    placeholder="Buscar Job ID / arquivo"
                    className="h-7 w-44 text-[11px]"
                    data-testid="exports-terminal-search"
                  />
                  <div className="ml-auto flex flex-wrap items-center gap-1">
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 px-2 text-[11px]"
                      disabled={filtered.length === 0}
                      data-testid="exports-terminal-select-all"
                      onClick={() => {
                        setTerminalSelected((prev) => {
                          const next = new Set(prev);
                          for (const f of filtered) next.add(`${f.id}:${f.at}`);
                          return next;
                        });
                      }}
                      title="Selecionar todos os itens visíveis"
                    >
                      Selecionar visíveis
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-[11px]"
                      disabled={terminalSelected.size === 0}
                      data-testid="exports-terminal-clear-selection"
                      onClick={() => setTerminalSelected(new Set())}
                      title="Limpar seleção"
                    >
                      Limpar seleção
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 px-2 text-[11px]"
                      disabled={terminalSelected.size === 0}
                      data-testid="exports-terminal-retry-bulk"
                      onClick={() => {
                        const items = filtered.filter((t) => terminalSelected.has(`${t.id}:${t.at}`));
                        if (items.length > 0) setRetryConfirm(items);
                      }}
                      title="Reexecutar itens selecionados"
                    >
                      <RotateCcw className="mr-1 h-3 w-3" />
                      Reexecutar selecionados ({terminalSelected.size})
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 px-2 text-[11px]"
                      disabled={terminalSelected.size === 0 || bulkDownloadBusy}
                      data-testid="exports-terminal-download-bulk"
                      onClick={() => {
                        const items = filtered.filter(
                          (t) => terminalSelected.has(`${t.id}:${t.at}`) && t.status === "completed",
                        );
                        void downloadTerminalBatch(items);
                      }}
                      title="Baixar exports completos dos jobs selecionados (sequencial)"
                    >
                      <Download className="mr-1 h-3 w-3" />
                      {bulkDownloadBusy ? "Baixando…" : `Baixar completo (${terminalSelected.size})`}
                    </Button>
                    {bulkDownloadBusy && (
                      <Button
                        size="sm"
                        variant="destructive"
                        className="h-7 px-2 text-[11px]"
                        onClick={cancelBulkDownload}
                        data-testid="exports-terminal-download-cancel"
                        title="Cancelar download em lote"
                      >
                        <X className="mr-1 h-3 w-3" />
                        Cancelar
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-[11px]"
                      onClick={markFilteredRead}
                      disabled={filtered.length === 0}
                      data-testid="exports-terminal-mark-filtered-read"
                      title="Marcar como lidos os itens visíveis no filtro atual"
                    >
                      Marcar filtrados como lidos
                    </Button>
                    <Button size="sm" variant="ghost" className="h-7 px-2 text-[11px]" onClick={() => setTerminalUnread([])}>
                      Limpar
                    </Button>
                    <Button size="sm" variant="ghost" className="h-7 px-2 text-[11px]" onClick={() => setTerminalOpen(false)}>
                      Fechar
                    </Button>
                  </div>
                </div>
                {terminalBatchProgress && terminalBatchProgress.totalOriginal > 0 && (
                  <div className="mb-2 space-y-1" data-testid="exports-terminal-progress">
                    <div className="flex items-center justify-between text-[10px] text-muted-foreground">
                      <span>
                        Progresso {terminalBatchProgress.done}/{terminalBatchProgress.totalOriginal}
                        {terminalBatchProgress.total > 0 && ` · restantes: ${terminalBatchProgress.total}`}
                      </span>
                      <span>
                        {Math.round((terminalBatchProgress.done / terminalBatchProgress.totalOriginal) * 100)}%
                      </span>
                    </div>
                    <Progress
                      value={(terminalBatchProgress.done / terminalBatchProgress.totalOriginal) * 100}
                      className="h-1.5"
                    />
                  </div>
                )}
                {/* Banner de retomada: fila persistida remanescente sem execução ativa. */}
                {!bulkDownloadBusy && bulkQueue.length > 0 && (
                  <div
                    className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded border border-amber-500/40 bg-amber-500/10 p-2 text-xs"
                    data-testid="exports-terminal-resume-banner"
                  >
                    <span>
                      <strong>{bulkQueue.length}</strong> job(s) pendente(s) na fila anterior. Retome
                      o download em lote de onde parou.
                    </span>
                    <div className="flex items-center gap-1">
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 px-2 text-[11px]"
                        onClick={() => void downloadTerminalBatch(null)}
                        data-testid="exports-terminal-resume"
                      >
                        <Download className="mr-1 h-3 w-3" /> Retomar ({bulkQueue.length})
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-[11px]"
                        onClick={clearBulkQueue}
                      >
                        Descartar
                      </Button>
                    </div>
                  </div>
                )}
                {/* Detalhamento de falhas do batch com retry seletivo. */}
                {bulkFailures.length > 0 && (
                  <div
                    className="mb-2 rounded border border-destructive/40 bg-destructive/5 p-2"
                    data-testid="exports-terminal-failures"
                  >
                    <div className="mb-1 flex items-center justify-between">
                      <span className="text-xs font-medium text-destructive">
                        Falhas do lote ({bulkFailures.length})
                      </span>
                      <div className="flex items-center gap-1">
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 px-2 text-[11px]"
                          onClick={retryFailedDownloads}
                          disabled={bulkDownloadBusy}
                          data-testid="exports-terminal-retry-failed"
                        >
                          <RotateCcw className="mr-1 h-3 w-3" />
                          Tentar novamente falhas
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-[11px]"
                          onClick={clearBulkFailures}
                        >
                          Descartar
                        </Button>
                      </div>
                    </div>
                    <ul className="max-h-40 space-y-0.5 overflow-y-auto text-[11px]">
                      {bulkFailures.map((f, i) => (
                        <li
                          key={`${f.id}:${i}`}
                          className="flex flex-wrap items-baseline gap-2 border-t border-destructive/20 py-1 first:border-t-0"
                        >
                          <code className="font-mono text-[10px]">#{f.id.slice(0, 8)}</code>
                          <span className="truncate opacity-80">{f.filename}</span>
                          <span className="text-destructive/90">— {f.reason}</span>
                          <span className="ml-auto text-[10px] opacity-60">
                            {new Date(f.at).toLocaleTimeString("pt-BR")}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {bulkRunHistory.length > 0 && (
                  <div className="mb-2 flex items-center justify-between rounded border bg-muted/40 p-1.5 text-[11px]">
                    <span className="opacity-80">
                      {bulkRunHistory.length} rodada(s) de batch/retry registradas
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 px-2 text-[11px]"
                      onClick={() => setBulkHistoryOpen(true)}
                      data-testid="exports-bulk-history-open"
                    >
                      Ver histórico
                    </Button>
                  </div>
                )}
                <ul className="max-h-56 divide-y overflow-y-auto rounded border bg-background">
                  {filtered.map((t) => {
                    const key = `${t.id}:${t.at}`;
                    const selected = terminalSelected.has(key);
                    return (
                    <li key={key} className="flex flex-wrap items-center gap-2 p-1.5" data-testid="exports-terminal-item">
                      <input
                        type="checkbox"
                        checked={selected}
                        onChange={(e) => {
                          setTerminalSelected((prev) => {
                            const next = new Set(prev);
                            if (e.target.checked) next.add(key);
                            else next.delete(key);
                            return next;
                          });
                        }}
                        className="h-3.5 w-3.5"
                        aria-label="Selecionar terminação"
                        data-testid="exports-terminal-select"
                      />
                      <Badge
                        variant={t.status === "completed" ? "default" : t.status === "failed" ? "destructive" : "outline"}
                        className="text-[10px]"
                      >
                        {t.status}
                      </Badge>
                      <span className="font-mono text-[10px] text-muted-foreground">#{t.id.slice(0, 8)}</span>
                      <span className="truncate text-[11px]">{t.filename}</span>
                      <span className="ml-auto text-[10px] text-muted-foreground">
                        {new Date(t.at).toLocaleTimeString("pt-BR")}
                      </span>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-6 px-2 text-[10px]"
                        title="Copiar Job ID"
                        onClick={() => copyText(t.id, "Job ID")}
                      >
                        <Hash className="h-3 w-3" />
                      </Button>
                      {t.status === "completed" && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-6 px-2 text-[10px]"
                          data-testid="exports-terminal-download-full"
                          title="Baixar o export completo deste job"
                          onClick={() =>
                            download(t.id, t.filename).catch((e) =>
                              toast.error(e instanceof Error ? e.message : "Falha ao baixar"),
                            )
                          }
                        >
                          <Download className="h-3 w-3" />
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-6 px-2 text-[10px]"
                        disabled={retrying === t.id}
                        onClick={() => setRetryConfirm([t])}
                        data-testid="exports-terminal-retry"
                      >
                        <RotateCcw className={"mr-1 h-3 w-3 " + (retrying === t.id ? "animate-spin" : "")} />
                        Reexecutar
                      </Button>
                    </li>
                    );
                  })}
                  {filtered.length === 0 && (
                    <li className="p-2 text-[11px] text-muted-foreground">
                      Nenhuma terminação no filtro atual.
                    </li>
                  )}
                </ul>
              </div>
            );
          })()}


          {selected.size > 0 && (
            <div className="mb-3 flex flex-wrap items-center gap-2 rounded-md border bg-muted/40 p-2 text-xs">
              <span>
                <strong>{selected.size}</strong> selecionado(s)
              </span>
              <Button
                size="sm"
                variant="outline"
                onClick={() => openBulk("retry")}
                disabled={retryableSelected.length === 0}
              >
                <RotateCcw className="mr-1 h-3 w-3" /> Re-tentar em lote ({retryableSelected.length})
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => openBulk("cancel")}
                disabled={cancelableSelected.length === 0}
              >
                <X className="mr-1 h-3 w-3" /> Cancelar em lote ({cancelableSelected.length})
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>
                Limpar seleção
              </Button>
            </div>
          )}

          {rows.length === 0 && (
            <div className="text-sm text-muted-foreground">
              {mineOnly
                ? "Você ainda não gerou exports neste contexto. Use os botões acima para gerar CSV/JSON em background."
                : "Nenhum export gerado ainda. Use os botões acima para gerar CSV/JSON em background — o status atualiza automaticamente."}
            </div>
          )}

          {rows.length > 0 && (
            <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <Button
                size="sm"
                variant="outline"
                onClick={() => setSelected(new Set(selectableIds))}
                disabled={selectableIds.length === 0 || selectableIds.every((id) => selected.has(id))}
              >
                Selecionar tudo ({selectableIds.length})
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setSelected(new Set())}
                disabled={selected.size === 0}
              >
                Limpar seleção
              </Button>
              <span className="ml-1">apenas jobs próprios são elegíveis para ações em lote</span>
            </div>
          )}


          <ul className="divide-y">
            {rows.map((r) => {
              const exp = expiryLabel(r.finished_at, now);
              const isRunning = r.status === "queued" || r.status === "running";
              const failed = r.status === "failed";
              const completed = r.status === "completed";
              const canceled = r.status === "canceled";
              const mine = currentUserId && r.user_id === currentUserId;
              return (
                <li key={r.id} className="py-2 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <Checkbox
                      checked={selected.has(r.id)}
                      onCheckedChange={(v) => toggleRow(r.id, !!v)}
                      disabled={!mine}
                      aria-label="Selecionar job"
                    />
                    <Badge
                      variant={
                        completed
                          ? "default"
                          : failed
                            ? "destructive"
                            : canceled
                              ? "outline"
                              : "secondary"
                      }
                    >
                      {r.status}
                    </Badge>
                    <button
                      type="button"
                      onClick={() => setDetailsId(r.id)}
                      className="font-mono text-xs underline-offset-2 hover:underline"
                      title="Ver detalhes"
                    >
                      {r.format.toUpperCase()}
                    </button>
                    {mine && (
                      <Badge variant="outline" className="text-[10px]">
                        meu
                      </Badge>
                    )}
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
                          (exp.expired
                            ? "text-red-600"
                            : exp.warning
                              ? "text-amber-600"
                              : "text-muted-foreground")
                        }
                        title={exp.expired ? "Link expirado" : "Tempo restante para expirar"}
                      >
                        <Clock className="h-3 w-3" /> {exp.text}
                      </span>
                    )}
                    <div className="ml-auto flex gap-1">
                      <Button size="sm" variant="ghost" onClick={() => setDetailsId(r.id)} title="Detalhes">
                        <Info className="h-3 w-3" />
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => copyText(r.id, "Job ID")}
                        title="Copiar Job ID"
                      >
                        <Hash className="h-3 w-3" />
                      </Button>
                      {completed && r.finished_at && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            const iso = expiresAtIso(r.finished_at);
                            if (iso) copyText(iso, "Horário de expiração");
                          }}
                          title={`Copiar expiração (ISO) — ${exp.text}`}
                        >
                          <CalendarClock className="h-3 w-3" />
                        </Button>
                      )}
                      {completed && !exp.expired && (
                        <>
                          <Button size="sm" variant="outline" onClick={() => download(r.id, r.filename)}>
                            <Download className="mr-1 h-3 w-3" /> Baixar
                          </Button>
                          {r.kind === "audit" || r.kind === "exports_audit" ? (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => openPreview(r.id, r.filename)}
                              title="Prévia das primeiras linhas"
                            >
                              <Eye className="mr-1 h-3 w-3" /> Prévia
                            </Button>
                          ) : null}
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => copyShareLink(r.id, { finishedAt: r.finished_at })}
                            title="Copiar link expirável do download"
                          >
                            <Copy className="h-3 w-3" />
                          </Button>
                        </>
                      )}
                      {isRunning && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={canceling === r.id}
                          onClick={() => cancel(r.id)}
                        >
                          <X className={"mr-1 h-3 w-3 " + (canceling === r.id ? "animate-spin" : "")} />
                          Cancelar
                        </Button>
                      )}
                      {(failed || canceled || (completed && exp.expired)) && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={retrying === r.id}
                          onClick={() => retry(r.id)}
                        >
                          <RotateCcw className={"mr-1 h-3 w-3 " + (retrying === r.id ? "animate-spin" : "")} />
                          {failed || canceled ? "Re-tentar" : "Re-gerar"}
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
                  {canceled && r.error_message && (
                    <div className="mt-1 rounded-md border border-amber-200 bg-amber-50 p-2 text-xs text-amber-700 dark:border-amber-900/40 dark:bg-amber-950/30 dark:text-amber-300">
                      <strong>Cancelamento:</strong> {r.error_message}
                    </div>
                  )}
                  {isRunning && (() => {
                    // Progresso ao vivo: se o backend anota params.expected_rows,
                    // calculamos % contra row_count (atualizado via Realtime pelo
                    // trigger de postgres_changes). Caso contrário, mostra apenas
                    // linhas processadas + tempo decorrido com barra indeterminada.
                    const expected =
                      typeof r.params?.expected_rows === "number" && r.params.expected_rows > 0
                        ? r.params.expected_rows
                        : null;
                    const processed = typeof r.row_count === "number" ? r.row_count : 0;
                    const pct = expected ? Math.min(100, Math.round((processed / expected) * 100)) : null;
                    const elapsedMs = Math.max(0, now - new Date(r.created_at).getTime());
                    const elapsed =
                      elapsedMs >= 60_000
                        ? `${Math.floor(elapsedMs / 60_000)}m${Math.floor((elapsedMs % 60_000) / 1000)}s`
                        : `${Math.floor(elapsedMs / 1000)}s`;
                    return (
                      <div className="mt-1 space-y-1">
                        <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                          <span>
                            {r.status === "queued" ? "aguardando fila" : "processando"} · {processed.toLocaleString("pt-BR")}
                            {expected ? ` / ${expected.toLocaleString("pt-BR")}` : ""} linhas
                          </span>
                          <span>{pct !== null ? `${pct}%` : `decorrido ${elapsed}`}</span>
                        </div>
                        <div className="h-1 w-full overflow-hidden rounded bg-muted">
                          {pct !== null ? (
                            <div
                              className="h-full bg-primary transition-all"
                              style={{ width: `${pct}%` }}
                            />
                          ) : (
                            <div className="h-full w-1/3 animate-pulse bg-primary" />
                          )}
                        </div>
                      </div>
                    );
                  })()}
                </li>
              );
            })}
          </ul>
        </CardContent>
      </Card>

      {/* Drawer de detalhes do job */}
      <Sheet open={!!detailsId} onOpenChange={(o) => !o && setDetailsId(null)}>
        <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-xl">
          <SheetHeader>
            <SheetTitle>Detalhes do export</SheetTitle>
            <SheetDescription>Parâmetros, transições e histórico de auditoria do job.</SheetDescription>
          </SheetHeader>
          {detailsQuery.isLoading && (
            <div className="mt-6 text-sm text-muted-foreground">Carregando…</div>
          )}
          {details && (
            <div className="mt-4 space-y-4 text-sm">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <div className="text-xs uppercase text-muted-foreground">Status</div>
                  <Badge
                    variant={
                      details.job.status === "completed"
                        ? "default"
                        : details.job.status === "failed"
                          ? "destructive"
                          : details.job.status === "canceled"
                            ? "outline"
                            : "secondary"
                    }
                  >
                    {details.job.status}
                  </Badge>
                </div>
                <div>
                  <div className="text-xs uppercase text-muted-foreground">Formato / Tipo</div>
                  <div className="font-mono text-xs">
                    {details.job.format.toUpperCase()} · {details.job.kind}
                  </div>
                </div>
                <div>
                  <div className="text-xs uppercase text-muted-foreground">Arquivo</div>
                  <div className="break-all font-mono text-xs">{details.job.filename}</div>
                </div>
                <div>
                  <div className="text-xs uppercase text-muted-foreground">Tamanho</div>
                  <div className="text-xs">
                    {details.job.row_count} linhas · {(details.job.size_bytes / 1024).toFixed(1)} KB
                  </div>
                </div>
                <div>
                  <div className="text-xs uppercase text-muted-foreground">Criado</div>
                  <div className="text-xs">{new Date(details.job.created_at).toLocaleString("pt-BR")}</div>
                </div>
                <div>
                  <div className="text-xs uppercase text-muted-foreground">Finalizado</div>
                  <div className="text-xs">
                    {details.job.finished_at
                      ? new Date(details.job.finished_at).toLocaleString("pt-BR")
                      : "—"}
                  </div>
                  {details.job.status === "completed" && details.job.finished_at && (() => {
                    const exp = expiryLabel(details.job.finished_at, now);
                    return (
                      <div
                        className={
                          "mt-1 flex items-center gap-1 text-[11px] " +
                          (exp.expired ? "text-red-600" : exp.warning ? "text-amber-600" : "text-muted-foreground")
                        }
                      >
                        <Clock className="h-3 w-3" /> {exp.text}
                      </div>
                    );
                  })()}
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => copyText(details.job.id, "Job ID")}
                >
                  <Hash className="mr-1 h-3 w-3" /> Copiar Job ID
                </Button>
                {details.job.finished_at && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      const iso = expiresAtIso(details.job.finished_at);
                      if (iso) copyText(iso, "Horário de expiração");
                    }}
                    title="Copiar timestamp ISO de expiração do link"
                  >
                    <CalendarClock className="mr-1 h-3 w-3" /> Copiar expiração
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => copyShareLink(details.job.id, { finishedAt: details.job.finished_at })}
                >
                  <Link2 className="mr-1 h-3 w-3" /> Copiar link
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    const report = {
                      generatedAt: new Date().toISOString(),
                      job: details.job,
                      transitions: details.transitions ?? [],
                      audit: details.audit ?? [],
                    };
                    const blob = new Blob([JSON.stringify(report, null, 2)], { type: "application/json" });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement("a");
                    a.href = url;
                    a.download = `job-${details.job.id}-report-${Date.now()}.json`;
                    document.body.appendChild(a); a.click(); a.remove();
                    setTimeout(() => URL.revokeObjectURL(url), 1000);
                    toast.success("Relatório JSON baixado");
                  }}
                  data-testid="drawer-download-report-json"
                >
                  <FileJson className="mr-1 h-3 w-3" /> Relatório JSON
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    const esc = (s: unknown) => {
                      const v = String(s ?? "").replace(/"/g, '""');
                      return /[",\n\r]/.test(v) || /^[=+\-@]/.test(v) ? `"${v}"` : v;
                    };
                    const txs = (details.transitions ?? []) as any[];
                    const aus = (details.audit ?? []) as any[];
                    const lines: string[] = [];
                    lines.push("# section,timestamp,type,status_or_action,note_or_details,source_or_actor");
                    for (const t of txs) {
                      lines.push([
                        "transition",
                        esc(t.at ?? ""),
                        "status_change",
                        esc(t.status ?? ""),
                        esc(t.note ?? ""),
                        esc(t.source ?? ""),
                      ].join(","));
                    }
                    for (const a of aus) {
                      lines.push([
                        "audit",
                        esc(a.created_at ?? a.at ?? ""),
                        "audit_event",
                        esc(a.action ?? ""),
                        esc(a.details ?? ""),
                        esc(a.actor_email ?? a.actor_id ?? ""),
                      ].join(","));
                    }
                    const csv = lines.join("\n") + "\n";
                    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement("a");
                    a.href = url;
                    a.download = `job-${details.job.id}-report-${Date.now()}.csv`;
                    document.body.appendChild(a); a.click(); a.remove();
                    setTimeout(() => URL.revokeObjectURL(url), 1000);
                    toast.success("Relatório CSV baixado");
                  }}
                  data-testid="drawer-download-report-csv"
                >
                  <FileDown className="mr-1 h-3 w-3" /> Relatório CSV
                </Button>
              </div>


              {details.job.error_message && (
                <div className="rounded-md border border-red-200 bg-red-50 p-2 text-xs text-red-700 dark:border-red-900/40 dark:bg-red-950/30 dark:text-red-300">
                  <strong>Erro:</strong>{" "}
                  <span className="whitespace-pre-wrap break-words">{details.job.error_message}</span>
                </div>
              )}

              <div>
                <div className="mb-1 text-xs uppercase text-muted-foreground">Parâmetros</div>
                <pre className="max-h-48 overflow-auto rounded bg-muted p-2 text-[11px]">
                  {JSON.stringify(details.job.params, null, 2)}
                </pre>
              </div>

              {(() => {
                // Histórico de tentativas: derivado das transições (queued após running/failed = nova tentativa)
                // + entradas de auditoria com action contendo "retry"/"regenerate".
                const txAll = (details.transitions ?? []) as any[];
                const auAll = (details.audit ?? []) as any[];
                const sortedTx = [...txAll].sort(
                  (a, b) => new Date(a.at).getTime() - new Date(b.at).getTime(),
                );
                type Attempt = {
                  n: number;
                  startedAt: string;
                  endedAt: string | null;
                  status: string;
                  errorMessage: string | null;
                  triggeredBy: string | null;
                };
                const attempts: Attempt[] = [];
                let current: Attempt | null = null;
                for (const t of sortedTx) {
                  const st = String(t.status ?? "");
                  if (st === "queued" || st === "running") {
                    if (!current || current.status === "completed" || current.status === "failed" || current.status === "canceled") {
                      current = {
                        n: attempts.length + 1,
                        startedAt: t.at,
                        endedAt: null,
                        status: st,
                        errorMessage: null,
                        triggeredBy: t.source ?? null,
                      };
                      attempts.push(current);
                    } else {
                      current.status = st;
                    }
                  } else if (current) {
                    current.status = st;
                    current.endedAt = t.at;
                    if (t.note && (st === "failed" || st === "canceled")) current.errorMessage = t.note;
                  }
                }
                const retryEvents = auAll.filter((a: any) =>
                  /retry|regenerate|re[-_]tent/i.test(String(a.action ?? "")),
                );
                if (attempts.length === 0) return null;

                // Busca client-side + filtro por status + paginação
                const q2 = attemptsSearch.trim().toLowerCase();
                const searched = q2
                  ? attempts.filter(
                      (a) =>
                        String(a.n).includes(q2) ||
                        a.status.toLowerCase().includes(q2) ||
                        (a.errorMessage ?? "").toLowerCase().includes(q2) ||
                        (a.triggeredBy ?? "").toLowerCase().includes(q2),
                    )
                  : attempts;
                const filtered =
                  attemptsStatusFilter.size > 0
                    ? searched.filter((a) => attemptsStatusFilter.has(a.status))
                    : searched;
                const pages = Math.max(1, Math.ceil(filtered.length / ATTEMPTS_PAGE_SIZE));
                const page = Math.min(attemptsPage, pages - 1);
                const slice = filtered.slice(page * ATTEMPTS_PAGE_SIZE, page * ATTEMPTS_PAGE_SIZE + ATTEMPTS_PAGE_SIZE);
                const selectedRows = attempts.filter((a) => selectedAttempts.has(a.n));
                const statusCounts = attempts.reduce<Record<string, number>>((acc, a) => {
                  acc[a.status] = (acc[a.status] ?? 0) + 1;
                  return acc;
                }, {});
                const STATUS_CHIPS = ["completed", "failed", "canceled", "running", "queued"];
                const dlAttempts = (rows: typeof attempts, suffix: string, fmt: "csv" | "json") =>
                  downloadClientSide(
                    rows.map(projectAttempt),
                    `job-${details.job.id}-attempts-${suffix}.${fmt}`,
                    fmt,
                  );

                return (
                  <div>
                    <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <ListTree className="h-3 w-3 text-muted-foreground" />
                        <div className="text-xs uppercase text-muted-foreground">
                          Histórico de tentativas ({filtered.length}/{attempts.length}
                          {retryEvents.length > 0 ? ` · ${retryEvents.length} re-tentativas registradas` : ""}
                          {selectedRows.length > 0 ? ` · ${selectedRows.length} selecionada(s)` : ""})
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1">
                        <Input
                          placeholder="Buscar tentativa…"
                          value={attemptsSearch}
                          onChange={(e) => {
                            setAttemptsSearch(e.target.value);
                            setAttemptsPage(0);
                          }}
                          className="h-7 max-w-[180px] text-xs"
                        />
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-[11px]"
                          onClick={() =>
                            setSelectedAttempts(
                              selectedAttempts.size === filtered.length
                                ? new Set()
                                : new Set(filtered.map((a) => a.n)),
                            )
                          }
                        >
                          {selectedAttempts.size === filtered.length && filtered.length > 0
                            ? "Limpar"
                            : "Selecionar todos"}
                        </Button>
                      </div>
                    </div>
                    {/* Chips de filtro por status */}
                    <div className="mb-2 flex flex-wrap items-center gap-1">
                      <span className="text-[10px] uppercase text-muted-foreground">Status:</span>
                      {STATUS_CHIPS.map((s) => {
                        const count = statusCounts[s] ?? 0;
                        const active = attemptsStatusFilter.has(s);
                        return (
                          <Button
                            key={s}
                            size="sm"
                            variant={active ? "default" : "outline"}
                            className="h-6 px-2 text-[10px]"
                            disabled={count === 0 && !active}
                            onClick={() => toggleAttemptStatus(s)}
                          >
                            {s} ({count})
                          </Button>
                        );
                      })}
                      {attemptsStatusArr.length > 0 && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-6 px-2 text-[10px]"
                          onClick={() => setAttemptsStatusArr([])}
                        >
                          limpar filtro
                        </Button>
                      )}
                    </div>
                    {/* Seleção de colunas para o export */}
                    <div className="mb-2 flex flex-wrap items-center gap-1 rounded border border-dashed p-1.5">
                      <span className="text-[10px] uppercase text-muted-foreground">Colunas do export:</span>
                      {ATTEMPT_COL_DEFS.map((c) => (
                        <label key={c.key} className="flex items-center gap-1 text-[10px]">
                          <Checkbox
                            checked={attemptsCols.has(c.key)}
                            onCheckedChange={() => toggleAttemptCol(c.key)}
                            aria-label={`Coluna ${c.label}`}
                          />
                          {c.label}
                        </label>
                      ))}
                      <Button
                        size="sm"
                        variant="ghost"
                        className="ml-auto h-6 px-2 text-[10px]"
                        onClick={() => setAttemptsColsArr(ATTEMPT_COL_DEFS.map((c) => c.key))}
                        disabled={attemptsColsArr.length === ATTEMPT_COL_DEFS.length}
                        title="Restaurar todas as colunas padrão (útil após migração descartar colunas antigas)"
                        data-testid="attempts-cols-reset"
                      >
                        Restaurar padrões
                      </Button>
                    </div>
                    {/* Presets do histórico de tentativas (busca/página/status/colunas) */}
                    <div className="mb-2 flex flex-wrap items-center gap-1 rounded border border-dashed p-1.5">
                      <span className="text-[10px] uppercase text-muted-foreground">Presets:</span>
                      <Select
                        onValueChange={(v) => {
                          if (v === "__save__") return saveAttemptsPreset();
                          const p = attemptsPresets.find((x) => x.name === v);
                          if (p) applyAttemptsPreset(p);
                        }}
                      >
                        <SelectTrigger className="h-7 w-[190px] text-xs">
                          <SelectValue placeholder={attemptsPresets.length ? "Aplicar preset…" : "Nenhum preset salvo"} />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="__save__">
                            <span className="inline-flex items-center gap-1"><Save className="h-3 w-3" /> Salvar atual…</span>
                          </SelectItem>
                          {attemptsPresets.map((p) => (
                            <SelectItem key={p.name} value={p.name}>
                              <span className="inline-flex items-center gap-1"><Bookmark className="h-3 w-3" /> {p.name}</span>
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      {attemptsPresets.map((p) => (
                        <Button
                          key={p.name}
                          size="sm"
                          variant="ghost"
                          className="h-6 px-2 text-[10px]"
                          onClick={() => deleteAttemptsPreset(p.name)}
                          title={`Remover preset "${p.name}"`}
                        >
                          <X className="mr-0.5 h-3 w-3" />
                          {p.name}
                        </Button>
                      ))}
                    </div>
                    {/* Botões de export: selecionadas / página atual / filtro atual */}
                    <div className="mb-2 flex flex-wrap items-center gap-1">
                      <span className="text-[10px] uppercase text-muted-foreground">Baixar:</span>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 px-2 text-[11px]"
                        disabled={selectedRows.length === 0 || attemptsColsArr.length === 0}
                        onClick={() =>
                          setSelectedPreview({
                            format: "csv",
                            rows: selectedRows.map(projectAttempt),
                            filename: `job-${details.job.id}-attempts-selecionadas.csv`,
                          })
                        }
                      >
                        <FileSpreadsheet className="mr-1 h-3 w-3" /> CSV selecionadas ({selectedRows.length})
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 px-2 text-[11px]"
                        disabled={selectedRows.length === 0 || attemptsColsArr.length === 0}
                        onClick={() =>
                          setSelectedPreview({
                            format: "json",
                            rows: selectedRows.map(projectAttempt),
                            filename: `job-${details.job.id}-attempts-selecionadas.json`,
                          })
                        }
                      >
                        <FileJson className="mr-1 h-3 w-3" /> JSON selecionadas
                      </Button>
                      {(["csv", "json"] as const).map((fmt) => (
                        <Button
                          key={`page-${fmt}`}
                          size="sm"
                          variant="outline"
                          className="h-7 px-2 text-[11px]"
                          disabled={slice.length === 0 || attemptsColsArr.length === 0}
                          onClick={() => {
                            const dates = slice.map((r) => r.startedAt).filter(Boolean).sort();
                            const first = dates[0] ? new Date(dates[0]).toISOString().slice(0, 10) : "";
                            const last = dates[dates.length - 1] ? new Date(dates[dates.length - 1]).toISOString().slice(0, 10) : "";
                            const range = first && last ? (first === last ? first : `${first}_${last}`) : "";
                            const statusSeg = attemptsStatusArr.length ? `_${attemptsStatusArr.join("-")}` : "";
                            const rangeSeg = range ? `_${range}` : "";
                            const suggested = `job-${details.job.id}-attempts-pagina-${page + 1}${rangeSeg}${statusSeg}.${fmt}`;
                            setFilenameDialog({
                              format: fmt,
                              filename: suggested,
                              rows: slice.map(projectAttempt),
                            });
                          }}
                          title="Personalizar nome do arquivo antes de baixar página atual"
                        >
                          {fmt === "csv" ? <FileSpreadsheet className="mr-1 h-3 w-3" /> : <FileJson className="mr-1 h-3 w-3" />}
                          {fmt.toUpperCase()} página atual{fmt === "csv" ? ` (${slice.length})` : ""}…
                        </Button>
                      ))}
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-[11px]"
                        disabled={filtered.length === 0 || attemptsColsArr.length === 0}
                        onClick={() => dlAttempts(filtered, "filtro", "csv")}
                        title="Todas as tentativas do filtro atual (todas as páginas)"
                      >
                        <FileSpreadsheet className="mr-1 h-3 w-3" /> CSV filtro ({filtered.length})
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-[11px]"
                        disabled={filtered.length === 0 || attemptsColsArr.length === 0}
                        onClick={() => dlAttempts(filtered, "filtro", "json")}
                      >
                        <FileJson className="mr-1 h-3 w-3" /> JSON filtro
                      </Button>
                    </div>
                    {/* Re-tentar apenas tentativas falhadas selecionadas */}
                    {(() => {
                      const failedSel = selectedRows.filter((a) => a.status === "failed");
                      if (failedSel.length === 0) return null;
                      const isRetrying = retrying === details.job.id;
                      return (
                        <div className="mb-2 flex flex-wrap items-center gap-2 rounded border border-amber-300 bg-amber-50 p-1.5 text-[11px] dark:border-amber-900/40 dark:bg-amber-950/30">
                          <RotateCcw className="h-3 w-3 text-amber-700 dark:text-amber-300" />
                          <span className="text-amber-800 dark:text-amber-200">
                            {failedSel.length} tentativa(s) falhada(s) selecionada(s). Uma nova execução do job será
                            enfileirada mantendo filtros/colunas atuais e a mesma janela de expiração ({DOWNLOAD_TTL_HOURS}h).
                          </span>
                          <Button
                            size="sm"
                            variant="default"
                            className="h-7 px-2 text-[11px]"
                            disabled={isRetrying}
                            onClick={async () => {
                              const nums = failedSel.map((a) => `#${a.n}`).join(", ");
                              await retry(details.job.id);
                              toast.info(`Re-tentativa enfileirada para tentativas falhadas: ${nums}`, {
                                description: `Expiração mantida (${DOWNLOAD_TTL_HOURS}h) e filtros/colunas preservados.`,
                              });
                              setSelectedAttempts(new Set());
                            }}
                          >
                            <RotateCcw className={"mr-1 h-3 w-3 " + (isRetrying ? "animate-spin" : "")} />
                            Re-tentar falhas selecionadas ({failedSel.length})
                          </Button>
                        </div>
                      );
                    })()}

                    <ol className="space-y-1">
                      {slice.map((a) => {
                        const durMs = a.endedAt ? new Date(a.endedAt).getTime() - new Date(a.startedAt).getTime() : null;
                        const dur = durMs !== null
                          ? durMs >= 60_000
                            ? `${Math.floor(durMs / 60_000)}m${Math.floor((durMs % 60_000) / 1000)}s`
                            : `${Math.floor(durMs / 1000)}s`
                          : "em andamento";
                        const checked = selectedAttempts.has(a.n);
                        return (
                          <li key={a.n} className="rounded border p-2 text-xs">
                            <div className="flex flex-wrap items-center gap-2">
                              <Checkbox
                                checked={checked}
                                onCheckedChange={(v) => {
                                  setSelectedAttempts((prev) => {
                                    const n = new Set(prev);
                                    if (v) n.add(a.n);
                                    else n.delete(a.n);
                                    return n;
                                  });
                                }}
                                aria-label={`Selecionar tentativa ${a.n}`}
                              />
                              <Badge variant="outline">Tentativa #{a.n}</Badge>
                              <Badge
                                variant={
                                  a.status === "completed"
                                    ? "default"
                                    : a.status === "failed"
                                      ? "destructive"
                                      : a.status === "canceled"
                                        ? "outline"
                                        : "secondary"
                                }
                              >
                                {a.status}
                              </Badge>
                              <span className="font-mono text-[10px] text-muted-foreground">
                                {new Date(a.startedAt).toLocaleString("pt-BR")}
                              </span>
                              <span className="text-[10px] text-muted-foreground">· duração {dur}</span>
                              {a.triggeredBy && (
                                <span className="text-[10px] text-muted-foreground">· fonte {a.triggeredBy}</span>
                              )}
                              <Button
                                size="sm"
                                variant="ghost"
                                className="ml-auto h-6 px-2 text-[10px]"
                                onClick={() => setAttemptDetailsFor(a)}
                                title="Ver payload completo do erro e metadados"
                              >
                                <Info className="mr-1 h-3 w-3" /> Detalhes
                              </Button>
                            </div>
                            {a.errorMessage && (
                              <div className="mt-1 rounded border border-red-200 bg-red-50 p-1.5 text-[11px] text-red-700 dark:border-red-900/40 dark:bg-red-950/30 dark:text-red-300">
                                {a.errorMessage}
                              </div>
                            )}
                          </li>
                        );
                      })}
                      {filtered.length === 0 && (
                        <li className="text-xs text-muted-foreground">Nenhuma tentativa corresponde à busca.</li>
                      )}
                    </ol>
                    {pages > 1 && (
                      <div className="mt-2 flex items-center justify-between text-xs">
                        <Button size="sm" variant="ghost" disabled={page === 0} onClick={() => setAttemptsPage(Math.max(0, page - 1))}>
                          Anterior
                        </Button>
                        <span className="text-muted-foreground">Página {page + 1} de {pages}</span>
                        <Button size="sm" variant="ghost" disabled={page >= pages - 1} onClick={() => setAttemptsPage(Math.min(pages - 1, page + 1))}>
                          Próxima
                        </Button>
                      </div>
                    )}
                  </div>
                );
              })()}


              {(() => {
                const txAll = (details.transitions ?? []) as any[];
                const knownStatuses = Array.from(
                  new Set(txAll.map((t: any) => String(t.status ?? "")).filter(Boolean)),
                );
                let txFiltered = txSearch.trim()
                  ? txAll.filter((t) => {
                      const q2 = txSearch.trim().toLowerCase();
                      return (
                        String(t.status ?? "").toLowerCase().includes(q2) ||
                        String(t.source ?? "").toLowerCase().includes(q2) ||
                        String(t.note ?? "").toLowerCase().includes(q2)
                      );
                    })
                  : txAll;
                if (txStatusFilter.size > 0) {
                  txFiltered = txFiltered.filter((t) => txStatusFilter.has(String(t.status ?? "")));
                }
                txFiltered = [...txFiltered].sort((a, b) => {
                  const at = new Date(a.at).getTime();
                  const bt = new Date(b.at).getTime();
                  return txSort === "asc" ? at - bt : bt - at;
                });
                const txPages = Math.max(1, Math.ceil(txFiltered.length / PAGE_SIZE));
                const txSlice = txFiltered.slice(txPage * PAGE_SIZE, txPage * PAGE_SIZE + PAGE_SIZE);
                return (
                  <div>
                    <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                      <div className="text-xs uppercase text-muted-foreground">
                        Transições ({txFiltered.length}/{txAll.length})
                      </div>
                      <div className="flex flex-wrap items-center gap-1">
                        <Input
                          placeholder="Buscar em transições…"
                          value={txSearch}
                          onChange={(e) => {
                            setTxSearch(e.target.value);
                            setTxPage(0);
                          }}
                          className="h-7 max-w-[180px] text-xs"
                        />
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-[11px]"
                          onClick={() => setTxSort(txSort === "asc" ? "desc" : "asc")}
                          title="Alternar ordenação por timestamp"
                        >
                          <ArrowUpDown className="mr-1 h-3 w-3" />
                          {txSort === "asc" ? "Mais antigos" : "Mais recentes"}
                        </Button>
                        {/* Presets */}
                        <Select
                          value=""
                          onValueChange={(v) => {
                            if (v === "__save__") return saveCurrentPreset();
                            const p = presets.find((x) => x.name === v);
                            if (p) applyPreset(p);
                          }}
                        >
                          <SelectTrigger className="h-7 w-[130px] text-[11px]">
                            <div className="flex items-center gap-1">
                              <Bookmark className="h-3 w-3" />
                              <SelectValue placeholder="Presets" />
                            </div>
                          </SelectTrigger>
                          <SelectContent>
                            {presets.length === 0 && (
                              <div className="px-2 py-1 text-[11px] text-muted-foreground">
                                Nenhum preset salvo
                              </div>
                            )}
                            {presets.map((p) => (
                              <SelectItem key={p.name} value={p.name} className="text-[11px]">
                                <div className="flex w-full items-center justify-between gap-2">
                                  <span>{p.name}</span>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.preventDefault();
                                      e.stopPropagation();
                                      deletePreset(p.name);
                                    }}
                                    className="text-muted-foreground hover:text-destructive"
                                    aria-label={`Remover preset ${p.name}`}
                                  >
                                    <Trash2 className="h-3 w-3" />
                                  </button>
                                </div>
                              </SelectItem>
                            ))}
                            <SelectItem value="__save__" className="text-[11px]">
                              <span className="flex items-center gap-1">
                                <Save className="h-3 w-3" /> Salvar atual…
                              </span>
                            </SelectItem>
                          </SelectContent>
                        </Select>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-[11px]"
                          onClick={copyPresetLink}
                          title="Compartilhar link que restaura filtros/ordenação e limite da prévia"
                        >
                          <Link2 className="mr-1 h-3 w-3" /> Compartilhar preset
                        </Button>
                        {/* Download filtrado */}
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-[11px]"
                          disabled={txFiltered.length === 0}
                          onClick={() =>
                            downloadClientSide(
                              txFiltered,
                              `job-${details.job.id}-transitions.csv`,
                              "csv",
                            )
                          }
                          title="Baixar apenas as transições atualmente visíveis"
                        >
                          <FileSpreadsheet className="mr-1 h-3 w-3" /> CSV
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-[11px]"
                          disabled={txFiltered.length === 0}
                          onClick={() =>
                            downloadClientSide(
                              txFiltered,
                              `job-${details.job.id}-transitions.json`,
                              "json",
                            )
                          }
                          title="Baixar apenas as transições atualmente visíveis"
                        >
                          <FileJson className="mr-1 h-3 w-3" /> JSON
                        </Button>
                      </div>
                    </div>
                    {knownStatuses.length > 0 && (
                      <div className="mb-2 flex flex-wrap gap-1">
                        {knownStatuses.map((s) => {
                          const on = txStatusFilter.has(s);
                          return (
                            <button
                              key={s}
                              type="button"
                              onClick={() => {
                                setTxStatusArr((prev) => {
                                  const set = new Set(prev);
                                  if (set.has(s)) set.delete(s);
                                  else set.add(s);
                                  return Array.from(set);
                                });
                                setTxPage(0);
                              }}
                              className={
                                "rounded border px-2 py-0.5 text-[10px] " +
                                (on ? "border-primary bg-primary/10 text-primary" : "text-muted-foreground")
                              }
                            >
                              {s}
                            </button>
                          );
                        })}
                        {txStatusFilter.size > 0 && (
                          <button
                            type="button"
                            className="rounded border px-2 py-0.5 text-[10px] text-muted-foreground"
                            onClick={() => setTxStatusArr([])}
                          >
                            limpar
                          </button>
                        )}
                      </div>
                    )}
                    <ol className="space-y-1">
                      {txSlice.map((t: any, i: number) => (
                        <li key={i} className="flex flex-wrap gap-2 rounded border p-2 text-xs">
                          <Badge variant="outline">{t.status}</Badge>
                          <span className="font-mono text-[11px]">
                            {new Date(t.at).toLocaleString("pt-BR")}
                          </span>
                          <span className="text-muted-foreground">{t.source}</span>
                          {t.note && <span className="w-full whitespace-pre-wrap">{t.note}</span>}
                        </li>
                      ))}
                      {txFiltered.length === 0 && (
                        <li className="text-xs text-muted-foreground">Sem transições.</li>
                      )}
                    </ol>
                    {txPages > 1 && (
                      <div className="mt-2 flex items-center justify-between text-xs">
                        <Button size="sm" variant="ghost" disabled={txPage === 0} onClick={() => setTxPage((p) => Math.max(0, p - 1))}>
                          Anterior
                        </Button>
                        <span className="text-muted-foreground">Página {txPage + 1} de {txPages}</span>
                        <Button size="sm" variant="ghost" disabled={txPage >= txPages - 1} onClick={() => setTxPage((p) => Math.min(txPages - 1, p + 1))}>
                          Próxima
                        </Button>
                      </div>
                    )}
                  </div>
                );
              })()}

              {(() => {
                const auAll = (details.audit ?? []) as any[];
                const auFiltered = auditSearch.trim()
                  ? auAll.filter((a) => {
                      const q2 = auditSearch.trim().toLowerCase();
                      return (
                        String(a.action ?? "").toLowerCase().includes(q2) ||
                        String(a.actor_id ?? "").toLowerCase().includes(q2) ||
                        String(a.details ?? "").toLowerCase().includes(q2)
                      );
                    })
                  : auAll;
                const auPages = Math.max(1, Math.ceil(auFiltered.length / PAGE_SIZE));
                const auSlice = auFiltered.slice(auditPage * PAGE_SIZE, auditPage * PAGE_SIZE + PAGE_SIZE);
                return (
                  <div>
                    <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                      <div className="text-xs uppercase text-muted-foreground">
                        Histórico de auditoria ({auFiltered.length}/{auAll.length})
                      </div>
                      <div className="flex items-center gap-1">
                        <Input
                          placeholder="Buscar em auditoria…"
                          value={auditSearch}
                          onChange={(e) => {
                            setAuditSearch(e.target.value);
                            setAuditPage(0);
                          }}
                          className="h-7 max-w-[220px] text-xs"
                        />
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-[11px]"
                          disabled={auFiltered.length === 0}
                          onClick={() =>
                            downloadClientSide(auFiltered, `job-${details.job.id}-audit.csv`, "csv")
                          }
                          title="Baixar auditoria filtrada"
                        >
                          <FileSpreadsheet className="mr-1 h-3 w-3" /> CSV
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-[11px]"
                          disabled={auFiltered.length === 0}
                          onClick={() =>
                            downloadClientSide(auFiltered, `job-${details.job.id}-audit.json`, "json")
                          }
                          title="Baixar auditoria filtrada"
                        >
                          <FileJson className="mr-1 h-3 w-3" /> JSON
                        </Button>
                      </div>
                    </div>
                    <ul className="space-y-1">
                      {auSlice.map((a: any) => (
                        <li key={a.id} className="rounded border p-2 text-xs">
                          <div className="flex flex-wrap gap-2">
                            <Badge variant="secondary">{a.action}</Badge>
                            <span className="font-mono text-[11px]">
                              {new Date(a.created_at).toLocaleString("pt-BR")}
                            </span>
                            <span className="text-muted-foreground">ator: {a.actor_id ?? "—"}</span>
                          </div>
                          {a.details && <div className="mt-1 whitespace-pre-wrap">{a.details}</div>}
                        </li>
                      ))}
                      {auFiltered.length === 0 && (
                        <li className="text-xs text-muted-foreground">Sem registros de auditoria.</li>
                      )}
                    </ul>
                    {auPages > 1 && (
                      <div className="mt-2 flex items-center justify-between text-xs">
                        <Button size="sm" variant="ghost" disabled={auditPage === 0} onClick={() => setAuditPage((p) => Math.max(0, p - 1))}>
                          Anterior
                        </Button>
                        <span className="text-muted-foreground">Página {auditPage + 1} de {auPages}</span>
                        <Button size="sm" variant="ghost" disabled={auditPage >= auPages - 1} onClick={() => setAuditPage((p) => Math.min(auPages - 1, p + 1))}>
                          Próxima
                        </Button>
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>
          )}
        </SheetContent>
      </Sheet>

      {/* Diálogo de ações em lote */}
      <Dialog open={!!bulkDialog} onOpenChange={(o) => !o && !bulkBusy && closeBulk()}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {bulkDialog?.action === "cancel" ? "Cancelar em lote" : "Re-tentar em lote"}
            </DialogTitle>
            <DialogDescription>
              Informe um motivo por job (opcional). Cada ação é registrada na auditoria.
            </DialogDescription>
          </DialogHeader>
          {/* Resumo agregado: quantidade por tipo/formato e expiração */}
          {(() => {
            const items = (bulkDialog?.ids ?? []).map((id) => rows.find((x) => x.id === id)).filter(Boolean) as typeof rows;
            const byKind = items.reduce<Record<string, number>>((acc, r) => {
              const k = `${r.kind}/${r.format}`;
              acc[k] = (acc[k] ?? 0) + 1;
              return acc;
            }, {});
            let expired = 0;
            let expWarn = 0;
            let expOk = 0;
            for (const r of items) {
              if (r.status !== "completed") continue;
              const e = expiryLabel(r.finished_at);
              if (!e) continue;
              if (e.expired) expired++;
              else if (e.warning) expWarn++;
              else expOk++;
            }
            return (
              <div className="rounded-md border bg-muted/40 p-2 text-[11px]">
                <div className="mb-1 font-medium">
                  Resumo — {bulkDialog?.ids.length ?? 0} job(s) para{" "}
                  {bulkDialog?.action === "cancel" ? "cancelar" : "re-tentar"}
                </div>
                <div className="mb-1 flex flex-wrap gap-1">
                  {Object.entries(byKind).map(([k, n]) => (
                    <Badge key={k} variant="secondary" className="text-[10px]">
                      {k}: {n}
                    </Badge>
                  ))}
                  {expired > 0 && (
                    <Badge variant="destructive" className="text-[10px]">
                      {expired} link(s) expirado(s)
                    </Badge>
                  )}
                  {expWarn > 0 && (
                    <Badge variant="outline" className="text-[10px] text-amber-600">
                      {expWarn} expiram em breve
                    </Badge>
                  )}
                  {expOk > 0 && (
                    <Badge variant="outline" className="text-[10px]">
                      {expOk} link(s) válido(s)
                    </Badge>
                  )}
                </div>
                <ul className="max-h-32 space-y-0.5 overflow-y-auto">
                  {bulkDialog?.ids.map((id) => {
                    const r = rows.find((x) => x.id === id);
                    const exp = r ? expiryLabel(r.finished_at) : null;
                    return (
                      <li key={`sum-${id}`} className="flex flex-wrap items-center gap-2">
                        <Hash className="h-2.5 w-2.5 text-muted-foreground" />
                        <span className="font-mono">{id.slice(0, 8)}…</span>
                        <span className="text-muted-foreground">{r?.kind}/{r?.format}</span>
                        {exp && r?.status === "completed" && (
                          <span className={exp.expired ? "text-red-600" : exp.warning ? "text-amber-600" : "text-muted-foreground"}>
                            {exp.text}
                          </span>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })()}
          {/* Painel de progresso em tempo real */}
          {bulkProgress && (() => {
            const p = bulkProgress;
            const done = p.ok + p.fail;
            const pct = p.total > 0 ? Math.round((done / p.total) * 100) : 0;
            return (
              <div className="rounded-md border p-2 text-xs">
                <div className="mb-1 flex items-center justify-between gap-2">
                  <span className="font-medium">
                    Progresso: {done}/{p.total} ({pct}%)
                  </span>
                  <div className="flex items-center gap-1">
                    <Badge
                      variant={realtime === "live" ? "default" : realtime === "offline" ? "destructive" : "secondary"}
                      className="text-[10px]"
                      title={
                        realtime === "live"
                          ? "Atualização em tempo real via Realtime"
                          : realtime === "offline"
                            ? "Realtime indisponível — usando polling a cada 4s"
                            : "Conectando ao Realtime…"
                      }
                    >
                      {realtime === "live" ? "realtime" : realtime === "offline" ? "polling 4s" : "conectando"}
                    </Badge>
                    {bulkBusy && p.currentId && (
                      <span className="font-mono text-[10px] text-muted-foreground">
                        atual: {p.currentId.slice(0, 8)}…
                      </span>
                    )}
                  </div>
                </div>
                <div className="h-2 w-full overflow-hidden rounded bg-muted">
                  <div
                    className="h-full bg-primary transition-all"
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <div className="mt-2 flex flex-wrap gap-2 text-[11px]">
                  <Badge variant="default">✓ {p.ok} concluído(s)</Badge>
                  {bulkDialog?.action === "cancel" && (
                    <Badge variant="outline">⨯ {p.canceled} cancelado(s)</Badge>
                  )}
                  <Badge variant={p.fail > 0 ? "destructive" : "secondary"}>
                    ! {p.fail} falha(s)
                  </Badge>
                </div>
                {p.errors.length > 0 && (
                  <ul className="mt-2 max-h-24 space-y-0.5 overflow-y-auto rounded border border-red-200 bg-red-50 p-1.5 text-[10px] text-red-700 dark:border-red-900/40 dark:bg-red-950/30 dark:text-red-300">
                    {p.errors.map((e, i) => (
                      <li key={i}>
                        <span className="font-mono">{e.id.slice(0, 8)}…</span> — {e.message}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })()}
          {!bulkProgress && (
            <div className="max-h-72 space-y-2 overflow-y-auto">
              {bulkDialog?.ids.map((id) => {
                const r = rows.find((x) => x.id === id);
                return (
                  <div key={id} className="space-y-1 rounded border p-2">
                    <div className="flex items-center gap-2 text-xs">
                      <Badge variant="outline">{r?.status}</Badge>
                      <span className="font-mono">{r?.format?.toUpperCase()}</span>
                      <span className="truncate text-muted-foreground">{r?.filename}</span>
                    </div>
                    <Input
                      placeholder="Motivo (opcional)"
                      value={bulkReasons[id] ?? ""}
                      onChange={(e) =>
                        setBulkReasons((prev) => ({ ...prev, [id]: e.target.value }))
                      }
                    />
                  </div>
                );
              })}
            </div>
          )}
          {!bulkProgress && (
            <label className="flex items-start gap-2 rounded border border-amber-200 bg-amber-50 p-2 text-[11px] text-amber-900 dark:border-amber-900/40 dark:bg-amber-950/30 dark:text-amber-200">
              <Checkbox
                checked={bulkConfirmed}
                onCheckedChange={(v) => setBulkConfirmed(!!v)}
                aria-label="Confirmar ação em lote"
                className="mt-0.5"
              />
              <span>
                Confirmo que revisei o resumo acima ({bulkDialog?.ids.length ?? 0} job(s),{" "}
                {bulkDialog?.action === "cancel" ? "cancelamento" : "re-tentativa"}) e desejo prosseguir.
                Esta ação é registrada na auditoria.
              </span>
            </label>
          )}
          <DialogFooter>
            <Button variant="ghost" onClick={closeBulk} disabled={bulkBusy}>
              {bulkProgress && !bulkBusy ? "Fechar" : "Voltar"}
            </Button>
            {!bulkProgress && (
              <Button onClick={submitBulk} disabled={bulkBusy || !bulkConfirmed}>
                {bulkBusy
                  ? "Processando…"
                  : `Confirmar ${bulkDialog?.action === "cancel" ? "cancelamento" : "re-tentativa"} (${bulkDialog?.ids.length ?? 0})`}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>


      {/* Diálogo do export de auditoria */}
      <Dialog open={auditDialogOpen} onOpenChange={setAuditDialogOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Exportar histórico de auditoria</DialogTitle>
            <DialogDescription>
              CSV/JSON com re-tentativas, re-gerações e cancelamentos. Link expira em {DOWNLOAD_TTL_HOURS}h.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="audit-days" className="text-xs">
                Intervalo (últimos N dias)
              </Label>
              <Input
                id="audit-days"
                type="number"
                min={1}
                max={365}
                value={auditSinceDays}
                onChange={(e) => setAuditSinceDays(Math.max(1, Number(e.target.value) || 1))}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="audit-actor" className="text-xs">
                Ator (UUID, opcional)
              </Label>
              <Textarea
                id="audit-actor"
                rows={2}
                placeholder="deixe em branco para todos"
                value={auditActorId}
                onChange={(e) => setAuditActorId(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Status do job (opcional)</Label>
              <div className="flex flex-wrap gap-2">
                {(["queued", "running", "completed", "failed", "canceled"] as const).map((s) => {
                  const on = auditStatuses.has(s);
                  return (
                    <button
                      key={s}
                      type="button"
                      onClick={() => {
                        setAuditStatuses((prev) => {
                          const n = new Set(prev);
                          if (n.has(s)) n.delete(s);
                          else n.add(s);
                          return n;
                        });
                      }}
                      className={
                        "rounded border px-2 py-0.5 text-[11px] " +
                        (on ? "border-primary bg-primary/10 text-primary" : "text-muted-foreground")
                      }
                    >
                      {s}
                    </button>
                  );
                })}
              </div>
              <p className="text-[10px] text-muted-foreground">Sem seleção = todos os status.</p>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Tipo de export (opcional)</Label>
              <div className="flex flex-wrap gap-2">
                {(["timeline", "audit", "suppressed", "exports_audit"] as const).map((k) => {
                  const on = auditKinds.has(k);
                  return (
                    <button
                      key={k}
                      type="button"
                      onClick={() => {
                        setAuditKinds((prev) => {
                          const n = new Set(prev);
                          if (n.has(k)) n.delete(k);
                          else n.add(k);
                          return n;
                        });
                      }}
                      className={
                        "rounded border px-2 py-0.5 text-[11px] " +
                        (on ? "border-primary bg-primary/10 text-primary" : "text-muted-foreground")
                      }
                    >
                      {k}
                    </button>
                  );
                })}
              </div>
              <p className="text-[10px] text-muted-foreground">Sem seleção = todos os tipos.</p>
            </div>
            {(auditValidation.errors.length > 0 || auditValidation.warnings.length > 0) && (
              <div className="space-y-1">
                {auditValidation.errors.map((msg, i) => (
                  <div
                    key={`e-${i}`}
                    className="rounded-md border border-red-200 bg-red-50 p-2 text-[11px] text-red-700 dark:border-red-900/40 dark:bg-red-950/30 dark:text-red-300"
                  >
                    {msg}
                  </div>
                ))}
                {auditValidation.warnings.map((msg, i) => (
                  <div
                    key={`w-${i}`}
                    className="rounded-md border border-amber-200 bg-amber-50 p-2 text-[11px] text-amber-700 dark:border-amber-900/40 dark:bg-amber-950/30 dark:text-amber-300"
                  >
                    {msg}
                  </div>
                ))}
              </div>
            )}
            <p className="text-[10px] text-muted-foreground">
              Limite do servidor: ~{AUDIT_ROW_LIMIT_HINT} linhas por export. Se ultrapassar, reduza o intervalo ou aplique filtros de status/tipo/ator.
            </p>
          </div>
          <DialogFooter className="gap-2">
            <Button variant="ghost" onClick={() => setAuditDialogOpen(false)} disabled={auditBusy}>
              Voltar
            </Button>
            <Button
              variant="outline"
              onClick={() => submitAuditExport("csv")}
              disabled={auditBusy || !auditValidation.ok}
            >
              <FileSpreadsheet className="mr-2 h-4 w-4" /> CSV
            </Button>
            <Button
              onClick={() => submitAuditExport("json")}
              disabled={auditBusy || !auditValidation.ok}
            >
              <FileJson className="mr-2 h-4 w-4" /> JSON
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Diálogo de prévia do conteúdo do export */}
      <Dialog open={!!previewFor} onOpenChange={(o) => !o && setPreviewFor(null)}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Prévia do export</DialogTitle>
            <DialogDescription>
              {previewFor?.filename} — primeiras linhas do arquivo antes de baixar.
            </DialogDescription>
          </DialogHeader>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <Input
              placeholder="Filtrar linhas da amostra…"
              value={previewSearch}
              onChange={(e) => setPreviewSearch(e.target.value)}
              className="h-7 max-w-[220px] text-xs"
              data-testid="preview-search"
            />
            <div className="flex items-center gap-2">
              <span>Linhas na prévia:</span>
              <Select value={String(previewLimit)} onValueChange={(v) => setPreviewLimit(Number(v))}>
                <SelectTrigger className="h-7 w-24 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {[20, 100, 500].map((n) => (
                    <SelectItem key={n} value={String(n)}>{n}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          {previewBusy && <div className="text-sm text-muted-foreground">Carregando prévia…</div>}
          {!previewBusy && previewFor && previewCache[previewFor.id] && (() => {
            const { text, format } = previewCache[previewFor.id];
            const jobId = previewFor.id;
            let allCols: string[] = [];
            let rowsData: any[] = [];
            let totalCount = 0;
            if (format === "csv") {
              const lines = text.split(/\r?\n/).filter((l) => l.length > 0);
              allCols = lines[0]?.split(",") ?? [];
              rowsData = lines.slice(1, previewLimit + 1).map((line) => {
                const cells = line.split(",");
                return Object.fromEntries(allCols.map((h, i) => [h, cells[i] ?? ""]));
              });
              totalCount = Math.max(0, lines.length - 1);
            } else {
              try {
                const parsed = JSON.parse(text);
                if (Array.isArray(parsed)) {
                  totalCount = parsed.length;
                  rowsData = parsed.slice(0, previewLimit);
                  const set = new Set<string>();
                  rowsData.forEach((r) => Object.keys(r ?? {}).forEach((k) => set.add(k)));
                  allCols = Array.from(set);
                } else {
                  rowsData = [parsed];
                  allCols = Object.keys(parsed ?? {});
                  totalCount = 1;
                }
              } catch {
                allCols = [];
                rowsData = [];
              }
            }
            const selCols = previewCols[jobId];
            const activeCols = selCols && selCols.length > 0 ? allCols.filter((c) => selCols.includes(c)) : allCols;
            const q3 = previewSearch.trim().toLowerCase();
            if (q3) {
              rowsData = rowsData.filter((row) =>
                activeCols.some((c) => String(row?.[c] ?? "").toLowerCase().includes(q3)),
              );
            }
            return (
              <div className="space-y-2">
                {allCols.length > 0 && (
                  <details className="rounded border p-2 text-[11px]">
                    <summary className="cursor-pointer font-medium flex items-center gap-1">
                      <Columns3 className="h-3 w-3" /> Colunas ({activeCols.length}/{allCols.length})
                    </summary>
                    <div className="mt-2 flex flex-wrap gap-1">
                      {allCols.map((c) => {
                        const on = activeCols.includes(c);
                        return (
                          <button
                            key={c}
                            type="button"
                            onClick={() => togglePreviewCol(jobId, c)}
                            className={
                              "rounded border px-2 py-0.5 " +
                              (on ? "border-primary bg-primary/10 text-primary" : "text-muted-foreground")
                            }
                          >
                            {c}
                          </button>
                        );
                      })}
                      {selCols && selCols.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setPreviewCols((p) => ({ ...p, [jobId]: [] }))}
                          className="rounded border px-2 py-0.5 text-muted-foreground"
                        >
                          restaurar todas
                        </button>
                      )}
                    </div>
                  </details>
                )}
                {format === "csv" ? (
                  <div className="max-h-[60vh] overflow-auto rounded border">
                    <table className="w-full text-xs">
                      <thead className="sticky top-0 bg-muted">
                        <tr>
                          {activeCols.map((h, i) => (
                            <th key={i} className="border-b p-1 text-left font-mono">{h}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {rowsData.map((row, i) => (
                          <tr key={i} className="odd:bg-muted/30">
                            {activeCols.map((c, j) => (
                              <td key={j} className="border-b p-1 font-mono">{row[c] ?? ""}</td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <div className="p-2 text-[11px] text-muted-foreground">
                      Mostrando {rowsData.length} de {totalCount} linhas ·{" "}
                      {activeCols.length}/{allCols.length} colunas.
                    </div>
                  </div>
                ) : (
                  <div>
                    <pre className="max-h-[60vh] overflow-auto rounded border bg-muted p-2 text-[11px]">
                      {JSON.stringify(
                        rowsData.map((r) => Object.fromEntries(activeCols.map((c) => [c, r?.[c]]))),
                        null,
                        2,
                      )}
                    </pre>
                    <div className="mt-1 text-[11px] text-muted-foreground">
                      Mostrando {rowsData.length} de {totalCount} itens ·{" "}
                      {activeCols.length}/{allCols.length} campos.
                    </div>
                  </div>
                )}
                <DialogFooter className="gap-2 pt-2">
                  <Button variant="ghost" onClick={() => setPreviewFor(null)}>Fechar</Button>
                  <Button
                    variant="outline"
                    disabled={rowsData.length === 0}
                    onClick={() => {
                      const projected = rowsData.map((r) =>
                        Object.fromEntries(activeCols.map((c) => [c, r?.[c]])),
                      );
                      downloadClientSide(
                        projected,
                        `${previewFor.filename.replace(/\.(csv|json)$/i, "")}-preview.${format}`,
                        format,
                        activeCols,
                      );
                    }}
                    title="Baixar apenas as linhas e colunas visíveis"
                  >
                    <Download className="mr-2 h-4 w-4" /> Baixar prévia ({activeCols.length} col.)
                  </Button>
                  <Button
                    onClick={() => {
                      const p = previewFor;
                      if (p) download(p.id, p.filename);
                    }}
                  >
                    <Download className="mr-2 h-4 w-4" /> Baixar completo
                  </Button>
                </DialogFooter>
              </div>
            );
          })()}
        </DialogContent>
      </Dialog>
      {/* Dialog: personalizar nome do arquivo antes de baixar página atual */}
      <Dialog open={!!filenameDialog} onOpenChange={(o) => !o && setFilenameDialog(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Personalizar nome do arquivo</DialogTitle>
            <DialogDescription>
              Ajuste o nome antes de baixar. O sugerido já inclui faixa de datas e status ativos.
            </DialogDescription>
          </DialogHeader>
          {filenameDialog && (
            <div className="space-y-2">
              <Label htmlFor="fn-input" className="text-xs">Nome do arquivo</Label>
              <Input
                id="fn-input"
                value={filenameDialog.filename}
                onChange={(e) =>
                  setFilenameDialog((cur) => (cur ? { ...cur, filename: e.target.value } : cur))
                }
              />
              <p className="text-[11px] text-muted-foreground">
                {filenameDialog.rows.length} linha(s) · formato {filenameDialog.format.toUpperCase()}
              </p>
            </div>
          )}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setFilenameDialog(null)}>Cancelar</Button>
            <Button
              onClick={() => {
                if (!filenameDialog) return;
                const raw = filenameDialog.filename.trim() || `attempts.${filenameDialog.format}`;
                const fn = raw.endsWith(`.${filenameDialog.format}`) ? raw : `${raw}.${filenameDialog.format}`;
                downloadClientSide(filenameDialog.rows, fn, filenameDialog.format);
                setFilenameDialog(null);
              }}
            >
              <Download className="mr-2 h-4 w-4" /> Baixar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Sheet: detalhes completos de uma tentativa (payload + metadados) */}
      <Sheet open={!!attemptDetailsFor} onOpenChange={(o) => !o && setAttemptDetailsFor(null)}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-md">
          <SheetHeader>
            <SheetTitle>Detalhes da tentativa #{attemptDetailsFor?.n}</SheetTitle>
            <SheetDescription>Payload completo do erro e metadados da tentativa.</SheetDescription>
          </SheetHeader>
          {attemptDetailsFor && (
            <div className="mt-3 space-y-3 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <Badge
                  variant={
                    attemptDetailsFor.status === "completed"
                      ? "default"
                      : attemptDetailsFor.status === "failed"
                        ? "destructive"
                        : attemptDetailsFor.status === "canceled"
                          ? "outline"
                          : "secondary"
                  }
                >
                  {attemptDetailsFor.status}
                </Badge>
                {attemptDetailsFor.triggeredBy && (
                  <span className="text-muted-foreground">fonte: {attemptDetailsFor.triggeredBy}</span>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <div className="text-[10px] uppercase text-muted-foreground">Início</div>
                  <div className="font-mono">{new Date(attemptDetailsFor.startedAt).toLocaleString("pt-BR")}</div>
                </div>
                <div>
                  <div className="text-[10px] uppercase text-muted-foreground">Fim</div>
                  <div className="font-mono">
                    {attemptDetailsFor.endedAt
                      ? new Date(attemptDetailsFor.endedAt).toLocaleString("pt-BR")
                      : "—"}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] uppercase text-muted-foreground">Duração</div>
                  <div className="font-mono">
                    {attemptDetailsFor.endedAt
                      ? `${Math.round(
                          (new Date(attemptDetailsFor.endedAt).getTime() -
                            new Date(attemptDetailsFor.startedAt).getTime()) /
                            1000,
                        )}s`
                      : "em andamento"}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] uppercase text-muted-foreground">Tentativa</div>
                  <div className="font-mono">#{attemptDetailsFor.n}</div>
                </div>
              </div>
              <div>
                <div className="mb-1 text-[10px] uppercase text-muted-foreground">
                  Mensagem de erro / stack
                </div>
                <pre className="max-h-[40vh] overflow-auto whitespace-pre-wrap break-words rounded border bg-muted p-2 text-[11px]">
                  {attemptDetailsFor.errorMessage ?? "(sem mensagem de erro)"}
                </pre>
              </div>
              <div>
                <div className="mb-1 text-[10px] uppercase text-muted-foreground">Payload bruto (JSON)</div>
                <pre className="max-h-[30vh] overflow-auto rounded border bg-muted p-2 text-[11px]">
                  {JSON.stringify(attemptDetailsFor, null, 2)}
                </pre>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    navigator.clipboard?.writeText(JSON.stringify(attemptDetailsFor, null, 2));
                    toast.success("Payload copiado.");
                  }}
                >
                  <Copy className="mr-1 h-3 w-3" /> Copiar payload
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setAttemptDetailsFor(null)}>
                  Fechar
                </Button>
              </div>
            </div>
          )}
        </SheetContent>
      </Sheet>

      {/* Prévia CSV/JSON das tentativas selecionadas — usuário confirma antes de baixar. */}
      <Dialog
        open={!!selectedPreview}
        onOpenChange={(o) => {
          if (!o) {
            setSelectedPreview(null);
            setSampleFilename("");
          } else if (selectedPreview && !sampleFilename) {
            setSampleFilename(selectedPreview.filename);
          }
        }}
      >
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>Prévia do download ({selectedPreview?.format?.toUpperCase()})</DialogTitle>
            <DialogDescription>
              Amostra das primeiras {Math.min(20, selectedPreview?.rows.length ?? 0)} de{" "}
              {selectedPreview?.rows.length ?? 0} linha(s) — arquivo: {selectedPreview?.filename}
            </DialogDescription>
          </DialogHeader>
          {selectedPreview && (() => {
            const q4 = selectedPreviewSearch.trim().toLowerCase();
            const filteredSample = (q4
              ? selectedPreview.rows.filter((r) =>
                  attemptsColsArr.some((c) => String((r as any)?.[c] ?? "").toLowerCase().includes(q4)),
                )
              : selectedPreview.rows
            ).slice(0, 20);
            return (
              <>
                <div className="mb-2 space-y-2">
                  <Input
                    placeholder="Filtrar linhas da amostra…"
                    value={selectedPreviewSearch}
                    onChange={(e) => setSelectedPreviewSearch(e.target.value)}
                    className="h-7 text-xs"
                    data-testid="attempts-selected-preview-search"
                  />
                  <div className="flex items-center gap-2">
                    <label className="text-[10px] text-muted-foreground shrink-0">Nome do arquivo:</label>
                    <Input
                      value={sampleFilename || selectedPreview.filename}
                      onChange={(e) => setSampleFilename(e.target.value)}
                      className="h-7 text-xs font-mono"
                      data-testid="attempts-selected-filename"
                    />
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 shrink-0 px-2 text-[10px]"
                      data-testid="attempts-selected-filename-suggest"
                      title="Aplica tokens jobId/status/range com base nas linhas exibidas"
                      onClick={() => {
                        const ext = selectedPreview.format;
                        const base = selectedPreview.filename.replace(/\.(csv|json)$/i, "");
                        const rows = filteredSample as Array<Record<string, unknown>>;
                        const statuses = Array.from(
                          new Set(rows.map((r) => String(r.status ?? "")).filter(Boolean)),
                        );
                        const dates = rows
                          .map((r) => String(r.attempted_at ?? r.created_at ?? ""))
                          .filter(Boolean)
                          .sort();
                        const range =
                          dates.length > 0
                            ? `${dates[0].slice(0, 10)}_${dates[dates.length - 1].slice(0, 10)}`
                            : "";
                        const parts = [base];
                        if (statuses.length === 1) parts.push(statuses[0]);
                        if (range) parts.push(range);
                        setSampleFilename(`${parts.join("-")}.${ext}`);
                      }}
                    >
                      Sugerir tokens
                    </Button>
                  </div>
                </div>
                <pre
                  className="max-h-96 overflow-auto rounded bg-muted p-3 text-[11px]"
                  data-testid="attempts-selected-preview"
                >
                  {renderAttemptsContent(filteredSample, selectedPreview.format, attemptsColsArr)}
                </pre>
                <div className="mt-1 text-[10px] text-muted-foreground">
                  Mostrando {filteredSample.length} de {selectedPreview.rows.length} linha(s).
                </div>
              </>
            );
          })()}
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => { setSelectedPreview(null); setSampleFilename(""); }}>
              Cancelar
            </Button>
            {selectedPreview && (() => {
              const q4 = selectedPreviewSearch.trim().toLowerCase();
              const filteredAll = q4
                ? selectedPreview.rows.filter((r) =>
                    attemptsColsArr.some((c) => String((r as any)?.[c] ?? "").toLowerCase().includes(q4)),
                  )
                : selectedPreview.rows;
              const effectiveName = (sampleFilename || selectedPreview.filename).trim() || selectedPreview.filename;
              const filteredName = q4
                ? effectiveName.replace(/(\.(csv|json))?$/i, `-filtered.${selectedPreview.format}`)
                : effectiveName;
              return (
                <Button
                  variant="secondary"
                  disabled={filteredAll.length === 0}
                  data-testid="attempts-selected-download-filtered"
                  title="Baixa apenas as linhas visíveis no filtro atual da amostra"
                  onClick={() => {
                    downloadClientSide(filteredAll, filteredName, selectedPreview.format);
                  }}
                >
                  <Download className="mr-2 h-4 w-4" /> Baixar amostra filtrada ({filteredAll.length})
                </Button>
              );
            })()}
            <Button
              onClick={() => {
                if (!selectedPreview) return;
                const effectiveName = (sampleFilename || selectedPreview.filename).trim() || selectedPreview.filename;
                downloadClientSide(
                  selectedPreview.rows,
                  effectiveName,
                  selectedPreview.format,
                );
                setSelectedPreview(null);
                setSampleFilename("");
              }}
              disabled={!selectedPreview || selectedPreview.rows.length === 0}
            >
              Confirmar download
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Confirmação de reexecução (single ou bulk) a partir do painel de terminações. */}
      <Dialog open={!!retryConfirm} onOpenChange={(o) => !o && setRetryConfirm(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {retryConfirm && retryConfirm.length > 1
                ? `Reexecutar ${retryConfirm.length} exports?`
                : "Reexecutar este export?"}
            </DialogTitle>
            <DialogDescription>
              Um novo job será criado (com os mesmos parâmetros) para cada item selecionado.
            </DialogDescription>
          </DialogHeader>
          {retryConfirm && (
            <div className="max-h-64 space-y-2 overflow-auto" data-testid="exports-terminal-retry-summary">
              {retryConfirm.map((t) => {
                const exp = expiryLabel(t.finishedAt);
                return (
                  <div key={t.id} className="space-y-1 rounded border bg-muted/30 p-3 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge
                        variant={
                          t.status === "completed" ? "default" : t.status === "failed" ? "destructive" : "outline"
                        }
                        className="text-[10px]"
                      >
                        {t.status}
                      </Badge>
                      <span className="font-mono text-[10px]">#{t.id.slice(0, 8)}</span>
                      <span className="truncate font-mono text-[10px] text-muted-foreground">{t.filename}</span>
                      <span
                        className={
                          "ml-auto text-[10px] " +
                          (exp.expired ? "text-destructive" : exp.warning ? "text-amber-600" : "text-muted-foreground")
                        }
                      >
                        {exp.text}
                      </span>
                      {t.status === "completed" && !exp.expired && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-6 px-2 text-[10px]"
                          data-testid="exports-terminal-retry-download"
                          title="Baixar o export completo deste job sem passar pela prévia"
                          onClick={() =>
                            download(t.id, t.filename).catch((e) =>
                              toast.error(e instanceof Error ? e.message : "Falha ao baixar"),
                            )
                          }
                        >
                          <Download className="mr-1 h-3 w-3" /> Baixar completo
                        </Button>
                      )}
                    </div>
                    <div className="font-mono text-[10px] text-muted-foreground">{t.id}</div>
                  </div>
                );
              })}
            </div>
          )}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setRetryConfirm(null)}>
              Cancelar
            </Button>
            <Button
              data-testid="exports-terminal-retry-confirm"
              disabled={!retryConfirm || retryConfirm.length === 0}
              onClick={async () => {
                const list = retryConfirm;
                if (!list) return;
                setRetryConfirm(null);
                setTerminalSelected(new Set());
                for (const t of list) {
                  await retry(t.id);
                }
              }}
            >
              <RotateCcw className="mr-2 h-4 w-4" />
              {retryConfirm && retryConfirm.length > 1
                ? `Confirmar reexecução (${retryConfirm.length})`
                : "Confirmar reexecução"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Histórico auditável de rodadas de batch/retry — persistido. */}
      <Dialog open={bulkHistoryOpen} onOpenChange={setBulkHistoryOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Histórico de rodadas de batch</DialogTitle>
            <DialogDescription>
              Cada rodada de download em lote ou "Tentar novamente falhas" registra sucesso, falha e cancelamento por jobId.
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-[60vh] space-y-2 overflow-y-auto text-xs">
            {bulkRunHistory.length === 0 ? (
              <p className="text-muted-foreground">Nenhuma rodada registrada.</p>
            ) : (
              bulkRunHistory.map((r, i) => (
                <div key={i} className="rounded border p-2" data-testid="bulk-run-entry">
                  <div className="mb-1 flex flex-wrap items-baseline gap-2">
                    <span className="font-medium">
                      {r.kind === "retry-failed" ? "Retry falhas" : "Batch"}
                    </span>
                    <span className="text-muted-foreground">
                      {new Date(r.at).toLocaleString("pt-BR")}
                    </span>
                    <span className="ml-auto text-[11px] opacity-80">
                      total {r.totalOriginal} · ✔ {r.succeeded.length} · ✘ {r.failed.length} · ⏸ {r.canceled.length}
                    </span>
                  </div>
                  {r.failed.length > 0 && (
                    <ul className="space-y-0.5 text-[11px]">
                      {r.failed.map((f, j) => (
                        <li key={j} className="flex gap-2">
                          <code className="font-mono">#{f.id.slice(0, 8)}</code>
                          <span className="text-destructive/90">{f.reason}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ))
            )}
          </div>
          <DialogFooter className="gap-2">
            <Button variant="ghost" onClick={() => setBulkRunHistory([])}>
              Limpar histórico
            </Button>
            <Button onClick={() => setBulkHistoryOpen(false)}>Fechar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}


