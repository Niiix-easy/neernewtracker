import { useEffect, useRef, useState, useCallback, useMemo } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle,
} from "@/components/ui/sheet";
import { Checkbox } from "@/components/ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Download, Trash2, RefreshCw, Copy, PlayCircle, Share2, XCircle, Mail,
  ChevronDown, ChevronRight, ChevronUp, RotateCw, CheckCircle2, AlertCircle, Clock,
  FileJson, FileText, Send, Settings2, Filter as FilterIcon, ArchiveX,
  ArrowDownWideNarrow, SendHorizonal, CalendarClock, Columns3, ListTree, Undo2,
  Pencil, Upload, Package,
} from "lucide-react";
import { toast } from "sonner";
import {
  listBgCsvJobs, deleteBgCsvJob, getBgCsvText, fmtBytes,
  requestCancelBgCsvJob, getBgCsvJob, saveBgCsvJob,
  appendBgCsvNotification,
  pruneOldBgCsvJobs, getRetentionDays, setRetentionDays,
  BG_CSV_RETENTION_MIN_DAYS, BG_CSV_RETENTION_MAX_DAYS,
  type BgCsvJob, type BgCsvStep, type BgCsvStatus,
} from "@/lib/bg-csv-history";
import {
  getMaxConcurrent, setMaxConcurrent, subscribeSlotStats, currentSlotStats,
  BG_CSV_MIN_CONCURRENT, BG_CSV_MAX_CONCURRENT, type BgCsvSlotStats,
} from "@/lib/bg-csv-concurrency";
import {
  getAllBackoffPolicies, setBackoffPolicy, resetBackoffPolicy, resetAllBackoffPolicies,
  subscribeBackoffPolicies,
  STEP_CODES,
  BACKOFF_MIN_ATTEMPTS, BACKOFF_MAX_ATTEMPTS,
  BACKOFF_MIN_JITTER, BACKOFF_MAX_JITTER,
  DEFAULT_POLICY_BY_STEP,
  type BackoffPolicy, type BgCsvStepCode,
} from "@/lib/bg-csv-backoff-config";
import { useServerFn } from "@tanstack/react-start";
import { shareBgCsv } from "@/lib/bg-csv-share.functions";

type Props = {
  onResume?: (job: BgCsvJob) => void;
  refreshKey?: number;
};

const STEP_LABEL: Record<BgCsvStep["code"], string> = {
  scanning: "Varredura por cursor",
  assembling: "Montando CSV",
  finalizing: "Finalizando arquivo",
  signing: "Assinando link seguro",
  notifying: "Notificando",
  custom: "Evento",
};

function fmtRemaining(ms: number): string {
  if (ms <= 0) return "expirado";
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m`;
  return `${s}s`;
}

function fmtDurationMs(ms: number): string {
  if (!isFinite(ms) || ms < 0) return "—";
  if (ms < 1000) return `${ms}ms`;
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(s < 10 ? 2 : 1)}s`;
  const m = Math.floor(s / 60);
  const rs = Math.round(s % 60);
  return `${m}m ${rs}s`;
}

