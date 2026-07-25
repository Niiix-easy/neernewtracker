/**
 * Exportação agendada em segundo plano.
 *
 * Persiste jobs em localStorage; um runner iniciado na página verifica a cada
 * 15s se algum job venceu e o executa via `asyncDownload`. Quando o arquivo
 * fica pronto, dispara uma notificação nativa do navegador (se permitido).
 *
 * Limite conhecido: o browser não roda JS com a aba fechada; se o horário
 * agendado passar enquanto o app está fechado, o job é executado assim que
 * o usuário reabre a página.
 */
import { asyncDownload, type DownloadProgress } from "@/lib/async-download";
import type { CsvColumn } from "@/lib/csv";

const KEY = "neertracker.bg-export.jobs.v1";
const MAX = 20;

export type BgExportRow = Record<string, string | number | null>;

export type BgExportJob = {
  id: string;
  createdAt: number;
  runAt: number;
  filename: string;
  format: "csv" | "xlsx";
  header: string[];
  keys: string[];
  rows: BgExportRow[];
  status: "pending" | "running" | "done" | "error" | "canceled";
  error?: string;
  completedAt?: number;
  label?: string;
};

type Listener = () => void;
const listeners = new Set<Listener>();
function emit() { for (const l of listeners) l(); }
export function subscribeBgExports(l: Listener): () => void {
  listeners.add(l);
  return () => { listeners.delete(l); };
}

function read(): BgExportJob[] {
  try { return JSON.parse(localStorage.getItem(KEY) ?? "[]") as BgExportJob[]; } catch { return []; }
}
function write(list: BgExportJob[]): void {
  try { localStorage.setItem(KEY, JSON.stringify(list.slice(-MAX))); emit(); } catch { /* noop */ }
}

export function listBgJobs(): BgExportJob[] {
  return read().sort((a, b) => b.createdAt - a.createdAt);
}

export function cancelBgJob(id: string): boolean {
  const list = read();
  const j = list.find((x) => x.id === id);
  if (!j || j.status !== "pending") return false;
  j.status = "canceled";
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
  };
  const all = read();
  all.push(job);
  write(all);
  return job;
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
  if (!rec || rec.status !== "pending") return;
  rec.status = "running";
  write(list);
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
      onProgress: (_p: DownloadProgress) => { /* silent */ },
    });
    const l2 = read();
    const r2 = l2.find((x) => x.id === job.id);
    if (r2) { r2.status = "done"; r2.completedAt = Date.now(); write(l2); }
    notify("Exportação pronta", job.label ?? job.filename);
  } catch (e) {
    const l2 = read();
    const r2 = l2.find((x) => x.id === job.id);
    if (r2) { r2.status = "error"; r2.error = (e as Error).message; write(l2); }
    notify("Falha na exportação", (e as Error).message);
  }
}

let started = false;
export function startBgExportRunner(): void {
  if (started || typeof window === "undefined") return;
  started = true;
  const tick = () => {
    const now = Date.now();
    for (const j of read()) {
      if (j.status === "pending" && j.runAt <= now) void runJob(j);
    }
  };
  tick();
  window.setInterval(tick, 15_000);
}
