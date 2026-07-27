/**
 * Exportação agendada em segundo plano.
 *
 * Persiste jobs em localStorage; um runner iniciado na página verifica a cada
 * 15s se algum job venceu e o executa via `asyncDownload`. Quando o arquivo
 * fica pronto, dispara uma notificação nativa do navegador (se permitido).
 *
 * Retries automáticos: falhas de rede/permissão/quota são reprogramadas com
 * backoff exponencial (30s, 2min, 8min, 30min, cap 2h) até `maxAttempts` (5).
 * `status = "retrying"` sinaliza que o job está aguardando a próxima tentativa.
 */
import { asyncDownload, type DownloadProgress } from "@/lib/async-download";
import type { CsvColumn } from "@/lib/csv";

const KEY = "neertracker.bg-export.jobs.v1";
const MAX = 20;
const DEFAULT_MAX_ATTEMPTS = 5;
const BACKOFF_MS = [30_000, 120_000, 480_000, 1_800_000, 7_200_000];

export type BgExportRow = Record<string, string | number | null>;
export type BgExportStatus = "pending" | "running" | "retrying" | "done" | "error" | "canceled";
export type BgExportErrorKind = "network" | "permission" | "quota" | "aborted" | "unknown";
export type BgStagePhase = "preparing" | "streaming" | "packaging" | "done" | "error" | "canceled";
/** Log por etapa do pipeline (buscar dados → gerar arquivo → upload). */
export type BgStageEntry = {
  at: number;
  phase: BgStagePhase;
  message?: string;
  level: "info" | "error";
  attempt?: number;
  processed?: number;
};


export type BgExportJob = {
  id: string;
  createdAt: number;
  runAt: number;
  filename: string;
  format: "csv" | "xlsx";
  header: string[];
  keys: string[];
  rows: BgExportRow[];
  status: BgExportStatus;
  error?: string;
  errorKind?: BgExportErrorKind;
  completedAt?: number;
  label?: string;
  attempts?: number;
  maxAttempts?: number;
  lastAttemptAt?: number;
  nextRetryAt?: number;
  history?: Array<{ at: number; status: BgExportStatus; message?: string; errorKind?: BgExportErrorKind }>;
  stageLog?: BgStageEntry[];
  processed?: number;
  total?: number;
  startedAt?: number;
  etaMs?: number;
  phase?: "preparing" | "streaming" | "packaging" | "done" | "error" | "canceled";
  meta?: { filters?: unknown; requestId?: string; source?: string };
  notifiedAt?: number;
};

type Listener = () => void;
const listeners = new Set<Listener>();
function emit() { for (const l of listeners) l(); }
export function subscribeBgExports(l: Listener): () => void {
  listeners.add(l);
  return () => { listeners.delete(l); };
}

export type BgJobTerminalEvent = { job: BgExportJob; kind: "done" | "error" | "canceled" };
type TerminalListener = (ev: BgJobTerminalEvent) => void;
const terminalListeners = new Set<TerminalListener>();
export function subscribeBgJobTerminal(l: TerminalListener): () => void {
  terminalListeners.add(l);
  return () => { terminalListeners.delete(l); };
}
function emitTerminal(ev: BgJobTerminalEvent) { for (const l of terminalListeners) try { l(ev); } catch { /* noop */ } }


function read(): BgExportJob[] {
  try { return JSON.parse(localStorage.getItem(KEY) ?? "[]") as BgExportJob[]; } catch { return []; }
}
function write(list: BgExportJob[]): void {
  try { localStorage.setItem(KEY, JSON.stringify(list.slice(-MAX))); emit(); } catch { /* noop */ }
}

function pushHistory(job: BgExportJob, status: BgExportStatus, message?: string, errorKind?: BgExportErrorKind): void {
  if (!job.history) job.history = [];
  job.history.push({ at: Date.now(), status, message, errorKind });
  if (job.history.length > 20) job.history = job.history.slice(-20);
}

/** Registra um evento de etapa (dedupe: só grava quando a fase ou a mensagem mudam). */
function pushStage(job: BgExportJob, entry: Omit<BgStageEntry, "at">): void {
  if (!job.stageLog) job.stageLog = [];
  const last = job.stageLog[job.stageLog.length - 1];
  if (last && last.phase === entry.phase && last.message === entry.message && last.level === entry.level) {
    last.processed = entry.processed ?? last.processed;
    return;
  }
  job.stageLog.push({ at: Date.now(), ...entry });
  if (job.stageLog.length > 60) job.stageLog = job.stageLog.slice(-60);
}



export function classifyError(err: unknown): BgExportErrorKind {
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err ?? "").toLowerCase();
  if (msg.includes("abort")) return "aborted";
  if (msg.includes("network") || msg.includes("failed to fetch") || msg.includes("offline") || msg.includes("timeout")) return "network";
  if (msg.includes("permission") || msg.includes("denied") || msg.includes("not allowed")) return "permission";
  if (msg.includes("quota") || msg.includes("storage") || msg.includes("disk")) return "quota";
  return "unknown";
}

function backoffFor(attempt: number): number {
  return BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)];
}

// Snapshot memoizado: `useSyncExternalStore` exige referência estável enquanto
// o storage não muda, caso contrário o React entra em loop de re-render.
let snapshotRaw: string | null = null;
let snapshotValue: BgExportJob[] = [];

export function listBgJobs(): BgExportJob[] {
  let raw = "[]";
  try { raw = localStorage.getItem(KEY) ?? "[]"; } catch { raw = "[]"; }
  if (raw === snapshotRaw) return snapshotValue;
  snapshotRaw = raw;
  snapshotValue = read().sort((a, b) => b.createdAt - a.createdAt);
  return snapshotValue;
}

// Controladores em memória para abortar jobs em execução.
const controllers = new Map<string, AbortController>();

export function cancelBgJob(id: string): boolean {
  const list = read();
  const j = list.find((x) => x.id === id);
  if (!j) return false;
  if (j.status !== "pending" && j.status !== "retrying" && j.status !== "running") return false;
  // Aborta imediatamente se estiver executando.
  const ctrl = controllers.get(id);
  if (ctrl) { try { ctrl.abort(); } catch { /* noop */ } controllers.delete(id); }
  j.status = "canceled";
  j.nextRetryAt = undefined;
  pushHistory(j, "canceled", "Cancelado pelo usuário");
  write(list);
  emitTerminal({ job: j, kind: "canceled" });
  return true;
}

export function retryBgJob(id: string): boolean {
  const list = read();
  const j = list.find((x) => x.id === id);
  if (!j) return false;
  if (j.status !== "error" && j.status !== "canceled") return false;
  j.status = "pending";
  j.runAt = Date.now();
  j.nextRetryAt = undefined;
  j.error = undefined;
  j.errorKind = undefined;
  // Reset attempts para uma nova série de retentativas mantendo mesmos rows/filtros.
  j.attempts = 0;
  j.processed = 0;
  j.startedAt = undefined;
  j.etaMs = undefined;
  pushHistory(j, "pending", "Reexecutar solicitado — mesmos filtros e dados");
  write(list);
  return true;
}