/** CSV escape defensivo (anti-CWE-1236). */
function csvCell(v: unknown): string {
  const s = v == null ? "" : String(v);
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  if (/[",\n\r]/.test(safe)) return `"${safe.replace(/"/g, '""')}"`;
  return safe;
}

/**
 * Sanitiza nome de arquivo para download: remove caracteres de path, controle
 * e reservados de sistemas de arquivos (Windows/macOS/Linux), colapsa
 * separadores, e garante que o resultado final (incluindo extensão) fique
 * dentro do limite de 200 chars — bem abaixo do teto típico de 255 bytes.
 * Preserva a extensão sempre que possível ao truncar.
 */
export function safeFilename(name: string, maxLen = 200): string {
  const cleaned = String(name)
    // Substitui separadores de path e chars reservados/controle por "_"
    .replace(/[\\/:*?"<>|\x00-\x1f\x7f]/g, "_")
    // Colapsa múltiplos "_" e traços
    .replace(/_+/g, "_")
    .replace(/^[._-]+/, "")
    .trim();
  const safe = cleaned.length > 0 ? cleaned : "download";
  if (safe.length <= maxLen) return safe;
  // Hash curto determinístico do nome original (djb2) para evitar colisões
  // quando o truncamento cortaria a parte que diferencia dois filenames.
  let h = 5381;
  for (let i = 0; i < safe.length; i++) h = ((h << 5) + h + safe.charCodeAt(i)) | 0;
  const hash = (h >>> 0).toString(36).padStart(7, "0").slice(0, 7);
  const ext = detectExtension(safe);
  const suffix = ext ? `~${hash}${ext}` : `~${hash}`;
  return safe.slice(0, Math.max(1, maxLen - suffix.length)) + suffix;
}

/**
 * Descobre a extensão do arquivo mesmo quando ela não está no fim do nome
 * (ex.: "relatorio.pdf_v2_backup" → ".pdf"). Considera apenas extensões
 * conhecidas para não confundir pontos comuns no meio do texto.
 */
const KNOWN_EXTENSIONS = [
  "csv", "json", "xml", "pdf", "xlsx", "xls", "txt", "zip", "html", "md", "png", "jpg", "jpeg", "svg",
];

export function detectExtension(name: string): string | null {
  const lower = name.toLowerCase();
  // 1) Extensão no fim do nome (caso normal).
  const dot = lower.lastIndexOf(".");
  if (dot > 0 && lower.length - dot <= 10) {
    const tail = lower.slice(dot + 1);
    if (/^[a-z0-9]{1,8}$/.test(tail)) return name.slice(dot);
  }
  // 2) Extensão conhecida no meio do nome — usa a última ocorrência.
  let best: { idx: number; ext: string } | null = null;
  for (const ext of KNOWN_EXTENSIONS) {
    const idx = lower.lastIndexOf(`.${ext}`);
    if (idx > 0 && (!best || idx > best.idx)) best = { idx, ext };
  }
  return best ? `.${best.ext}` : null;
}



/** Tick para forçar re-render por segundo (contadores/countdown). */
function useTick(intervalMs: number): number {
  const [t, setT] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setT((x) => x + 1), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return t;
}

// ────────────────────────────────────────────────────────────────────
// BUSCA AVANÇADA (drawer de log completo)
// Suporta tokens `jobId:`, `reason:`, `lastError:` (aspas p/ multi-palavra)
// e texto livre. Ex.: `reason:"template" lastError:timeout falha upload`.
// ────────────────────────────────────────────────────────────────────
export type ParsedSearch = {
  jobIds: string[];
  reasons: string[];
  lastErrors: string[];
  /** Limite inferior de `attemptedAt` (epoch ms) parseado do token `attemptedFrom:`. */
  attemptedFromMs: number | null;
  /** Limite superior de `attemptedAt` (epoch ms) parseado do token `attemptedTo:`. */
  attemptedToMs: number | null;
  free: string[];
  raw: string;
};
const TOKEN_RE = /(jobId|reason|lastError|attemptedFrom|attemptedTo):("([^"]*)"|(\S+))/gi;
/** Converte um valor livre em epoch ms (aceita ISO, `YYYY-MM-DDTHH:mm`, `YYYY-MM-DD` ou epoch ms). */
function parseTimeToken(v: string): number | null {
  if (!v) return null;
  if (/^\d{10,}$/.test(v)) { const n = Number(v); return Number.isFinite(n) ? n : null; }
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : null;
}
export function parseSearchTokens(input: string): ParsedSearch {
  const raw = input ?? "";
  const jobIds: string[] = [];
  const reasons: string[] = [];
  const lastErrors: string[] = [];
  let attemptedFromMs: number | null = null;
  let attemptedToMs: number | null = null;
  let stripped = raw;
  for (const m of raw.matchAll(TOKEN_RE)) {
    const key = m[1].toLowerCase();
    // Preserva case original para tokens de tempo (ISO é case-sensitive na parte 'T').
    const rawVal = (m[3] ?? m[4] ?? "");
    const val = rawVal.toLowerCase();
    if (!val) continue;
    if (key === "jobid") jobIds.push(val);
    else if (key === "reason") reasons.push(val);
    else if (key === "lasterror") lastErrors.push(val);
    else if (key === "attemptedfrom") attemptedFromMs = parseTimeToken(rawVal);
    else if (key === "attemptedto") attemptedToMs = parseTimeToken(rawVal);
    stripped = stripped.replace(m[0], " ");
  }
  const free = stripped.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return { jobIds, reasons, lastErrors, attemptedFromMs, attemptedToMs, free, raw };
}

/** Destaca ocorrências (case-insensitive) de `needles` em `text`. */
export function Highlight({ text, needles }: { text: string; needles: string[] }) {
  const cleaned = needles.filter((n) => n && n.trim().length > 0);
  if (cleaned.length === 0 || !text) return <>{text}</>;
  const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(${cleaned.map(escape).join("|")})`, "ig");
  const parts = text.split(re);
  return (
    <>
      {parts.map((p, i) =>
        i % 2 === 1
          ? <mark key={i} className="bg-yellow-200 dark:bg-yellow-500/30 rounded px-0.5">{p}</mark>
          : <span key={i}>{p}</span>,
      )}
    </>
  );
}

// ────────────────────────────────────────────────────────────────────
// LINK COMPARTILHÁVEL (?bgcsv=<base64url>) — codifica critérios de
// filtro + preset ativo em uma URL portável entre ambientes.
// ────────────────────────────────────────────────────────────────────
export const BG_CSV_SHARE_PARAM = "bgcsv";
export type ShareableFilterState = {
  statuses: BgCsvStatus[];
  jobId: string;
  errorContains: string;
  from: string;
  to: string;
  sort: string;
  reasons: string[];
  lastErrors: string[];
  preset?: BgCsvFilterPreset | null;
  /** Se presente, ao abrir o link foca o painel agregado neste jobId e abre o drawer. */
  focusJobId?: string | null;
};
function b64urlEncode(s: string): string {
  const b64 = typeof btoa === "function"
    ? btoa(unescape(encodeURIComponent(s)))
    : Buffer.from(s, "utf8").toString("base64");
  return b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function b64urlDecode(s: string): string {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  return typeof atob === "function"
    ? decodeURIComponent(escape(atob(b64)))
    : Buffer.from(b64, "base64").toString("utf8");
}
export function encodeShareState(state: ShareableFilterState): string {
  return b64urlEncode(JSON.stringify({ v: 1, ...state }));
}
export function decodeShareState(token: string): ShareableFilterState | null {
  try {
    const obj = JSON.parse(b64urlDecode(token));
    if (!obj || typeof obj !== "object") return null;
    return {
      statuses: Array.isArray(obj.statuses) ? obj.statuses : [],
      jobId: typeof obj.jobId === "string" ? obj.jobId : "",
      errorContains: typeof obj.errorContains === "string" ? obj.errorContains : "",
      from: typeof obj.from === "string" ? obj.from : "",
      to: typeof obj.to === "string" ? obj.to : "",
      sort: typeof obj.sort === "string" ? obj.sort : "recent",
      reasons: Array.isArray(obj.reasons) ? obj.reasons : [],
      lastErrors: Array.isArray(obj.lastErrors) ? obj.lastErrors : [],
      preset: obj.preset && typeof obj.preset === "object" ? obj.preset : null,
      focusJobId: typeof obj.focusJobId === "string" && obj.focusJobId.length > 0 ? obj.focusJobId : null,
    };
  } catch { return null; }
}


// ────────────────────────────────────────────────────────────────────
// COLUNAS do relatório de falhas (persistente)
// ────────────────────────────────────────────────────────────────────
export const FAILURE_REPORT_COLUMNS = [
  "jobId","filename","status","startedAt","finishedAt","kind","code","label",
  "reason","error","attempts","durationMs","recipient","sourceIdx","dedupeKey","page",
] as const;
export type FailureReportColumn = (typeof FAILURE_REPORT_COLUMNS)[number];
const REPORT_COLS_LS = "nertracker.bg-csv.failureReport.cols.v1";
function loadReportCols(): FailureReportColumn[] {
  if (typeof window === "undefined") return [...FAILURE_REPORT_COLUMNS];
  try {
    const raw = window.localStorage.getItem(REPORT_COLS_LS);
    if (!raw) return [...FAILURE_REPORT_COLUMNS];
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [...FAILURE_REPORT_COLUMNS];
    const set = new Set<string>(arr.filter((x) => typeof x === "string"));
    const out = FAILURE_REPORT_COLUMNS.filter((c) => set.has(c));
    return out.length > 0 ? (out as FailureReportColumn[]) : [...FAILURE_REPORT_COLUMNS];
  } catch { return [...FAILURE_REPORT_COLUMNS]; }
}
function saveReportCols(cols: FailureReportColumn[]): void {
  if (typeof window === "undefined") return;
  try { window.localStorage.setItem(REPORT_COLS_LS, JSON.stringify(cols)); } catch { /* ignore */ }
}

// ────────────────────────────────────────────────────────────────────
// PRESETS de colunas do relatório (ordem + visibilidade, persistente)
// ────────────────────────────────────────────────────────────────────
export type FailureReportPreset = {
  id: string;
  name: string;
  cols: FailureReportColumn[]; // ordem = ordem de saída
  createdAt: number;
};
const REPORT_PRESETS_LS = "nertracker.bg-csv.failureReport.presets.v1";
function loadReportPresets(): FailureReportPreset[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(REPORT_PRESETS_LS);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    const set = new Set<string>(FAILURE_REPORT_COLUMNS);
    return arr
      .filter((p: unknown): p is FailureReportPreset =>
        !!p && typeof (p as FailureReportPreset).id === "string"
        && typeof (p as FailureReportPreset).name === "string"
        && Array.isArray((p as FailureReportPreset).cols))
      .map((p) => ({
        ...p,
        cols: p.cols.filter((c: string): c is FailureReportColumn => set.has(c)),
      }))
      .filter((p) => p.cols.length > 0);
  } catch { return []; }
}
function saveReportPresets(presets: FailureReportPreset[]): void {
  if (typeof window === "undefined") return;
  try { window.localStorage.setItem(REPORT_PRESETS_LS, JSON.stringify(presets)); } catch { /* ignore */ }
}

/** Serializa presets para um arquivo JSON portável entre navegadores/ambientes. */
export function serializeReportPresetsFile(presets: FailureReportPreset[]): string {
  return JSON.stringify(
    { kind: "bg-csv.failureReport.presets", version: 1, exportedAt: new Date().toISOString(), presets },
    null,
    2,
  );
}

/** Faz parse defensivo do arquivo de presets, ignorando entradas inválidas/duplicadas. */
export function parseReportPresetsFile(raw: string): FailureReportPreset[] {
  try {
    const obj = JSON.parse(raw);
    const list: unknown = Array.isArray(obj) ? obj : obj?.presets;
    if (!Array.isArray(list)) return [];
    const set = new Set<string>(FAILURE_REPORT_COLUMNS);
    return list
      .filter((p: unknown): p is FailureReportPreset =>
        !!p && typeof (p as FailureReportPreset).name === "string"
        && Array.isArray((p as FailureReportPreset).cols))
      .map((p) => ({
        id: typeof p.id === "string" ? p.id : (crypto.randomUUID?.() ?? `p_${Date.now()}_${Math.random()}`),
        name: p.name,
        cols: p.cols.filter((c: string): c is FailureReportColumn => set.has(c)),
        createdAt: typeof p.createdAt === "number" ? p.createdAt : Date.now(),
      }))
      .filter((p) => p.cols.length > 0);
  } catch { return []; }
}

/**
 * Valida um arquivo de presets e retorna diagnósticos claros:
 *  - `errors`: falhas que impedem qualquer import (JSON inválido, formato desconhecido).
 *  - `warnings`: presets ignorados (sem nome, sem colunas) ou colunas desconhecidas descartadas.
 *  - `presets`: itens válidos (potencialmente com colunas descartadas).
 */
export type ReportPresetsValidation = {
  presets: FailureReportPreset[];
  errors: string[];
  warnings: string[];
};
export function validateReportPresetsFile(raw: string): ReportPresetsValidation {
  const errors: string[] = [];
  const warnings: string[] = [];
  let obj: unknown;
  try { obj = JSON.parse(raw); }
  catch (e) {
    return { presets: [], errors: [`Arquivo não é JSON válido: ${(e as Error).message}`], warnings };
  }
  const list: unknown = Array.isArray(obj) ? obj : (obj as { presets?: unknown })?.presets;
  if (!Array.isArray(list)) {
    errors.push('Formato desconhecido — esperado um array de presets ou { presets: [...] }.');
    return { presets: [], errors, warnings };
  }
  const known = new Set<string>(FAILURE_REPORT_COLUMNS);
  const presets: FailureReportPreset[] = [];
  list.forEach((raw, i) => {
    const p = raw as Partial<FailureReportPreset> | null;
    const label = p && typeof p.name === "string" && p.name ? `"${p.name}"` : `#${i + 1}`;
    if (!p || typeof p !== "object") { warnings.push(`Preset ${label}: entrada inválida, ignorada.`); return; }
    if (typeof p.name !== "string" || !p.name.trim()) { warnings.push(`Preset ${label}: nome ausente, ignorado.`); return; }
    if (!Array.isArray(p.cols)) { warnings.push(`Preset ${label}: campo "cols" ausente, ignorado.`); return; }
    const validCols: FailureReportColumn[] = [];
    const unknownCols: string[] = [];
    for (const c of p.cols) {
      if (typeof c === "string" && known.has(c)) validCols.push(c as FailureReportColumn);
      else if (typeof c === "string") unknownCols.push(c);
    }
    if (unknownCols.length > 0) {
      warnings.push(`Preset ${label}: coluna(s) desconhecida(s) descartada(s): ${unknownCols.join(", ")}.`);
    }
    if (validCols.length === 0) { warnings.push(`Preset ${label}: nenhuma coluna reconhecida, ignorado.`); return; }
    presets.push({
      id: typeof p.id === "string" ? p.id : (crypto.randomUUID?.() ?? `p_${Date.now()}_${Math.random()}`),
      name: p.name.trim(),
      cols: validCols,
      createdAt: typeof p.createdAt === "number" ? p.createdAt : Date.now(),
    });
  });
  if (presets.length === 0 && errors.length === 0) {
    errors.push("Nenhum preset válido encontrado no arquivo.");
  }
  return { presets, errors, warnings };
}

// ────────────────────────────────────────────────────────────────────
// PRESETS de FILTROS do histórico (persistente)
// ────────────────────────────────────────────────────────────────────
export type BgCsvFilterSortKey =
  | "recent" | "oldest" | "rows_desc" | "size_desc" | "status"
  | "attempts_desc" | "reason";
export type BgCsvFilterPreset = {
  id: string;
  name: string;
  createdAt: number;
  statuses: BgCsvStatus[];
  jobId: string;
  errorContains: string;
  from: string;
  to: string;
  sort: BgCsvFilterSortKey;
  reasons: string[];
  lastErrors: string[];
};
const FILTER_PRESETS_LS = "nertracker.bg-csv.filterPresets.v1";
function loadFilterPresets(): BgCsvFilterPreset[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(FILTER_PRESETS_LS);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    return (arr as BgCsvFilterPreset[]).filter((p) => p && typeof p.name === "string");
  } catch { return []; }
}
function saveFilterPresets(list: BgCsvFilterPreset[]): void {
  if (typeof window === "undefined") return;
  try { window.localStorage.setItem(FILTER_PRESETS_LS, JSON.stringify(list)); } catch { /* ignore */ }
}

/** Serializa presets de filtros p/ arquivo JSON portável entre ambientes. */
export function serializeFilterPresetsFile(presets: BgCsvFilterPreset[]): string {
  return JSON.stringify(
    { kind: "bg-csv.filter.presets", version: 1, exportedAt: new Date().toISOString(), presets },
    null, 2,
  );
}

export type FilterPresetsValidation = {
  presets: BgCsvFilterPreset[];
  errors: string[];
  warnings: string[];
};
const _ALL_STATUS_SET = new Set<BgCsvStatus>(["queued","running","completed","canceled","failed"]);
const _ALL_SORT_SET = new Set<BgCsvFilterSortKey>([
  "recent","oldest","rows_desc","size_desc","status","attempts_desc","reason",
]);
export function validateFilterPresetsFile(raw: string): FilterPresetsValidation {
  const errors: string[] = [];
  const warnings: string[] = [];
  let obj: unknown;
  try { obj = JSON.parse(raw); }
  catch (e) {
    return { presets: [], errors: [`Arquivo não é JSON válido: ${(e as Error).message}`], warnings };
  }
  const list: unknown = Array.isArray(obj) ? obj : (obj as { presets?: unknown })?.presets;
  if (!Array.isArray(list)) {
    errors.push('Formato desconhecido — esperado um array de presets ou { presets: [...] }.');
    return { presets: [], errors, warnings };
  }
  const presets: BgCsvFilterPreset[] = [];
  list.forEach((r, i) => {
    const p = r as Partial<BgCsvFilterPreset> | null;
    const label = p && typeof p.name === "string" && p.name ? `"${p.name}"` : `#${i + 1}`;
    if (!p || typeof p !== "object") { warnings.push(`Perfil ${label}: entrada inválida, ignorada.`); return; }
    if (typeof p.name !== "string" || !p.name.trim()) { warnings.push(`Perfil ${label}: nome ausente, ignorado.`); return; }
    const statuses = Array.isArray(p.statuses)
      ? (p.statuses.filter((s): s is BgCsvStatus => typeof s === "string" && _ALL_STATUS_SET.has(s as BgCsvStatus)))
      : [];
    const unknownStatuses = Array.isArray(p.statuses)
      ? p.statuses.filter((s) => typeof s === "string" && !_ALL_STATUS_SET.has(s as BgCsvStatus))
      : [];
    if (unknownStatuses.length > 0) warnings.push(`Perfil ${label}: status desconhecido descartado: ${unknownStatuses.join(", ")}.`);
    const sort: BgCsvFilterSortKey = typeof p.sort === "string" && _ALL_SORT_SET.has(p.sort as BgCsvFilterSortKey)
      ? (p.sort as BgCsvFilterSortKey) : "recent";
    presets.push({
      id: typeof p.id === "string" ? p.id : (crypto.randomUUID?.() ?? `fp_${Date.now()}_${Math.random()}`),
      name: p.name.trim(),
      createdAt: typeof p.createdAt === "number" ? p.createdAt : Date.now(),
      statuses,
      jobId: typeof p.jobId === "string" ? p.jobId : "",
      errorContains: typeof p.errorContains === "string" ? p.errorContains : "",
      from: typeof p.from === "string" ? p.from : "",
      to: typeof p.to === "string" ? p.to : "",
      sort,
      reasons: Array.isArray(p.reasons) ? p.reasons.filter((x): x is string => typeof x === "string") : [],
      lastErrors: Array.isArray(p.lastErrors) ? p.lastErrors.filter((x): x is string => typeof x === "string") : [],
    });
  });
  if (presets.length === 0 && errors.length === 0) {
    errors.push("Nenhum perfil válido encontrado no arquivo.");
  }
  return { presets, errors, warnings };
}

/**
 * Uma tentativa dentro de um reenvio em lote (para telemetria ao vivo).
 * `status="running"` indica que a chamada está em andamento; os demais
 * são estados finais.
 */
export type BulkAttemptEntry = {
  at: number;
  jobId: string;
  notifIdx: number;
  status: "running" | "sent" | "skipped" | "failed" | "missing";
  recipient?: string | null;
  reason?: string | null;
};


// ────────────────────────────────────────────────────────────────────
// AGENDAMENTOS de reenvio em lote (persistente)
// ────────────────────────────────────────────────────────────────────
export type ScheduleHistoryEntry = {
  at: number;
  action: "created" | "edited" | "canceled" | "cancel_requested";
  changes?: Array<{ field: "scheduledFor" | "targets"; before: unknown; after: unknown }>;
};
export type ScheduledBulkResend = {
  id: string;                                      // uuid
  scheduledFor: number;                            // epoch ms
  createdAt: number;                               // epoch ms
  createdLabel: string;                            // p/ auditoria/UI
  targets: Array<{ jobId: string; notifIdx: number }>;
  status: "pending" | "running" | "done" | "canceled" | "expired";
  lastRunAt?: number | null;
  result?: { sent: number; skipped: number; failed: number; missing: number } | null;
  /** Auditoria de mudanças: created/edited/canceled com diff. */
  history?: ScheduleHistoryEntry[];
};
const SCHED_LS = "nertracker.bg-csv.schedResends.v1";
function loadSchedules(): ScheduledBulkResend[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(SCHED_LS);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    return (arr as ScheduledBulkResend[]).map((s) => ({ ...s, history: Array.isArray(s.history) ? s.history : [] }));
  } catch { return []; }
}
function saveSchedules(list: ScheduledBulkResend[]): void {
  if (typeof window === "undefined") return;
  try { window.localStorage.setItem(SCHED_LS, JSON.stringify(list)); } catch { /* ignore */ }
}

// ────────────────────────────────────────────────────────────────────
// DIFF de política de backoff (para preview do reset)
// ────────────────────────────────────────────────────────────────────
export type BackoffDiff = {
  step: BgCsvStepCode;
  changed: boolean;
  fields: Array<{ key: keyof BackoffPolicy; before: number; after: number }>;
};
export function computeBackoffDiff(
  current: BackoffPolicy,
  next: BackoffPolicy,
  step: BgCsvStepCode,
): BackoffDiff {
  const keys: Array<keyof BackoffPolicy> =
    ["maxAttempts","baseDelayMs","maxDelayMs","factor","jitterMs"];
  const fields = keys
    .filter((k) => current[k] !== next[k])
    .map((k) => ({ key: k, before: current[k] as number, after: next[k] as number }));
  return { step, changed: fields.length > 0, fields };
}


export function BgCsvHistoryPanel({ onResume, refreshKey }: Props) {
  const [jobs, setJobs] = useState<BgCsvJob[]>([]);
  const [sharingId, setSharingId] = useState<string | null>(null);
  const [resendingKey, setResendingKey] = useState<string | null>(null);
  const [expandedSteps, setExpandedSteps] = useState<Record<string, boolean>>({});
  const [expandedNotif, setExpandedNotif] = useState<Record<string, boolean>>({});
  const [cancelTarget, setCancelTarget] = useState<BgCsvJob | null>(null);
  const [slotStats, setSlotStats] = useState<BgCsvSlotStats>(() => currentSlotStats());

  // ── Filtros / busca / ordenação
  type SortKey =
    | "recent" | "oldest" | "rows_desc" | "size_desc" | "status"
    | "attempts_desc" | "reason";
  const ALL_STATUS: BgCsvStatus[] = ["queued", "running", "completed", "canceled", "failed"];
  const [showFilters, setShowFilters] = useState(false);
  const [fStatus, setFStatus] = useState<Set<BgCsvStatus>>(new Set(ALL_STATUS));
  const [fJobId, setFJobId] = useState("");
  const [fError, setFError] = useState("");
  const [fFrom, setFFrom] = useState<string>(""); // datetime-local
  const [fTo, setFTo] = useState<string>("");
  const [fSort, setFSort] = useState<SortKey>("recent");
  /**
   * Filtros por MOTIVO estruturado (notification.reason) e por padrão de
   * lastError (etapas do stepsLog). Uso multi-select por seleção explícita
   * a partir dos valores presentes na base — não é busca textual.
   */
  const [fReasons, setFReasons] = useState<Set<string>>(new Set());
  const [fLastErrors, setFLastErrors] = useState<Set<string>>(new Set());

  // ── Seleção de notificações falhadas p/ reenvio em lote
  //     Estrutura: { [jobId]: Set<notifIdx> }
  const [selectedFails, setSelectedFails] = useState<Record<string, Set<number>>>({});
  const [bulkRunning, setBulkRunning] = useState(false);
  /** Progresso em tempo real do reenvio em lote (parcial acessível ao cancelar). */
  const [bulkProgress, setBulkProgress] = useState<{
    done: number; total: number; sent: number; skipped: number; failed: number;
    attempts: BulkAttemptEntry[];
  } | null>(null);
  const bulkCancelRef = useRef<boolean>(false);

  // ── Presets de filtros do histórico
  const [filterPresets, setFilterPresetsState] = useState<BgCsvFilterPreset[]>(() => loadFilterPresets());
  const [newFilterPresetName, setNewFilterPresetName] = useState<string>("");

  // ── Retenção
  const [retentionDays, setRetentionDaysState] = useState<number>(() => getRetentionDays());
  const [lastPrune, setLastPrune] = useState<{ removedJobs: number; clearedLinks: number } | null>(null);

  // ── Config de backoff por etapa (assinatura para re-render em mudanças)
  const [backoffPolicies, setBackoffPolicies] =
    useState<Record<BgCsvStepCode, BackoffPolicy>>(() => getAllBackoffPolicies());
  useEffect(() => subscribeBackoffPolicies(() => setBackoffPolicies(getAllBackoffPolicies())), []);

  // ── Colunas do relatório de falhas (persistente por navegador)
  const [reportCols, setReportColsState] = useState<FailureReportColumn[]>(() => loadReportCols());
  const [reportColsOpen, setReportColsOpen] = useState(false);

  // ── Presets de colunas do relatório (ordem + visibilidade)
  const [reportPresets, setReportPresetsState] = useState<FailureReportPreset[]>(() => loadReportPresets());
  const [newPresetName, setNewPresetName] = useState<string>("");

  // ── Paginação incremental do histórico
  const [visibleJobs, setVisibleJobs] = useState<number>(20);
  const [notifPageByJob, setNotifPageByJob] = useState<Record<string, number>>({});
  const NOTIF_PAGE_SIZE = 10;


  // ── Agendamentos de reenvio em lote (persistente)
  const [schedules, setSchedules] = useState<ScheduledBulkResend[]>(() => loadSchedules());
  const [scheduleDialogOpen, setScheduleDialogOpen] = useState(false);
  const [scheduleWhen, setScheduleWhen] = useState<string>("");

  // ── Cancelamento de agendamento: confirmação + estado "cancelando…"
  const [pendingScheduleCancel, setPendingScheduleCancel] = useState<string | null>(null);
  const [cancelingScheduleIds, setCancelingScheduleIds] = useState<Set<string>>(() => new Set());

  // ── Edição de agendamento (data/hora + destinatários/alvos)
  const [editingSchedule, setEditingSchedule] = useState<ScheduledBulkResend | null>(null);
  const [editScheduleWhen, setEditScheduleWhen] = useState<string>("");
  const [editScheduleTargets, setEditScheduleTargets] = useState<Array<{ jobId: string; notifIdx: number }>>([]);
  const [scheduleHistoryOpen, setScheduleHistoryOpen] = useState<string | null>(null);

  // ── Sentinel para auto-carregamento incremental (virtualização leve)
  const jobsSentinelRef = useRef<HTMLDivElement | null>(null);

  // ── Import de presets (input file oculto)
  const presetsImportInputRef = useRef<HTMLInputElement | null>(null);
  const filterPresetsImportInputRef = useRef<HTMLInputElement | null>(null);

  // ── Revisão pré-execução do reenvio em lote
  const [reviewMode, setReviewMode] = useState<null | "run" | "schedule">(null);

  // ── Busca dentro do drawer de log completo
  const [notifDrawerQuery, setNotifDrawerQuery] = useState<string>("");

  // ── Drawer de log completo de uma notificação falhada selecionada
  const [notifDrawer, setNotifDrawer] = useState<{ jobId: string; notifIdx: number } | null>(null);

  // ── Drawer com tentativas cronológicas de um job (agregado por jobId)
  const [jobAggDrawer, setJobAggDrawer] = useState<string | null>(null);
  /**
   * Quando o `focusJobId` do link compartilhado NÃO existe no histórico atual
   * e abrimos automaticamente o "vizinho mais próximo", guardamos aqui o id
   * original — para renderizar o botão "voltar ao original" e permitir ao
   * usuário forçar a abertura mesmo sem dados (o drawer mostra vazio + aviso).
   */
  const [originalMissingJobId, setOriginalMissingJobId] = useState<string | null>(null);
  /** Filtros locais de intervalo temporal para as tentativas do jobAggDrawer. */
  const [attemptFromInput, setAttemptFromInput] = useState<string>("");
  const [attemptToInput, setAttemptToInput] = useState<string>("");
  /**
   * Filtro por REASON no drawer agregado. Quando não vazio, restringe as
   * tentativas consideradas (e todos os exports: CSV/JSON/Falhas/Resumo/PDF)
   * às tentativas cujo `reason` está no set. Interativo: chips na lista
   * "Resumo de falhas por motivo" alternam a seleção.
   */
  const [selectedReasonFilters, setSelectedReasonFilters] = useState<Set<string>>(new Set());
  /**
   * Preserva o último jobId aberto no drawer para diferenciar
   * "fechar & reabrir o MESMO job" (mantém filtros) de "abrir OUTRO job"
   * (reseta filtros). Sem isso, reabrir sem recarregar herda filtros
   * de um job anterior sem relação.
   */
  const lastOpenedJobIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!jobAggDrawer) return;
    if (lastOpenedJobIdRef.current && lastOpenedJobIdRef.current !== jobAggDrawer) {
      setAttemptFromInput("");
      setAttemptToInput("");
      setSelectedReasonFilters(new Set());
    }
    lastOpenedJobIdRef.current = jobAggDrawer;
  }, [jobAggDrawer]);
  /**
   * Tamanho de página da lista de tentativas dentro do drawer. `0` = "todas".
   * Persistido em localStorage (`bg-csv-attempts-page-size`) e no URL
   * (`bgcsvps`) para manter consistente após reload / link compartilhado.
   */
  const [attemptsPageSize, setAttemptsPageSize] = useState<number>(() => {
    if (typeof window === "undefined") return 50;
    const raw = window.localStorage.getItem("bg-csv-attempts-page-size");
    const n = raw ? Number(raw) : NaN;
    return Number.isFinite(n) && n >= 0 ? n : 50;
  });
  useEffect(() => {
    if (typeof window === "undefined") return;
    window.localStorage.setItem("bg-csv-attempts-page-size", String(attemptsPageSize));
  }, [attemptsPageSize]);
  /**
   * Mensagem de erro exibida DENTRO do drawer quando um export é
   * bloqueado (ex.: permissão negada). Sinalizada por
   * `localStorage['bg-csv-export-forbidden']` — permite testar
   * o fluxo em E2E e integrar com um gate de permissões real depois.
   */
  const [drawerExportError, setDrawerExportError] = useState<string | null>(null);
  const isExportForbidden = useCallback((): string | null => {
    if (typeof window === "undefined") return null;
    const flag = window.localStorage.getItem("bg-csv-export-forbidden");
    if (!flag) return null;
    return flag === "1" || flag.toLowerCase() === "true"
      ? "Você não tem permissão para exportar dados agregados deste job."
      : flag;
  }, []);
  /**
   * Loading do export ativo no drawer (evita cliques duplicados e dá
   * feedback visual). Um único kind por vez — a UI desabilita TODOS os
   * botões de export enquanto qualquer um deles roda.
   * kinds: "csv" | "json" | "failed-csv" | "failed-json"
   *      | "summary-csv" | "summary-json" | "summary-pdf"
   */
  const [exportingKind, setExportingKind] = useState<string | null>(null);
  const isExporting = exportingKind !== null;
  /** Estado do botão "copiar URL do drawer" (feedback visual efêmero). */
  const [copyDrawerUrlState, setCopyDrawerUrlState] = useState<"idle" | "ok" | "err">("idle");
  const copyDrawerUrl = useCallback(async () => {
    if (typeof window === "undefined") return;
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopyDrawerUrlState("ok");
      toast.success("URL do drawer copiada.");
    } catch (e) {
      setCopyDrawerUrlState("err");
      toast.error("Falha ao copiar URL.", {
        description: e instanceof Error ? e.message : String(e),
      });
    } finally {
      window.setTimeout(() => setCopyDrawerUrlState("idle"), 1800);
    }
  }, []);
  /**
   * Presets do drawer agregado: { name, from, to, reasons, pageSize }.
   * Persistidos em localStorage — permitem restaurar rapidamente um
   * recorte típico (ex.: "últimas 24h + timeout").
   */
  type DrawerPreset = {
    name: string;
    from: string;
    to: string;
    reasons: string[];
    pageSize: number;
  };
  const DRAWER_PRESETS_KEY = "bg-csv-drawer-presets";
  const [drawerPresets, setDrawerPresets] = useState<DrawerPreset[]>(() => {
    if (typeof window === "undefined") return [];
    try {
      const raw = window.localStorage.getItem(DRAWER_PRESETS_KEY);
      if (!raw) return [];
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(
        (p): p is DrawerPreset =>
          !!p && typeof p === "object" &&
          typeof (p as DrawerPreset).name === "string" &&
          typeof (p as DrawerPreset).from === "string" &&
          typeof (p as DrawerPreset).to === "string" &&
          Array.isArray((p as DrawerPreset).reasons) &&
          typeof (p as DrawerPreset).pageSize === "number",
      );
    } catch {
      return [];
    }
  });
  const persistDrawerPresets = useCallback((next: DrawerPreset[]) => {
    setDrawerPresets(next);
    if (typeof window !== "undefined") {
      window.localStorage.setItem(DRAWER_PRESETS_KEY, JSON.stringify(next));
    }
  }, []);
  // ── Nome do preset atualmente aplicado (para incluir no link compartilhável)
  const [activeFilterPresetName, setActiveFilterPresetName] = useState<string | null>(null);

  // ── Preview de "restaurar padrões" do backoff (mostra diff antes de aplicar)
  const [backoffResetPreview, setBackoffResetPreview] = useState<
    | { kind: "all"; diffs: BackoffDiff[] }
    | { kind: "step"; step: BgCsvStepCode; diffs: BackoffDiff[] }
    | null
  >(null);

  const shareBgCsvFn = useServerFn(shareBgCsv);
  const tick = useTick(1000);

  // Assina estatísticas de slots (running/waiting/max) para exibir a fila em tempo real.
  useEffect(() => {
    setSlotStats(currentSlotStats());
    return subscribeSlotStats(setSlotStats);
  }, []);

  const reload = useCallback(async () => {
    setJobs(await listBgCsvJobs());
  }, []);

  useEffect(() => { void reload(); }, [reload, refreshKey]);

  // Retenção: roda uma poda ao montar e sempre que o usuário mudar o limite.
  useEffect(() => {
    (async () => {
      try {
        const res = await pruneOldBgCsvJobs(retentionDays);
        setLastPrune({ removedJobs: res.removedJobs, clearedLinks: res.clearedLinks });
        if (res.removedJobs > 0 || res.clearedLinks > 0) {
          await reload();
          if (res.removedJobs > 0) {
            toast.info(`Retenção: ${res.removedJobs} job(s) antigo(s) removido(s).`, {
              description: res.clearedLinks > 0
                ? `${res.clearedLinks} link(s) expirado(s) também limpo(s).`
                : undefined,
            });
          }
        }
      } catch {
        /* ignorar — retenção é best-effort */
      }
    })();
  }, [retentionDays, reload]);

  // Auto-refresh enquanto houver job running OU queued.
  useEffect(() => {
    if (!jobs.some((j) => j.status === "running" || j.status === "queued")) return;
    const t = setInterval(() => void reload(), 1500);
    return () => clearInterval(t);
  }, [jobs, reload]);

  const downloadJob = useCallback(async (job: BgCsvJob) => {
    const csv = await getBgCsvText(job.id);
    if (!csv) { toast.error("CSV indisponível (arquivo expirado ou removido)."); return; }
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = job.filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, []);

  const copyMeta = useCallback((job: BgCsvJob) => {
    const meta = JSON.stringify({
      id: job.id, startedAt: new Date(job.startedAt).toISOString(),
      finishedAt: job.finishedAt ? new Date(job.finishedAt).toISOString() : null,
      status: job.status, rows: job.rows, sizeBytes: job.sizeBytes,
      filters: job.filters, filename: job.filename,
      sharedUrl: job.sharedUrl ?? null,
      sharedUrlExpiresAt: job.sharedUrlExpiresAt
        ? new Date(job.sharedUrlExpiresAt).toISOString() : null,
      notifications: job.notifications ?? [],
    }, null, 2);
    navigator.clipboard.writeText(meta).then(
      () => toast.success("Metadados copiados"),
      () => toast.error("Falha ao copiar"),
    );
  }, []);

  const removeJob = useCallback(async (id: string) => {
    await deleteBgCsvJob(id);
    await reload();
  }, [reload]);

  /** Regenera link assinado (mesmo escopo/filtros do job — reaproveita o CSV local). */
  const regenerateSignedLink = useCallback(async (job: BgCsvJob, opts?: { notify?: boolean }) => {
    const csv = await getBgCsvText(job.id);
    if (!csv) {
      toast.error("CSV local indisponível — não é possível regerar link.", {
        description: "Rode a exportação novamente com os mesmos filtros.",
      });
      return;
    }
    setSharingId(job.id);
    try {
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
      const b64 = await new Promise<string>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => {
          const s = String(r.result || "");
          const i = s.indexOf(",");
          resolve(i >= 0 ? s.slice(i + 1) : s);
        };
        r.onerror = () => reject(r.error ?? new Error("read error"));
        r.readAsDataURL(blob);
      });
      const res = await shareBgCsvFn({
        data: {
          jobId: job.id, filename: job.filename, csvBase64: b64,
          rows: job.rows, sizeBytes: job.sizeBytes,
          notifyEmail: !!opts?.notify,
        },
      });
      const fresh = await getBgCsvJob(job.id);
      if (fresh) {
        await saveBgCsvJob({
          ...fresh,
          sharedUrl: res.signedUrl,
          sharedUrlExpiresAt: new Date(res.expiresAt).getTime(),
          notifiedAt: res.emailed ? Date.now() : fresh.notifiedAt ?? null,
        });
      }
      if (opts?.notify) {
        await appendBgCsvNotification(job.id, {
          at: Date.now(),
          recipient: res.recipient ?? null,
          ok: res.emailed,
          error: res.emailed ? null : (res.emailReason ?? null),
        });
      }
      try { await navigator.clipboard.writeText(res.signedUrl); } catch { /* noop */ }
      toast.success("Novo link seguro gerado e copiado", {
        description: `Expira em ${new Date(res.expiresAt).toLocaleString("pt-BR")}`,
      });
      await reload();
    } catch (e) {
      toast.error("Falha ao gerar link seguro", { description: (e as Error).message });
    } finally {
      setSharingId(null);
    }
  }, [reload, shareBgCsvFn]);

  /**
   * Idempotência de reenvio: janela deslizante de 2 minutos por
   * (jobId, sourceIdx). Se já houve um envio bem-sucedido no mesmo
   * bucket, o novo clique é PULADO e registrado como
   * `skipped=true, reason="duplicate_within_window"`. Isso evita
   * duplicatas quando o usuário clica repetidamente ou quando
   * reprocessamentos automáticos ocorrem.
   */
  const IDEMPOTENCY_WINDOW_MS = 2 * 60 * 1000;
  const buildDedupeKey = (jobId: string, sourceIdx: number | null): string => {
    const bucket = Math.floor(Date.now() / IDEMPOTENCY_WINDOW_MS);
    return `${jobId}:${sourceIdx ?? "root"}:${bucket}`;
  };
  const findRecentSuccess = (
    job: BgCsvJob, sourceIdx: number | null,
  ): { dedupeKey: string; at: number } | null => {
    const notifs = job.notifications ?? [];
    const cutoff = Date.now() - IDEMPOTENCY_WINDOW_MS;
    for (let i = notifs.length - 1; i >= 0; i--) {
      const n = notifs[i];
      if (n.at < cutoff) break;
      if (n.ok && !n.skipped && (n.sourceIdx ?? null) === sourceIdx) {
        return { dedupeKey: n.dedupeKey ?? buildDedupeKey(job.id, sourceIdx), at: n.at };
      }
    }
    return null;
  };

  /**
   * Reenvia notificação por e-mail para o mesmo destinatário e registra a
   * nova tentativa no histórico. O e-mail real é sempre o do usuário
   * autenticado (definido no server-side por `shareBgCsv`), então preservar
   * o destinatário é intrínseco.
   */
  const resendFailedNotification = useCallback(async (
    job: BgCsvJob, notifIdx: number, opts?: { silentSkip?: boolean },
  ): Promise<{ ok: boolean; skipped: boolean; reason?: string }> => {
    const key = `${job.id}:${notifIdx}`;
    // ── Idempotência: já teve sucesso recente para esta origem?
    const recent = findRecentSuccess(job, notifIdx);
    if (recent) {
      await appendBgCsvNotification(job.id, {
        at: Date.now(),
        recipient: null,
        ok: false,
        skipped: true,
        reason: "duplicate_within_window",
        sourceIdx: notifIdx,
        dedupeKey: recent.dedupeKey,
        error: `Reenvio ignorado — já enviado há ${Math.round((Date.now() - recent.at) / 1000)}s.`,
      });
      if (!opts?.silentSkip) {
        toast.info("Reenvio ignorado (idempotência).", {
          description: `Já houve envio bem-sucedido nos últimos ${Math.round(IDEMPOTENCY_WINDOW_MS / 60000)} min.`,
        });
      }
      await reload();
      return { ok: false, skipped: true, reason: "duplicate_within_window" };
    }

    const csv = await getBgCsvText(job.id);
    if (!csv) {
      await appendBgCsvNotification(job.id, {
        at: Date.now(), recipient: null, ok: false,
        skipped: false, reason: "csv_unavailable",
        sourceIdx: notifIdx,
        dedupeKey: buildDedupeKey(job.id, notifIdx),
        error: "CSV local indisponível.",
      });
      if (!opts?.silentSkip) {
        toast.error("CSV local indisponível — não é possível reenviar notificação.", {
          description: "Rode a exportação novamente com os mesmos filtros.",
        });
      }
      await reload();
      return { ok: false, skipped: false, reason: "csv_unavailable" };
    }
    setResendingKey(key);
    try {
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
      const b64 = await new Promise<string>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => {
          const s = String(r.result || "");
          const i = s.indexOf(",");
          resolve(i >= 0 ? s.slice(i + 1) : s);
        };
        r.onerror = () => reject(r.error ?? new Error("read error"));
        r.readAsDataURL(blob);
      });
      const dedupeKey = buildDedupeKey(job.id, notifIdx);
      const res = await shareBgCsvFn({
        data: {
          jobId: job.id, filename: job.filename, csvBase64: b64,
          rows: job.rows, sizeBytes: job.sizeBytes,
          notifyEmail: true,
        },
      });
      const fresh = await getBgCsvJob(job.id);
      if (fresh) {
        await saveBgCsvJob({
          ...fresh,
          sharedUrl: res.signedUrl,
          sharedUrlExpiresAt: new Date(res.expiresAt).getTime(),
          notifiedAt: res.emailed ? Date.now() : fresh.notifiedAt ?? null,
        });
      }
      await appendBgCsvNotification(job.id, {
        at: Date.now(),
        recipient: res.recipient ?? null,
        ok: res.emailed,
        error: res.emailed ? null : (res.emailReason ?? null),
        reason: res.emailed ? "resent_ok" : (res.emailReason ?? "resend_failed"),
        sourceIdx: notifIdx,
        dedupeKey,
      });
      if (!opts?.silentSkip) {
        if (res.emailed) toast.success(`Notificação reenviada${res.recipient ? ` para ${res.recipient}` : ""}.`);
        else toast.warning("Reenvio falhou novamente.", { description: res.emailReason ?? undefined });
      }
      await reload();
      return { ok: res.emailed, skipped: false, reason: res.emailed ? "resent_ok" : (res.emailReason ?? "resend_failed") };
    } catch (e) {
      const msg = (e as Error).message;
      await appendBgCsvNotification(job.id, {
        at: Date.now(), recipient: null, ok: false, error: msg,
        reason: "resend_exception",
        sourceIdx: notifIdx,
        dedupeKey: buildDedupeKey(job.id, notifIdx),
      });
      if (!opts?.silentSkip) toast.error("Falha ao reenviar notificação", { description: msg });
      await reload();
      return { ok: false, skipped: false, reason: "resend_exception" };
    } finally {
      setResendingKey(null);
    }
  }, [reload, shareBgCsvFn]);

  /**
   * Executa reenvio em lote para uma lista EXPLÍCITA de alvos (jobId+notifIdx).
   * Reutilizado pelo botão manual e pelo agendador (poller de schedules).
   * Retorna o resumo final para persistência em auditoria.
   */
  const runBulkResendTargets = useCallback(async (
    targets: Array<{ jobId: string; notifIdx: number }>,
    opts?: { source?: "manual" | "scheduled"; scheduleId?: string | null },
  ): Promise<{ sent: number; skipped: number; failed: number; missing: number; canceled: boolean }> => {
    if (targets.length === 0) {
      toast.info("Nenhuma notificação falhada para reenvio.");
      return { sent: 0, skipped: 0, failed: 0, missing: 0, canceled: false };
    }
    bulkCancelRef.current = false;
    setBulkRunning(true);
    const attemptsLog: BulkAttemptEntry[] = [];
    const pushAttempt = (entry: Omit<BulkAttemptEntry, "at">) => {
      attemptsLog.unshift({ ...entry, at: Date.now() });
      // Mantém últimas 100 tentativas na UI para não crescer sem limite.
      if (attemptsLog.length > 100) attemptsLog.length = 100;
    };
    setBulkProgress({ done: 0, total: targets.length, sent: 0, skipped: 0, failed: 0, attempts: [] });
    let sent = 0, skipped = 0, failed = 0, missing = 0, done = 0;
    let canceled = false;
    for (const t of targets) {
      if (bulkCancelRef.current) { canceled = true; break; }
      // Registra "em andamento" ANTES da chamada para dar feedback ao vivo.
      pushAttempt({ jobId: t.jobId, notifIdx: t.notifIdx, status: "running" });
      setBulkProgress({ done, total: targets.length, sent, skipped, failed, attempts: [...attemptsLog] });
      const job = jobs.find((j) => j.id === t.jobId);
      if (!job) {
        missing++; done++;
        attemptsLog[0] = { ...attemptsLog[0], status: "missing", at: Date.now() };
        setBulkProgress({ done, total: targets.length, sent, skipped, failed, attempts: [...attemptsLog] });
        continue;
      }
      const notif = (job.notifications ?? [])[t.notifIdx];
      if (!notif || notif.ok || notif.skipped) {
        skipped++; done++;
        attemptsLog[0] = { ...attemptsLog[0], status: "skipped", at: Date.now(), reason: "já resolvida" };
        setBulkProgress({ done, total: targets.length, sent, skipped, failed, attempts: [...attemptsLog] });
        continue;
      }
      const r = await resendFailedNotification(job, t.notifIdx, { silentSkip: true });
      const status: BulkAttemptEntry["status"] = r.skipped ? "skipped" : r.ok ? "sent" : "failed";
      if (r.skipped) skipped++;
      else if (r.ok) sent++;
      else failed++;
      done++;
      attemptsLog[0] = {
        ...attemptsLog[0], status, at: Date.now(),
        recipient: notif.recipient ?? null,
        reason: r.skipped ? "idempotência" : r.ok ? null : (r as { error?: string }).error ?? null,
      };
      setBulkProgress({ done, total: targets.length, sent, skipped, failed, attempts: [...attemptsLog] });
    }
    setBulkRunning(false);
    const source = opts?.source ?? "manual";
    if (canceled) {
      toast.warning(
        `Reenvio em lote (${source === "scheduled" ? "agendado" : "manual"}) cancelado — ${done}/${targets.length} processado(s).`,
        { description: `Parcial: ${sent} enviado(s), ${skipped} pulado(s), ${failed} falha(s), ${missing} não encontrado(s).` },
      );
    } else {
      if (source === "manual") setSelectedFails({});
      toast[failed === 0 && missing === 0 ? "success" : "warning"](
        `Reenvio em lote ${source === "scheduled" ? "(agendado) " : ""}concluído: ${sent} enviado(s), ${skipped} pulado(s), ${failed} falha(s), ${missing} não encontrado(s).`,
        { description: `Total: ${targets.length}.` },
      );
    }
    setTimeout(() => setBulkProgress((p) => (p && p.done >= p.total) || canceled ? null : p), 6000);
    await reload();
    return { sent, skipped, failed, missing, canceled };
  }, [jobs, reload, resendFailedNotification]);

  /**
   * Reenvia em lote TODAS as notificações falhadas selecionadas.
   */
  const bulkResendSelectedFailedNotifications = useCallback(async () => {
    const targets: Array<{ jobId: string; notifIdx: number }> = [];
    for (const [jobId, set] of Object.entries(selectedFails)) {
      for (const idx of set) targets.push({ jobId, notifIdx: idx });
    }
    await runBulkResendTargets(targets, { source: "manual" });
  }, [selectedFails, runBulkResendTargets]);

  /** Solicita cancelamento cooperativo do reenvio em lote em execução. */
  const cancelBulkResend = useCallback(() => {
    if (!bulkRunning) return;
    bulkCancelRef.current = true;
    toast.info("Cancelamento solicitado — aguardando iteração atual…");
  }, [bulkRunning]);

  // ────────────────────────────────────────────────────────────────
  // Colunas do relatório
  // ────────────────────────────────────────────────────────────────
  const toggleReportCol = useCallback((c: FailureReportColumn) => {
    setReportColsState((prev) => {
      // preserva ordem de inserção: append ao ativar, remove ao desativar
      const idx = prev.indexOf(c);
      const next = idx >= 0 ? prev.filter((x) => x !== c) : [...prev, c];
      saveReportCols(next);
      return next;
    });
  }, []);
  const resetReportCols = useCallback(() => {
    setReportColsState([...FAILURE_REPORT_COLUMNS]);
    saveReportCols([...FAILURE_REPORT_COLUMNS]);
  }, []);
  const moveReportCol = useCallback((c: FailureReportColumn, dir: -1 | 1) => {
    setReportColsState((prev) => {
      const i = prev.indexOf(c);
      if (i < 0) return prev;
      const j = i + dir;
      if (j < 0 || j >= prev.length) return prev;
      const next = prev.slice();
      [next[i], next[j]] = [next[j], next[i]];
      saveReportCols(next);
      return next;
    });
  }, []);
  const persistPresets = useCallback((updater: (prev: FailureReportPreset[]) => FailureReportPreset[]) => {
    setReportPresetsState((prev) => {
      const next = updater(prev);
      saveReportPresets(next);
      return next;
    });
  }, []);
  const saveCurrentAsPreset = useCallback(() => {
    const name = newPresetName.trim();
    if (!name) { toast.error("Informe um nome para o preset."); return; }
    if (reportCols.length === 0) { toast.error("Selecione ao menos uma coluna."); return; }
    persistPresets((prev) => {
      const existing = prev.findIndex((p) => p.name.toLowerCase() === name.toLowerCase());
      const preset: FailureReportPreset = {
        id: existing >= 0 ? prev[existing].id : (crypto.randomUUID?.() ?? `p_${Date.now()}`),
        name,
        cols: [...reportCols],
        createdAt: Date.now(),
      };
      const next = prev.slice();
      if (existing >= 0) next[existing] = preset; else next.push(preset);
      return next;
    });
    setNewPresetName("");
    toast.success(`Preset "${name}" salvo (${reportCols.length} coluna(s)).`);
  }, [newPresetName, reportCols, persistPresets]);
  const applyPreset = useCallback((id: string) => {
    const p = reportPresets.find((x) => x.id === id);
    if (!p) return;
    setReportColsState([...p.cols]);
    saveReportCols([...p.cols]);
    toast.success(`Preset "${p.name}" aplicado.`);
  }, [reportPresets]);
  const deletePreset = useCallback((id: string) => {
    persistPresets((prev) => prev.filter((p) => p.id !== id));
    toast.info("Preset removido.");
  }, [persistPresets]);


  // ────────────────────────────────────────────────────────────────
  // Agendamentos: persistência + poller
  // ────────────────────────────────────────────────────────────────
  const persistSchedules = useCallback((updater: (prev: ScheduledBulkResend[]) => ScheduledBulkResend[]) => {
    setSchedules((prev) => {
      const next = updater(prev);
      saveSchedules(next);
      return next;
    });
  }, []);

  const scheduleBulkResend = useCallback((whenIso: string) => {
    const scheduledFor = new Date(whenIso).getTime();
    if (!isFinite(scheduledFor)) {
      toast.error("Horário inválido para agendamento.");
      return;
    }
    if (scheduledFor <= Date.now()) {
      toast.error("Escolha um horário no futuro para agendar o reenvio.");
      return;
    }
    const targets: Array<{ jobId: string; notifIdx: number }> = [];
    for (const [jobId, set] of Object.entries(selectedFails)) {
      for (const idx of set) targets.push({ jobId, notifIdx: idx });
    }
    if (targets.length === 0) {
      toast.info("Selecione ao menos uma notificação falhada antes de agendar.");
      return;
    }
    const entry: ScheduledBulkResend = {
      id: crypto.randomUUID(),
      scheduledFor,
      createdAt: Date.now(),
      createdLabel: new Date().toLocaleString("pt-BR"),
      targets,
      status: "pending",
      history: [{ at: Date.now(), action: "created" }],
    };
    persistSchedules((prev) => [entry, ...prev]);
    toast.success(
      `Reenvio agendado para ${new Date(scheduledFor).toLocaleString("pt-BR")}`,
      { description: `${targets.length} notificação(ões) em ${Object.keys(selectedFails).length} job(s).` },
    );
    setScheduleDialogOpen(false);
    setScheduleWhen("");
  }, [selectedFails, persistSchedules]);

  /** Passo 1: abre a confirmação (não cancela ainda). */
  const requestCancelSchedule = useCallback((id: string) => {
    setPendingScheduleCancel(id);
  }, []);

  /** Passo 2: confirma cancelamento — exibe "cancelando…" e aplica após 400ms para feedback visual. */
  const confirmCancelSchedule = useCallback(() => {
    const id = pendingScheduleCancel;
    if (!id) return;
    setPendingScheduleCancel(null);
    setCancelingScheduleIds((prev) => { const n = new Set(prev); n.add(id); return n; });
    persistSchedules((prev) => prev.map((s) => s.id === id
      ? { ...s, history: [...(s.history ?? []), { at: Date.now(), action: "cancel_requested" }] }
      : s));
    // Simula estado transitório para o contador ao vivo reagir e o usuário perceber.
    window.setTimeout(() => {
      persistSchedules((prev) => prev.map((s) => s.id === id
        ? { ...s, status: s.status === "pending" ? "canceled" : s.status,
            history: [...(s.history ?? []), { at: Date.now(), action: "canceled" }] }
        : s));
      setCancelingScheduleIds((prev) => { const n = new Set(prev); n.delete(id); return n; });
      toast.info("Agendamento cancelado.");
    }, 400);
  }, [pendingScheduleCancel, persistSchedules]);

  const removeSchedule = useCallback((id: string) => {
    persistSchedules((prev) => prev.filter((s) => s.id !== id));
  }, [persistSchedules]);

  /** Abre o editor com valores atuais do agendamento (data/hora + alvos). */
  const openEditSchedule = useCallback((sch: ScheduledBulkResend) => {
    setEditingSchedule(sch);
    const d = new Date(sch.scheduledFor);
    const pad = (n: number) => String(n).padStart(2, "0");
    setEditScheduleWhen(
      `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`,
    );
    setEditScheduleTargets([...sch.targets]);
  }, []);

  const saveEditSchedule = useCallback(() => {
    const sch = editingSchedule;
    if (!sch) return;
    const nextWhen = new Date(editScheduleWhen).getTime();
    if (!isFinite(nextWhen)) { toast.error("Horário inválido."); return; }
    if (nextWhen <= Date.now()) { toast.error("Escolha um horário no futuro."); return; }
    if (editScheduleTargets.length === 0) { toast.error("Mantenha ao menos um alvo."); return; }
    const changes: ScheduleHistoryEntry["changes"] = [];
    if (nextWhen !== sch.scheduledFor) {
      changes.push({
        field: "scheduledFor",
        before: new Date(sch.scheduledFor).toISOString(),
        after: new Date(nextWhen).toISOString(),
      });
    }
    const beforeKeys = sch.targets.map((t) => `${t.jobId}:${t.notifIdx}`).sort();
    const afterKeys = editScheduleTargets.map((t) => `${t.jobId}:${t.notifIdx}`).sort();
    if (JSON.stringify(beforeKeys) !== JSON.stringify(afterKeys)) {
      changes.push({ field: "targets", before: beforeKeys, after: afterKeys });
    }
    persistSchedules((prev) => prev.map((s) => s.id === sch.id
      ? {
          ...s,
          scheduledFor: nextWhen,
          targets: [...editScheduleTargets],
          history: [...(s.history ?? []), { at: Date.now(), action: "edited", changes }],
        }
      : s));
    setEditingSchedule(null);
    toast.success(
      changes.length === 0
        ? "Agendamento salvo (sem mudanças detectadas)."
        : `Agendamento atualizado — ${changes.length} campo(s) alterado(s).`,
    );
  }, [editingSchedule, editScheduleWhen, editScheduleTargets, persistSchedules]);

  // ── Import/Export de presets de colunas do relatório
  const exportPresetsFile = useCallback(() => {
    if (reportPresets.length === 0) { toast.info("Nenhum preset para exportar."); return; }
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const blob = new Blob([serializeReportPresetsFile(reportPresets)], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `bg-csv-report-presets-${stamp}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast.success(`${reportPresets.length} preset(s) exportado(s).`);
  }, [reportPresets]);

  const importPresetsFile = useCallback(async (file: File) => {
    try {
      const raw = await file.text();
      const { presets: incoming, errors, warnings } = validateReportPresetsFile(raw);
      if (errors.length > 0) {
        toast.error("Não foi possível importar presets.", {
          description: errors.slice(0, 3).join(" · ") + (errors.length > 3 ? ` (+${errors.length - 3} erro(s))` : ""),
        });
        return;
      }
      if (incoming.length === 0) { toast.error("Arquivo não contém presets válidos."); return; }
      persistPresets((prev) => {
        const existingNames = new Set(prev.map((p) => p.name.toLowerCase()));
        const merged = [...prev];
        let renamed = 0;
        for (const p of incoming) {
          let name = p.name;
          if (existingNames.has(name.toLowerCase())) {
            name = `${p.name} (importado ${new Date().toLocaleString("pt-BR")})`;
            renamed++;
          }
          merged.push({ ...p, id: crypto.randomUUID?.() ?? `p_${Date.now()}_${Math.random()}`, name });
          existingNames.add(name.toLowerCase());
        }
        const descBits: string[] = [];
        if (renamed > 0) descBits.push(`${renamed} renomeado(s) por conflito.`);
        if (warnings.length > 0) {
          descBits.push(
            warnings.slice(0, 3).join(" · ") + (warnings.length > 3 ? ` (+${warnings.length - 3} aviso(s))` : ""),
          );
        }
        toast[warnings.length > 0 ? "warning" : "success"](
          `${incoming.length} preset(s) importado(s).`,
          descBits.length > 0 ? { description: descBits.join(" ") } : undefined,
        );
        return merged;
      });
    } catch (e) {
      toast.error("Falha ao importar presets.", { description: (e as Error).message });
    }
  }, [persistPresets]);


  // Poller: a cada 15s, dispara agendamentos vencidos (um por vez).
  useEffect(() => {
    let stopped = false;
    const runDue = async () => {
      if (stopped || bulkRunning) return;
      const now = Date.now();
      const due = schedules.find((s) => s.status === "pending" && s.scheduledFor <= now);
      if (!due) return;
      // Marca em execução (defensivo — evita reentrância).
      persistSchedules((prev) => prev.map((s) => s.id === due.id ? { ...s, status: "running", lastRunAt: now } : s));
      const result = await runBulkResendTargets(due.targets, { source: "scheduled", scheduleId: due.id });
      persistSchedules((prev) => prev.map((s) => s.id === due.id
        ? { ...s, status: result.canceled ? "canceled" : "done", result: { sent: result.sent, skipped: result.skipped, failed: result.failed, missing: result.missing } }
        : s));
    };
    const id = setInterval(() => { void runDue(); }, 15_000);
    void runDue();
    return () => { stopped = true; clearInterval(id); };
  }, [schedules, bulkRunning, persistSchedules, runBulkResendTargets]);

  const pendingSchedules = useMemo(
    () => schedules.filter((s) => s.status === "pending" || s.status === "running"),
    [schedules],
  );

  // ────────────────────────────────────────────────────────────────
  // Reset preview de backoff
  // ────────────────────────────────────────────────────────────────
  const handleRequestBackoffReset = useCallback((target: { kind: "all" } | { kind: "step"; step: BgCsvStepCode }) => {
    if (target.kind === "all") {
      const diffs = STEP_CODES.map((code) =>
        computeBackoffDiff(backoffPolicies[code], DEFAULT_POLICY_BY_STEP[code], code),
      );
      setBackoffResetPreview({ kind: "all", diffs });
    } else {
      const d = computeBackoffDiff(backoffPolicies[target.step], DEFAULT_POLICY_BY_STEP[target.step], target.step);
      setBackoffResetPreview({ kind: "step", step: target.step, diffs: [d] });
    }
  }, [backoffPolicies]);

  const confirmBackoffReset = useCallback(() => {
    if (!backoffResetPreview) return;
    if (backoffResetPreview.kind === "all") {
      resetAllBackoffPolicies();
      toast.success("Backoff restaurado aos padrões em todas as etapas.");
    } else {
      resetBackoffPolicy(backoffResetPreview.step);
      toast.info(`Backoff da etapa "${backoffResetPreview.step}" restaurado.`);
    }
    setBackoffResetPreview(null);
  }, [backoffResetPreview]);


  /** Baixa relatório completo do job (etapas, erros, destinatários) em JSON ou CSV. */
  const downloadJobReport = useCallback(async (job: BgCsvJob, format: "json" | "csv") => {
    const steps = job.stepsLog ?? [];
    const notifs = job.notifications ?? [];
    const base = job.filename.replace(/\.csv$/i, "");
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    if (format === "json") {
      const payload = {
        id: job.id,
        filename: job.filename,
        status: job.status,
        startedAt: new Date(job.startedAt).toISOString(),
        finishedAt: job.finishedAt ? new Date(job.finishedAt).toISOString() : null,
        durationMs: job.finishedAt ? job.finishedAt - job.startedAt : null,
        rows: job.rows,
        sizeBytes: job.sizeBytes,
        filters: job.filters,
        errorMessage: job.errorMessage ?? null,
        failedAtPage: job.failedAtPage ?? null,
        queue: {
          queuedAt: job.queuedAt ? new Date(job.queuedAt).toISOString() : null,
          queuePosition: job.queuePosition ?? null,
          queueWaitedMs: job.queueWaitedMs ?? null,
        },
        sharedUrl: job.sharedUrl ?? null,
        sharedUrlExpiresAt: job.sharedUrlExpiresAt
          ? new Date(job.sharedUrlExpiresAt).toISOString() : null,
        steps: steps.map((s, i) => ({
          index: i,
          at: new Date(s.at).toISOString(),
          durationFromPrevMs: i > 0 ? s.at - steps[i - 1].at : 0,
          code: s.code,
          label: s.label,
          page: s.page ?? null,
          rows: s.rows ?? null,
        })),
        notifications: notifs.map((n) => ({
          at: new Date(n.at).toISOString(),
          recipient: n.recipient,
          ok: n.ok,
          error: n.error ?? null,
        })),
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = `${base}-report-${stamp}.json`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast.success("Relatório JSON baixado.");
      return;
    }
    // CSV: três seções (job/steps/notifications) separadas por comentário `# section=`.
    const lines: string[] = [];
    lines.push("# section=job");
    lines.push(["field", "value"].map(csvCell).join(","));
    const jobRows: Array<[string, unknown]> = [
      ["id", job.id],
      ["filename", job.filename],
      ["status", job.status],
      ["startedAt", new Date(job.startedAt).toISOString()],
      ["finishedAt", job.finishedAt ? new Date(job.finishedAt).toISOString() : ""],
      ["durationMs", job.finishedAt ? job.finishedAt - job.startedAt : ""],
      ["rows", job.rows],
      ["sizeBytes", job.sizeBytes],
      ["errorMessage", job.errorMessage ?? ""],
      ["failedAtPage", job.failedAtPage ?? ""],
      ["queuedAt", job.queuedAt ? new Date(job.queuedAt).toISOString() : ""],
      ["queuePosition", job.queuePosition ?? ""],
      ["queueWaitedMs", job.queueWaitedMs ?? ""],
    ];
    for (const [k, v] of jobRows) lines.push([csvCell(k), csvCell(v)].join(","));
    lines.push("");
    lines.push("# section=steps");
    lines.push(["index", "at", "durationFromPrevMs", "code", "label", "page", "rows"].map(csvCell).join(","));
    steps.forEach((s, i) => {
      lines.push([
        i, new Date(s.at).toISOString(),
        i > 0 ? s.at - steps[i - 1].at : 0,
        s.code, s.label, s.page ?? "", s.rows ?? "",
      ].map(csvCell).join(","));
    });
    lines.push("");
    lines.push("# section=notifications");
    lines.push(["at", "recipient", "ok", "error"].map(csvCell).join(","));
    for (const n of notifs) {
      lines.push([
        new Date(n.at).toISOString(),
        n.recipient ?? "",
        n.ok ? "true" : "false",
        n.error ?? "",
      ].map(csvCell).join(","));
    }
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `${base}-report-${stamp}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast.success("Relatório CSV baixado.");
  }, []);

  const confirmCancel = useCallback(async () => {
    const job = cancelTarget;
    if (!job) return;
    await requestCancelBgCsvJob(job.id);
    setCancelTarget(null);
    toast.info(`Cancelamento solicitado para ${job.filename}`, {
      description: "Encerrando na próxima página processada.",
    });
    await reload();
  }, [cancelTarget, reload]);

  const runningCount = useMemo(() => jobs.filter((j) => j.status === "running").length, [jobs]);
  const queuedCount = useMemo(() => jobs.filter((j) => j.status === "queued").length, [jobs]);

  // Inventário de MOTIVOS estruturados presentes na base — para chips no filtro.
  // Considera todos os jobs (não os filtrados) para os chips serem estáveis.
  const availableReasons = useMemo(() => {
    const s = new Map<string, number>();
    for (const j of jobs) for (const n of (j.notifications ?? [])) {
      if (n.reason) s.set(n.reason, (s.get(n.reason) ?? 0) + 1);
    }
    return [...s.entries()].sort((a, b) => b[1] - a[1]);
  }, [jobs]);

  const availableLastErrors = useMemo(() => {
    const s = new Map<string, number>();
    for (const j of jobs) for (const st of (j.stepsLog ?? [])) {
      if (st.lastError) {
        // Normaliza: primeira linha, até 80 chars, sem stack.
        const key = String(st.lastError).split("\n")[0].slice(0, 80);
        s.set(key, (s.get(key) ?? 0) + 1);
      }
    }
    return [...s.entries()].sort((a, b) => b[1] - a[1]);
  }, [jobs]);

  const sumAttempts = useCallback((j: BgCsvJob): number => {
    let total = 0;
    for (const st of (j.stepsLog ?? [])) total += (st.attempts ?? 1);
    return total;
  }, []);

  const primaryReason = useCallback((j: BgCsvJob): string => {
    const failed = (j.notifications ?? []).find((n) => !n.ok && !n.skipped);
    return (failed?.reason ?? j.errorMessage ?? "").toString();
  }, []);

  // Aplicação de filtros/ordenação sobre a lista de jobs.
  // Reset paginação sempre que filtros/ordenação mudarem
  useEffect(() => { setVisibleJobs(20); }, [fStatus, fJobId, fError, fFrom, fTo, fSort, fReasons, fLastErrors]);

  const filteredJobs = useMemo(() => {
    const fromMs = fFrom ? new Date(fFrom).getTime() : null;
    const toMs = fTo ? new Date(fTo).getTime() : null;
    const errQ = fError.trim().toLowerCase();
    const idQ = fJobId.trim().toLowerCase();
    const arr = jobs.filter((j) => {
      if (!fStatus.has(j.status)) return false;
      if (idQ && !j.id.toLowerCase().includes(idQ) && !j.filename.toLowerCase().includes(idQ)) return false;
      if (errQ) {
        const hay = [
          j.errorMessage ?? "",
          ...((j.stepsLog ?? []).map((s) => s.lastError ?? "")),
          ...((j.notifications ?? []).map((n) => `${n.error ?? ""} ${n.reason ?? ""}`)),
        ].join(" ").toLowerCase();
        if (!hay.includes(errQ)) return false;
      }
      if (fReasons.size > 0) {
        const has = (j.notifications ?? []).some((n) => n.reason && fReasons.has(n.reason));
        if (!has) return false;
      }
      if (fLastErrors.size > 0) {
        const has = (j.stepsLog ?? []).some((s) => {
          if (!s.lastError) return false;
          const key = String(s.lastError).split("\n")[0].slice(0, 80);
          return fLastErrors.has(key);
        });
        if (!has) return false;
      }
      const ref = j.finishedAt ?? j.startedAt;
      if (fromMs !== null && ref < fromMs) return false;
      if (toMs !== null && ref > toMs) return false;
      return true;
    });
    switch (fSort) {
      case "oldest": arr.sort((a, b) => a.startedAt - b.startedAt); break;
      case "rows_desc": arr.sort((a, b) => b.rows - a.rows); break;
      case "size_desc": arr.sort((a, b) => b.sizeBytes - a.sizeBytes); break;
      case "status": arr.sort((a, b) => a.status.localeCompare(b.status)); break;
      case "attempts_desc": arr.sort((a, b) => sumAttempts(b) - sumAttempts(a)); break;
      case "reason": arr.sort((a, b) => primaryReason(a).localeCompare(primaryReason(b))); break;
      case "recent":
      default: arr.sort((a, b) => b.startedAt - a.startedAt); break;
    }
    return arr;
  }, [jobs, fStatus, fJobId, fError, fFrom, fTo, fSort, fReasons, fLastErrors, sumAttempts, primaryReason]);

  const selectedFailsCount = useMemo(
    () => Object.values(selectedFails).reduce((acc, s) => acc + s.size, 0),
    [selectedFails],
  );

  const toggleFailSelection = useCallback((jobId: string, notifIdx: number) => {
    setSelectedFails((prev) => {
      const next: Record<string, Set<number>> = { ...prev };
      const cur = new Set(next[jobId] ?? []);
      if (cur.has(notifIdx)) cur.delete(notifIdx);
      else cur.add(notifIdx);
      if (cur.size === 0) delete next[jobId];
      else next[jobId] = cur;
      return next;
    });
  }, []);

  const resetFilters = useCallback(() => {
    setFStatus(new Set(ALL_STATUS));
    setFJobId("");
    setFError("");
    setFFrom("");
    setFTo("");
    setFSort("recent");
    setFReasons(new Set());
    setFLastErrors(new Set());
    setActiveFilterPresetName(null);
  }, [ALL_STATUS]);

  // ── Filter presets (perfis salvos)
  const persistFilterPresets = useCallback((updater: (prev: BgCsvFilterPreset[]) => BgCsvFilterPreset[]) => {
    setFilterPresetsState((prev) => {
      const next = updater(prev);
      saveFilterPresets(next);
      return next;
    });
  }, []);
  const saveCurrentAsFilterPreset = useCallback(() => {
    const name = newFilterPresetName.trim();
    if (!name) return;
    const preset: BgCsvFilterPreset = {
      id: crypto.randomUUID?.() ?? `fp_${Date.now()}_${Math.random()}`,
      name,
      createdAt: Date.now(),
      statuses: [...fStatus] as BgCsvStatus[],
      jobId: fJobId,
      errorContains: fError,
      from: fFrom,
      to: fTo,
      sort: fSort,
      reasons: [...fReasons],
      lastErrors: [...fLastErrors],
    };
    persistFilterPresets((prev) => {
      const filtered = prev.filter((p) => p.name.toLowerCase() !== name.toLowerCase());
      return [preset, ...filtered];
    });
    setNewFilterPresetName("");
    toast.success(`Preset de filtro "${name}" salvo.`);
  }, [newFilterPresetName, fStatus, fJobId, fError, fFrom, fTo, fSort, fReasons, fLastErrors, persistFilterPresets]);
  const applyFilterPreset = useCallback((id: string) => {
    const p = filterPresets.find((x) => x.id === id);
    if (!p) return;
    setFStatus(new Set(p.statuses.length > 0 ? p.statuses : ALL_STATUS));
    setFJobId(p.jobId ?? "");
    setFError(p.errorContains ?? "");
    setFFrom(p.from ?? "");
    setFTo(p.to ?? "");
    setFSort(p.sort ?? "recent");
    setFReasons(new Set(p.reasons ?? []));
    setFLastErrors(new Set(p.lastErrors ?? []));
    setActiveFilterPresetName(p.name);
    toast.info(`Perfil "${p.name}" aplicado.`);
  }, [filterPresets, ALL_STATUS]);
  const deleteFilterPreset = useCallback((id: string) => {
    persistFilterPresets((prev) => prev.filter((p) => p.id !== id));
  }, [persistFilterPresets]);

  // ── Import/Export de PRESETS DE FILTROS (arquivo JSON portável)
  const exportFilterPresetsFile = useCallback(() => {
    if (filterPresets.length === 0) { toast.info("Nenhum perfil de filtro para exportar."); return; }
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const blob = new Blob([serializeFilterPresetsFile(filterPresets)], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `bg-csv-filter-presets-${stamp}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast.success(`${filterPresets.length} perfil(is) de filtro exportado(s).`);
  }, [filterPresets]);

  /**
   * Estado do feedback visual do botão "Compartilhar filtros":
   *  - "idle": estado normal (ícone Share2)
   *  - "ok":   copiado com sucesso (ícone Check verde) — auto-reseta em 1.8s
   *  - "err":  falhou ao copiar (ícone XCircle vermelho) — auto-reseta em 2.5s
   */
  const [shareCopyState, setShareCopyState] = useState<"idle" | "ok" | "err">("idle");
  const shareCopyResetRef = useRef<number | null>(null);
  useEffect(() => () => {
    if (shareCopyResetRef.current) window.clearTimeout(shareCopyResetRef.current);
  }, []);

  /**
   * Gera um LINK COMPARTILHÁVEL contendo os critérios atuais + o preset ativo
   * (payload completo) codificados em `?bgcsv=<base64url>`. Copia para o
   * clipboard. Opcionalmente inclui `focusJobId`: ao abrir o link em outro
   * ambiente, o drawer agregado desse job é aberto automaticamente.
   *
   * Aciona feedback visual no botão (Check/XCircle) além do toast.
   */
  const copyShareableFilterLink = useCallback(async (opts?: { focusJobId?: string | null }) => {
    const preset =
      activeFilterPresetName
        ? (filterPresets.find((p) => p.name === activeFilterPresetName) ?? null)
        : null;
    const state: ShareableFilterState = {
      statuses: [...fStatus] as BgCsvStatus[],
      jobId: fJobId,
      errorContains: fError,
      from: fFrom,
      to: fTo,
      sort: fSort,
      reasons: [...fReasons],
      lastErrors: [...fLastErrors],
      preset,
      focusJobId: opts?.focusJobId ?? null,
    };
    const token = encodeShareState(state);
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    url.searchParams.set(BG_CSV_SHARE_PARAM, token);
    const link = url.toString();

    const flash = (kind: "ok" | "err", ms: number) => {
      setShareCopyState(kind);
      if (shareCopyResetRef.current) window.clearTimeout(shareCopyResetRef.current);
      shareCopyResetRef.current = window.setTimeout(() => setShareCopyState("idle"), ms);
    };

    // Copia com fallback (document.execCommand) para ambientes sem Clipboard API.
    const tryCopy = async (text: string): Promise<boolean> => {
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(text);
          return true;
        }
      } catch { /* segue p/ fallback */ }
      try {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.top = "-1000px";
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand("copy");
        document.body.removeChild(ta);
        return ok;
      } catch { return false; }
    };

    const ok = await tryCopy(link);
    if (ok) {
      flash("ok", 1800);
      toast.success("Link copiado para a área de transferência.", {
        description: [
          preset ? `Perfil "${preset.name}"` : "Sem perfil",
          opts?.focusJobId ? `Foco: job ${opts.focusJobId.slice(0, 8)}…` : "Critérios atuais",
        ].join(" · "),
      });
    } else {
      flash("err", 2500);
      toast.error("Não foi possível copiar automaticamente.", {
        description: "Abrimos um prompt com o link para você copiar manualmente.",
      });
      // Fallback final: prompt nativo (o usuário pode copiar Ctrl/Cmd+C).
      window.prompt("Copie o link:", link);
    }
  }, [fStatus, fJobId, fError, fFrom, fTo, fSort, fReasons, fLastErrors, activeFilterPresetName, filterPresets]);

  /**
   * Reidrata filtros a partir do parâmetro `?bgcsv=` na URL (uma vez, no mount).
   * Se o link inclui `preset` e ele ainda não existir no ambiente atual,
   * salva automaticamente para reutilização. Se `focusJobId` foi enviado,
   * abre o drawer agregado desse job após um pequeno delay para permitir
   * que os dados agregados carreguem.
   */
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const token = params.get(BG_CSV_SHARE_PARAM);
    if (!token) return;
    const decoded = decodeShareState(token);
    if (!decoded) {
      toast.error("Link compartilhável inválido ou corrompido.");
      return;
    }
    setFStatus(new Set((decoded.statuses.length > 0 ? decoded.statuses : ALL_STATUS) as BgCsvStatus[]));
    setFJobId(decoded.jobId ?? "");
    setFError(decoded.errorContains ?? "");
    setFFrom(decoded.from ?? "");
    setFTo(decoded.to ?? "");
    setFSort((decoded.sort as typeof fSort) ?? "recent");
    setFReasons(new Set(decoded.reasons ?? []));
    setFLastErrors(new Set(decoded.lastErrors ?? []));
    setShowFilters(true);
    if (decoded.preset) {
      persistFilterPresets((prev) => {
        if (prev.some((p) => p.name.toLowerCase() === decoded.preset!.name.toLowerCase())) return prev;
        return [{ ...decoded.preset!, id: crypto.randomUUID?.() ?? `fp_${Date.now()}` }, ...prev];
      });
      setActiveFilterPresetName(decoded.preset.name);
    }
    if (decoded.focusJobId) {
      // Abre o drawer agregado. O painel agregado ancora na linha via
      // `data-testid="bg-csv-bulk-by-job-row-<jobId>"`; tentamos rolar até ela
      // após o render. Se, após um curto período de espera (para permitir que
      // dados de reenvio em lote hidratem), o jobId **não existir** no
      // conjunto atual, calculamos o vizinho mais próximo (por prefixo comum)
      // entre as linhas do painel agregado e abrimos o drawer nele, com aviso.
      const target = decoded.focusJobId;
      setJobAggDrawer(target);
      const scrollAndHighlight = (id: string) => {
        try {
          const row = document.querySelector(
            `[data-testid="bg-csv-bulk-by-job-row-${CSS.escape(id)}"]`,
          ) as HTMLElement | null;
          row?.scrollIntoView({ behavior: "smooth", block: "center" });
          row?.classList.add("ring-2", "ring-primary");
          window.setTimeout(() => row?.classList.remove("ring-2", "ring-primary"), 1800);
        } catch { /* ignore */ }
      };
      // Primeira tentativa curta para o caso de o jobId já estar presente.
      window.setTimeout(() => scrollAndHighlight(target), 350);
      // Verificação diferida: se após ~1.6s ainda não houver uma linha para o
      // target, procuramos a linha mais próxima e trocamos o foco.
      window.setTimeout(() => {
        const exists = !!document.querySelector(
          `[data-testid="bg-csv-bulk-by-job-row-${CSS.escape(target)}"]`,
        );
        if (exists) return;
        const rows = Array.from(
          document.querySelectorAll<HTMLElement>('[data-testid^="bg-csv-bulk-by-job-row-"]'),
        );
        const available = rows
          .map((el) => el.getAttribute("data-testid")?.replace("bg-csv-bulk-by-job-row-", "") ?? "")
          .filter(Boolean);
        // Escolhe o candidato com maior prefixo comum; empate → menor distância de tamanho.
        const commonPrefix = (a: string, b: string) => {
          let i = 0;
          while (i < a.length && i < b.length && a[i] === b[i]) i++;
          return i;
        };
        let best: { id: string; score: number; delta: number } | null = null;
        for (const id of available) {
          const score = commonPrefix(target, id);
          const delta = Math.abs(id.length - target.length);
          if (!best || score > best.score || (score === best.score && delta < best.delta)) {
            best = { id, score, delta };
          }
        }
        if (best && best.score > 0) {
          setJobAggDrawer(best.id);
          setOriginalMissingJobId(target);
          window.setTimeout(() => scrollAndHighlight(best!.id), 250);
          toast.warning("Job do link não foi encontrado no histórico atual.", {
            description: `Abrimos o mais próximo: ${best.id.slice(0, 12)}… (prefixo comum: ${best.score} char). Use "voltar ao original" no drawer para forçar o id do link.`,
          });
        } else {
          setJobAggDrawer(target);
          setOriginalMissingJobId(target);
          toast.warning("Job do link não existe no histórico atual.", {
            description: "Abrimos o drawer vazio para o id original — nenhuma tentativa disponível.",
          });
        }
      }, 1600);
    }
    toast.info("Filtros aplicados a partir do link compartilhado.", {
      description: [
        decoded.preset ? `Perfil "${decoded.preset.name}" importado` : null,
        decoded.focusJobId ? `Foco no job ${decoded.focusJobId.slice(0, 8)}…` : null,
      ].filter(Boolean).join(" · ") || undefined,
    });
    // Limpa o parâmetro da URL sem recarregar a página.
    params.delete(BG_CSV_SHARE_PARAM);
    const clean = window.location.pathname + (params.toString() ? `?${params}` : "") + window.location.hash;
    window.history.replaceState({}, "", clean);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ────────────────────────────────────────────────────────────────
  // PERSISTÊNCIA de tokens de busca + focusJobId direto na URL
  // (?bgcsvq=<query>&bgcsvjob=<jobId>) — permite recarregar/compartilhar
  // exatamente a mesma visualização sem depender do payload completo
  // do `?bgcsv=`. Sincronização bidirecional:
  //   1) Hidratamos uma vez no mount, antes do usuário interagir.
  //   2) Atualizamos com `history.replaceState` a cada mudança relevante.
  // ────────────────────────────────────────────────────────────────
  const URL_QUERY_PARAM = "bgcsvq";
  const URL_JOB_PARAM = "bgcsvjob";
  const URL_FROM_PARAM = "bgcsvfrom";
  const URL_TO_PARAM = "bgcsvto";
  const URL_REASON_PARAM = "bgcsvreason";
  const URL_PAGESIZE_PARAM = "bgcsvps";
  const urlHydratedRef = useRef(false);
  useEffect(() => {
    if (typeof window === "undefined" || urlHydratedRef.current) return;
    urlHydratedRef.current = true;
    const params = new URLSearchParams(window.location.search);
    const q = params.get(URL_QUERY_PARAM);
    const jid = params.get(URL_JOB_PARAM);
    const from = params.get(URL_FROM_PARAM);
    const to = params.get(URL_TO_PARAM);
    const reasons = params.get(URL_REASON_PARAM);
    const ps = params.get(URL_PAGESIZE_PARAM);
    if (q && q.length > 0) setNotifDrawerQuery(q);
    if (from && from.length > 0) setAttemptFromInput(from);
    if (to && to.length > 0) setAttemptToInput(to);
    if (reasons && reasons.length > 0) {
      // valores separados por vírgula (URL-safe); ignora entradas vazias.
      const list = reasons.split(",").map((s) => s.trim()).filter(Boolean);
      if (list.length > 0) setSelectedReasonFilters(new Set(list));
    }
    if (ps !== null) {
      const n = Number(ps);
      if (Number.isFinite(n) && n >= 0) setAttemptsPageSize(n);
    }
    if (jid && jid.length > 0) {
      // Delay curto para permitir que dados agregados carreguem antes de abrir.
      window.setTimeout(() => setJobAggDrawer(jid), 200);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (typeof window === "undefined" || !urlHydratedRef.current) return;
    const url = new URL(window.location.href);
    if (notifDrawerQuery.trim().length > 0) url.searchParams.set(URL_QUERY_PARAM, notifDrawerQuery);
    else url.searchParams.delete(URL_QUERY_PARAM);
    if (jobAggDrawer) url.searchParams.set(URL_JOB_PARAM, jobAggDrawer);
    else url.searchParams.delete(URL_JOB_PARAM);
    // Só persistimos intervalo/reason enquanto o drawer está aberto —
    // esses estados são "sub-estado" do drawer e não fazem sentido isolados.
    if (jobAggDrawer && attemptFromInput) url.searchParams.set(URL_FROM_PARAM, attemptFromInput);
    else url.searchParams.delete(URL_FROM_PARAM);
    if (jobAggDrawer && attemptToInput) url.searchParams.set(URL_TO_PARAM, attemptToInput);
    else url.searchParams.delete(URL_TO_PARAM);
    if (jobAggDrawer && selectedReasonFilters.size > 0) {
      url.searchParams.set(URL_REASON_PARAM, Array.from(selectedReasonFilters).join(","));
    } else {
      url.searchParams.delete(URL_REASON_PARAM);
    }
    // page size é preferência persistente do usuário — sempre reflete no URL
    // (default 50 é omitido para manter URLs curtos).
    if (attemptsPageSize !== 50) url.searchParams.set(URL_PAGESIZE_PARAM, String(attemptsPageSize));
    else url.searchParams.delete(URL_PAGESIZE_PARAM);
    window.history.replaceState({}, "", url.toString());
  }, [notifDrawerQuery, jobAggDrawer, attemptFromInput, attemptToInput, selectedReasonFilters, attemptsPageSize]);

  /**
   * Atalhos de teclado para a busca avançada do drawer de log:
   *  - Ctrl/Cmd+K  → foca (e seleciona) o input de busca. Se o drawer não
   *                  estiver aberto, observa o DOM por até 3s para focar
   *                  assim que ele aparecer.
   *  - Alt+K       → limpa somente os TOKENS (jobId:/reason:/lastError:),
   *                  mantendo texto livre. Equivalente a "limpar tokens".
   *  - Alt+Shift+K → redefine o preset de filtros para o padrão (equivalente
   *                  a "redefinir preset"), sem recarregar a página.
   *
   * Alt+K/Alt+Shift+K são ignorados em outros inputs/textareas/contenteditable
   * (mas funcionam enquanto o usuário digita no próprio input da busca).
   */
  useEffect(() => {
    if (typeof window === "undefined") return;
    const SEARCH_SELECTOR = '[data-testid="bg-csv-notif-log-search"]';
    const focusSearch = () => {
      const tryFocus = () => {
        const el = document.querySelector<HTMLInputElement>(SEARCH_SELECTOR);
        if (el) {
          el.focus();
          try { el.select(); } catch { /* ignore */ }
          return true;
        }
        return false;
      };
      if (tryFocus()) return;
      let observed = false;
      const obs = new MutationObserver(() => {
        if (tryFocus()) { observed = true; obs.disconnect(); }
      });
      obs.observe(document.body, { childList: true, subtree: true });
      window.setTimeout(() => { if (!observed) obs.disconnect(); }, 3000);
      toast.info("Abra um job para usar a busca avançada.", {
        description: "Clique em uma linha do painel agregado (Ctrl+K).",
      });
    };
    const onKey = (e: KeyboardEvent) => {
      const active = document.activeElement as HTMLElement | null;
      const isSearchInput = !!active && active.matches?.(SEARCH_SELECTOR);
      const inEditable = !!active && (
        active.tagName === "INPUT" ||
        active.tagName === "TEXTAREA" ||
        active.isContentEditable
      );
      const key = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && key === "k") {
        e.preventDefault();
        focusSearch();
        return;
      }
      if (e.altKey && !e.ctrlKey && !e.metaKey && key === "k") {
        if (inEditable && !isSearchInput) return;
        e.preventDefault();
        if (e.shiftKey) {
          resetFilters();
          toast.success("Preset de filtros redefinido (Alt+Shift+K).", {
            description: activeFilterPresetName
              ? `Perfil "${activeFilterPresetName}" desativado.`
              : "Nenhum perfil estava ativo.",
          });
        } else {
          const p = parseSearchTokens(notifDrawerQuery);
          const hasTokens = p.jobIds.length + p.reasons.length + p.lastErrors.length > 0;
          if (hasTokens) {
            setNotifDrawerQuery(p.free.join(" "));
            toast.success("Tokens da busca removidos (Alt+K).");
          } else {
            toast.info("Nenhum token para limpar.");
          }
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [notifDrawerQuery, activeFilterPresetName, resetFilters]);





  const importFilterPresetsFile = useCallback(async (file: File) => {
    try {
      const raw = await file.text();
      const { presets: incoming, errors, warnings } = validateFilterPresetsFile(raw);
      if (errors.length > 0) {
        toast.error("Não foi possível importar perfis.", {
          description: errors.slice(0, 3).join(" · ") + (errors.length > 3 ? ` (+${errors.length - 3} erro(s))` : ""),
        });
        return;
      }
      if (incoming.length === 0) { toast.error("Arquivo não contém perfis válidos."); return; }
      persistFilterPresets((prev) => {
        const existingNames = new Set(prev.map((p) => p.name.toLowerCase()));
        const merged = [...prev];
        let renamed = 0;
        for (const p of incoming) {
          let name = p.name;
          if (existingNames.has(name.toLowerCase())) {
            name = `${p.name} (importado ${new Date().toLocaleString("pt-BR")})`;
            renamed++;
          }
          merged.unshift({ ...p, id: crypto.randomUUID?.() ?? `fp_${Date.now()}_${Math.random()}`, name });
          existingNames.add(name.toLowerCase());
        }
        const descBits: string[] = [];
        if (renamed > 0) descBits.push(`${renamed} renomeado(s) por conflito.`);
        if (warnings.length > 0) {
          descBits.push(warnings.slice(0, 3).join(" · ") + (warnings.length > 3 ? ` (+${warnings.length - 3} aviso(s))` : ""));
        }
        toast[warnings.length > 0 ? "warning" : "success"](
          `${incoming.length} perfil(is) de filtro importado(s).`,
          descBits.length > 0 ? { description: descBits.join(" ") } : undefined,
        );
        return merged;
      });
    } catch (e) {
      toast.error("Falha ao importar perfis.", { description: (e as Error).message });
    }
  }, [persistFilterPresets]);


  const activeFiltersCount =
    (fStatus.size !== ALL_STATUS.length ? 1 : 0) +
    (fJobId ? 1 : 0) +
    (fError ? 1 : 0) +
    (fFrom ? 1 : 0) +
    (fTo ? 1 : 0) +
    (fSort !== "recent" ? 1 : 0) +
    (fReasons.size > 0 ? 1 : 0) +
    (fLastErrors.size > 0 ? 1 : 0);

  /**
   * Gera relatório (CSV ou JSON) das FALHAS filtradas. Inclui:
   *   - notifications !ok (com reason, error, sourceIdx, dedupeKey, recipient)
   *   - stepsLog com lastError e attempts>1 (falhas intermitentes)
   * Ideal para anexar em chamado/atendimento.
   */
  const downloadFilteredFailuresReport = useCallback((format: "json" | "csv") => {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const rows: Array<{
      jobId: string;
      filename: string;
      status: BgCsvStatus;
      startedAt: string;
      finishedAt: string | null;
      kind: "notification" | "step";
      code: string;
      label: string;
      reason: string;
      error: string;
      attempts: number;
      durationMs: number | null;
      recipient: string | null;
      sourceIdx: number | null;
      dedupeKey: string | null;
      page: number | null;
    }> = [];
    for (const j of filteredJobs) {
      for (let i = 0; i < (j.notifications ?? []).length; i++) {
        const n = j.notifications![i];
        if (n.ok) continue; // relatório é só de falhas (inclui skipped p/ auditoria)
        rows.push({
          jobId: j.id,
          filename: j.filename,
          status: j.status,
          startedAt: new Date(j.startedAt).toISOString(),
          finishedAt: j.finishedAt ? new Date(j.finishedAt).toISOString() : null,
          kind: "notification",
          code: n.skipped ? "notification.skipped" : "notification.failed",
          label: `Tentativa em ${new Date(n.at).toLocaleString("pt-BR")}`,
          reason: n.reason ?? "",
          error: n.error ?? "",
          attempts: 1,
          durationMs: null,
          recipient: n.recipient ?? null,
          sourceIdx: n.sourceIdx ?? null,
          dedupeKey: n.dedupeKey ?? null,
          page: null,
        });
      }
      for (const s of (j.stepsLog ?? [])) {
        if (!s.lastError) continue; // só passos com erro
        rows.push({
          jobId: j.id,
          filename: j.filename,
          status: j.status,
          startedAt: new Date(j.startedAt).toISOString(),
          finishedAt: j.finishedAt ? new Date(j.finishedAt).toISOString() : null,
          kind: "step",
          code: `step.${s.code}`,
          label: s.label,
          reason: "",
          error: s.lastError ?? "",
          attempts: s.attempts ?? 1,
          durationMs: s.durationMs ?? null,
          recipient: null,
          sourceIdx: null,
          dedupeKey: null,
          page: s.page ?? null,
        });
      }
    }
    if (rows.length === 0) {
      toast.info("Nenhuma falha nos filtros atuais para relatar.");
      return;
    }
    const cols: FailureReportColumn[] = reportCols.length > 0
      ? reportCols
      : [...FAILURE_REPORT_COLUMNS];
    const filename = `bg-csv-failures-${stamp}.${format}`;
    let blob: Blob;
    if (format === "json") {
      const projected = rows.map((r) => {
        const o: Record<string, unknown> = {};
        for (const c of cols) o[c] = (r as Record<string, unknown>)[c];
        return o;
      });
      const payload = {
        generatedAt: new Date().toISOString(),
        columnsIncluded: cols,
        filtersApplied: {
          status: [...fStatus],
          jobId: fJobId || null,
          errorContains: fError || null,
          from: fFrom || null,
          to: fTo || null,
          reasons: [...fReasons],
          lastErrors: [...fLastErrors],
          sort: fSort,
        },
        totalJobs: filteredJobs.length,
        totalFailureRows: projected.length,
        rows: projected,
      };
      blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json;charset=utf-8" });
    } else {
      const lines = [cols.map(csvCell).join(",")];
      for (const r of rows) {
        lines.push(cols.map((c) => {
          const v = (r as Record<string, unknown>)[c];
          return csvCell(v ?? "");
        }).join(","));
      }
      blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8" });
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast.success(
      `Relatório de falhas (${format.toUpperCase()}) baixado — ${rows.length} linha(s), ${cols.length}/${FAILURE_REPORT_COLUMNS.length} coluna(s).`,
    );
  }, [filteredJobs, fStatus, fJobId, fError, fFrom, fTo, fReasons, fLastErrors, fSort, reportCols]);

  /**
   * Exporta o CONJUNTO FILTRADO ATUAL: metadados dos jobs (uma seção) e
   * notificações falhadas (outra seção). Reaproveita `reportCols` como
   * projeção para as notificações. Ideal para snapshots compartilháveis
   * do estado do painel — não é apenas relatório de falhas.
   */
  const downloadFilteredSet = useCallback((format: "json" | "csv") => {
    const cols: FailureReportColumn[] = reportCols.length > 0 ? reportCols : [...FAILURE_REPORT_COLUMNS];
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const jobsRows = filteredJobs.map((j) => ({
      id: j.id, filename: j.filename, status: j.status,
      startedAt: new Date(j.startedAt).toISOString(),
      finishedAt: j.finishedAt ? new Date(j.finishedAt).toISOString() : null,
      rows: j.rows, sizeBytes: j.sizeBytes,
      errorMessage: j.errorMessage ?? null, failedAtPage: j.failedAtPage ?? null,
      failedNotifications: (j.notifications ?? []).filter((n) => !n.ok).length,
      totalNotifications: (j.notifications ?? []).length,
    }));
    const notifRows: Array<Record<string, unknown>> = [];
    for (const j of filteredJobs) {
      for (let i = 0; i < (j.notifications ?? []).length; i++) {
        const n = j.notifications![i];
        if (n.ok) continue;
        notifRows.push({
          jobId: j.id, filename: j.filename, status: j.status,
          startedAt: new Date(j.startedAt).toISOString(),
          finishedAt: j.finishedAt ? new Date(j.finishedAt).toISOString() : null,
          kind: "notification",
          code: n.skipped ? "notification.skipped" : "notification.failed",
          label: `Tentativa em ${new Date(n.at).toLocaleString("pt-BR")}`,
          reason: n.reason ?? "", error: n.error ?? "",
          attempts: 1, durationMs: null,
          recipient: n.recipient ?? null,
          sourceIdx: n.sourceIdx ?? null,
          dedupeKey: n.dedupeKey ?? null,
          page: null,
        });
      }
    }
    if (jobsRows.length === 0 && notifRows.length === 0) {
      toast.info("Nada no conjunto filtrado atual.");
      return;
    }
    const sortApplied = fSort;
    const filtersApplied = {
      status: [...fStatus],
      jobId: fJobId || null,
      errorContains: fError || null,
      from: fFrom || null,
      to: fTo || null,
      reasons: [...fReasons],
      lastErrors: [...fLastErrors],
    };
    if (format === "json") {
      const projectedNotifs = notifRows.map((r) => {
        const o: Record<string, unknown> = {};
        for (const c of cols) o[c] = r[c];
        return o;
      });
      const payload = {
        generatedAt: new Date().toISOString(),
        kind: "filteredSet",
        columnsIncluded: cols,
        sortApplied,
        filtersApplied,
        totalJobs: jobsRows.length,
        totalFailedNotifications: projectedNotifs.length,
        jobs: jobsRows,
        failedNotifications: projectedNotifs,
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = `bg-csv-set-${stamp}.json`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } else {
      const lines: string[] = [];
      lines.push(`# generatedAt=${new Date().toISOString()}`);
      lines.push(`# sortApplied=${sortApplied}`);
      lines.push(`# filtersApplied=${JSON.stringify(filtersApplied)}`);
      lines.push(`# columnsIncluded=${cols.join("|")}`);
      lines.push("# section=jobs");

      const jobCols = ["id","filename","status","startedAt","finishedAt","rows","sizeBytes","errorMessage","failedAtPage","failedNotifications","totalNotifications"];
      lines.push(jobCols.map(csvCell).join(","));
      for (const j of jobsRows) {
        lines.push(jobCols.map((c) => csvCell((j as Record<string, unknown>)[c] ?? "")).join(","));
      }
      lines.push("");
      lines.push("# section=failed_notifications");
      lines.push(cols.map(csvCell).join(","));
      for (const r of notifRows) {
        lines.push(cols.map((c) => csvCell(r[c] ?? "")).join(","));
      }
      const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = `bg-csv-set-${stamp}.csv`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
    toast.success(
      `Conjunto filtrado (${format.toUpperCase()}) baixado — ${jobsRows.length} job(s), ${notifRows.length} falha(s).`,
    );
  }, [filteredJobs, reportCols, fSort, fStatus, fJobId, fError, fFrom, fTo, fReasons, fLastErrors]);

  // ────────────────────────────────────────────────────────────────
  // "Virtualização" leve: auto-carrega mais itens quando o sentinel
  // fica visível, evitando renderizar milhares de rows de uma vez.
  // Mantém compatibilidade com o botão manual "Carregar mais".
  // ────────────────────────────────────────────────────────────────
  useEffect(() => {
    const el = jobsSentinelRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const obs = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (e.isIntersecting) {
          setVisibleJobs((n) => Math.min(n + 20, jobs.length));
        }
      }
    }, { rootMargin: "200px" });
    obs.observe(el);
    return () => obs.disconnect();
  }, [jobs.length, visibleJobs]);


  if (jobs.length === 0) {
    return (
      <Card className="mt-4" data-testid="bg-csv-history-panel">
        <CardHeader className="pb-2 flex flex-row items-center justify-between gap-2">
          <CardTitle className="text-sm">Histórico de exports em background</CardTitle>
          <div className="flex items-center gap-2">
            <RetentionControl
              days={retentionDays}
              onChange={(n) => setRetentionDaysState(setRetentionDays(n))}
              lastPrune={lastPrune}
            />
            <BackoffConfigControl policies={backoffPolicies} onRequestReset={handleRequestBackoffReset} />
            <ConcurrencyControl stats={slotStats} />
          </div>
        </CardHeader>
        <CardContent className="text-xs text-muted-foreground">
          Nenhum export gerado ainda nesta sessão.
          <div className="mt-1 text-[11px]">
            Limite atual: <strong>{slotStats.max}</strong> export(s) simultâneo(s)
            {" · "}Retenção: <strong>{retentionDays}</strong> dia(s).
          </div>
        </CardContent>
      </Card>
    );
  }


  return (
    <>
      <Card className="mt-4" data-testid="bg-csv-history-panel">
        <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2 flex-wrap">
          <CardTitle className="text-sm flex items-center gap-2 flex-wrap">
            Histórico de exports em background
            {runningCount > 0 && (
              <Badge variant="secondary" className="animate-pulse" data-testid="bg-csv-running-count">
                {runningCount} em execução
              </Badge>
            )}
            {queuedCount > 0 && (
              <Badge variant="outline" className="border-amber-500/40 text-amber-500" data-testid="bg-csv-queued-count">
                {queuedCount} na fila
              </Badge>
            )}
            {activeFiltersCount > 0 && (
              <Badge variant="outline" data-testid="bg-csv-filter-badge">
                {filteredJobs.length}/{jobs.length} filtrados
              </Badge>
            )}
          </CardTitle>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant={showFilters ? "secondary" : "ghost"}
              onClick={() => setShowFilters((v) => !v)}
              data-testid="bg-csv-filters-toggle"
              className="h-7 px-2 text-[11px]"
              title="Filtrar e ordenar"
            >
              <FilterIcon className="h-3 w-3 mr-1" />
              Filtros{activeFiltersCount > 0 ? ` (${activeFiltersCount})` : ""}
            </Button>
            <RetentionControl
              days={retentionDays}
              onChange={(n) => setRetentionDaysState(setRetentionDays(n))}
              lastPrune={lastPrune}
            />
            <BackoffConfigControl policies={backoffPolicies} onRequestReset={handleRequestBackoffReset} />
            <ConcurrencyControl stats={slotStats} />
            <Button
              size="sm"
              variant="ghost"
              onClick={() => void copyShareableFilterLink()}
              title="Copiar link compartilhável com os filtros atuais + preset"
              data-testid="bg-csv-share-filters-link"
              data-copy-state={shareCopyState}
              aria-live="polite"
              className={
                "h-7 px-2 text-[11px] transition-colors " +
                (shareCopyState === "ok"
                  ? "text-emerald-600 dark:text-emerald-400"
                  : shareCopyState === "err"
                  ? "text-destructive"
                  : "")
              }
            >
              {shareCopyState === "ok" ? (
                <CheckCircle2 className="h-3 w-3 mr-1" />
              ) : shareCopyState === "err" ? (
                <XCircle className="h-3 w-3 mr-1" />
              ) : (
                <Share2 className="h-3 w-3 mr-1" />
              )}
              {shareCopyState === "ok"
                ? "Link copiado!"
                : shareCopyState === "err"
                ? "Falha ao copiar"
                : "Compartilhar filtros"}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => void reload()} title="Atualizar">
              <RefreshCw className="h-3 w-3" />
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-2">
          {/* Barra de filtros / ordenação */}
          {showFilters && (
            <div className="rounded-md border bg-muted/30 p-2 space-y-2" data-testid="bg-csv-filters-bar">
              {/* Perfis de filtros salvos (alternar visualização) */}
              <div className="flex flex-wrap items-center gap-1 pb-1 border-b" data-testid="bg-csv-filter-presets">
                <span className="text-[11px] text-muted-foreground mr-1">Perfis:</span>
                {filterPresets.length === 0 && (
                  <span className="text-[10px] text-muted-foreground italic">
                    Nenhum perfil salvo — configure filtros abaixo e salve.
                  </span>
                )}
                {filterPresets.map((p) => (
                  <span key={p.id} className="inline-flex items-center gap-0.5" data-testid={`bg-csv-filter-preset-${p.id}`}>
                    <button
                      type="button"
                      onClick={() => applyFilterPreset(p.id)}
                      className="text-[10px] rounded-l border border-r-0 px-2 py-0.5 bg-background hover:bg-muted"
                      title={`Aplicar perfil (${p.statuses.length} status · ${p.reasons.length} motivo(s))`}
                      data-testid="bg-csv-filter-preset-apply"
                    >
                      {p.name}
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteFilterPreset(p.id)}
                      className="text-[10px] rounded-r border px-1 py-0.5 bg-background hover:bg-destructive/10 text-destructive"
                      title="Remover perfil"
                      data-testid="bg-csv-filter-preset-delete"
                    >
                      ×
                    </button>
                  </span>
                ))}
                <div className="flex-1" />
                <input
                  type="text"
                  value={newFilterPresetName}
                  onChange={(e) => setNewFilterPresetName(e.target.value)}
                  placeholder="Nome do perfil…"
                  className="h-6 w-40 rounded border bg-background px-2 text-[11px]"
                  data-testid="bg-csv-filter-preset-name"
                />
                <Button
                  size="sm"
                  variant="outline"
                  className="h-6 px-2 text-[10px]"
                  onClick={saveCurrentAsFilterPreset}
                  disabled={!newFilterPresetName.trim()}
                  data-testid="bg-csv-filter-preset-save"
                >
                  Salvar perfil
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-6 px-2 text-[10px]"
                  onClick={exportFilterPresetsFile}
                  disabled={filterPresets.length === 0}
                  data-testid="bg-csv-filter-preset-export"
                  title="Exportar todos os perfis em um arquivo JSON"
                >
                  <Download className="h-3 w-3 mr-1" />
                  Exportar
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-6 px-2 text-[10px]"
                  onClick={() => filterPresetsImportInputRef.current?.click()}
                  data-testid="bg-csv-filter-preset-import"
                  title="Importar perfis a partir de um arquivo JSON"
                >
                  <Upload className="h-3 w-3 mr-1" />
                  Importar
                </Button>
                <input
                  ref={filterPresetsImportInputRef}
                  type="file"
                  accept="application/json,.json"
                  className="hidden"
                  data-testid="bg-csv-filter-preset-import-input"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void importFilterPresetsFile(f);
                    e.currentTarget.value = "";
                  }}
                />
              </div>
              <div className="flex flex-wrap items-center gap-1">
                <span className="text-[11px] text-muted-foreground mr-1">Status:</span>
                {ALL_STATUS.map((st) => {
                  const on = fStatus.has(st);
                  return (
                    <button
                      key={st}
                      type="button"
                      data-testid={`bg-csv-filter-status-${st}`}
                      onClick={() => {
                        setFStatus((prev) => {
                          const next = new Set(prev);
                          if (next.has(st)) next.delete(st); else next.add(st);
                          if (next.size === 0) return new Set(ALL_STATUS);
                          return next;
                        });
                      }}
                      className={`text-[10px] rounded px-2 py-0.5 border ${
                        on
                          ? "bg-primary text-primary-foreground border-primary"
                          : "bg-background text-muted-foreground border-border"
                      }`}
                    >
                      {st}
                    </button>
                  );
                })}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                <label className="text-[11px] flex flex-col gap-0.5">
                  <span className="text-muted-foreground">Job ID / arquivo</span>
                  <input
                    type="text"
                    value={fJobId}
                    onChange={(e) => setFJobId(e.target.value)}
                    placeholder="ex.: audit-… ou nome do arquivo"
                    data-testid="bg-csv-filter-jobid"
                    className="h-7 rounded border bg-background px-2 text-xs font-mono"
                  />
                </label>
                <label className="text-[11px] flex flex-col gap-0.5">
                  <span className="text-muted-foreground">Erro contém</span>
                  <input
                    type="text"
                    value={fError}
                    onChange={(e) => setFError(e.target.value)}
                    placeholder="ex.: timeout, 429, permission"
                    data-testid="bg-csv-filter-error"
                    className="h-7 rounded border bg-background px-2 text-xs"
                  />
                </label>
                <label className="text-[11px] flex flex-col gap-0.5">
                  <span className="text-muted-foreground">Ordenar por</span>
                  <select
                    value={fSort}
                    onChange={(e) => setFSort(e.target.value as SortKey)}
                    data-testid="bg-csv-filter-sort"
                    className="h-7 rounded border bg-background px-2 text-xs"
                  >
                    <option value="recent">Mais recentes</option>
                    <option value="oldest">Mais antigos</option>
                    <option value="rows_desc">Mais linhas</option>
                    <option value="size_desc">Maior tamanho</option>
                    <option value="status">Status (A→Z)</option>
                    <option value="attempts_desc">Mais tentativas (falhas intermitentes)</option>
                    <option value="reason">Motivo (A→Z)</option>
                  </select>
                </label>
                <label className="text-[11px] flex flex-col gap-0.5">
                  <span className="text-muted-foreground">De</span>
                  <input
                    type="datetime-local"
                    value={fFrom}
                    onChange={(e) => setFFrom(e.target.value)}
                    data-testid="bg-csv-filter-from"
                    className="h-7 rounded border bg-background px-2 text-xs"
                  />
                </label>
                <label className="text-[11px] flex flex-col gap-0.5">
                  <span className="text-muted-foreground">Até</span>
                  <input
                    type="datetime-local"
                    value={fTo}
                    onChange={(e) => setFTo(e.target.value)}
                    data-testid="bg-csv-filter-to"
                    className="h-7 rounded border bg-background px-2 text-xs"
                  />
                </label>
                <div className="flex items-end">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={resetFilters}
                    data-testid="bg-csv-filter-reset"
                    className="h-7 px-2 text-[11px]"
                  >
                    <ArrowDownWideNarrow className="h-3 w-3 mr-1" />
                    Limpar
                  </Button>
                </div>
              </div>

              {/* Filtro por MOTIVO estruturado (notification.reason) */}
              {availableReasons.length > 0 && (
                <div className="flex flex-wrap items-center gap-1" data-testid="bg-csv-filter-reasons">
                  <span className="text-[11px] text-muted-foreground mr-1">Motivo:</span>
                  {availableReasons.map(([reason, count]) => {
                    const on = fReasons.has(reason);
                    return (
                      <button
                        key={reason}
                        type="button"
                        data-testid={`bg-csv-filter-reason-${reason}`}
                        onClick={() => setFReasons((prev) => {
                          const next = new Set(prev);
                          if (next.has(reason)) next.delete(reason); else next.add(reason);
                          return next;
                        })}
                        title={`${count} ocorrência(s)`}
                        className={`text-[10px] rounded px-2 py-0.5 border ${
                          on
                            ? "bg-primary text-primary-foreground border-primary"
                            : "bg-background text-muted-foreground border-border"
                        }`}
                      >
                        {reason} <span className="opacity-70">({count})</span>
                      </button>
                    );
                  })}
                  {fReasons.size > 0 && (
                    <button
                      type="button"
                      onClick={() => setFReasons(new Set())}
                      className="text-[10px] underline text-muted-foreground ml-1"
                      data-testid="bg-csv-filter-reasons-clear"
                    >
                      limpar
                    </button>
                  )}
                </div>
              )}

              {/* Filtro por LAST ERROR (etapa do stepsLog) */}
              {availableLastErrors.length > 0 && (
                <div className="flex flex-wrap items-center gap-1" data-testid="bg-csv-filter-lasterrors">
                  <span className="text-[11px] text-muted-foreground mr-1">Último erro:</span>
                  {availableLastErrors.slice(0, 12).map(([err, count]) => {
                    const on = fLastErrors.has(err);
                    return (
                      <button
                        key={err}
                        type="button"
                        data-testid="bg-csv-filter-lasterror-chip"
                        onClick={() => setFLastErrors((prev) => {
                          const next = new Set(prev);
                          if (next.has(err)) next.delete(err); else next.add(err);
                          return next;
                        })}
                        title={`${count} ocorrência(s) — ${err}`}
                        className={`text-[10px] rounded px-2 py-0.5 border max-w-[240px] truncate ${
                          on
                            ? "bg-primary text-primary-foreground border-primary"
                            : "bg-background text-muted-foreground border-border"
                        }`}
                      >
                        {err} <span className="opacity-70">({count})</span>
                      </button>
                    );
                  })}
                  {availableLastErrors.length > 12 && (
                    <span className="text-[10px] text-muted-foreground italic">
                      +{availableLastErrors.length - 12} outros
                    </span>
                  )}
                  {fLastErrors.size > 0 && (
                    <button
                      type="button"
                      onClick={() => setFLastErrors(new Set())}
                      className="text-[10px] underline text-muted-foreground ml-1"
                      data-testid="bg-csv-filter-lasterrors-clear"
                    >
                      limpar
                    </button>
                  )}
                </div>
              )}

              {/* Ações do filtro: relatório de falhas + reset */}
              <div className="flex flex-wrap items-center gap-2 pt-1 border-t">
                <span className="text-[11px] text-muted-foreground">
                  {filteredJobs.length} job(s) filtrado(s)
                </span>
                <div className="flex-1" />
                <Popover>
                  <PopoverTrigger asChild>
                    <Button
                      size="sm"
                      variant="outline"
                      data-testid="bg-csv-failures-report-cols"
                      className="h-7 px-2 text-[11px]"
                      title="Escolher quais colunas incluir no relatório de falhas"
                    >
                      <Columns3 className="h-3 w-3 mr-1" />
                      Colunas ({reportCols.length}/{FAILURE_REPORT_COLUMNS.length})
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent align="end" className="w-96 p-3 space-y-3" data-testid="bg-csv-failures-report-cols-popover">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium">Colunas do relatório</span>
                      <Button size="sm" variant="ghost" className="h-6 px-2 text-[10px]" onClick={resetReportCols}>
                        Restaurar tudo
                      </Button>
                    </div>

                    {/* Presets salvos */}
                    <div className="space-y-1.5 rounded border p-2 bg-muted/30" data-testid="bg-csv-report-presets">
                      <div className="text-[11px] font-medium">Presets salvos</div>
                      {reportPresets.length === 0 && (
                        <div className="text-[10px] text-muted-foreground italic">
                          Nenhum preset — configure colunas/ordem e salve abaixo.
                        </div>
                      )}
                      {reportPresets.map((p) => (
                        <div
                          key={p.id}
                          className="flex items-center gap-1 text-[11px]"
                          data-testid={`bg-csv-report-preset-${p.id}`}
                        >
                          <button
                            type="button"
                            className="flex-1 min-w-0 truncate text-left hover:underline"
                            onClick={() => applyPreset(p.id)}
                            title={`Aplicar preset (${p.cols.length} coluna(s))`}
                            data-testid="bg-csv-report-preset-apply"
                          >
                            {p.name}{" "}
                            <span className="text-muted-foreground">({p.cols.length})</span>
                          </button>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-5 w-5 p-0"
                            onClick={() => deletePreset(p.id)}
                            data-testid="bg-csv-report-preset-delete"
                            title="Remover preset"
                          >
                            <Trash2 className="h-3 w-3" />
                          </Button>
                        </div>
                      ))}
                      <div className="flex items-center gap-1 pt-1">
                        <input
                          type="text"
                          value={newPresetName}
                          onChange={(e) => setNewPresetName(e.target.value)}
                          placeholder="Nome do preset…"
                          className="h-6 flex-1 rounded border bg-background px-2 text-[11px]"
                          data-testid="bg-csv-report-preset-name"
                        />
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-6 px-2 text-[10px]"
                          onClick={saveCurrentAsPreset}
                          disabled={!newPresetName.trim() || reportCols.length === 0}
                          data-testid="bg-csv-report-preset-save"
                        >
                          Salvar
                        </Button>
                      </div>
                      {/* Import/Export de presets (arquivo JSON portável entre navegadores/ambientes). */}
                      <div className="flex items-center gap-1 pt-1 border-t mt-1">
                        <Button
                          size="sm" variant="outline" className="h-6 px-2 text-[10px] flex-1"
                          onClick={exportPresetsFile}
                          disabled={reportPresets.length === 0}
                          data-testid="bg-csv-report-presets-export"
                          title="Exportar presets para arquivo JSON"
                        >
                          <Package className="h-3 w-3 mr-1" /> Exportar presets
                        </Button>
                        <label
                          className="inline-flex items-center gap-1 h-6 px-2 text-[10px] rounded border cursor-pointer hover:bg-muted flex-1 justify-center"
                          data-testid="bg-csv-report-presets-import"
                          title="Importar presets de arquivo JSON"
                        >
                          <Upload className="h-3 w-3" /> Importar
                          <input
                            type="file" accept="application/json,.json" className="hidden"
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              if (f) importPresetsFile(f);
                              e.currentTarget.value = "";
                            }}
                          />
                        </label>
                      </div>
                      {/* Exportar o CONJUNTO FILTRADO ATUAL (jobs + notificações). */}
                      <div className="flex items-center gap-1 pt-1 border-t mt-1">
                        <Button
                          size="sm" variant="outline" className="h-6 px-2 text-[10px] flex-1"
                          onClick={() => downloadFilteredSet("csv")}
                          data-testid="bg-csv-filtered-set-csv"
                          title="Exportar jobs + falhas do filtro atual (CSV)"
                        >
                          Set filtrado CSV
                        </Button>
                        <Button
                          size="sm" variant="outline" className="h-6 px-2 text-[10px] flex-1"
                          onClick={() => downloadFilteredSet("json")}
                          data-testid="bg-csv-filtered-set-json"
                          title="Exportar jobs + falhas do filtro atual (JSON) usando preset selecionado"
                        >
                          Set filtrado JSON
                        </Button>
                      </div>
                    </div>




                    {/* Colunas ativas (ordem = ordem de saída no CSV/JSON) */}
                    <div>
                      <div className="text-[11px] font-medium mb-1">
                        Ativas ({reportCols.length}) — arraste com ↑/↓ para reordenar
                      </div>
                      <ul className="space-y-1 max-h-40 overflow-auto pr-1" data-testid="bg-csv-report-cols-active">
                        {reportCols.map((c, i) => (
                          <li
                            key={c}
                            className="flex items-center gap-1 text-[11px] rounded border bg-background px-2 py-1"
                            data-testid={`bg-csv-report-col-active-${c}`}
                          >
                            <span className="text-muted-foreground tabular-nums w-4">{i + 1}.</span>
                            <span className="flex-1 truncate" title={c}>{c}</span>
                            <Button
                              size="sm" variant="ghost" className="h-5 w-5 p-0"
                              onClick={() => moveReportCol(c, -1)}
                              disabled={i === 0}
                              data-testid="bg-csv-report-col-up"
                              title="Mover para cima"
                            >
                              <ChevronUp className="h-3 w-3" />
                            </Button>
                            <Button
                              size="sm" variant="ghost" className="h-5 w-5 p-0"
                              onClick={() => moveReportCol(c, 1)}
                              disabled={i === reportCols.length - 1}
                              data-testid="bg-csv-report-col-down"
                              title="Mover para baixo"
                            >
                              <ChevronDown className="h-3 w-3" />
                            </Button>
                            <Button
                              size="sm" variant="ghost" className="h-5 w-5 p-0"
                              onClick={() => toggleReportCol(c)}
                              data-testid={`bg-csv-failures-report-col-${c}`}
                              title="Remover coluna"
                            >
                              <XCircle className="h-3 w-3" />
                            </Button>
                          </li>
                        ))}
                      </ul>
                    </div>

                    {/* Colunas disponíveis (não ativas) */}
                    <div>
                      <div className="text-[11px] font-medium mb-1">Disponíveis</div>
                      <div className="grid grid-cols-2 gap-1 max-h-40 overflow-auto pr-1">
                        {FAILURE_REPORT_COLUMNS.filter((c) => !reportCols.includes(c)).map((c) => (
                          <label key={c} className="flex items-center gap-2 text-[11px] cursor-pointer">
                            <Checkbox
                              checked={false}
                              onCheckedChange={() => toggleReportCol(c)}
                              data-testid={`bg-csv-failures-report-col-${c}`}
                            />
                            <span className="truncate" title={c}>{c}</span>
                          </label>
                        ))}
                        {FAILURE_REPORT_COLUMNS.every((c) => reportCols.includes(c)) && (
                          <span className="text-[10px] text-muted-foreground italic col-span-2">
                            Todas as colunas estão ativas.
                          </span>
                        )}
                      </div>
                    </div>

                    <p className="text-[10px] text-muted-foreground">
                      Ordem e visibilidade se aplicam aos próximos downloads CSV/JSON e persistem no navegador.
                    </p>
                  </PopoverContent>
                </Popover>

                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => downloadFilteredFailuresReport("csv")}
                  data-testid="bg-csv-failures-report-csv"
                  className="h-7 px-2 text-[11px]"
                  disabled={reportCols.length === 0}
                  title="Baixar relatório das falhas filtradas em CSV (anexar em chamado)"
                >
                  <FileText className="h-3 w-3 mr-1" />
                  Relatório CSV
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => downloadFilteredFailuresReport("json")}
                  data-testid="bg-csv-failures-report-json"
                  className="h-7 px-2 text-[11px]"
                  disabled={reportCols.length === 0}
                  title="Baixar relatório das falhas filtradas em JSON"
                >
                  <FileJson className="h-3 w-3 mr-1" />
                  Relatório JSON
                </Button>
              </div>
            </div>
          )}

          {/* Barra de ação em lote (reenvio de notificações falhadas selecionadas) */}
          {(selectedFailsCount > 0 || bulkProgress) && (
            <div
              className="space-y-2 rounded-md border border-primary/40 bg-primary/5 p-2"
              data-testid="bg-csv-bulk-resend-bar"
            >
              <div className="flex items-center gap-2 flex-wrap">
                <SendHorizonal className="h-4 w-4 text-primary" />
                <span className="text-xs">
                  {selectedFailsCount > 0 ? (
                    <>
                      <strong>{selectedFailsCount}</strong> notificação(ões) falhada(s) selecionada(s)
                      {" "}em <strong>{Object.keys(selectedFails).length}</strong> job(s).
                    </>
                  ) : (
                    <>Reenvio em lote encerrado.</>
                  )}
                  {" "}<span className="text-muted-foreground">Idempotência ativa (janela 2 min).</span>
                </span>
                <div className="flex-1" />
                {!bulkRunning && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => { setSelectedFails({}); setBulkProgress(null); }}
                    data-testid="bg-csv-bulk-resend-clear"
                  >
                    Limpar seleção
                  </Button>
                )}
                {bulkRunning ? (
                  <Button
                    size="sm"
                    variant="destructive"
                    data-testid="bg-csv-bulk-resend-cancel"
                    onClick={cancelBulkResend}
                  >
                    <XCircle className="h-3 w-3 mr-1" />
                    Cancelar
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    data-testid="bg-csv-bulk-resend"
                    disabled={selectedFailsCount === 0}
                    onClick={() => setReviewMode("run")}
                  >
                    <SendHorizonal className="h-3 w-3 mr-1" />
                    Revisar e reenviar
                  </Button>
                )}
                {!bulkRunning && selectedFailsCount > 0 && (
                  <Button
                    size="sm"
                    variant="outline"
                    data-testid="bg-csv-bulk-resend-schedule"
                    onClick={() => setReviewMode("schedule")}
                  >
                    <CalendarClock className="h-3 w-3 mr-1" />
                    Revisar e agendar…
                  </Button>
                )}
              </div>

              {/* Progresso + resumo parcial (visível durante e após o run) */}
              {bulkProgress && (
                <div className="space-y-1" data-testid="bg-csv-bulk-progress">
                  <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                    <span>
                      Progresso: <strong className="text-foreground tabular-nums">
                        {bulkProgress.done}/{bulkProgress.total}
                      </strong>
                    </span>
                    <span>· enviados: <strong className="text-foreground">{bulkProgress.sent}</strong></span>
                    <span>· pulados: <strong className="text-foreground">{bulkProgress.skipped}</strong></span>
                    <span>· falhas: <strong className="text-foreground">{bulkProgress.failed}</strong></span>
                    {bulkRunning && bulkCancelRef.current && (
                      <span className="text-amber-500">· cancelando…</span>
                    )}
                  </div>
                  <Progress
                    value={bulkProgress.total > 0 ? (bulkProgress.done / bulkProgress.total) * 100 : 0}
                    className="h-1.5"
                  />
                  {/* Detalhamento por tentativa — timestamp + status por jobId/notif. */}
                  {bulkProgress.attempts.length > 0 && (
                    <div
                      className="mt-1 max-h-40 overflow-auto rounded border bg-background/50 text-[10px] font-mono"
                      data-testid="bg-csv-bulk-attempts"
                    >
                      <table className="w-full">
                        <thead className="sticky top-0 bg-muted/60 text-muted-foreground">
                          <tr>
                            <th className="text-left px-2 py-0.5 font-normal">hora</th>
                            <th className="text-left px-2 py-0.5 font-normal">status</th>
                            <th className="text-left px-2 py-0.5 font-normal">jobId</th>
                            <th className="text-left px-2 py-0.5 font-normal">#</th>
                            <th className="text-left px-2 py-0.5 font-normal">motivo/destino</th>
                          </tr>
                        </thead>
                        <tbody>
                          {bulkProgress.attempts.slice(0, 40).map((a, i) => {
                            const cls =
                              a.status === "sent" ? "text-emerald-500" :
                              a.status === "failed" ? "text-destructive" :
                              a.status === "skipped" ? "text-amber-500" :
                              a.status === "missing" ? "text-muted-foreground" :
                              "text-primary animate-pulse";
                            return (
                              <tr key={`${a.jobId}-${a.notifIdx}-${a.at}-${i}`} className="border-t">
                                <td className="px-2 py-0.5 tabular-nums">
                                  {new Date(a.at).toLocaleTimeString("pt-BR", { hour12: false })}
                                </td>
                                <td className={`px-2 py-0.5 ${cls}`}>{a.status}</td>
                                <td className="px-2 py-0.5 truncate max-w-[120px]" title={a.jobId}>{a.jobId.slice(0, 8)}…</td>
                                <td className="px-2 py-0.5 tabular-nums">{a.notifIdx}</td>
                                <td className="px-2 py-0.5 truncate max-w-[180px]" title={a.reason ?? a.recipient ?? ""}>
                                  {a.reason ?? a.recipient ?? "—"}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                  {/* Painel agregado por jobId — útil para acompanhar reenvios longos/agendados. */}
                  {bulkProgress.attempts.length > 0 && (() => {
                    type Agg = { running: number; sent: number; skipped: number; failed: number; missing: number; total: number };
                    const byJob = new Map<string, Agg>();
                    for (const a of bulkProgress.attempts) {
                      const cur = byJob.get(a.jobId) ?? { running: 0, sent: 0, skipped: 0, failed: 0, missing: 0, total: 0 };
                      cur[a.status] = (cur[a.status] ?? 0) + 1;
                      cur.total += 1;
                      byJob.set(a.jobId, cur);
                    }
                    const rows = Array.from(byJob.entries())
                      .sort((a, b) => b[1].total - a[1].total);
                    return (
                      <div
                        className="mt-1 max-h-40 overflow-auto rounded border bg-background/50 text-[10px] font-mono"
                        data-testid="bg-csv-bulk-by-job"
                      >
                        <table className="w-full">
                          <thead className="sticky top-0 bg-muted/60 text-muted-foreground">
                            <tr>
                              <th className="text-left px-2 py-0.5 font-normal">jobId</th>
                              <th className="text-right px-2 py-0.5 font-normal">total</th>
                              <th className="text-right px-2 py-0.5 font-normal text-primary">em&nbsp;curso</th>
                              <th className="text-right px-2 py-0.5 font-normal text-emerald-500">enviados</th>
                              <th className="text-right px-2 py-0.5 font-normal text-amber-500">pulados</th>
                              <th className="text-right px-2 py-0.5 font-normal text-destructive">falhas</th>
                              <th className="text-right px-2 py-0.5 font-normal text-muted-foreground">ausentes</th>
                            </tr>
                          </thead>
                          <tbody>
                            {rows.map(([jobId, a]) => (
                              <tr
                                key={jobId}
                                className="border-t cursor-pointer hover:bg-muted/70"
                                data-testid={`bg-csv-bulk-by-job-row-${jobId}`}
                                onClick={() => setJobAggDrawer(jobId)}
                                title="Ver tentativas cronológicas deste job"
                              >
                                <td className="px-2 py-0.5 truncate max-w-[140px]" title={jobId}>{jobId.slice(0, 10)}…</td>
                                <td className="px-2 py-0.5 text-right tabular-nums">{a.total}</td>
                                <td className="px-2 py-0.5 text-right tabular-nums text-primary">{a.running}</td>
                                <td className="px-2 py-0.5 text-right tabular-nums text-emerald-500">{a.sent}</td>
                                <td className="px-2 py-0.5 text-right tabular-nums text-amber-500">{a.skipped}</td>
                                <td className="px-2 py-0.5 text-right tabular-nums text-destructive">{a.failed}</td>
                                <td className="px-2 py-0.5 text-right tabular-nums text-muted-foreground">{a.missing}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    );
                  })()}
                </div>
              )}
            </div>
          )}

          {filteredJobs.length === 0 && (
            <div className="text-xs text-muted-foreground italic p-4 text-center border rounded" data-testid="bg-csv-empty-filtered">
              Nenhum job corresponde aos filtros. <button className="underline" onClick={resetFilters}>limpar filtros</button>
            </div>
          )}
          {filteredJobs.slice(0, visibleJobs).map((job) => {
            const started = new Date(job.startedAt).toLocaleString("pt-BR");
            const duration = job.finishedAt ? Math.round((job.finishedAt - job.startedAt) / 1000) : null;
            const statusVariant =
              job.status === "completed" ? "default"
                : job.status === "failed" ? "destructive"
                : job.status === "canceled" ? "outline"
                : "secondary";

            // Estado do link assinado
            const now = Date.now();
            const linkMs = job.sharedUrlExpiresAt ? job.sharedUrlExpiresAt - now : null;
            const hasLink = !!job.sharedUrl && linkMs !== null;
            const linkExpired = hasLink && (linkMs ?? 0) <= 0;
            const linkExpiringSoon = hasLink && !linkExpired && (linkMs ?? 0) < 60 * 60 * 1000;

            // Última notificação (mostrada compacta)
            const notifs = job.notifications ?? [];
            const lastNotif = notifs.length > 0 ? notifs[notifs.length - 1] : null;
            const stepsLog = job.stepsLog ?? [];

            const showSteps = expandedSteps[job.id] ?? (job.status === "running");
            const showNotif = expandedNotif[job.id] ?? false;

            return (
              <div
                key={job.id}
                data-testid="bg-csv-history-row"
                data-status={job.status}
                className="rounded-md border p-2 text-xs"
              >
                {/* Linha principal */}
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={statusVariant as never}>{job.status}</Badge>
                  <div className="flex-1 min-w-[200px]">
                    <div className="font-mono truncate" title={job.filename}>{job.filename}</div>
                    <div className="text-muted-foreground text-[11px]">
                      iniciado {started}
                      {duration !== null && ` · ${duration}s`}
                      {" · "}{job.rows.toLocaleString("pt-BR")} linhas
                      {" · "}{fmtBytes(job.sizeBytes)}
                      {job.filters.scope && ` · escopo: ${job.filters.scope}`}
                    </div>
                    {job.errorMessage && (
                      <div className="text-red-600 dark:text-red-400 text-[11px] mt-1 break-all">
                        {job.errorMessage}
                      </div>
                    )}
                  </div>
                  {job.status === "running" && (
                    <Button
                      size="sm" variant="destructive"
                      data-testid="bg-csv-cancel"
                      onClick={() => setCancelTarget(job)}
                      title="Interrompe a exportação na próxima página processada"
                    >
                      <XCircle className="h-3 w-3 mr-1" /> Cancelar
                    </Button>
                  )}
                  {(job.status === "failed"
                    || (job.status === "running" && (Date.now() - job.startedAt) > 60_000))
                    && onResume && (
                    <Button
                      size="sm" variant="secondary"
                      data-testid="bg-csv-resume"
                      onClick={() => onResume(job)}
                      title={job.status === "failed"
                        ? `Retoma da página ${((job.failedAtPage ?? 0) + 1)} sem reprocessar as concluídas`
                        : "Retomar (job ficou preso em running)"}
                    >
                      <PlayCircle className="h-3 w-3 mr-1" /> Retomar
                    </Button>
                  )}
                  {job.status === "completed" && (
                    <Button size="sm" variant="outline" onClick={() => void downloadJob(job)}>
                      <Download className="h-3 w-3 mr-1" /> Baixar
                    </Button>
                  )}
                  {job.status === "completed" && !hasLink && (
                    <Button
                      size="sm" variant="outline"
                      data-testid="bg-csv-share"
                      disabled={sharingId === job.id}
                      onClick={() => void regenerateSignedLink(job)}
                      title="Faz upload para storage seguro e copia link com validade de 24h"
                    >
                      <Share2 className="h-3 w-3 mr-1" />
                      {sharingId === job.id ? "Gerando…" : "Compartilhar"}
                    </Button>
                  )}
                  {(job.status === "completed" || job.status === "failed" || job.status === "canceled") && (
                    <>
                      <Button
                        size="sm" variant="ghost"
                        data-testid="bg-csv-report-json"
                        onClick={() => void downloadJobReport(job, "json")}
                        title="Baixa relatório completo (etapas, erros, destinatários) em JSON"
                      >
                        <FileJson className="h-3 w-3 mr-1" /> Log JSON
                      </Button>
                      <Button
                        size="sm" variant="ghost"
                        data-testid="bg-csv-report-csv"
                        onClick={() => void downloadJobReport(job, "csv")}
                        title="Baixa relatório completo (etapas, erros, destinatários) em CSV"
                      >
                        <FileText className="h-3 w-3 mr-1" /> Log CSV
                      </Button>
                    </>
                  )}
                  <Button size="sm" variant="ghost" onClick={() => copyMeta(job)} title="Copiar metadados">
                    <Copy className="h-3 w-3" />
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => void removeJob(job.id)} title="Remover">
                    <Trash2 className="h-3 w-3" />
                  </Button>
                </div>

                {/* Fila: exibe posição/tempo aguardando */}
                {job.status === "queued" && (
                  <div
                    className="mt-2 flex flex-wrap items-center gap-2 rounded border border-amber-500/40 bg-amber-500/10 p-2 text-[11px]"
                    data-testid="bg-csv-queue-banner"
                    data-tick={tick}
                  >
                    <Clock className="h-3 w-3 text-amber-500" />
                    <span>
                      Aguardando slot livre ·
                      {" "}posição inicial: <strong>{job.queuePosition ?? "?"}</strong> ·
                      {" "}na fila há <strong>{fmtDurationMs(Date.now() - (job.queuedAt ?? Date.now()))}</strong>
                    </span>
                    <span className="text-muted-foreground">
                      · limite {slotStats.max} · em execução {slotStats.running}
                    </span>
                  </div>
                )}

                {/* Barra de progresso + etapa atual (running) */}
                {job.status === "running" && (
                  <div className="mt-2" data-testid="bg-csv-progress">
                    <Progress
                      value={typeof job.progressPct === "number" ? job.progressPct : undefined}
                      className="h-1.5"
                    />
                    <div className="mt-1 flex items-center gap-1 text-[11px] text-muted-foreground">
                      <Clock className="h-3 w-3" />
                      <span>
                        {job.progressStep ? STEP_LABEL[job.progressStep] : "Preparando"}
                        {job.progressLabel ? ` · ${job.progressLabel}` : ""}
                        {typeof job.progressPct === "number" ? ` · ${job.progressPct}%` : ""}
                      </span>
                    </div>
                  </div>
                )}

                {/* Bloco: link assinado (contador + status válido/expirado + regerar) */}
                {job.status === "completed" && hasLink && (
                  <div
                    className="mt-2 flex flex-wrap items-center gap-2 rounded border bg-muted/30 p-2"
                    data-testid="bg-csv-signed-link"
                    data-link-status={linkExpired ? "expired" : "valid"}
                    data-tick={tick}
                  >
                    <Badge
                      variant={linkExpired ? "destructive" : linkExpiringSoon ? "secondary" : "default"}
                      className="text-[10px]"
                    >
                      {linkExpired ? "link expirado" : linkExpiringSoon ? "expira em breve" : "link válido"}
                    </Badge>
                    <span className="text-[11px] text-muted-foreground">
                      {linkExpired
                        ? `Expirou em ${new Date(job.sharedUrlExpiresAt!).toLocaleString("pt-BR")}`
                        : `Expira em ${fmtRemaining(linkMs!)} (${new Date(job.sharedUrlExpiresAt!).toLocaleString("pt-BR")})`}
                    </span>
                    <div className="flex-1" />
                    {!linkExpired && (
                      <Button
                        size="sm" variant="ghost"
                        onClick={() => {
                          navigator.clipboard.writeText(job.sharedUrl!).then(
                            () => toast.success("Link copiado"),
                            () => toast.error("Falha ao copiar"),
                          );
                        }}
                      >
                        <Copy className="h-3 w-3 mr-1" /> Copiar link
                      </Button>
                    )}
                    <Button
                      size="sm" variant={linkExpired ? "default" : "outline"}
                      data-testid="bg-csv-regen"
                      disabled={sharingId === job.id}
                      onClick={() => void regenerateSignedLink(job)}
                      title="Gera um novo link assinado com os mesmos filtros/escopo (mesmo arquivo)"
                    >
                      <RotateCw className="h-3 w-3 mr-1" />
                      {sharingId === job.id ? "Regerando…" : (linkExpired ? "Regerar link" : "Renovar link")}
                    </Button>
                    {lastNotif?.recipient && (
                      <Button
                        size="sm" variant="ghost"
                        onClick={() => void regenerateSignedLink(job, { notify: true })}
                        title={`Regera link e reenvia por e-mail para ${lastNotif.recipient}`}
                      >
                        <Mail className="h-3 w-3 mr-1" /> Reenviar
                      </Button>
                    )}
                  </div>
                )}

                {/* Toggle: feed de etapas */}
                {(stepsLog.length > 0 || job.status === "running") && (
                  <div className="mt-2">
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground"
                      onClick={() => setExpandedSteps((s) => ({ ...s, [job.id]: !showSteps }))}
                      data-testid="bg-csv-steps-toggle"
                    >
                      {showSteps ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                      Etapas ({stepsLog.length})
                    </button>
                    {showSteps && (
                      <ol className="mt-1 space-y-0.5 border-l pl-3" data-testid="bg-csv-steps">
                        {stepsLog
                          .map((s, i) => ({
                            ...s,
                            idx: i,
                            deltaMs: i > 0 ? s.at - stepsLog[i - 1].at : 0,
                            elapsedMs: s.at - job.startedAt,
                          }))
                          .slice()
                          .reverse()
                          .map((s) => (
                            <li key={`${s.at}-${s.idx}`} className="text-[11px] flex gap-2 items-center" data-testid="bg-csv-step-row">
                              <span className="text-muted-foreground shrink-0 tabular-nums" title={`+${fmtDurationMs(s.elapsedMs)} desde início`}>
                                {new Date(s.at).toLocaleTimeString("pt-BR")}
                              </span>
                              <Badge variant="outline" className="text-[10px] px-1 py-0 shrink-0">
                                {STEP_LABEL[s.code]}
                              </Badge>
                              <span
                                className="text-[10px] font-mono text-muted-foreground shrink-0 tabular-nums"
                                title={`Duração desde a etapa anterior · gargalo se alto`}
                                data-testid="bg-csv-step-delta"
                              >
                                Δ {fmtDurationMs(s.deltaMs)}
                              </span>
                              <span className="truncate">{s.label}</span>
                            </li>
                          ))}
                        {stepsLog.length === 0 && (
                          <li className="text-[11px] text-muted-foreground italic">Aguardando primeira etapa…</li>
                        )}
                      </ol>
                    )}
                  </div>
                )}

                {/* Histórico de notificações por jobId */}
                {(notifs.length > 0) && (
                  <div className="mt-2">
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground"
                      onClick={() => setExpandedNotif((s) => ({ ...s, [job.id]: !showNotif }))}
                      data-testid="bg-csv-notif-toggle"
                    >
                      {showNotif ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                      Notificações ({notifs.length})
                      {lastNotif && (
                        lastNotif.ok
                          ? <CheckCircle2 className="h-3 w-3 text-emerald-600" />
                          : <AlertCircle className="h-3 w-3 text-red-600" />
                      )}
                    </button>
                    {showNotif && (() => {
                      const notifPage = notifPageByJob[job.id] ?? 1;
                      const totalShown = Math.min(notifs.length, notifPage * NOTIF_PAGE_SIZE);
                      const ordered = notifs.map((n, i) => ({ n, originalIdx: i })).slice().reverse();
                      const visible = ordered.slice(0, totalShown);
                      const remaining = notifs.length - visible.length;
                      return (
                        <>
                          <ul className="mt-1 space-y-1 border-l pl-3" data-testid="bg-csv-notif-list">
                            {visible.map(({ n, originalIdx }) => {
                              const resendKey = `${job.id}:${originalIdx}`;
                              const isSelected = selectedFails[job.id]?.has(originalIdx) ?? false;
                              const statusLabel = n.skipped ? "pulado" : (n.ok ? "enviado" : "falhou");
                              const statusVariant: "default" | "destructive" | "secondary" =
                                n.skipped ? "secondary" : (n.ok ? "default" : "destructive");
                              return (
                                <li
                                  key={`${n.at}-${originalIdx}`}
                                  className="text-[11px] flex flex-wrap items-center gap-2"
                                  data-testid="bg-csv-notif-row"
                                  data-ok={n.ok ? "1" : "0"}
                                  data-skipped={n.skipped ? "1" : "0"}
                                >
                                  {!n.ok && !n.skipped && (
                                    <input
                                      type="checkbox"
                                      checked={isSelected}
                                      onChange={() => toggleFailSelection(job.id, originalIdx)}
                                      className="h-3 w-3"
                                      data-testid="bg-csv-notif-select"
                                      title="Selecionar para reenvio em lote"
                                    />
                                  )}
                                  <span className="text-muted-foreground shrink-0 tabular-nums">
                                    {new Date(n.at).toLocaleString("pt-BR")}
                                  </span>
                                  <Badge variant={statusVariant} className="text-[10px] px-1 py-0">
                                    {statusLabel}
                                  </Badge>
                                  <span className="font-mono">{n.recipient ?? "—"}</span>
                                  {n.reason && (
                                    <span
                                      className="text-[10px] text-muted-foreground italic"
                                      data-testid="bg-csv-notif-reason"
                                    >
                                      · {n.reason}
                                    </span>
                                  )}
                                  {!n.ok && n.error && (
                                    <span className="text-red-600 dark:text-red-400 break-all flex-1 min-w-0">— {n.error}</span>
                                  )}
                                  {!n.ok && !n.skipped && (
                                    <>
                                      <Button
                                        size="sm"
                                        variant="ghost"
                                        className="ml-auto h-6 px-2 text-[10px]"
                                        data-testid="bg-csv-notif-log"
                                        onClick={() => setNotifDrawer({ jobId: job.id, notifIdx: originalIdx })}
                                        title="Ver log completo (etapas, timestamps, tentativas e destinatários)"
                                      >
                                        <ListTree className="h-3 w-3 mr-1" />
                                        Ver log
                                      </Button>
                                      <Button
                                        size="sm"
                                        variant="outline"
                                        className="h-6 px-2 text-[10px]"
                                        data-testid="bg-csv-notif-resend"
                                        disabled={resendingKey === resendKey || bulkRunning}
                                        onClick={() => void resendFailedNotification(job, originalIdx)}
                                        title={`Reenviar para ${n.recipient ?? "o mesmo destinatário"} (idempotência 2 min)`}
                                      >
                                        <Send className="h-3 w-3 mr-1" />
                                        {resendingKey === resendKey ? "Reenviando…" : "Reenviar"}
                                      </Button>
                                    </>
                                  )}
                                </li>
                              );
                            })}
                          </ul>
                          {remaining > 0 && (
                            <div
                              className="flex items-center justify-between gap-2 mt-1 pl-3 text-[10px]"
                              data-testid="bg-csv-notif-loadmore-bar"
                            >
                              <span className="text-muted-foreground tabular-nums">
                                {visible.length}/{notifs.length} notificações
                              </span>
                              <div className="flex items-center gap-1">
                                <Button
                                  size="sm" variant="ghost" className="h-6 px-2 text-[10px]"
                                  onClick={() => setNotifPageByJob((s) => ({ ...s, [job.id]: (s[job.id] ?? 1) + 1 }))}
                                  data-testid="bg-csv-notif-loadmore"
                                >
                                  Carregar +{Math.min(NOTIF_PAGE_SIZE, remaining)}
                                </Button>
                                <Button
                                  size="sm" variant="ghost" className="h-6 px-2 text-[10px]"
                                  onClick={() => setNotifPageByJob((s) => ({ ...s, [job.id]: Math.ceil(notifs.length / NOTIF_PAGE_SIZE) }))}
                                  data-testid="bg-csv-notif-loadall"
                                >
                                  Ver todas
                                </Button>
                              </div>
                            </div>
                          )}
                          {notifPage > 1 && (
                            <div className="flex justify-end mt-1 pl-3">
                              <Button
                                size="sm" variant="ghost" className="h-5 px-2 text-[10px]"
                                onClick={() => setNotifPageByJob((s) => ({ ...s, [job.id]: 1 }))}
                                data-testid="bg-csv-notif-collapse"
                              >
                                Recolher
                              </Button>
                            </div>
                          )}
                        </>
                      );
                    })()}

                  </div>
                )}
              </div>
            );
          })}
          {filteredJobs.length > visibleJobs && (
            <div
              className="flex items-center justify-between gap-2 rounded border bg-muted/30 p-2 text-[11px]"
              data-testid="bg-csv-jobs-loadmore-bar"
            >
              <span className="text-muted-foreground tabular-nums">
                Mostrando <strong>{visibleJobs.toLocaleString("pt-BR")}</strong> de{" "}
                <strong>{filteredJobs.length.toLocaleString("pt-BR")}</strong> jobs
              </span>
              <div className="flex items-center gap-1">
                <Button
                  size="sm" variant="outline" className="h-7 px-2 text-[11px]"
                  onClick={() => setVisibleJobs((n) => n + 20)}
                  data-testid="bg-csv-jobs-loadmore"
                >
                  Carregar mais 20
                </Button>
                <Button
                  size="sm" variant="ghost" className="h-7 px-2 text-[11px]"
                  onClick={() => setVisibleJobs(filteredJobs.length)}
                  data-testid="bg-csv-jobs-loadall"
                >
                  Ver todos
                </Button>
              </div>
            </div>
          )}
          {/* Sentinel para auto-carregar mais itens ao rolar (virtualização leve). */}
          {filteredJobs.length > visibleJobs && (
            <div ref={jobsSentinelRef} data-testid="bg-csv-jobs-sentinel" aria-hidden className="h-1" />
          )}
          {visibleJobs > 20 && filteredJobs.length > 20 && (
            <div className="flex justify-end">
              <Button
                size="sm" variant="ghost" className="h-6 px-2 text-[10px]"
                onClick={() => setVisibleJobs(20)}
                data-testid="bg-csv-jobs-collapse"
              >
                Recolher para 20
              </Button>
            </div>
          )}
        </CardContent>
      </Card>


      {/* Confirmação de cancelamento */}
      <AlertDialog open={!!cancelTarget} onOpenChange={(o) => { if (!o) setCancelTarget(null); }}>
        <AlertDialogContent data-testid="bg-csv-cancel-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>Cancelar exportação em background?</AlertDialogTitle>
            <AlertDialogDescription>
              {cancelTarget && (
                <>
                  A exportação <span className="font-mono">{cancelTarget.filename}</span> será
                  interrompida na próxima página processada.
                  {" "}Até agora foram exportadas <strong>{cancelTarget.rows.toLocaleString("pt-BR")}</strong> linhas.
                  Você poderá <strong>retomar</strong> depois a partir do último checkpoint.
                </>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Voltar</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => void confirmCancel()}
              data-testid="bg-csv-cancel-confirm"
            >
              Cancelar exportação
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Painel compacto de agendamentos pendentes/em execução */}
      {pendingSchedules.length > 0 && (
        <div
          className="mt-3 rounded-md border border-primary/30 bg-primary/5 p-2 text-[11px] space-y-1"
          data-testid="bg-csv-schedules-panel"
        >
          <div className="flex items-center gap-2 flex-wrap">
            <CalendarClock className="h-3 w-3 text-primary" />
            <span className="font-medium">Reenvios agendados</span>
            <span
              className="text-muted-foreground tabular-nums"
              data-testid="bg-csv-schedules-count"
              data-tick={tick}
            >
              ({pendingSchedules.filter((s) => s.status === "pending").length} na fila
              {" · "}{pendingSchedules.filter((s) => s.status === "running").length} executando)
            </span>
            {(() => {
              const nextMs = Math.min(
                ...pendingSchedules
                  .filter((s) => s.status === "pending")
                  .map((s) => s.scheduledFor - Date.now()),
              );
              return isFinite(nextMs) ? (
                <span
                  className="ml-auto text-[10px] text-muted-foreground"
                  data-testid="bg-csv-schedules-next"
                >
                  próximo em <span className="font-mono">{fmtRemaining(nextMs)}</span>
                </span>
              ) : null;
            })()}
          </div>
          <ul className="space-y-1">
            {pendingSchedules.map((s) => {
              const msLeft = s.scheduledFor - Date.now();
              const isRunning = s.status === "running";
              const isCanceling = cancelingScheduleIds.has(s.id);
              const historyOpen = scheduleHistoryOpen === s.id;
              return (
                <li
                  key={s.id}
                  className="rounded border bg-background/60 px-2 py-1"
                  data-testid={`bg-csv-schedule-${s.id}`}
                  data-canceling={isCanceling ? "1" : "0"}
                >
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="tabular-nums">
                      {new Date(s.scheduledFor).toLocaleString("pt-BR")}
                    </span>
                    <Badge variant={isRunning ? "default" : "outline"} className="text-[10px] px-1 py-0">
                      {isRunning ? "executando" : msLeft > 0 ? "aguardando" : "vencido"}
                    </Badge>
                    {isCanceling && (
                      <Badge variant="secondary" className="text-[10px] px-1 py-0 animate-pulse" data-testid="bg-csv-schedule-canceling">
                        cancelando…
                      </Badge>
                    )}
                    {!isRunning && !isCanceling && (
                      <span
                        className="text-[10px] text-muted-foreground font-mono"
                        data-testid="bg-csv-schedule-countdown"
                      >
                        {msLeft > 0 ? `em ${fmtRemaining(msLeft)}` : "processando…"}
                      </span>
                    )}
                    <span className="text-muted-foreground text-[11px]">
                      {s.targets.length} alvo(s)
                    </span>
                    {(s.history?.length ?? 0) > 1 && (
                      <button
                        type="button"
                        onClick={() => setScheduleHistoryOpen((v) => v === s.id ? null : s.id)}
                        className="text-[10px] underline text-muted-foreground"
                        data-testid="bg-csv-schedule-history-toggle"
                      >
                        histórico ({s.history!.length})
                      </button>
                    )}

                    <div className="flex-1" />
                    {!isRunning && !isCanceling && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-6 px-2 text-[10px]"
                        onClick={() => openEditSchedule(s)}
                        data-testid="bg-csv-schedule-edit"
                        title="Editar data/hora ou destinatários"
                      >
                        <Pencil className="h-3 w-3 mr-1" />
                        Editar
                      </Button>
                    )}
                    {!isRunning && !isCanceling && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-6 px-2 text-[10px]"
                        onClick={() => requestCancelSchedule(s.id)}
                        data-testid="bg-csv-schedule-cancel"
                      >
                        <XCircle className="h-3 w-3 mr-1" />
                        Cancelar
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-6 px-2 text-[10px]"
                      onClick={() => removeSchedule(s.id)}
                      data-testid="bg-csv-schedule-remove"
                      disabled={isCanceling}
                    >
                      <Trash2 className="h-3 w-3" />
                    </Button>
                  </div>
                  {historyOpen && (s.history?.length ?? 0) > 0 && (
                    <ol className="mt-1 pl-3 border-l text-[10px] space-y-0.5" data-testid="bg-csv-schedule-history">
                      {(s.history ?? []).map((h, i) => (
                        <li key={i} className="flex flex-wrap gap-1 items-center">
                          <span className="tabular-nums text-muted-foreground">
                            {new Date(h.at).toLocaleTimeString("pt-BR")}
                          </span>
                          <Badge variant="outline" className="text-[9px] px-1 py-0">{h.action}</Badge>
                          {h.changes?.map((c, j) => (
                            <span key={j} className="text-muted-foreground">
                              · {c.field}
                            </span>
                          ))}
                        </li>
                      ))}
                    </ol>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {/* Dialog: REVISÃO pré-execução do reenvio em lote (falhas + colunas + backoff) */}
      <Dialog open={!!reviewMode} onOpenChange={(o) => { if (!o) setReviewMode(null); }}>
        <DialogContent className="max-w-2xl" data-testid="bg-csv-bulk-review-dialog">
          <DialogHeader>
            <DialogTitle>
              {reviewMode === "schedule" ? "Revisar antes de agendar" : "Revisar antes de reenviar"}
            </DialogTitle>
            <DialogDescription>
              Confira o conjunto final de falhas, as colunas do relatório e a política de
              backoff. Idempotência ativa (janela 2 min) evita reenvios duplicados.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-1 text-xs max-h-[60vh] overflow-auto">
            {/* Conjunto final */}
            <div className="rounded border p-2" data-testid="bg-csv-bulk-review-targets">
              <div className="font-medium mb-1 flex items-center gap-2">
                <SendHorizonal className="h-3 w-3 text-primary" />
                Conjunto final ({selectedFailsCount} notificação(ões) em {Object.keys(selectedFails).length} job(s))
              </div>
              {selectedFailsCount === 0 ? (
                <div className="text-muted-foreground italic">
                  Nenhuma notificação selecionada. Feche este diálogo e selecione ao menos uma falha.
                </div>
              ) : (
                <ul className="max-h-40 overflow-auto space-y-0.5 font-mono text-[10px]">
                  {Object.entries(selectedFails).map(([jobId, set]) => {
                    const job = jobs.find((j) => j.id === jobId);
                    return (
                      <li key={jobId} className="flex items-center gap-2 border-b py-0.5 last:border-b-0">
                        <span className="truncate max-w-[220px]" title={jobId}>
                          {job?.filename ?? jobId.slice(0, 12) + "…"}
                        </span>
                        <span className="text-muted-foreground">({jobId.slice(0, 8)}…)</span>
                        <div className="flex-1" />
                        <Badge variant="outline" className="text-[9px] px-1 py-0">
                          {set.size} falha(s)
                        </Badge>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            {/* Colunas do relatório */}
            <div className="rounded border p-2" data-testid="bg-csv-bulk-review-columns">
              <div className="font-medium mb-1 flex items-center gap-2">
                <Columns3 className="h-3 w-3" />
                Colunas do relatório de falhas ({reportCols.length})
              </div>
              {reportCols.length === 0 ? (
                <div className="text-destructive">
                  Nenhuma coluna selecionada — o botão "Relatório" ficará desabilitado.
                </div>
              ) : (
                <div className="flex flex-wrap gap-1">
                  {reportCols.map((c) => (
                    <Badge key={c} variant="secondary" className="text-[10px] px-1 py-0 font-mono">
                      {c}
                    </Badge>
                  ))}
                </div>
              )}
            </div>

            {/* Política de backoff por etapa */}
            <div className="rounded border p-2" data-testid="bg-csv-bulk-review-backoff">
              <div className="font-medium mb-1 flex items-center gap-2">
                <RotateCw className="h-3 w-3" />
                Política de backoff por etapa
              </div>
              <div className="overflow-auto">
                <table className="w-full text-[10px] font-mono">
                  <thead className="text-muted-foreground">
                    <tr>
                      <th className="text-left px-1 font-normal">etapa</th>
                      <th className="text-right px-1 font-normal">tentativas</th>
                      <th className="text-right px-1 font-normal">base ms</th>
                      <th className="text-right px-1 font-normal">máx ms</th>
                      <th className="text-right px-1 font-normal">fator</th>
                      <th className="text-right px-1 font-normal">jitter</th>
                    </tr>
                  </thead>
                  <tbody>
                    {STEP_CODES.map((sc) => {
                      const pol = backoffPolicies[sc];
                      const def = DEFAULT_POLICY_BY_STEP[sc];
                      const changed = pol && def && (
                        pol.maxAttempts !== def.maxAttempts ||
                        pol.baseDelayMs !== def.baseDelayMs ||
                        pol.maxDelayMs !== def.maxDelayMs ||
                        pol.factor !== def.factor ||
                        pol.jitterMs !== def.jitterMs
                      );
                      return (
                        <tr key={sc} className={`border-t ${changed ? "" : "opacity-70"}`}>
                          <td className="px-1">{sc}{changed && <span className="text-amber-500"> *</span>}</td>
                          <td className="px-1 text-right tabular-nums">{pol?.maxAttempts ?? "—"}</td>
                          <td className="px-1 text-right tabular-nums">{pol?.baseDelayMs ?? "—"}</td>
                          <td className="px-1 text-right tabular-nums">{pol?.maxDelayMs ?? "—"}</td>
                          <td className="px-1 text-right tabular-nums">{pol?.factor ?? "—"}</td>
                          <td className="px-1 text-right tabular-nums">{pol?.jitterMs ?? "—"}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <div className="text-[10px] text-muted-foreground mt-1">
                  * personalizada em relação ao padrão.
                </div>
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" size="sm" onClick={() => setReviewMode(null)} data-testid="bg-csv-bulk-review-cancel">
              Voltar
            </Button>
            <Button
              size="sm"
              disabled={selectedFailsCount === 0}
              data-testid="bg-csv-bulk-review-confirm"
              onClick={() => {
                const mode = reviewMode;
                setReviewMode(null);
                if (mode === "run") {
                  void bulkResendSelectedFailedNotifications();
                } else if (mode === "schedule") {
                  const d = new Date(Date.now() + 15 * 60_000);
                  const pad = (n: number) => String(n).padStart(2, "0");
                  setScheduleWhen(
                    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`,
                  );
                  setScheduleDialogOpen(true);
                }
              }}
            >
              {reviewMode === "schedule" ? (
                <>
                  <CalendarClock className="h-3 w-3 mr-1" />
                  Continuar para agendamento
                </>
              ) : (
                <>
                  <SendHorizonal className="h-3 w-3 mr-1" />
                  Confirmar e reenviar
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog: agendar reenvio em lote */}
      <AlertDialog open={scheduleDialogOpen} onOpenChange={setScheduleDialogOpen}>
        <AlertDialogContent data-testid="bg-csv-schedule-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>Agendar reenvio em lote</AlertDialogTitle>
            <AlertDialogDescription>
              O agendamento executará automaticamente com a mesma seleção
              ({selectedFailsCount} notificação(ões) em {Object.keys(selectedFails).length} job(s)).
              A verificação roda a cada 15s enquanto o painel estiver aberto — deixe a aba ativa até o horário previsto.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-2 py-2">
            <label className="text-xs flex flex-col gap-1">
              <span className="text-muted-foreground">Data e horário</span>
              <input
                type="datetime-local"
                value={scheduleWhen}
                onChange={(e) => setScheduleWhen(e.target.value)}
                className="h-9 rounded-md border bg-background px-2 text-xs"
                data-testid="bg-csv-schedule-when"
                min={(() => {
                  const d = new Date(Date.now() + 60_000);
                  const pad = (n: number) => String(n).padStart(2, "0");
                  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
                })()}
              />
            </label>
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel>Voltar</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => scheduleBulkResend(scheduleWhen)}
              data-testid="bg-csv-schedule-confirm"
              disabled={!scheduleWhen}
            >
              Agendar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Confirmação de cancelamento de agendamento */}
      <AlertDialog open={!!pendingScheduleCancel} onOpenChange={(o) => { if (!o) setPendingScheduleCancel(null); }}>
        <AlertDialogContent data-testid="bg-csv-schedule-cancel-confirm">
          <AlertDialogHeader>
            <AlertDialogTitle>Cancelar reenvio agendado?</AlertDialogTitle>
            <AlertDialogDescription>
              O agendamento será marcado como cancelado imediatamente e não executará
              no horário previsto. Você pode agendar novamente a qualquer momento.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Voltar</AlertDialogCancel>
            <AlertDialogAction
              onClick={confirmCancelSchedule}
              data-testid="bg-csv-schedule-cancel-apply"
            >
              Cancelar agendamento
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Dialog: editar data/hora e destinatários de um agendamento pendente */}
      <Dialog open={!!editingSchedule} onOpenChange={(o) => { if (!o) setEditingSchedule(null); }}>
        <DialogContent data-testid="bg-csv-schedule-edit-dialog" className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Editar agendamento</DialogTitle>
            <DialogDescription>
              Ajuste o horário ou remova destinatários antes da execução. Mudanças ficam registradas no histórico do agendamento.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2 text-sm">
            <label className="text-xs flex flex-col gap-1">
              <span className="text-muted-foreground">Nova data/hora</span>
              <input
                type="datetime-local"
                value={editScheduleWhen}
                onChange={(e) => setEditScheduleWhen(e.target.value)}
                min={new Date(Date.now() + 60_000).toISOString().slice(0, 16)}
                className="h-8 rounded border bg-background px-2 text-sm"
                data-testid="bg-csv-schedule-edit-when"
              />
            </label>
            <div>
              <div className="text-xs text-muted-foreground mb-1">
                Destinatários ({editScheduleTargets.length})
              </div>
              <ul className="max-h-56 overflow-auto space-y-1 pr-1 rounded border p-1 bg-muted/20"
                  data-testid="bg-csv-schedule-edit-targets">
                {editScheduleTargets.length === 0 && (
                  <li className="text-[11px] text-muted-foreground italic p-2">
                    Nenhum destinatário — restaure algum ou cancele.
                  </li>
                )}
                {editScheduleTargets.map((t, i) => (
                  <li
                    key={`${t.jobId}:${t.notifIdx}:${i}`}
                    className="flex items-center gap-2 text-[11px] px-2 py-1 rounded bg-background border"
                  >
                    <span className="font-mono truncate flex-1" title={t.jobId}>{t.jobId}</span>
                    <Badge variant="outline" className="text-[10px] px-1 py-0">#{t.notifIdx}</Badge>
                    <Button
                      size="sm" variant="ghost" className="h-6 w-6 p-0"
                      onClick={() => setEditScheduleTargets((prev) => prev.filter((_, idx) => idx !== i))}
                      title="Remover destinatário"
                      data-testid="bg-csv-schedule-edit-target-remove"
                    >
                      <Trash2 className="h-3 w-3" />
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setEditingSchedule(null)}>Cancelar</Button>
            <Button onClick={saveEditSchedule} data-testid="bg-csv-schedule-edit-save">
              Salvar mudanças
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>



      {/* Dialog: preview do reset de backoff (mostra diff antes de aplicar) */}
      <AlertDialog
        open={!!backoffResetPreview}
        onOpenChange={(o) => { if (!o) setBackoffResetPreview(null); }}
      >
        <AlertDialogContent data-testid="bg-csv-backoff-reset-preview">
          <AlertDialogHeader>
            <AlertDialogTitle>
              Restaurar backoff aos padrões
              {backoffResetPreview?.kind === "step" ? ` — ${backoffResetPreview.step}` : ""}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              Os parâmetros abaixo voltarão aos valores padrão e afetarão as próximas retentativas.
              Se nenhum valor estiver diferente, o reset será um no-op.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="max-h-[280px] overflow-auto space-y-2 py-2 text-[11px]">
            {backoffResetPreview?.diffs.every((d) => !d.changed) && (
              <div className="rounded border border-dashed p-2 text-muted-foreground">
                Nenhum parâmetro difere do padrão — nada será alterado.
              </div>
            )}
            {backoffResetPreview?.diffs.map((d) => (
              <div
                key={d.step}
                className={`rounded border p-2 ${d.changed ? "" : "opacity-50"}`}
                data-testid={`bg-csv-backoff-diff-${d.step}`}
              >
                <div className="font-medium mb-1">{d.step}</div>
                {d.changed ? (
                  <ul className="space-y-0.5">
                    {d.fields.map((f) => (
                      <li key={f.key} className="flex items-center gap-2 tabular-nums">
                        <span className="text-muted-foreground w-28">{f.key}</span>
                        <span className="text-red-600 dark:text-red-400">{f.before}</span>
                        <span className="text-muted-foreground">→</span>
                        <span className="text-emerald-600 dark:text-emerald-400">{f.after}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <div className="text-muted-foreground">Já está no padrão.</div>
                )}
              </div>
            ))}
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel>Voltar</AlertDialogCancel>
            <AlertDialogAction
              onClick={confirmBackoffReset}
              data-testid="bg-csv-backoff-reset-confirm"
            >
              <Undo2 className="h-3 w-3 mr-1" />
              Restaurar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Drawer: log completo de uma notificação falhada */}
      <Sheet
        open={!!notifDrawer}
        onOpenChange={(o) => { if (!o) setNotifDrawer(null); }}
      >
        <SheetContent
          side="right"
          className="w-full sm:max-w-lg overflow-y-auto"
          data-testid="bg-csv-notif-log-drawer"
        >
          <SheetHeader>
            <SheetTitle>Log completo da notificação</SheetTitle>
            <SheetDescription>
              Sequência de etapas do job (com timestamps) e histórico de tentativas
              para o alvo selecionado.
            </SheetDescription>
          </SheetHeader>
          {notifDrawer && (() => {
            const job = jobs.find((j) => j.id === notifDrawer.jobId);
            if (!job) {
              return (
                <div className="mt-4 text-xs text-muted-foreground">
                  Job não encontrado (pode ter sido apagado pela política de retenção).
                </div>
              );
            }
            const notif = (job.notifications ?? [])[notifDrawer.notifIdx];
            const steps = job.stepsLog ?? [];
            return (
              <div className="mt-4 space-y-3 text-[11px]">
                <div className="rounded border p-2 space-y-1">
                  <div>
                    <span className="text-muted-foreground">Job:</span>{" "}
                    <span className="font-mono">{job.filename}</span>
                    <span className="text-muted-foreground"> ({job.id.slice(0, 8)}…)</span>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Status atual:</span>{" "}
                    <Badge variant="outline" className="text-[10px] px-1 py-0">{job.status}</Badge>
                  </div>
                  {notif && (
                    <>
                      <div>
                        <span className="text-muted-foreground">Destinatário:</span>{" "}
                        <span className="font-mono">{notif.recipient ?? "—"}</span>
                      </div>
                      <div>
                        <span className="text-muted-foreground">Tentativa em:</span>{" "}
                        {new Date(notif.at).toLocaleString("pt-BR")}
                      </div>
                      {notif.reason && (
                        <div>
                          <span className="text-muted-foreground">Motivo:</span> {notif.reason}
                        </div>
                      )}
                      {notif.error && (
                        <div className="text-red-600 dark:text-red-400 break-all">
                          <span className="text-muted-foreground">Erro:</span> {notif.error}
                        </div>
                      )}
                    </>
                  )}
                </div>
                <div>
                  <div className="flex items-center gap-2 mb-1">
                    <div className="text-[11px] font-medium">
                      Etapas do job (feed) <span className="text-muted-foreground">({steps.length})</span>
                    </div>
                    <div className="flex-1" />
                    <input
                      type="search"
                      value={notifDrawerQuery}
                      onChange={(e) => setNotifDrawerQuery(e.target.value)}
                      placeholder="Buscar (Ctrl+K): jobId:, reason:, lastError: ou texto…"
                      className="h-6 w-56 rounded border bg-background px-2 text-[10px]"
                      data-testid="bg-csv-notif-log-search"
                      aria-keyshortcuts="Control+K Alt+K Alt+Shift+K"
                    />
                    {(() => {
                      // Ações rápidas: contam tokens e texto livre para permitir
                      // limpezas parciais sem apagar toda a busca.
                      const p = parseSearchTokens(notifDrawerQuery);
                      const hasTokens =
                        p.jobIds.length + p.reasons.length + p.lastErrors.length > 0;
                      const hasFree = p.free.length > 0;
                      return (
                        <>
                          {hasTokens && (
                            <button
                              type="button"
                              onClick={() => setNotifDrawerQuery(p.free.join(" "))}
                              className="text-[10px] px-1 rounded border bg-background text-muted-foreground hover:text-foreground"
                              title="Remover tokens jobId:/reason:/lastError: (mantém texto livre)"
                              data-testid="bg-csv-notif-log-clear-tokens"
                            >
                              limpar tokens
                            </button>
                          )}
                          {(hasTokens || hasFree) && (
                            <button
                              type="button"
                              onClick={() => setNotifDrawerQuery("")}
                              className="text-[10px] text-muted-foreground hover:text-foreground"
                              title="Limpar toda a busca"
                              data-testid="bg-csv-notif-log-clear-all"
                            >
                              ×
                            </button>
                          )}
                        </>
                      );
                    })()}
                    <button
                      type="button"
                      onClick={() => {
                        resetFilters();
                        toast.success("Filtros redefinidos para o padrão.", {
                          description: activeFilterPresetName
                            ? `Perfil "${activeFilterPresetName}" desativado.`
                            : "Nenhum perfil estava ativo.",
                        });
                      }}
                      className="text-[10px] px-1 rounded border bg-background text-muted-foreground hover:text-foreground"
                      title="Redefinir perfil de filtros e critérios para o estado padrão (sem recarregar)"
                      data-testid="bg-csv-notif-log-reset-preset"
                    >
                      <Undo2 className="h-3 w-3 inline-block mr-0.5" />
                      redefinir preset
                    </button>
                  </div>
                  {steps.length === 0 ? (
                    <div className="text-muted-foreground">Nenhuma etapa registrada.</div>
                  ) : (
                    <DrawerStepsList
                      steps={steps}
                      query={notifDrawerQuery}
                      jobId={job.id}
                      notifReason={notif?.reason ?? null}
                    />
                  )}
                </div>
                <div className="pt-1">
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 text-[11px]"
                    onClick={() => void downloadJobReport(job, "json")}
                    data-testid="bg-csv-notif-log-download"
                  >
                    <FileJson className="h-3 w-3 mr-1" />
                    Baixar log do job (JSON)
                  </Button>
                </div>
              </div>
            );
          })()}
        </SheetContent>
      </Sheet>

      {/* Drawer: tentativas cronológicas por jobId (agregado do reenvio em lote) */}
      <Sheet open={!!jobAggDrawer} onOpenChange={(o) => { if (!o) { setJobAggDrawer(null); setOriginalMissingJobId(null); setDrawerExportError(null); /* preserva intervalo/reasons: reabrir o MESMO jobId sem recarregar deve manter filtros e contadores */ } }}>
        <SheetContent
          side="right"
          className="w-full sm:max-w-lg overflow-y-auto"
          data-testid="bg-csv-job-agg-drawer"
        >
          <SheetHeader>
            <SheetTitle>Tentativas do job (agregado)</SheetTitle>
            <SheetDescription>
              Sequência cronológica de tentativas deste job durante o reenvio em lote,
              com resumo por status. Atualiza em tempo real enquanto o lote roda.
            </SheetDescription>
          </SheetHeader>
          {jobAggDrawer && (() => {
            const jobId = jobAggDrawer;
            const job = jobs.find((j) => j.id === jobId);
            const allAttempts = (bulkProgress?.attempts ?? [])
              .filter((a) => a.jobId === jobId)
              .slice()
              .sort((a, b) => a.at - b.at);
            // Filtro por intervalo temporal: combina tokens da busca avançada
            // (`attemptedFrom:` / `attemptedTo:`) com os inputs locais do drawer
            // — quando os dois estão preenchidos, prevalece a INTERSEÇÃO
            // (limite mais restrito de cada lado). Isso permite ao usuário
            // refinar visualmente sobre um link compartilhado.
            const parsedTokens = parseSearchTokens(notifDrawerQuery);
            const localFromMs = attemptFromInput ? Date.parse(attemptFromInput) : NaN;
            const localToMs = attemptToInput ? Date.parse(attemptToInput) : NaN;
            const effFromMs = [parsedTokens.attemptedFromMs, Number.isFinite(localFromMs) ? localFromMs : null]
              .filter((v): v is number => v !== null)
              .reduce<number | null>((acc, v) => acc === null ? v : Math.max(acc, v), null);
            const effToMs = [parsedTokens.attemptedToMs, Number.isFinite(localToMs) ? localToMs : null]
              .filter((v): v is number => v !== null)
              .reduce<number | null>((acc, v) => acc === null ? v : Math.min(acc, v), null);
            const hasRange = effFromMs !== null || effToMs !== null;
            const rangeFiltered = !hasRange
              ? allAttempts
              : allAttempts.filter((a) =>
                  (effFromMs === null || a.at >= effFromMs) &&
                  (effToMs === null || a.at <= effToMs),
                );
            // Após o range, aplicamos o filtro por REASON (chips clicáveis).
            // O universo do range é preservado em `rangeFiltered` para que a
            // lista de motivos permaneça completa mesmo com filtro ativo —
            // caso contrário desmarcar o único reason selecionado esconderia
            // as opções restantes.
            const hasReasonFilter = selectedReasonFilters.size > 0;
            const attempts = !hasReasonFilter
              ? rangeFiltered
              : rangeFiltered.filter((a) => {
                  const key = (a.reason ?? "(sem motivo)").trim() || "(sem motivo)";
                  return selectedReasonFilters.has(key);
                });
            type Agg = { running: number; sent: number; skipped: number; failed: number; missing: number; total: number };
            const summary: Agg = { running: 0, sent: 0, skipped: 0, failed: 0, missing: 0, total: 0 };
            const failsByReason = new Map<string, number>();
            // Contagens de status/failsByReason refletem o subconjunto EXPORTADO
            // (respeita reason filter). Isso mantém a coerência entre a UI e o
            // que sai no CSV/JSON/PDF.
            for (const a of attempts) {
              summary[a.status] = (summary[a.status] ?? 0) + 1;
              summary.total += 1;
              if (a.status === "failed") {
                const key = (a.reason ?? "(sem motivo)").trim() || "(sem motivo)";
                failsByReason.set(key, (failsByReason.get(key) ?? 0) + 1);
              }
            }
            // failRowsAll = pool de chips clicáveis (todas as reasons do range).
            const failsByReasonAll = new Map<string, number>();
            for (const a of rangeFiltered) {
              if (a.status !== "failed") continue;
              const key = (a.reason ?? "(sem motivo)").trim() || "(sem motivo)";
              failsByReasonAll.set(key, (failsByReasonAll.get(key) ?? 0) + 1);
            }
            const failRows = Array.from(failsByReason.entries()).sort((a, b) => b[1] - a[1]);
            const failRowsAll = Array.from(failsByReasonAll.entries()).sort((a, b) => b[1] - a[1]);
            const toggleReason = (reason: string) => {
              setSelectedReasonFilters((prev) => {
                const next = new Set(prev);
                if (next.has(reason)) next.delete(reason);
                else next.add(reason);
                return next;
              });
            };
            /**
             * Guard para todos os exports do drawer: se o usuário não tem
             * permissão (sinalizado por `bg-csv-export-forbidden`),
             * exibimos o erro dentro do drawer e devolvemos `true`
             * para o chamador abortar antes de disparar o download.
             */
            const guardExport = (): boolean => {
              const msg = isExportForbidden();
              if (msg) {
                setDrawerExportError(msg);
                toast.error("Exportação bloqueada", { description: msg });
                return true;
              }
              setDrawerExportError(null);
              return false;
            };
            /**
             * Exporta o resumo agregado em PDF (jsPDF + autoTable) — respeita
             * intervalo temporal, reason filter e mostra range/counts/reasons.
             */
            const exportSummaryPdf = async () => {
              if (guardExport() || isExporting) return;
              setExportingKind("summary-pdf");
              try {
                const [{ default: jsPDF }, autoTableMod] = await Promise.all([
                  import("jspdf"),
                  import("jspdf-autotable"),
                ]);
                const autoTable = (autoTableMod as { default: (doc: unknown, opts: unknown) => void }).default;
                const doc = new jsPDF({ unit: "pt", format: "a4" });
                const now = new Date();
                doc.setFontSize(14);
                doc.text("Resumo agregado — job de reenvio em lote", 40, 40);
                doc.setFontSize(9);
                doc.setTextColor(90);
                doc.text(`Exportado em ${now.toLocaleString("pt-BR")}`, 40, 56);
                doc.setTextColor(0);
                doc.setFontSize(10);
                doc.text(`Job: ${job?.filename ?? "—"}  (${jobId})`, 40, 76);
                const rangeLine =
                  `Intervalo: ${effFromMs !== null ? new Date(effFromMs).toLocaleString("pt-BR") : "—"}` +
                  ` → ${effToMs !== null ? new Date(effToMs).toLocaleString("pt-BR") : "—"}`;
                doc.text(rangeLine, 40, 92);
                doc.text(
                  `Tentativas consideradas: ${attempts.length} de ${allAttempts.length}` +
                    (hasReasonFilter ? ` · filtro por reason: ${selectedReasonFilters.size}` : "") +
                    (attemptsPageSize > 0 ? ` · page size: ${attemptsPageSize}` : " · page size: todas"),
                  40,
                  108,
                );
                autoTable(doc, {
                  startY: 130,
                  head: [["Status", "Contagem"]],
                  body: (["total", "running", "sent", "skipped", "failed", "missing"] as const).map(
                    (k) => [k, String(summary[k] ?? 0)],
                  ),
                  styles: { fontSize: 9 },
                  headStyles: { fillColor: [30, 41, 59] },
                });
                type WithLast = { lastAutoTable?: { finalY?: number } };
                const afterStatus = (doc as unknown as WithLast).lastAutoTable?.finalY ?? 200;
                if (failRows.length > 0) {
                  autoTable(doc, {
                    startY: afterStatus + 20,
                    head: [["Motivo (reason)", "Falhas"]],
                    body: failRows.map(([r, n]) => [r, String(n)]),
                    styles: { fontSize: 9 },
                    headStyles: { fillColor: [127, 29, 29] },
                  });
                }
                const stamp = now.toISOString().replace(/[:.]/g, "-");
                const compact = (ms: number | null) =>
                  ms === null ? "" : new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\..*$/, "");
                const fromTag = effFromMs !== null ? `-from${compact(effFromMs)}` : "";
                const toTag = effToMs !== null ? `-to${compact(effToMs)}` : "";
                const reasonTag = selectedReasonFilters.size > 0 ? `-r${selectedReasonFilters.size}` : "";
                doc.save(safeFilename(`bg-csv-job${jobId.slice(0, 8)}-summary${fromTag}${toTag}${reasonTag}-${stamp}.pdf`));
                toast.success("Resumo agregado exportado em PDF.", {
                  description: hasReasonFilter
                    ? `Filtro por reason aplicado (${selectedReasonFilters.size}).`
                    : `${attempts.length} tentativa(s) consideradas.`,
                });
              } catch (e) {
                const msg = e instanceof Error ? e.message : String(e);
                setDrawerExportError(`Falha ao gerar PDF: ${msg}`);
                toast.error("Falha ao gerar PDF do resumo", { description: msg });
              } finally {
                setExportingKind(null);
              }
            };
            /**
             * Exporta o RESUMO AGREGADO (contagens por status + falhas por
             * reason) do job atual em CSV ou JSON. Respeita o intervalo
             * temporal aplicado — se houver filtro, o resumo reflete o
             * subconjunto e inclui os metadados do range no cabeçalho.
             */
            const exportSummary = (format: "csv" | "json") => {
              if (guardExport() || isExporting) return;
              setExportingKind(format === "csv" ? "summary-csv" : "summary-json");
              const stamp = new Date().toISOString().replace(/[:.]/g, "-");
              const compact = (ms: number | null) =>
                ms === null ? "" : new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\..*$/, "");
              const fromTag = effFromMs !== null ? `-from${compact(effFromMs)}` : "";
              const toTag = effToMs !== null ? `-to${compact(effToMs)}` : "";
              const reasonTag = selectedReasonFilters.size > 0 ? `-r${selectedReasonFilters.size}` : "";
              const jobTag = `job${jobId.slice(0, 8)}`;
              const base = `bg-csv-${jobTag}-summary${fromTag}${toTag}${reasonTag}-${stamp}`;
              const rangeMeta = {
                attemptedFrom: effFromMs !== null ? new Date(effFromMs).toISOString() : null,
                attemptedTo: effToMs !== null ? new Date(effToMs).toISOString() : null,
                filtered: hasRange,
                consideredAttempts: attempts.length,
                totalAttempts: allAttempts.length,
              };
              const download = (blob: Blob, filename: string) => {
                const url = URL.createObjectURL(blob);
                const a = document.createElement("a");
                a.href = url; a.download = filename;
                document.body.appendChild(a); a.click(); a.remove();
                setTimeout(() => URL.revokeObjectURL(url), 1000);
              };
              try {
                if (format === "json") {
                  const payload = {
                    exportedAt: new Date().toISOString(),
                    jobId,
                    filename: job?.filename ?? null,
                    kind: "aggregated_summary",
                    range: rangeMeta,
                    countsByStatus: {
                      total: summary.total,
                      running: summary.running,
                      sent: summary.sent,
                      skipped: summary.skipped,
                      failed: summary.failed,
                      missing: summary.missing,
                    },
                    failsByReason: failRows.map(([reason, count]) => ({ reason, count })),
                  };
                  download(
                    new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" }),
                    safeFilename(`${base}.json`),
                  );
                } else {
                  const esc = (v: unknown) => {
                    const s = v == null ? "" : String(v);
                    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
                  };
                  const lines: string[] = [];
                  lines.push(
                    `# kind=aggregated_summary jobId=${jobId} exportedAt=${new Date().toISOString()}` +
                    ` attemptedFrom=${rangeMeta.attemptedFrom ?? ""} attemptedTo=${rangeMeta.attemptedTo ?? ""}` +
                    ` consideredAttempts=${rangeMeta.consideredAttempts} totalAttempts=${rangeMeta.totalAttempts}`,
                  );
                  lines.push("section,key,count");
                  for (const k of ["total", "running", "sent", "skipped", "failed", "missing"] as const) {
                    lines.push(`status,${k},${summary[k] ?? 0}`);
                  }
                  for (const [reason, count] of failRows) {
                    lines.push(`reason,${esc(reason)},${count}`);
                  }
                  download(
                    new Blob(["\uFEFF" + lines.join("\n")], { type: "text/csv;charset=utf-8" }),
                    safeFilename(`${base}.csv`),
                  );
                }
                toast.success(`Resumo agregado exportado em ${format.toUpperCase()}.`, {
                  description: hasRange
                    ? `Intervalo aplicado (${attempts.length}/${allAttempts.length} tentativas).`
                    : `${attempts.length} tentativa(s) consideradas.`,
                });
              } catch (e) {
                toast.error("Falha ao exportar resumo agregado.", {
                  description: e instanceof Error ? e.message : String(e),
                });
              } finally {
                setExportingKind(null);
              }
            };
            const exportAttempts = (format: "csv" | "json", opts?: { onlyFailed?: boolean }) => {
              if (guardExport() || isExporting) return;
              const onlyFailed = opts?.onlyFailed === true;
              setExportingKind(
                onlyFailed
                  ? (format === "csv" ? "failed-csv" : "failed-json")
                  : (format === "csv" ? "csv" : "json"),
              );
              const source = onlyFailed
                ? attempts.filter((a) => a.status === "failed")
                : attempts;
              if (source.length === 0) {
                toast.info(
                  onlyFailed
                    ? "Nenhuma tentativa com status = failed para exportar."
                    : "Nenhuma tentativa para exportar.",
                );
                return;
              }
              const rows = source.map((a, i) => {
                const iso = new Date(a.at).toISOString();
                return {
                  order: i + 1,
                  // Timestamps explícitos para tornar a ordem cronológica óbvia
                  // ao consumidor do CSV/JSON, mesmo se ele reordenar as linhas.
                  attemptedAt: iso,
                  attemptedAtMs: a.at,
                  // Mantido para compatibilidade com exports antigos.
                  at: iso,
                  jobId: a.jobId,
                  notifIdx: a.notifIdx,
                  status: a.status,
                  recipient: a.recipient ?? "",
                  // Semanticamente: `lastError` só faz sentido para tentativas que
                  // falharam; para as demais fica vazio.
                  lastError: a.status === "failed" ? (a.reason ?? "") : "",
                  reason: a.reason ?? "",
                };
              });
              const stamp = new Date().toISOString().replace(/[:.]/g, "-");
              const suffix = onlyFailed ? "attempts-failed" : "attempts";
              const base = `bg-csv-job-${jobId.slice(0, 8)}-${suffix}-${stamp}`;
              const download = (blob: Blob, filename: string) => {
                const url = URL.createObjectURL(blob);
                const a = document.createElement("a");
                a.href = url;
                a.download = filename;
                document.body.appendChild(a);
                a.click();
                a.remove();
                setTimeout(() => URL.revokeObjectURL(url), 1000);
              };
              try {
                if (format === "json") {
                  const payload = {
                    exportedAt: new Date().toISOString(),
                    jobId,
                    filename: job?.filename ?? null,
                    scope: onlyFailed ? "failed_only" : "all",
                    summary,
                    failsByReason: failRows.map(([reason, count]) => ({ reason, count })),
                    attempts: rows,
                    order: "chronological_asc",
                    timestampFields: ["attemptedAt", "attemptedAtMs"],
                  };
                  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
                  download(blob, `${base}.json`);
                } else {
                  const header = [
                    "order",
                    "attemptedAt",
                    "attemptedAtMs",
                    "jobId",
                    "notifIdx",
                    "status",
                    "recipient",
                    "lastError",
                    "reason",
                  ];
                  const esc = (v: unknown) => {
                    const s = v == null ? "" : String(v);
                    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
                  };
                  const csv = [
                    `# scope=${onlyFailed ? "failed_only" : "all"} order=chronological_asc exportedAt=${new Date().toISOString()}`,
                    header.join(","),
                    ...rows.map((r) => header.map((h) => esc((r as Record<string, unknown>)[h])).join(",")),
                  ].join("\n");
                  const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" });
                  download(blob, `${base}.csv`);
                }
                toast.success(
                  `Exportado ${rows.length} tentativa(s)${onlyFailed ? " com falha" : ""} em ${format.toUpperCase()}.`,
                  { description: "Ordenação cronológica preservada (coluna attemptedAt)." },
                );
              } catch (e) {
                toast.error("Falha ao exportar tentativas.", {
                  description: e instanceof Error ? e.message : String(e),
                });
              } finally {
                setExportingKind(null);
              }
            };
            return (
              <div className="mt-4 space-y-3 text-[11px]">
                <div
                  className="flex flex-wrap items-center gap-1"
                  data-testid="bg-csv-job-agg-toolbar"
                >
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-6 px-2 text-[10px]"
                    onClick={() => exportAttempts("csv")}
                    disabled={attempts.length === 0 || isExporting}
                    aria-busy={exportingKind === "csv"}
                    title="Exportar TODAS as tentativas em CSV (ordem cronológica, coluna attemptedAt)"
                    data-testid="bg-csv-job-agg-export-csv"
                  >
                    <FileText className="h-3 w-3 mr-1" />
                    {exportingKind === "csv" ? "gerando…" : "CSV"}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-6 px-2 text-[10px]"
                    onClick={() => exportAttempts("json")}
                    disabled={attempts.length === 0 || isExporting}
                    aria-busy={exportingKind === "json"}
                    title="Exportar TODAS as tentativas em JSON (com resumo e coluna attemptedAt)"
                    data-testid="bg-csv-job-agg-export-json"
                  >
                    <FileJson className="h-3 w-3 mr-1" />
                    {exportingKind === "json" ? "gerando…" : "JSON"}
                  </Button>
                  {(() => {
                    const failedCount = summary.failed;
                    return (
                      <>
                        <div className="mx-1 h-4 w-px bg-border" aria-hidden="true" />
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-6 px-2 text-[10px] border-destructive/40 text-destructive hover:bg-destructive/10"
                          onClick={() => exportAttempts("csv", { onlyFailed: true })}
                          disabled={failedCount === 0 || isExporting}
                          aria-busy={exportingKind === "failed-csv"}
                          title="Exportar SOMENTE tentativas com status = failed em CSV (ordem cronológica)"
                          data-testid="bg-csv-job-agg-export-failed-csv"
                        >
                          <FileText className="h-3 w-3 mr-1" />
                          {exportingKind === "failed-csv" ? "gerando…" : "Falhas CSV"}
                          {failedCount > 0 && exportingKind !== "failed-csv" && (
                            <Badge variant="destructive" className="ml-1 h-4 px-1 text-[9px]">
                              {failedCount}
                            </Badge>
                          )}
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-6 px-2 text-[10px] border-destructive/40 text-destructive hover:bg-destructive/10"
                          onClick={() => exportAttempts("json", { onlyFailed: true })}
                          disabled={failedCount === 0 || isExporting}
                          aria-busy={exportingKind === "failed-json"}
                          title="Exportar SOMENTE tentativas com status = failed em JSON (ordem cronológica)"
                          data-testid="bg-csv-job-agg-export-failed-json"
                        >
                          <FileJson className="h-3 w-3 mr-1" />
                          {exportingKind === "failed-json" ? "gerando…" : "Falhas JSON"}
                        </Button>
                      </>
                    );
                  })()}
                  <div className="mx-1 h-4 w-px bg-border" aria-hidden="true" />
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-6 px-2 text-[10px]"
                    onClick={() => exportSummary("csv")}
                    disabled={summary.total === 0 || isExporting}
                    aria-busy={exportingKind === "summary-csv"}
                    title="Exportar resumo agregado (contagens por status e por reason) em CSV"
                    data-testid="bg-csv-job-agg-export-summary-csv"
                  >
                    <FileText className="h-3 w-3 mr-1" />
                    {exportingKind === "summary-csv" ? "gerando…" : "Resumo CSV"}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-6 px-2 text-[10px]"
                    onClick={() => exportSummary("json")}
                    disabled={summary.total === 0 || isExporting}
                    aria-busy={exportingKind === "summary-json"}
                    title="Exportar resumo agregado (contagens por status e por reason) em JSON"
                    data-testid="bg-csv-job-agg-export-summary-json"
                  >
                    <FileJson className="h-3 w-3 mr-1" />
                    {exportingKind === "summary-json" ? "gerando…" : "Resumo JSON"}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-6 px-2 text-[10px]"
                    onClick={() => void exportSummaryPdf()}
                    disabled={summary.total === 0 || isExporting}
                    aria-busy={exportingKind === "summary-pdf"}
                    title="Exportar resumo agregado (contagens por status e por reason) em PDF"
                    data-testid="bg-csv-job-agg-export-summary-pdf"
                  >
                    <FileText className="h-3 w-3 mr-1" />
                    {exportingKind === "summary-pdf" ? "gerando…" : "Resumo PDF"}
                  </Button>
                  {/*
                   * Região aria-live para leitores de tela: durante a geração
                   * de CSV/JSON/PDF (attempts, failed ou summary) anunciamos
                   * "Gerando <tipo>…"; após concluir, o texto é removido do DOM.
                   */}
                  <span
                    role="status"
                    aria-live="polite"
                    aria-atomic="true"
                    className="sr-only"
                    data-testid="bg-csv-job-agg-export-status"
                  >
                    {isExporting ? `Gerando ${exportingKind}…` : ""}
                  </span>
                  <div className="flex-1" />
                  <Button
                    size="sm"
                    variant="ghost"
                    className={
                      "h-6 px-2 text-[10px] " +
                      (copyDrawerUrlState === "ok"
                        ? "text-emerald-600 dark:text-emerald-400"
                        : copyDrawerUrlState === "err"
                        ? "text-destructive"
                        : "")
                    }
                    onClick={() => void copyDrawerUrl()}
                    title="Copiar a URL atual do drawer (inclui intervalo, reason, page size e focusJobId)"
                    data-testid="bg-csv-job-agg-copy-url"
                  >
                    {copyDrawerUrlState === "ok" ? (
                      <CheckCircle2 className="h-3 w-3 mr-1" />
                    ) : copyDrawerUrlState === "err" ? (
                      <XCircle className="h-3 w-3 mr-1" />
                    ) : (
                      <Share2 className="h-3 w-3 mr-1" />
                    )}
                    {copyDrawerUrlState === "ok" ? "URL copiada!" : "Copiar URL"}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className={
                      "h-6 px-2 text-[10px] " +
                      (shareCopyState === "ok"
                        ? "text-emerald-600 dark:text-emerald-400"
                        : shareCopyState === "err"
                        ? "text-destructive"
                        : "")
                    }
                    onClick={() => void copyShareableFilterLink({ focusJobId: jobId })}
                    title="Copiar link com os filtros atuais + foco neste job (abre o drawer automaticamente)"
                    data-testid="bg-csv-job-agg-share"
                  >
                    {shareCopyState === "ok" ? (
                      <CheckCircle2 className="h-3 w-3 mr-1" />
                    ) : shareCopyState === "err" ? (
                      <XCircle className="h-3 w-3 mr-1" />
                    ) : (
                      <Share2 className="h-3 w-3 mr-1" />
                    )}
                    {shareCopyState === "ok" ? "Copiado!" : "Compartilhar este job"}
                  </Button>
                </div>
                {drawerExportError && (
                  <div
                    className="rounded border border-destructive/40 bg-destructive/5 p-2 text-[11px] flex items-start gap-2"
                    role="alert"
                    aria-live="assertive"
                    data-testid="bg-csv-job-agg-export-error"
                  >
                    <XCircle className="h-3 w-3 text-destructive shrink-0 mt-0.5" />
                    <div className="flex-1 min-w-0 text-destructive">{drawerExportError}</div>
                    <button
                      type="button"
                      onClick={() => setDrawerExportError(null)}
                      className="text-[10px] px-1 rounded border border-destructive/40 text-destructive hover:bg-destructive/10 shrink-0"
                      data-testid="bg-csv-job-agg-export-error-dismiss"
                      aria-label="Fechar mensagem de erro"
                    >
                      fechar
                    </button>
                  </div>
                )}
                {originalMissingJobId && originalMissingJobId !== jobId && (
                  <div
                    className="rounded border border-amber-500/40 bg-amber-500/5 p-2 text-[11px] flex items-start gap-2"
                    data-testid="bg-csv-job-agg-original-missing"
                  >
                    <span className="text-amber-600 dark:text-amber-400 shrink-0">⚠</span>
                    <div className="flex-1 min-w-0">
                      <div>
                        Este job (<span className="font-mono">{jobId.slice(0, 12)}…</span>) é
                        o vizinho mais próximo do id do link, que{" "}
                        <span className="font-mono">{originalMissingJobId.slice(0, 12)}…</span>{" "}
                        não existe no histórico atual.
                      </div>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-6 px-2 text-[10px] border-amber-500/40 text-amber-600 dark:text-amber-400 hover:bg-amber-500/10 shrink-0"
                      onClick={() => setJobAggDrawer(originalMissingJobId)}
                      title="Forçar abertura do drawer no id original do link (mesmo sem tentativas)"
                      data-testid="bg-csv-job-agg-back-to-original"
                    >
                      <Undo2 className="h-3 w-3 mr-1" />
                      Voltar ao original
                    </Button>
                  </div>
                )}
                <div className="rounded border p-2 space-y-1">
                  <div>
                    <span className="text-muted-foreground">Job:</span>{" "}
                    <span className="font-mono">{job?.filename ?? "—"}</span>
                    <span className="text-muted-foreground"> ({jobId.slice(0, 8)}…)</span>
                  </div>
                  <div className="flex flex-wrap gap-2 text-[10px]">
                    <Badge variant="outline">total {summary.total}</Badge>
                    <Badge variant="outline" className="border-primary/40 text-primary">em curso {summary.running}</Badge>
                    <Badge variant="outline" className="border-emerald-500/40 text-emerald-500">enviados {summary.sent}</Badge>
                    <Badge variant="outline" className="border-amber-500/40 text-amber-500">pulados {summary.skipped}</Badge>
                    <Badge variant="outline" className="border-destructive/40 text-destructive">falhas {summary.failed}</Badge>
                    <Badge variant="outline" className="text-muted-foreground">ausentes {summary.missing}</Badge>
                  </div>
                </div>

                {failRowsAll.length > 0 && (
                  <div className="rounded border p-2 space-y-1" data-testid="bg-csv-job-agg-fail-summary">
                    <div className="flex items-center gap-2">
                      <div className="text-[11px] font-medium">Resumo de falhas por motivo</div>
                      {selectedReasonFilters.size > 0 && (
                        <>
                          <Badge
                            variant="outline"
                            className="text-[9px] px-1 py-0 border-primary/40 text-primary"
                            data-testid="bg-csv-job-agg-reason-filter-count"
                          >
                            filtrando {selectedReasonFilters.size} motivo(s)
                          </Badge>
                          <button
                            type="button"
                            onClick={() => setSelectedReasonFilters(new Set())}
                            className="text-[10px] px-1 rounded border bg-background text-muted-foreground hover:text-foreground"
                            data-testid="bg-csv-job-agg-reason-filter-clear"
                          >
                            limpar
                          </button>
                        </>
                      )}
                    </div>
                    <div className="text-[10px] text-muted-foreground">
                      Clique num motivo para restringir as tentativas exportadas (CSV/JSON/PDF).
                    </div>
                    <ul className="space-y-0.5 font-mono text-[10px]">
                      {failRowsAll.map(([reason, n]) => {
                        const active = selectedReasonFilters.has(reason);
                        return (
                          <li key={reason} className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => toggleReason(reason)}
                              className={
                                "truncate flex-1 text-left rounded px-1 py-0.5 hover:bg-muted transition-colors " +
                                (active ? "bg-primary/10 text-primary" : "")
                              }
                              title={active ? `Remover filtro: ${reason}` : `Filtrar por: ${reason}`}
                              aria-pressed={active}
                              data-testid="bg-csv-job-agg-reason-chip"
                              data-reason={reason}
                              data-active={active ? "true" : "false"}
                            >
                              {active ? "☑ " : "☐ "}{reason}
                            </button>
                            <Badge variant="outline" className="text-[9px] px-1 py-0 text-destructive border-destructive/40">
                              {n}
                            </Badge>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}

                {/* Presets do drawer — salva/aplica intervalo + reason + page size */}
                <div
                  className="rounded border p-2 space-y-1"
                  data-testid="bg-csv-job-agg-presets"
                >
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-muted-foreground text-[10px]">Presets do drawer:</span>
                    {drawerPresets.length === 0 && (
                      <span className="text-[10px] italic text-muted-foreground">
                        nenhum salvo ainda
                      </span>
                    )}
                    {drawerPresets.map((p) => (
                      <div key={p.name} className="flex items-center gap-0.5">
                        <button
                          type="button"
                          onClick={() => {
                            setAttemptFromInput(p.from);
                            setAttemptToInput(p.to);
                            setSelectedReasonFilters(new Set(p.reasons));
                            setAttemptsPageSize(p.pageSize);
                            toast.success(`Preset "${p.name}" aplicado.`);
                          }}
                          className="h-6 px-2 text-[10px] rounded border bg-background hover:bg-muted"
                          title={`Aplicar preset (from=${p.from || "—"}, to=${p.to || "—"}, reasons=${p.reasons.length}, pageSize=${p.pageSize})`}
                          data-testid="bg-csv-job-agg-preset-apply"
                          data-preset-name={p.name}
                        >
                          {p.name}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            persistDrawerPresets(drawerPresets.filter((x) => x.name !== p.name));
                            toast.success(`Preset "${p.name}" removido.`);
                          }}
                          className="h-6 px-1 text-[10px] rounded border bg-background text-destructive hover:bg-destructive/10"
                          title="Excluir preset"
                          aria-label={`Excluir preset ${p.name}`}
                          data-testid="bg-csv-job-agg-preset-delete"
                          data-preset-name={p.name}
                        >
                          ×
                        </button>
                      </div>
                    ))}
                    <div className="flex-1" />
                    <button
                      type="button"
                      onClick={() => {
                        const name = window.prompt(
                          "Nome do preset (intervalo + reason + page size):",
                          "",
                        )?.trim();
                        if (!name) return;
                        const preset: DrawerPreset = {
                          name,
                          from: attemptFromInput,
                          to: attemptToInput,
                          reasons: Array.from(selectedReasonFilters),
                          pageSize: attemptsPageSize,
                        };
                        const next = [
                          ...drawerPresets.filter((p) => p.name !== name),
                          preset,
                        ];
                        persistDrawerPresets(next);
                        toast.success(`Preset "${name}" salvo.`);
                      }}
                      className="h-6 px-2 text-[10px] rounded border bg-background hover:bg-muted"
                      title="Salvar filtros atuais como preset"
                      data-testid="bg-csv-job-agg-preset-save"
                    >
                      + salvar como preset
                    </button>
                  </div>
                </div>



                <div
                  className="rounded border p-2 space-y-1"
                  data-testid="bg-csv-job-agg-time-filter"
                >
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-muted-foreground text-[10px]">Intervalo attemptedAt:</span>
                    <input
                      type="datetime-local"
                      value={attemptFromInput}
                      onChange={(e) => setAttemptFromInput(e.target.value)}
                      className="h-6 rounded border bg-background px-1 text-[10px]"
                      title="Filtrar tentativas com attemptedAt ≥ este instante"
                      data-testid="bg-csv-job-agg-from"
                    />
                    <span className="text-muted-foreground text-[10px]">até</span>
                    <input
                      type="datetime-local"
                      value={attemptToInput}
                      onChange={(e) => setAttemptToInput(e.target.value)}
                      className="h-6 rounded border bg-background px-1 text-[10px]"
                      title="Filtrar tentativas com attemptedAt ≤ este instante"
                      data-testid="bg-csv-job-agg-to"
                    />
                    {(attemptFromInput || attemptToInput) && (
                      <button
                        type="button"
                        onClick={() => { setAttemptFromInput(""); setAttemptToInput(""); }}
                        className="text-[10px] px-1 rounded border bg-background text-muted-foreground hover:text-foreground"
                        title="Limpar intervalo local"
                        data-testid="bg-csv-job-agg-clear-range"
                      >
                        limpar intervalo
                      </button>
                    )}
                    {(parsedTokens.attemptedFromMs !== null || parsedTokens.attemptedToMs !== null) && (
                      <Badge variant="outline" className="text-[9px] px-1 py-0">
                        via tokens attemptedFrom:/attemptedTo:
                      </Badge>
                    )}
                  </div>
                  {hasRange && (
                    <div className="text-[10px] text-muted-foreground">
                      Aplicado: {effFromMs !== null ? new Date(effFromMs).toLocaleString("pt-BR") : "—"}
                      {" → "}
                      {effToMs !== null ? new Date(effToMs).toLocaleString("pt-BR") : "—"}
                      {" · "}
                      {attempts.length}/{allAttempts.length} tentativa(s)
                    </div>
                  )}
                </div>

                <div>
                  <div className="flex items-center gap-2 flex-wrap mb-1">
                    <div className="text-[11px] font-medium">
                      Tentativas cronológicas{" "}
                      <span className="text-muted-foreground">
                        ({attempts.length}{hasRange || hasReasonFilter ? ` / ${allAttempts.length}` : ""})
                      </span>
                    </div>
                    <div className="flex-1" />
                    <label className="text-[10px] text-muted-foreground flex items-center gap-1">
                      <span>Por página:</span>
                      <select
                        value={String(attemptsPageSize)}
                        onChange={(e) => setAttemptsPageSize(Number(e.target.value))}
                        className="h-6 rounded border bg-background px-1 text-[10px]"
                        title="Tamanho de página da lista de tentativas (0 = todas)"
                        data-testid="bg-csv-job-agg-page-size"
                      >
                        <option value="25">25</option>
                        <option value="50">50</option>
                        <option value="100">100</option>
                        <option value="0">todas</option>
                      </select>
                    </label>
                  </div>
                  {attempts.length === 0 ? (
                    <div className="text-muted-foreground italic">
                      {allAttempts.length > 0
                        ? hasReasonFilter
                          ? "Nenhuma tentativa corresponde aos motivos selecionados."
                          : "Nenhuma tentativa dentro do intervalo aplicado."
                        : "Nenhuma tentativa registrada para este job na sessão atual do reenvio."}
                    </div>
                  ) : (() => {
                    const visible = attemptsPageSize > 0
                      ? attempts.slice(0, attemptsPageSize)
                      : attempts;
                    const hiddenCount = attempts.length - visible.length;
                    return (
                      <>
                        <ol
                          className="space-y-1 max-h-[50vh] overflow-auto"
                          data-testid="bg-csv-job-agg-attempts"
                          data-total={attempts.length}
                          data-visible={visible.length}
                          data-page-size={attemptsPageSize}
                        >
                          {visible.map((a, i) => {
                            const badgeColor =
                              a.status === "sent" ? "text-emerald-500 border-emerald-500/40"
                              : a.status === "failed" ? "text-destructive border-destructive/40"
                              : a.status === "skipped" ? "text-amber-500 border-amber-500/40"
                              : a.status === "running" ? "text-primary border-primary/40"
                              : "text-muted-foreground";
                            return (
                              <li key={`${a.at}_${i}`} className="rounded border p-2">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="text-muted-foreground tabular-nums w-6 text-right">#{i + 1}</span>
                                  <Badge variant="outline" className={`text-[10px] px-1 py-0 ${badgeColor}`}>{a.status}</Badge>
                                  <span className="font-mono text-muted-foreground">idx {a.notifIdx}</span>
                                  <span className="text-muted-foreground tabular-nums">
                                    {new Date(a.at).toLocaleTimeString("pt-BR")}
                                  </span>
                                </div>
                                {a.recipient && (
                                  <div className="mt-0.5 text-muted-foreground break-all">
                                    <span>→ </span>{a.recipient}
                                  </div>
                                )}
                                {a.reason && (
                                  <div className="mt-0.5 break-all">
                                    <span className="text-muted-foreground">motivo:</span> {a.reason}
                                  </div>
                                )}
                              </li>
                            );
                          })}
                        </ol>
                        {hiddenCount > 0 && (
                          <div
                            className="text-[10px] text-muted-foreground italic pt-1"
                            data-testid="bg-csv-job-agg-attempts-hidden"
                          >
                            +{hiddenCount} tentativa(s) ocultas. Ajuste "Por página" para exibir mais.
                          </div>
                        )}
                      </>
                    );
                  })()}
                </div>
              </div>
            );
          })()}
        </SheetContent>
      </Sheet>
    </>
  );
}

/**
 * Controle de concorrência: define quantos exports em background podem rodar
 * simultaneamente. Persistido em localStorage via `bg-csv-concurrency`.
 * Mostra também estatísticas de slots (em execução / na fila / máximo).
 */
/**
 * Lista virtualizada leve das etapas do job dentro do drawer.
 * Renderiza em blocos (`STEP_PAGE`) e carrega os próximos quando a
 * sentinela entra na viewport — evita travamento quando `stepsLog`
 * tem centenas de eventos.
 */
function DrawerStepsList({
  steps,
  query = "",
  jobId,
  notifReason,
}: {
  steps: BgCsvStep[];
  query?: string;
  jobId?: string;
  notifReason?: string | null;
}) {
  const STEP_PAGE = 40;
  const [visible, setVisible] = useState(STEP_PAGE);
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  const parsed = useMemo(() => parseSearchTokens(query), [query]);
  const hasQuery = parsed.raw.trim().length > 0;

  // Tokens de CONTEXTO: `jobId:` e `reason:` são atributos do drawer (fixos),
  // então só filtram se o contexto NÃO satisfizer o token; senão são inócuos.
  const contextExcludes = useMemo(() => {
    if (parsed.jobIds.length > 0) {
      const jid = (jobId ?? "").toLowerCase();
      if (!parsed.jobIds.every((q) => jid.includes(q))) return true;
    }
    if (parsed.reasons.length > 0) {
      const r = (notifReason ?? "").toLowerCase();
      if (!parsed.reasons.every((q) => r.includes(q))) return true;
    }
    return false;
  }, [parsed, jobId, notifReason]);

  const filtered = useMemo(() => {
    if (!hasQuery) return steps;
    if (contextExcludes) return [];
    return steps.filter((s) => {
      const code = (s.code ?? "").toLowerCase();
      const err = (s.lastError ?? "").toLowerCase();
      if (parsed.lastErrors.length > 0 && !parsed.lastErrors.every((q) => err.includes(q))) return false;
      if (parsed.free.length > 0 && !parsed.free.every((q) => code.includes(q) || err.includes(q))) return false;
      return true;
    });
  }, [steps, hasQuery, contextExcludes, parsed]);

  // Termos a destacar nos highlights (só os que fazem sentido em `code`/`lastError`).
  const highlightNeedles = useMemo(
    () => [...parsed.free, ...parsed.lastErrors],
    [parsed],
  );

  // Reset quando a lista/filtro muda.
  useEffect(() => { setVisible(STEP_PAGE); }, [filtered]);

  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || visible >= filtered.length) return;
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        setVisible((v) => Math.min(filtered.length, v + STEP_PAGE));
      }
    }, { rootMargin: "80px" });
    io.observe(el);
    return () => io.disconnect();
  }, [visible, filtered.length]);

  const shown = filtered.slice(0, visible);

  return (
    <>
      {hasQuery && (
        <div className="text-[10px] text-muted-foreground mb-1 flex flex-wrap items-center gap-1" data-testid="bg-csv-drawer-steps-count">
          <span>{filtered.length} de {steps.length} evento(s) correspondem.</span>
          {parsed.jobIds.map((v) => (
            <Badge key={`j${v}`} variant="secondary" className="text-[9px] px-1 py-0">jobId:{v}</Badge>
          ))}
          {parsed.reasons.map((v) => (
            <Badge key={`r${v}`} variant="secondary" className="text-[9px] px-1 py-0">reason:{v}</Badge>
          ))}
          {parsed.lastErrors.map((v) => (
            <Badge key={`e${v}`} variant="secondary" className="text-[9px] px-1 py-0">lastError:{v}</Badge>
          ))}
          {parsed.free.map((v) => (
            <Badge key={`f${v}`} variant="outline" className="text-[9px] px-1 py-0">{v}</Badge>
          ))}
          {contextExcludes && (
            <span className="text-destructive">· contexto do drawer não corresponde aos tokens.</span>
          )}
        </div>
      )}
      <ol className="space-y-1" data-testid="bg-csv-drawer-steps">
        {shown.map((s, i) => {
          const dur = typeof s.durationMs === "number" ? s.durationMs : null;
          const finishedAt = s.at;
          const startedAt = dur !== null ? s.at - dur : null;
          return (
            <li key={i} className="rounded border p-2">
              <div className="flex items-center gap-2 flex-wrap">
                <Badge variant="outline" className="text-[10px] px-1 py-0">
                  <Highlight text={String(s.code)} needles={highlightNeedles} />
                </Badge>
                <span className="text-muted-foreground tabular-nums">
                  {startedAt !== null ? new Date(startedAt).toLocaleTimeString("pt-BR") : "—"}
                  {` → ${new Date(finishedAt).toLocaleTimeString("pt-BR")}`}
                </span>
                {dur !== null && <span className="text-muted-foreground">· Δ {dur}ms</span>}
                {typeof s.attempts === "number" && s.attempts > 1 && (
                  <span className="text-amber-600 dark:text-amber-400">· {s.attempts} tentativa(s)</span>
                )}
              </div>
              {s.lastError && (
                <div className="mt-1 text-red-600 dark:text-red-400 break-all">
                  <Highlight text={s.lastError} needles={highlightNeedles} />
                </div>
              )}
            </li>
          );
        })}
      </ol>
      {filtered.length === 0 && (
        <div className="text-muted-foreground text-[11px] italic py-2" data-testid="bg-csv-drawer-steps-empty">
          Nenhum evento corresponde à busca.
        </div>
      )}
      {visible < filtered.length && (
        <div ref={sentinelRef} className="flex justify-center py-2" data-testid="bg-csv-drawer-steps-sentinel">
          <Button
            size="sm"
            variant="ghost"
            className="h-6 text-[10px]"
            onClick={() => setVisible((v) => Math.min(filtered.length, v + STEP_PAGE))}
          >
            Carregar mais ({filtered.length - visible} restantes)
          </Button>
        </div>
      )}
    </>
  );
}

function ConcurrencyControl({ stats }: { stats: BgCsvSlotStats }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState<number>(() => getMaxConcurrent());

  useEffect(() => {
    if (open) setValue(getMaxConcurrent());
  }, [open]);

  const apply = (n: number) => {
    const clamped = Math.max(BG_CSV_MIN_CONCURRENT, Math.min(BG_CSV_MAX_CONCURRENT, Math.round(n)));
    setMaxConcurrent(clamped);
    setValue(clamped);
    toast.success(`Limite ajustado para ${clamped} export(s) simultâneo(s).`);
  };

  return (
    <div className="relative">
      <Button
        size="sm"
        variant="outline"
        onClick={() => setOpen((v) => !v)}
        data-testid="bg-csv-concurrency-btn"
        title={`Slots · em execução ${stats.running} · na fila ${stats.waiting} · máx ${stats.max}`}
        className="h-7 px-2 text-[11px]"
      >
        <Settings2 className="h-3 w-3 mr-1" />
        {stats.running}/{stats.max}
        {stats.waiting > 0 && (
          <span className="ml-1 text-amber-500">+{stats.waiting}</span>
        )}
      </Button>
      {open && (
        <div
          className="absolute right-0 mt-1 z-20 w-64 rounded-md border bg-popover p-3 shadow-md"
          data-testid="bg-csv-concurrency-popover"
        >
          <div className="text-xs font-medium mb-1">Exports simultâneos</div>
          <div className="text-[11px] text-muted-foreground mb-2">
            Jobs além do limite entram na fila e iniciam automaticamente quando um slot liberar.
          </div>
          <div className="flex items-center gap-2">
            <input
              type="number"
              min={BG_CSV_MIN_CONCURRENT}
              max={BG_CSV_MAX_CONCURRENT}
              value={value}
              onChange={(e) => setValue(Number(e.target.value))}
              className="h-8 w-16 rounded border bg-background px-2 text-sm"
              data-testid="bg-csv-concurrency-input"
            />
            <Button
              size="sm"
              className="h-8"
              onClick={() => { apply(value); setOpen(false); }}
              data-testid="bg-csv-concurrency-apply"
            >
              Aplicar
            </Button>
          </div>
          <div className="mt-2 text-[11px] text-muted-foreground">
            Faixa permitida: {BG_CSV_MIN_CONCURRENT}–{BG_CSV_MAX_CONCURRENT}.
            {" "}Atual: em execução <strong>{stats.running}</strong>,
            {" "}na fila <strong>{stats.waiting}</strong>,
            {" "}máx <strong>{stats.max}</strong>.
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Controle de RETENÇÃO local do histórico de exports em background.
 * O usuário define por quantos dias manter jobs terminais e links
 * expirados; a poda é executada automaticamente ao montar o painel.
 */
function RetentionControl({
  days,
  onChange,
  lastPrune,
}: {
  days: number;
  onChange: (n: number) => void;
  lastPrune: { removedJobs: number; clearedLinks: number } | null;
}) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState<number>(days);

  useEffect(() => {
    if (open) setValue(days);
  }, [open, days]);

  return (
    <div className="relative">
      <Button
        size="sm"
        variant="outline"
        onClick={() => setOpen((v) => !v)}
        data-testid="bg-csv-retention-btn"
        title={`Retenção local: ${days} dia(s)`}
        className="h-7 px-2 text-[11px]"
      >
        <ArchiveX className="h-3 w-3 mr-1" />
        {days}d
      </Button>
      {open && (
        <div
          className="absolute right-0 mt-1 z-20 w-72 rounded-md border bg-popover p-3 shadow-md"
          data-testid="bg-csv-retention-popover"
        >
          <div className="text-xs font-medium mb-1">Retenção do histórico</div>
          <div className="text-[11px] text-muted-foreground mb-2">
            Jobs terminais (concluídos, falhados, cancelados) e links expirados
            mais antigos que o limite são removidos automaticamente do navegador.
          </div>
          <div className="flex items-center gap-2">
            <input
              type="number"
              min={1}
              max={365}
              value={value}
              onChange={(e) => setValue(Number(e.target.value))}
              className="h-8 w-20 rounded border bg-background px-2 text-sm"
              data-testid="bg-csv-retention-input"
            />
            <span className="text-[11px] text-muted-foreground">dia(s)</span>
            <div className="flex-1" />
            <Button
              size="sm"
              className="h-8"
              onClick={() => {
                const clamped = Math.max(1, Math.min(365, Math.round(value)));
                onChange(clamped);
                setOpen(false);
              }}
              data-testid="bg-csv-retention-apply"
            >
              Aplicar
            </Button>
          </div>
          {lastPrune && (
            <div className="mt-2 text-[11px] text-muted-foreground" data-testid="bg-csv-retention-last-prune">
              Última poda: <strong>{lastPrune.removedJobs}</strong> job(s) removido(s),
              {" "}<strong>{lastPrune.clearedLinks}</strong> link(s) expirado(s) limpo(s).
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Configuração PERSISTENTE de backoff POR ETAPA do feed de exports em background.
 * Salva `maxAttempts` e `jitterMs` para cada etapa em `localStorage`, sendo
 * lidos por `runStepWithBackoff` nas próximas retentativas.
 */
function BackoffConfigControl({
  policies,
  onRequestReset,
}: {
  policies: Record<BgCsvStepCode, BackoffPolicy>;
  onRequestReset?: (target: { kind: "all" } | { kind: "step"; step: BgCsvStepCode }) => void;
}) {
  const [open, setOpen] = useState(false);

  const STEP_LABELS: Record<BgCsvStepCode, string> = {
    scanning: "Varredura por cursor",
    assembling: "Montando CSV",
    finalizing: "Finalizando arquivo",
    signing: "Assinando link seguro",
    notifying: "Notificando por e-mail",
    custom: "Eventos customizados",
  };

  // Marca "customizado" quando qualquer valor divergir do default_by_step.
  const customCount = STEP_CODES.reduce((n, code) => {
    // Se o usuário nunca escreveu overrides, `getAllBackoffPolicies` retorna
    // defaults. Comparamos com o "shape" default para estimar customização.
    const p = policies[code];
    if (p.maxAttempts !== 2 && p.maxAttempts !== 3 && p.maxAttempts !== 4) return n + 1;
    return n;
  }, 0);

  return (
    <div className="relative">
      <Button
        size="sm"
        variant="outline"
        onClick={() => setOpen((v) => !v)}
        data-testid="bg-csv-backoff-btn"
        title="Configurar retentativas por etapa"
        className="h-7 px-2 text-[11px]"
      >
        <RotateCw className="h-3 w-3 mr-1" />
        Backoff{customCount > 0 ? ` · ${customCount}` : ""}
      </Button>
      {open && (
        <div
          className="absolute right-0 mt-1 z-20 w-[380px] rounded-md border bg-popover p-3 shadow-md"
          data-testid="bg-csv-backoff-popover"
        >
          <div className="flex items-center justify-between mb-2">
            <div>
              <div className="text-xs font-medium">Backoff por etapa</div>
              <div className="text-[11px] text-muted-foreground">
                Tentativas máximas e jitter por etapa. Persistente no navegador.
              </div>
            </div>
            <Button
              size="sm"
              variant="ghost"
              className="h-7 text-[11px]"
              onClick={() => {
                if (onRequestReset) {
                  onRequestReset({ kind: "all" });
                } else {
                  resetAllBackoffPolicies();
                  toast.success("Backoff restaurado aos padrões.");
                }
              }}
              data-testid="bg-csv-backoff-reset-all"
            >
              Restaurar tudo
            </Button>
          </div>
          <div className="space-y-1 max-h-[280px] overflow-auto">
            {STEP_CODES.map((code) => {
              const p = policies[code];
              return (
                <div
                  key={code}
                  className="rounded border p-2"
                  data-testid={`bg-csv-backoff-row-${code}`}
                >
                  <div className="flex items-center justify-between mb-1">
                    <div className="text-[11px] font-medium">{STEP_LABELS[code]}</div>
                    <button
                      type="button"
                      onClick={() => {
                        if (onRequestReset) {
                          onRequestReset({ kind: "step", step: code });
                        } else {
                          resetBackoffPolicy(code);
                          toast.info(`Backoff da etapa "${STEP_LABELS[code]}" restaurado.`);
                        }
                      }}
                      className="text-[10px] underline text-muted-foreground"
                      data-testid={`bg-csv-backoff-reset-${code}`}
                    >
                      restaurar
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="text-[10px] flex flex-col gap-0.5">
                      <span className="text-muted-foreground">
                        Máx. tentativas ({BACKOFF_MIN_ATTEMPTS}–{BACKOFF_MAX_ATTEMPTS})
                      </span>
                      <input
                        type="number"
                        min={BACKOFF_MIN_ATTEMPTS}
                        max={BACKOFF_MAX_ATTEMPTS}
                        value={p.maxAttempts}
                        onChange={(e) => {
                          setBackoffPolicy(code, { maxAttempts: Number(e.target.value) });
                        }}
                        className="h-7 rounded border bg-background px-2 text-xs"
                        data-testid={`bg-csv-backoff-attempts-${code}`}
                      />
                    </label>
                    <label className="text-[10px] flex flex-col gap-0.5">
                      <span className="text-muted-foreground">
                        Jitter ms ({BACKOFF_MIN_JITTER}–{BACKOFF_MAX_JITTER})
                      </span>
                      <input
                        type="number"
                        min={BACKOFF_MIN_JITTER}
                        max={BACKOFF_MAX_JITTER}
                        step={50}
                        value={p.jitterMs}
                        onChange={(e) => {
                          setBackoffPolicy(code, { jitterMs: Number(e.target.value) });
                        }}
                        className="h-7 rounded border bg-background px-2 text-xs"
                        data-testid={`bg-csv-backoff-jitter-${code}`}
                      />
                    </label>
                  </div>
                  <div className="mt-1 text-[10px] text-muted-foreground">
                    Delay base <strong>{p.baseDelayMs}ms</strong> · teto{" "}
                    <strong>{p.maxDelayMs}ms</strong> · fator <strong>{p.factor}×</strong>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