export function removeBgJob(id: string): void {
  write(read().filter((j) => j.id !== id));
}

export function scheduleBgExport<T>(input: {
  runAt: number;
  filename: string;
  format: "csv" | "xlsx";
  columns: CsvColumn<T>[];
  rows: T[];
  label?: string;
  maxAttempts?: number;
  meta?: { filters?: unknown; requestId?: string; source?: string };
}): BgExportJob {
  const keys = input.columns.map((c) => c.key);
  const header = input.columns.map((c) => c.header);
  const rows: BgExportRow[] = input.rows.map((r) => {
    const rec: BgExportRow = {};
    for (const c of input.columns) {
      const v = c.value(r);
      rec[c.key] = v === null || v === undefined
        ? null
        : typeof v === "number"
          ? v
          : String(v);
    }
    return rec;
  });
  const job: BgExportJob = {
    id: `bg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    createdAt: Date.now(),
    runAt: input.runAt,
    filename: input.filename,
    format: input.format,
    header, keys, rows,
    status: "pending",
    label: input.label,
    attempts: 0,
    maxAttempts: input.maxAttempts ?? DEFAULT_MAX_ATTEMPTS,
    meta: input.meta,
    history: [{ at: Date.now(), status: "pending", message: "Agendado" }],
  };
  const all = read();
  all.push(job);
  write(all);
  return job;
}

/** Regenera o arquivo de um job já concluído a partir das linhas armazenadas. */
export async function redownloadBgJob(id: string): Promise<boolean> {
  const j = read().find((x) => x.id === id);
  if (!j || j.status !== "done") return false;
  const { asyncDownload } = await import("@/lib/async-download");
  const columns: CsvColumn<BgExportRow>[] = j.keys.map((k, i) => ({
    key: k, header: j.header[i], value: (r) => (r[k] ?? "") as string | number,
  }));
  await asyncDownload<BgExportRow>({
    filename: j.filename, format: j.format, columns, rows: j.rows,
  });
  return true;
}

/** Remove jobs por idade e/ou status. Retorna quantos foram removidos. */
export function pruneBgJobs(input: { olderThanDays?: number; statuses?: BgExportStatus[] }): number {
  const list = read();
  const cutoff = input.olderThanDays != null ? Date.now() - input.olderThanDays * 86_400_000 : Infinity;
  const statuses = input.statuses && input.statuses.length ? new Set(input.statuses) : null;
  const kept = list.filter((j) => {
    const ageOld = input.olderThanDays != null ? j.createdAt < cutoff : false;
    const statusMatch = statuses ? statuses.has(j.status) : true;
    const shouldRemove = statuses
      ? (input.olderThanDays != null ? ageOld && statusMatch : statusMatch)
      : ageOld;
    // Nunca remover jobs em execução/pendentes de forma silenciosa
    if (shouldRemove && (j.status === "running" || j.status === "pending" || j.status === "retrying")) return true;
    return !shouldRemove;
  });
  const removed = list.length - kept.length;
  if (removed > 0) write(kept);
  return removed;
}

/** Cancela em lote uma lista de jobs (por ids). */
export function cancelBgJobs(ids: string[]): number {
  let n = 0;
  for (const id of ids) if (cancelBgJob(id)) n++;
  return n;
}

/** Reexecuta em lote. */
export function retryBgJobs(ids: string[]): number {
  let n = 0;
  for (const id of ids) if (retryBgJob(id)) n++;
  return n;
}


function notify(title: string, body: string) {
  try {
    if (typeof Notification === "undefined") return;
    if (Notification.permission === "granted") {
      new Notification(title, { body });
    }
  } catch { /* noop */ }
}

export async function requestNotificationPermission(): Promise<NotificationPermission> {
  if (typeof Notification === "undefined") return "denied";
  if (Notification.permission !== "default") return Notification.permission;
  try { return await Notification.requestPermission(); } catch { return "denied"; }
}

async function runJob(job: BgExportJob): Promise<void> {
  const list = read();
  const rec = list.find((x) => x.id === job.id);
  if (!rec || (rec.status !== "pending" && rec.status !== "retrying")) return;
  rec.status = "running";
  rec.attempts = (rec.attempts ?? 0) + 1;
  rec.lastAttemptAt = Date.now();
  rec.startedAt = Date.now();
  rec.processed = 0;
  rec.total = job.rows.length;
  rec.etaMs = undefined;
  pushHistory(rec, "running", `Tentativa #${rec.attempts}`);
  pushStage(rec, { phase: "preparing", level: "info", message: `Início da tentativa #${rec.attempts}`, attempt: rec.attempts, processed: 0 });
  write(list);
  const controller = new AbortController();
  controllers.set(job.id, controller);
  const columns: CsvColumn<BgExportRow>[] = job.keys.map((k, i) => ({
    key: k,
    header: job.header[i],
    value: (r) => (r[k] ?? "") as string | number,
  }));
  try {
    await asyncDownload<BgExportRow>({
      filename: job.filename,
      format: job.format,
      columns,
      rows: job.rows,
      signal: controller.signal,
      onProgress: (p: DownloadProgress) => {
        const l = read();
        const r = l.find((x) => x.id === job.id);
        if (!r) return;
        // Se foi cancelado durante a execução, não sobrescreva o estado.
        if (r.status === "canceled") return;
        r.processed = p.processed;
        r.phase = p.phase;
        pushStage(r, {
          phase: p.phase,
          level: p.phase === "error" ? "error" : "info",
          message: p.message,
          attempt: r.attempts,
          processed: p.processed,
        });
        if (r.startedAt && p.processed > 0 && r.total) {
          const elapsed = Date.now() - r.startedAt;
          const rate = p.processed / elapsed;
          const remaining = Math.max(0, r.total - p.processed);
          r.etaMs = rate > 0 ? Math.round(remaining / rate) : undefined;
        }
        write(l);
      },
    });
    const l2 = read();
    const r2 = l2.find((x) => x.id === job.id);
    if (r2 && r2.status !== "canceled") {
      r2.status = "done"; r2.completedAt = Date.now(); pushHistory(r2, "done");
      pushStage(r2, { phase: "done", level: "info", message: "Arquivo entregue ao navegador", attempt: r2.attempts, processed: r2.processed });
      write(l2);
      notify("Exportação pronta", job.label ?? job.filename);
      emitTerminal({ job: r2, kind: "done" });
    }
  } catch (e) {
    const kind = classifyError(e);
    const msg = (e as Error).message;
    const l2 = read();
    const r2 = l2.find((x) => x.id === job.id);
    if (!r2) return;
    // Se o usuário cancelou, respeitar estado 'canceled'.
    if (r2.status === "canceled" || kind === "aborted") {
      r2.status = "canceled";
      pushHistory(r2, "canceled", "Execução abortada");
      pushStage(r2, { phase: "canceled", level: "info", message: "Execução abortada", attempt: r2.attempts, processed: r2.processed });
      write(l2);
      emitTerminal({ job: r2, kind: "canceled" });
      return;
    }
    const attempts = r2.attempts ?? 1;
    const maxAttempts = r2.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
    const retriable = kind === "network" || kind === "quota" || kind === "unknown";
    const failPhase: BgStagePhase = r2.phase && r2.phase !== "done" ? r2.phase : "streaming";
    if (retriable && attempts < maxAttempts) {
      const delay = backoffFor(attempts - 1);
      r2.status = "retrying";
      r2.nextRetryAt = Date.now() + delay;
      r2.error = msg;
      r2.errorKind = kind;
      pushHistory(r2, "retrying", `Falha ${kind}: ${msg} — retry em ${Math.round(delay / 1000)}s`, kind);
      pushStage(r2, { phase: failPhase, level: "error", message: `Falha ${kind}: ${msg} — retry em ${Math.round(delay / 1000)}s`, attempt: attempts, processed: r2.processed });
      write(l2);
      notify("Exportação com falha — nova tentativa agendada", `${job.label ?? job.filename} (${kind})`);
    } else {
      r2.status = "error";
      r2.error = msg;
      r2.errorKind = kind;
      pushHistory(r2, "error", msg, kind);
      pushStage(r2, { phase: failPhase, level: "error", message: `Falha definitiva (${kind}): ${msg}`, attempt: attempts, processed: r2.processed });
      write(l2);
      notify("Falha na exportação", `${kind}: ${msg}`);
      emitTerminal({ job: r2, kind: "error" });
    }
  } finally {
    controllers.delete(job.id);
  }
}

let started = false;
export function startBgExportRunner(): void {
  if (started || typeof window === "undefined") return;
  started = true;
  const tick = () => {
    const now = Date.now();
    for (const j of read()) {
      if (j.status === "pending" && j.runAt <= now) {
        void runJob(j);
      } else if (j.status === "retrying" && (j.nextRetryAt ?? 0) <= now) {
        void runJob(j);
      }
    }
  };
  tick();
  window.setInterval(tick, 15_000);
}

/** Constrói linhas planas do histórico dos jobs (para CSV/JSON). */
export function buildBgJobsHistoryRows(): Array<Record<string, string | number>> {
  const rows: Array<Record<string, string | number>> = [];
  for (const j of listBgJobs()) {
    const hist = j.history ?? [];
    if (hist.length === 0) {
      rows.push({
        job_id: j.id, filename: j.filename, format: j.format,
        status: j.status, attempts: j.attempts ?? 0, max_attempts: j.maxAttempts ?? 0,
        error_kind: j.errorKind ?? "", error: j.error ?? "",
        created_at: new Date(j.createdAt).toISOString(),
        run_at: new Date(j.runAt).toISOString(),
        completed_at: j.completedAt ? new Date(j.completedAt).toISOString() : "",
        event_at: "", event_status: "", event_message: "",
      });
      continue;
    }
    for (const h of hist) {
      rows.push({
        job_id: j.id, filename: j.filename, format: j.format,
        status: j.status, attempts: j.attempts ?? 0, max_attempts: j.maxAttempts ?? 0,
        error_kind: j.errorKind ?? "", error: j.error ?? "",
        created_at: new Date(j.createdAt).toISOString(),
        run_at: new Date(j.runAt).toISOString(),
        completed_at: j.completedAt ? new Date(j.completedAt).toISOString() : "",
        event_at: new Date(h.at).toISOString(),
        event_status: h.status,
        event_message: h.message ?? "",
      });
    }
  }
  return rows;
}

export function downloadBgJobsHistoryJson(): void {
  const data = { exportedAt: new Date().toISOString(), jobs: listBgJobs() };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `bg-exports-history-${new Date().toISOString().slice(0, 19).replace(/[:.]/g, "-")}.json`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadBgJobsHistoryCsv(): void {
  const rows = buildBgJobsHistoryRows();
  const headers = [
    "job_id", "filename", "format", "status", "attempts", "max_attempts",
    "error_kind", "error", "created_at", "run_at", "completed_at",
    "event_at", "event_status", "event_message",
  ];
  const esc = (v: unknown) => {
    const s = String(v ?? "");
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const body = rows.map((r) => headers.map((h) => esc(r[h])).join(",")).join("\n");
  const csv = "\ufeff" + headers.join(",") + "\n" + body;
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `bg-exports-history-${new Date().toISOString().slice(0, 19).replace(/[:.]/g, "-")}.csv`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export type BgJobsStats = {
  total: number;
  done: number;
  error: number;
  canceled: number;
  running: number;
  pending: number;
  retrying: number;
  avgDurationMs: number;
  totalRows: number;
};

export function computeBgJobsStats(jobs: BgExportJob[]): BgJobsStats {
  const s: BgJobsStats = {
    total: jobs.length, done: 0, error: 0, canceled: 0, running: 0, pending: 0, retrying: 0,
    avgDurationMs: 0, totalRows: 0,
  };
  let durSum = 0, durN = 0;
  for (const j of jobs) {
    s[j.status]++;
    s.totalRows += j.total ?? j.rows.length;
    if (j.startedAt && j.completedAt) { durSum += j.completedAt - j.startedAt; durN++; }
  }
  s.avgDurationMs = durN > 0 ? Math.round(durSum / durN) : 0;
  return s;
}

/** Baixa novamente todos os jobs concluídos informados, em sequência. */
export async function redownloadBgJobs(ids: string[]): Promise<number> {
  let n = 0;
  for (const id of ids) {
    try { if (await redownloadBgJob(id)) n++; } catch { /* continua */ }
  }
  return n;
}

/** Reexecuta somente jobs com status "error" (ignora concluídos/cancelados). */
export function retryFailedBgJobs(ids: string[]): number {
  const failed = new Set(read().filter((j) => j.status === "error").map((j) => j.id));
  let n = 0;
  for (const id of ids) if (failed.has(id) && retryBgJob(id)) n++;
  return n;
}

export type BgStatsPeriod = "1d" | "7d" | "30d" | "all";

/** Formatos suportados no export do resumo (mesma verificação por SHA-256). */
export type BgExportFileFormat = "csv" | "xlsx";

export function scopeJobsByPeriod(jobs: BgExportJob[], period: BgStatsPeriod): BgExportJob[] {
  if (period === "all") return jobs;
  const days = period === "1d" ? 1 : period === "7d" ? 7 : 30;
  const cutoff = Date.now() - days * 86_400_000;
  return jobs.filter((j) => j.createdAt >= cutoff);
}

/** Opções do resumo estatístico exportável. */
export type BgStatsSummaryOptions = {
  /** Período/aba atualmente selecionado no painel. */
  selectedPeriod?: BgStatsPeriod;
  /** Descrição do escopo (filtros aplicados) que originou os jobs. */
  scopeLabel?: string;
  /** Inclui seção opcional com os job_ids correspondentes aos filtros. */
  includeJobIds?: boolean;
  /** Status selecionado no painel (usado para rotular a seção de job_ids). */
  selectedStatus?: BgExportStatus | "all";
  /** Progresso da geração (jobs processados / total). */
  onProgress?: (p: { processed: number; total: number; phase: "resumo" | "job_ids" | "arquivo" }) => void;
  /** Permite cancelar um export em andamento (botão "Cancelar" no painel). */
  signal?: AbortSignal;
  /** Atraso artificial entre blocos (harness de E2E); 0 em produção. */
  chunkDelayMs?: number;
  /** Identificador de correlação exibido na UI e gravado na auditoria. */
  correlationId?: string;
  /** Recebe cada evento da linha do tempo do export. */
  onEvent?: (e: BgCsvTimelineEvent) => void;
  /** Retoma a partir do último chunk salvo (após cancelamento/falha). */
  resume?: boolean;
  /**
   * Injeta uma falha temporária na etapa indicada (harness de dev/E2E).
   * Nunca é usado em produção — o painel só passa o valor em `import.meta.env.DEV`.
   */
  failStage?: BgCsvStage;
  /** Valida o SHA-256 relendo o arquivo baixado (default: true). */
  verifyDownload?: boolean;
  /** Formato final do arquivo entregue (mesma linha do tempo e SHA-256). */
  fileFormat?: BgExportFileFormat;
};


const BG_PERIOD_LABELS: Record<BgStatsPeriod, string> = {
  "1d": "24h", "7d": "7 dias", "30d": "30 dias", all: "Tudo",
};

/** Linhas do resumo estatístico por período (uma linha por período). */
export function buildBgStatsSummaryRows(
  jobs: BgExportJob[],
  opts: BgStatsSummaryOptions = {},
): Array<Record<string, string | number>> {
  const periods: BgStatsPeriod[] = ["1d", "7d", "30d", "all"];
  const generatedAt = new Date().toISOString();
  return periods.map((p) => {
    const s = computeBgJobsStats(scopeJobsByPeriod(jobs, p));
    return {
      periodo: BG_PERIOD_LABELS[p],
      periodo_id: p,
      selecionado: opts.selectedPeriod === p ? "sim" : "nao",
      escopo: opts.scopeLabel ?? "todos os jobs",
      total: s.total,
      concluidos: s.done,
      falhados: s.error,
      cancelados: s.canceled,
      em_execucao: s.running,
      agendados: s.pending,
      aguardando_retry: s.retrying,
      taxa_sucesso_pct: s.total > 0 ? Math.round((s.done / s.total) * 100) : 0,
      duracao_media_s: Math.round(s.avgDurationMs / 1000),
      linhas_totais: s.totalRows,
      gerado_em: generatedAt,
    };
  });
}

/** Linhas da seção opcional de auditoria com os job_ids do escopo atual. */
export function buildBgJobIdRows(
  jobs: BgExportJob[],
  opts: BgStatsSummaryOptions = {},
): Array<Record<string, string | number>> {
  const scoped = scopeJobsByPeriod(jobs, opts.selectedPeriod ?? "all");
  return scoped
    .slice()
    .sort((a, b) => b.createdAt - a.createdAt)
    .map((j) => ({
      job_id: j.id,
      status: j.status,
      periodo_id: opts.selectedPeriod ?? "all",
      filtro_status: opts.selectedStatus ?? "all",
      arquivo: j.filename,
      rotulo: j.label ?? "",
      criado_em: new Date(j.createdAt).toISOString(),
      linhas: j.total ?? j.rows.length,
      tentativas: j.attempts ?? 0,
      erro: j.error ?? "",
    }));
}

function downloadBlobFile(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function downloadTextFile(filename: string, content: string, mime: string): void {
  downloadBlobFile(filename, new Blob([content], { type: mime }));
}

const csvEsc = (v: unknown) => {
  const s = String(v ?? "");
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

function csvBlock(rows: Array<Record<string, string | number>>): string {
  const headers = Object.keys(rows[0] ?? {});
  if (headers.length === 0) return "";
  return headers.join(",") + "\n" + rows.map((r) => headers.map((h) => csvEsc(r[h])).join(",")).join("\n");
}

/* ---------- Geração em streaming (baixa memória) ---------- */

export type BgCsvStage = "resumo" | "job_ids" | "arquivo";

/**
 * Percorre a cadeia de `cause` e devolve a mensagem da causa mais profunda,
 * junto com a trilha completa (`Falha X ← Falha Y`) para diagnóstico.
 */
export function describeRootCause(cause: unknown): { detail: string; rootCause: string; chain: string[] } {
  const chain: string[] = [];
  let current: unknown = cause;
  const seen = new Set<unknown>();
  while (current != null && !seen.has(current)) {
    seen.add(current);
    const msg = current instanceof Error ? current.message : String(current);
    if (msg && chain.at(-1) !== msg) chain.push(msg);
    current = current instanceof Error ? (current as Error & { cause?: unknown }).cause : undefined;
  }
  if (chain.length === 0) chain.push("erro desconhecido");
  return { detail: chain[0], rootCause: chain[chain.length - 1], chain };
}

/** Erro de exportação com a etapa exata em que ocorreu, para mensagem detalhada na UI. */
export class BgCsvExportError extends Error {
  readonly stage: BgCsvStage;
  /** Mensagem imediata da falha. */
  readonly detail: string;
  /** Mensagem da causa mais profunda (causa raiz). */
  readonly rootCause: string;
  /** Cadeia completa de causas, da mais externa para a mais profunda. */
  readonly chain: string[];
  /** Quantas tentativas já haviam sido feitas quando a falha ocorreu. */
  attempts: number;
  constructor(stage: BgCsvStage, cause: unknown, attempts = 1) {
    const { detail, rootCause, chain } = describeRootCause(cause);
    const suffix = rootCause && rootCause !== detail ? ` (causa raiz: ${rootCause})` : "";
    super(`Falha na etapa "${BG_CSV_STAGE_LABELS[stage]}": ${detail}${suffix}`);
    this.name = "BgCsvExportError";
    this.stage = stage;
    this.detail = detail;
    this.rootCause = rootCause;
    this.chain = chain;
    this.attempts = attempts;
    this.cause = cause;
  }
  /** Mensagem pronta para a UI, com causa raiz e número de tentativas. */
  describe(attempts = this.attempts): string {
    const root = this.rootCause && this.rootCause !== this.detail ? ` · causa raiz: ${this.rootCause}` : "";
    return `${this.detail}${root} · ${attempts} tentativa(s)`;
  }
}

/** Cancelamento explícito do usuário — não deve ser retentado. */
export class BgCsvCanceledError extends Error {
  readonly stage: BgCsvStage;
  constructor(stage: BgCsvStage) {
    super(`Exportação cancelada em "${BG_CSV_STAGE_LABELS[stage]}"`);
    this.name = "BgCsvCanceledError";
    this.stage = stage;
  }
}

export const isBgCsvCanceled = (e: unknown): e is BgCsvCanceledError => e instanceof BgCsvCanceledError;

export const BG_CSV_STAGE_LABELS: Record<BgCsvStage, string> = {
  resumo: "Calculando totais por status",
  job_ids: "Listando job_ids para auditoria",
  arquivo: "Gerando arquivo",
};

export type BgCsvChunk = { text: string; processed: number; total: number; phase: BgCsvStage };


/** Linhas por bloco emitido — mantém o pico de memória baixo em exports grandes. */
const BG_CSV_CHUNK_ROWS = 200;

function stage<T>(s: BgCsvStage, fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    throw e instanceof BgCsvExportError ? e : new BgCsvExportError(s, e);
  }
}

/**
 * Emite o CSV do resumo em pedaços, sem materializar o arquivo inteiro em
 * memória. A concatenação dos pedaços é idêntica a `buildBgStatsCsv`.
 */
export function* streamBgStatsCsv(
  jobs: BgExportJob[],
  opts: BgStatsSummaryOptions = {},
): Generator<BgCsvChunk> {
  const summary = stage("resumo", () => buildBgStatsSummaryRows(jobs, opts));
  const idRows = opts.includeJobIds
    ? stage("job_ids", () => buildBgJobIdRows(jobs, opts))
    : [];
  const total = summary.length + idRows.length;
  let processed = 0;

  const sumHeaders = Object.keys(summary[0] ?? {});
  yield { text: "\ufeff" + sumHeaders.join(","), processed, total, phase: "resumo" };

  for (let i = 0; i < summary.length; i += BG_CSV_CHUNK_ROWS) {
    const batch = summary.slice(i, i + BG_CSV_CHUNK_ROWS);
    processed += batch.length;
    yield {
      text: "\n" + batch.map((r) => sumHeaders.map((h) => csvEsc(r[h])).join(",")).join("\n"),
      processed, total, phase: "resumo",
    };
  }

  if (opts.includeJobIds) {
    yield {
      text: `\n\n# job_ids (${idRows.length}) — periodo=${opts.selectedPeriod ?? "all"} status=${opts.selectedStatus ?? "all"}\n`,
      processed, total, phase: "job_ids",
    };
    if (idRows.length === 0) {
      yield { text: "job_id\n", processed, total, phase: "job_ids" };
    } else {
      const idHeaders = Object.keys(idRows[0]);
      yield { text: idHeaders.join(","), processed, total, phase: "job_ids" };
      for (let i = 0; i < idRows.length; i += BG_CSV_CHUNK_ROWS) {
        const batch = idRows.slice(i, i + BG_CSV_CHUNK_ROWS);
        processed += batch.length;
        yield {
          text: "\n" + batch.map((r) => idHeaders.map((h) => csvEsc(r[h])).join(",")).join("\n"),
          processed, total, phase: "job_ids",
        };
      }
    }
  }

  processed = total;
  yield { text: "", processed, total, phase: "arquivo" };
}

/** Gera o conteúdo CSV do resumo (testável, sem DOM). */
export function buildBgStatsCsv(jobs: BgExportJob[], opts: BgStatsSummaryOptions = {}): string {
  const parts: string[] = [];
  for (const c of streamBgStatsCsv(jobs, opts)) {
    parts.push(c.text);
    opts.onProgress?.({ processed: c.processed, total: c.total, phase: c.phase });
  }
  return parts.join("");
}

export type BgStatsCsvResult = {
  filename: string;
  jobs: number;
  jobIds: number;
  bytes: number;
  chunks: number;
  /** Tempo total de execução do export, em milissegundos. */
  durationMs: number;
  /** SHA-256 (hex) do conteúdo do arquivo, para validar integridade no download. */
  sha256: string;
  /** Resultado da verificação automática do arquivo baixado. */
  verification: BgCsvVerification;
  /** Correlation id usado no export. */
  correlationId: string;
  /** Linha do tempo completa do export. */
  timeline: BgCsvTimelineEvent[];
  /** Indica que o export retomou de um ponto salvo. */
  resumed: boolean;
  /** Formato do arquivo entregue. */
  fileFormat: BgExportFileFormat;
};

/* ---------- Linha do tempo do export ---------- */

export type BgCsvTimelineKind =
  | "iniciado" | "retomado" | "processando" | "chunk"
  | "finalizado" | "cancelado" | "falha";

export type BgCsvTimelineEvent = {
  at: number;
  kind: BgCsvTimelineKind;
  /** Rótulo curto exibido na UI. */
  label: string;
  /** Motivo/detalhe exato da mudança de estado. */
  detail?: string;
  phase?: BgCsvStage;
  processed?: number;
  total?: number;
};

export const BG_CSV_TIMELINE_LABELS: Record<BgCsvTimelineKind, string> = {
  iniciado: "Iniciado",
  retomado: "Retomado",
  processando: "Processando",
  chunk: "Gerando chunk",
  finalizado: "Finalizado",
  cancelado: "Cancelado",
  falha: "Falha",
};

/* ---------- Integridade (SHA-256) ---------- */

const K256 = /* @__PURE__ */ (() => {
  const k: number[] = [];
  let n = 2;
  const isPrime = (x: number) => { for (let i = 2; i * i <= x; i++) if (x % i === 0) return false; return true; };
  while (k.length < 64) {
    if (isPrime(n)) k.push(Math.floor((Math.cbrt(n) % 1) * 2 ** 32) | 0);
    n++;
  }
  return k;
})();

/** SHA-256 puro (fallback quando `crypto.subtle` não está disponível). */
function sha256Fallback(bytes: Uint8Array): string {
  const H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  const len = bytes.length;
  const withPad = new Uint8Array((((len + 8) >> 6) + 1) * 64);
  withPad.set(bytes);
  withPad[len] = 0x80;
  const view = new DataView(withPad.buffer);
  view.setUint32(withPad.length - 4, (len << 3) >>> 0, false);
  view.setUint32(withPad.length - 8, Math.floor(len / 2 ** 29), false);
  const w = new Uint32Array(64);
  const rr = (x: number, s: number) => (x >>> s) | (x << (32 - s));
  for (let i = 0; i < withPad.length; i += 64) {
    for (let j = 0; j < 16; j++) w[j] = view.getUint32(i + j * 4, false);
    for (let j = 16; j < 64; j++) {
      const s0 = rr(w[j - 15], 7) ^ rr(w[j - 15], 18) ^ (w[j - 15] >>> 3);
      const s1 = rr(w[j - 2], 17) ^ rr(w[j - 2], 19) ^ (w[j - 2] >>> 10);
      w[j] = (w[j - 16] + s0 + w[j - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let j = 0; j < 64; j++) {
      const S1 = rr(e, 6) ^ rr(e, 11) ^ rr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + K256[j] + w[j]) >>> 0;
      const S0 = rr(a, 2) ^ rr(a, 13) ^ rr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0;
      d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    const vals = [a, b, c, d, e, f, g, h];
    for (let j = 0; j < 8; j++) H[j] = (H[j] + vals[j]) >>> 0;
  }
  return H.map((x) => x.toString(16).padStart(8, "0")).join("");
}

/** SHA-256 hex de bytes arbitrários (usa WebCrypto quando disponível). */
export async function sha256Bytes(bytes: Uint8Array): Promise<string> {
  const subtle = (globalThis.crypto as Crypto | undefined)?.subtle;
  if (subtle) {
    try {
      const buf = await subtle.digest("SHA-256", bytes as unknown as ArrayBuffer);
      return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
    } catch { /* cai no fallback */ }
  }
  return sha256Fallback(bytes);
}

/** SHA-256 hex de um texto UTF-8 (usa WebCrypto quando disponível). */
export async function sha256Hex(text: string): Promise<string> {
  return sha256Bytes(new TextEncoder().encode(text));
}

/** Encurta o hash para exibição na UI (primeiros/últimos 8 caracteres). */
export const shortHash = (hex: string) => (hex.length > 20 ? `${hex.slice(0, 8)}…${hex.slice(-8)}` : hex);

/* ---------- Checkpoint para retomada do export ---------- */

const BG_CSV_PARTIAL_KEY = "neertracker.bg-export.csv-partial.v1";

export type BgCsvPartialState = {
  correlationId: string;
  /** Assinatura dos filtros — só retoma se os filtros forem os mesmos. */
  signature: string;
  /** Índice do último chunk já materializado. */
  chunkIndex: number;
  processed: number;
  total: number;
  phase: BgCsvStage;
  text: string;
  reason: "cancelado" | "falha";
  updatedAt: number;
};


/* ---------- Verificação automática do arquivo baixado ---------- */

export type BgCsvVerification = {
  /** `ok` = hash confere · `mismatch` = arquivo divergente · `skipped`/`unavailable`. */
  status: "ok" | "mismatch" | "skipped" | "unavailable";
  /** SHA-256 esperado (calculado do conteúdo gerado). */
  expectedSha256: string;
  /** SHA-256 recalculado a partir dos bytes efetivamente entregues. */
  actualSha256?: string;
  /** Bytes relidos do arquivo baixado. */
  bytes?: number;
  /** Motivo quando não foi possível verificar. */
  reason?: string;
};

/**
 * Relê o Blob entregue ao navegador e recalcula o SHA-256, confirmando que o
 * arquivo baixado corresponde exatamente ao resumo exibido na UI.
 */
export async function verifyDownloadedCsv(
  blob: Blob,
  expectedSha256: string,
  enabled = true,
): Promise<BgCsvVerification> {
  if (!enabled) return { status: "skipped", expectedSha256 };
  if (typeof blob?.arrayBuffer !== "function") {
    return { status: "unavailable", expectedSha256, reason: "Blob.arrayBuffer() indisponível neste navegador" };
  }
  try {
    // `ignoreBOM` preserva o BOM inicial do CSV — `Blob.text()` o removeria e
    // produziria um hash diferente do conteúdo realmente gravado no arquivo.
    const buf = await blob.arrayBuffer();
    const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(buf);
    const actualSha256 = await sha256Hex(text);
    return {
      status: actualSha256 === expectedSha256 ? "ok" : "mismatch",
      expectedSha256,
      actualSha256,
      bytes: blob.size,
    };
  } catch (e) {
    return {
      status: "unavailable",
      expectedSha256,
      reason: e instanceof Error ? e.message : String(e),
    };
  }
}

/**
 * Verificação binária (usada no XLSX): relê os bytes entregues e recalcula o
 * SHA-256 sem passar por decodificação de texto.
 */
export async function verifyDownloadedBytes(
  blob: Blob,
  expectedSha256: string,
  enabled = true,
): Promise<BgCsvVerification> {
  if (!enabled) return { status: "skipped", expectedSha256 };
  if (typeof blob?.arrayBuffer !== "function") {
    return { status: "unavailable", expectedSha256, reason: "Blob.arrayBuffer() indisponível neste navegador" };
  }
  try {
    const buf = await blob.arrayBuffer();
    const actualSha256 = await sha256Bytes(new Uint8Array(buf));
    return {
      status: actualSha256 === expectedSha256 ? "ok" : "mismatch",
      expectedSha256,
      actualSha256,
      bytes: blob.size,
    };
  } catch (e) {
    return { status: "unavailable", expectedSha256, reason: e instanceof Error ? e.message : String(e) };
  }
}

/** Monta a planilha XLSX (Resumo + job_ids) a partir das mesmas linhas do CSV. */
export async function buildBgStatsXlsxBytes(
  jobs: BgExportJob[],
  opts: BgStatsSummaryOptions = {},
): Promise<Uint8Array> {
  const XLSX = await import("xlsx");
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(buildBgStatsSummaryRows(jobs, opts)), "Resumo");
  if (opts.includeJobIds) {
    const rows = buildBgJobIdRows(jobs, opts);
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(rows.length > 0 ? rows : [{ job_id: "" }]),
      "job_ids",
    );
  }
  return new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer);
}

export function bgCsvSignature(opts: BgStatsSummaryOptions): string {
  return [opts.selectedPeriod ?? "all", opts.selectedStatus ?? "all", opts.includeJobIds ? "ids" : "noids", opts.scopeLabel ?? "", opts.fileFormat ?? "csv"].join("|");
}

export function getBgCsvPartial(): BgCsvPartialState | null {
  if (typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem(BG_CSV_PARTIAL_KEY);
    if (!raw) return null;
    const st = JSON.parse(raw) as BgCsvPartialState;
    return st && typeof st.chunkIndex === "number" && st.chunkIndex > 0 ? st : null;
  } catch { return null; }
}

export function saveBgCsvPartial(st: BgCsvPartialState): void {
  if (typeof localStorage === "undefined") return;
  try { localStorage.setItem(BG_CSV_PARTIAL_KEY, JSON.stringify(st)); } catch { /* best-effort */ }
}

export function clearBgCsvPartial(): void {
  if (typeof localStorage === "undefined") return;
  try { localStorage.removeItem(BG_CSV_PARTIAL_KEY); } catch { /* noop */ }
}

/**
 * Exporta em CSV as estatísticas do resumo por período, considerando os jobs
 * já filtrados no painel e destacando o período/aba selecionado.
 * A geração é feita em streaming, cedendo o event loop entre blocos para que
 * a barra de progresso (processados/total) continue pintando e para que um
 * cancelamento (`opts.signal`) seja observado entre os pedaços.
 * Em cancelamento ou falha, o progresso é salvo (checkpoint) para permitir
 * retomar o export a partir do último chunk processado.
 */
export async function downloadBgStatsCsv(
  jobs: BgExportJob[],
  opts: BgStatsSummaryOptions = {},
): Promise<BgStatsCsvResult> {
  const startedAt = Date.now();
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:.]/g, "-");
  const suffix = opts.selectedPeriod ? `-${opts.selectedPeriod}` : "";
  const ext = opts.fileFormat === "xlsx" ? "xlsx" : "csv";
  const filename = `bg-exports-resumo${suffix}-${stamp}.${ext}`;
  const signature = bgCsvSignature(opts);

  const timeline: BgCsvTimelineEvent[] = [];
  const emitEvent = (
    kind: BgCsvTimelineKind,
    detail?: string,
    extra: Partial<BgCsvTimelineEvent> = {},
  ) => {
    const ev: BgCsvTimelineEvent = { at: Date.now(), kind, label: BG_CSV_TIMELINE_LABELS[kind], detail, ...extra };
    timeline.push(ev);
    opts.onEvent?.(ev);
    return ev;
  };

  const saved = opts.resume ? getBgCsvPartial() : null;
  const resumable = saved && saved.signature === signature ? saved : null;
  const correlationId = opts.correlationId ?? resumable?.correlationId ?? `csv_${Date.now().toString(36)}`;
  const skipUntil = resumable?.chunkIndex ?? 0;

  const parts: string[] = resumable ? [resumable.text] : [];
  let chunks = 0;
  let jobIds = 0;
  let lastPhase: BgCsvStage = "resumo";
  let lastProcessed = resumable?.processed ?? 0;
  let lastTotal = resumable?.total ?? 1;

  const checkpoint = (reason: "cancelado" | "falha") => {
    saveBgCsvPartial({
      // `chunks` já foi incrementado para o bloco que NÃO chegou a ser
      // materializado; o checkpoint aponta para o último bloco válido.
      correlationId, signature, chunkIndex: Math.max(0, chunks - 1), processed: lastProcessed,
      total: lastTotal, phase: lastPhase, text: parts.join(""), reason, updatedAt: Date.now(),
    });
  };

  if (resumable) {
    emitEvent(
      "retomado",
      `Retomando do chunk ${resumable.chunkIndex} (${resumable.processed}/${resumable.total}) — interrupção anterior: ${resumable.reason}`,
      { phase: resumable.phase, processed: resumable.processed, total: resumable.total },
    );
  } else {
    emitEvent("iniciado", `${jobs.length} job(s) no escopo · correlação ${correlationId}`);
  }

  try {
    for (const c of streamBgStatsCsv(jobs, opts)) {
      chunks++;
      lastPhase = c.phase;
      lastProcessed = c.processed;
      lastTotal = Math.max(c.total, 1);
      if (opts.signal?.aborted) {
        checkpoint("cancelado");
        emitEvent("cancelado", `Cancelado pelo usuário em "${BG_CSV_STAGE_LABELS[c.phase]}" — progresso salvo no chunk ${chunks - 1}`, {
          phase: c.phase, processed: c.processed, total: lastTotal,
        });
        throw new BgCsvCanceledError(c.phase);
      }
      if (chunks <= skipUntil) continue; // já materializado antes da interrupção
      if (opts.failStage && opts.failStage === c.phase && chunks > 1) {
        throw new BgCsvExportError(
          c.phase,
          new Error(`falha temporária injetada em "${BG_CSV_STAGE_LABELS[c.phase]}" (chunk ${chunks})`),
        );
      }
      if (c.text) parts.push(c.text);
      if (c.phase === "job_ids") jobIds = Math.max(jobIds, c.processed - 4);
      emitEvent(chunks === 1 ? "processando" : "chunk", `Chunk ${chunks} · ${BG_CSV_STAGE_LABELS[c.phase]}`, {
        phase: c.phase, processed: c.processed, total: lastTotal,
      });
      opts.onProgress?.({ processed: c.processed, total: c.total, phase: c.phase });
      // Cede o event loop periodicamente para não travar a UI em exports grandes.
      const delay = opts.chunkDelayMs ?? 0;
      if (delay > 0 || chunks % 4 === 0) await new Promise((r) => setTimeout(r, delay));
    }
    if (opts.signal?.aborted) {
      checkpoint("cancelado");
      emitEvent("cancelado", "Cancelado pelo usuário antes de gerar o arquivo", { phase: "arquivo" });
      throw new BgCsvCanceledError("arquivo");
    }
  } catch (e) {
    if (!isBgCsvCanceled(e)) {
      checkpoint("falha");
      emitEvent("falha", describeRootCause(e).rootCause, { phase: lastPhase, processed: lastProcessed, total: lastTotal });
    }
    throw e;
  }

  const isXlsx = opts.fileFormat === "xlsx";
  const content = parts.join("");
  let blob: Blob;
  let sha256: string;
  if (isXlsx) {
    // O XLSX reaproveita exatamente as mesmas linhas do CSV (Resumo + job_ids),
    // mantendo a mesma linha do tempo, checkpoints e verificação por SHA-256.
    const bytes = await buildBgStatsXlsxBytes(jobs, opts).catch((e) => {
      throw new BgCsvExportError("arquivo", e);
    });
    sha256 = await sha256Bytes(bytes);
    blob = stage("arquivo", () => new Blob([bytes as unknown as BlobPart], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    }));
  } else {
    sha256 = await sha256Hex(content);
    blob = stage("arquivo", () => new Blob([content], { type: "text/csv;charset=utf-8;" }));
  }
  stage("arquivo", () => downloadBlobFile(filename, blob));
  clearBgCsvPartial();

  // Verificação automática: relê os bytes efetivamente entregues ao navegador
  // e recalcula o SHA-256, garantindo que o arquivo baixado é idêntico ao
  // resumo exibido na UI.
  const verification = isXlsx
    ? await verifyDownloadedBytes(blob, sha256, opts.verifyDownload !== false)
    : await verifyDownloadedCsv(blob, sha256, opts.verifyDownload !== false);
  if (verification.status === "mismatch") {
    emitEvent(
      "falha",
      `Integridade divergente: esperado ${shortHash(sha256)}, obtido ${shortHash(verification.actualSha256 ?? "")}`,
      { phase: "arquivo" },
    );
  }

  const durationMs = Date.now() - startedAt;
  emitEvent(
    "finalizado",
    `${filename} · ${blob.size} bytes · sha256 ${shortHash(sha256)} · integridade ${verification.status}`,
    { phase: "arquivo", processed: lastProcessed, total: lastTotal },
  );
  return {
    filename,
    jobs: jobs.length,
    jobIds: opts.includeJobIds ? Math.max(0, jobIds) : 0,
    bytes: blob.size,
    chunks,
    durationMs,
    verification,
    sha256,
    correlationId,
    timeline,
    resumed: Boolean(resumable),
    fileFormat: opts.fileFormat === "xlsx" ? "xlsx" : "csv",
  };
}

/* ---------- Trilha de auditoria local dos exports de resumo ---------- */

const BG_CSV_AUDIT_KEY = "neertracker.bg-export.csv-audit.v1";
const BG_CSV_AUDIT_MAX = 100;

export type BgCsvAuditEntry = {
  at: number;
  correlationId: string;
  route: string;
  periodoId: BgStatsPeriod;
  statusFiltro: BgExportStatus | "all";
  escopo: string;
  jobs: number;
  jobIds: number;
  incluiJobIds: boolean;
  status: "success" | "error" | "canceled";
  attempts: number;
  filename?: string;
  /** Tamanho final do arquivo em bytes. */
  bytes?: number;
  /** Tempo total de execução do export, em milissegundos. */
  durationMs?: number;
  stage?: BgCsvStage;
  error?: string;
  /** Causa raiz da falha, quando houver cadeia de erros. */
  rootCause?: string;
  /** SHA-256 (hex) do arquivo gerado, para validar integridade. */
  sha256?: string;
  /** Indica que o export foi retomado de um checkpoint. */
  resumed?: boolean;
  /** Formato do arquivo entregue (csv | xlsx). */
  formato?: BgExportFileFormat;
  /** Linha do tempo resumida (kind@ts) do export. */
  timeline?: Array<{ at: number; kind: BgCsvTimelineKind; detail?: string }>;
  /** Resultado da validação automática do SHA-256 após o download. */
  verificacao?: BgCsvVerification["status"];
  /** SHA-256 recalculado a partir do arquivo baixado. */
  sha256Baixado?: string;
};

/** Formata bytes para exibição curta no resumo da UI. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/** Formata uma duração em ms para exibição curta no resumo da UI. */
export function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.max(0, Math.round(ms))} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  const m = Math.floor(ms / 60_000);
  return `${m} min ${Math.round((ms % 60_000) / 1000)} s`;
}


export function listBgCsvExportAudit(): BgCsvAuditEntry[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = JSON.parse(localStorage.getItem(BG_CSV_AUDIT_KEY) ?? "[]");
    return Array.isArray(raw) ? (raw as BgCsvAuditEntry[]) : [];
  } catch {
    return [];
  }
}

/** Registra um export de resumo (filtros, período, status, contagens) para rastreio. */
export function logBgCsvExportAudit(entry: Omit<BgCsvAuditEntry, "at">): BgCsvAuditEntry {
  const full: BgCsvAuditEntry = { at: Date.now(), ...entry };
  if (typeof localStorage !== "undefined") {
    try {
      const kept = applyBgCsvRetention(listBgCsvExportAudit());
      const next = [full, ...kept].slice(0, BG_CSV_AUDIT_MAX);
      localStorage.setItem(BG_CSV_AUDIT_KEY, JSON.stringify(next));
    } catch { /* storage cheio: auditoria local é best-effort */ }
  }
  return full;
}

export function clearBgCsvExportAudit(): void {
  try { localStorage.removeItem(BG_CSV_AUDIT_KEY); } catch { /* noop */ }
}

/* ---------- Política de expiração dos exports ---------- */

const BG_CSV_RETENTION_KEY = "neertracker.bg-export.csv-retention.v1";
/** Dias de retenção padrão da auditoria local de exports. */
export const BG_CSV_RETENTION_DEFAULT_DAYS = 30;

export function getBgCsvRetentionDays(): number {
  if (typeof localStorage === "undefined") return BG_CSV_RETENTION_DEFAULT_DAYS;
  const n = Number(localStorage.getItem(BG_CSV_RETENTION_KEY));
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : BG_CSV_RETENTION_DEFAULT_DAYS;
}

export function setBgCsvRetentionDays(days: number): number {
  const d = Math.max(1, Math.floor(days));
  try { localStorage.setItem(BG_CSV_RETENTION_KEY, String(d)); } catch { /* noop */ }
  return d;
}

/** Remove entradas mais antigas que a retenção configurada (sem gravar). */
export function applyBgCsvRetention(
  entries: BgCsvAuditEntry[],
  days = getBgCsvRetentionDays(),
  now = Date.now(),
): BgCsvAuditEntry[] {
  const cutoff = now - days * 86_400_000;
  return entries.filter((e) => (e.at ?? 0) >= cutoff);
}

/**
 * Expurga a auditoria local de exports por idade e/ou status e descarta um
 * checkpoint parcial expirado. Devolve quantas entradas foram removidas.
 */
export function pruneBgCsvExportAudit(input: {
  olderThanDays?: number;
  statuses?: Array<BgCsvAuditEntry["status"]>;
} = {}): number {
  const all = listBgCsvExportAudit();
  const cutoff = Date.now() - (input.olderThanDays ?? getBgCsvRetentionDays()) * 86_400_000;
  const statuses = input.statuses && input.statuses.length > 0 ? new Set(input.statuses) : null;
  const kept = all.filter((e) => {
    const expired = (e.at ?? 0) < cutoff;
    const statusMatch = !statuses || statuses.has(e.status);
    return !(expired && statusMatch);
  });
  try { localStorage.setItem(BG_CSV_AUDIT_KEY, JSON.stringify(kept)); } catch { /* noop */ }
  const partial = getBgCsvPartial();
  if (partial && partial.updatedAt < cutoff) clearBgCsvPartial();
  return all.length - kept.length;
}

/* ---------- Download em lote retomável ---------- */

const RESUME_KEY = "neertracker.bg-export.resume.v1";

export type BgResumeState = { ids: string[]; total: number; updatedAt: number };

export function getBgResumeState(): BgResumeState | null {
  try {
    const raw = localStorage.getItem(RESUME_KEY);
    if (!raw) return null;
    const st = JSON.parse(raw) as BgResumeState;
    return st.ids?.length ? st : null;
  } catch { return null; }
}

export function clearBgResumeState(): void {
  try { localStorage.removeItem(RESUME_KEY); emit(); } catch { /* noop */ }
}

function saveResumeState(ids: string[], total: number): void {
  try {
    if (ids.length === 0) localStorage.removeItem(RESUME_KEY);
    else localStorage.setItem(RESUME_KEY, JSON.stringify({ ids, total, updatedAt: Date.now() } satisfies BgResumeState));
    emit();
  } catch { /* noop */ }
}

export type BgBulkDownloadResult = { ok: number; failed: string[]; total: number };

/**
 * Baixa em lote os jobs concluídos. Em falha parcial, persiste os ids restantes
 * para que o usuário possa retomar apenas o que faltou.
 */
export async function redownloadBgJobsResumable(ids: string[]): Promise<BgBulkDownloadResult> {
  const total = ids.length;
  const pending = [...ids];
  let ok = 0;
  while (pending.length > 0) {
    const id = pending[0];
    try {
      const done = await redownloadBgJob(id);
      if (!done) { pending.shift(); continue; } // job não elegível: descarta
      ok++;
      pending.shift();
      saveResumeState(pending, total);
    } catch {
      saveResumeState(pending, total);
      return { ok, failed: [...pending], total };
    }
  }
  saveResumeState([], total);
  return { ok, failed: [], total };
}

/** Retoma um download em lote interrompido. */
export async function resumeBgBulkDownload(): Promise<BgBulkDownloadResult | null> {
  const st = getBgResumeState();
  if (!st) return null;
  return redownloadBgJobsResumable(st.ids);
}
