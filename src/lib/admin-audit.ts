/**
 * Log de auditoria para ações sensíveis do admin.
 *
 * Persistência primária: tabela `public.admin_sensitive_audit` no Lovable Cloud
 * (somente admins via RLS). `localStorage` (chave `neertracker.admin.sensitive.log`)
 * é mantido APENAS como cache/backfill temporário — nunca como fonte
 * autoritativa. `logSensitiveAction()` mantém a assinatura síncrona
 * e dispara a escrita no Cloud em background (fire-and-forget).
 */
import {
  logSensitiveActionCloud,
  listSensitiveAuditCloud,
  listSensitiveAuditPage,
  clearSensitiveAuditCloud,
  backfillSensitiveAuditCloud,
} from "@/lib/audit-cloud.functions";

const KEY = "neertracker.admin.sensitive.log";
const BACKFILL_FLAG = "neertracker.admin.sensitive.backfilled";
const MAX = 1000;

export type SensitiveAction =
  | "resend_notification"
  | "export_csv"
  | "export_json"
  | "export_xlsx"
  | "cross_user_access"
  | "manual_replay"
  | "plan_change"
  | "deep_link_rejected"
  | "export_rate_limit_blocked"
  | "app_settings_read";

export type SensitiveAuditEntry = {
  id: string;
  action: SensitiveAction;
  actorId: string | null;
  actorEmail: string | null;
  route: string;
  target?: string | null;
  details?: string | null;
  createdAt: string;
};

type RemoteRow = {
  id: string;
  action: string;
  actor_id: string | null;
  actor_email: string | null;
  route: string;
  target: string | null;
  details: string | null;
  created_at: string;
};

function mapRow(r: RemoteRow): SensitiveAuditEntry {
  return {
    id: r.id,
    action: r.action as SensitiveAction,
    actorId: r.actor_id,
    actorEmail: r.actor_email,
    route: r.route,
    target: r.target,
    details: r.details,
    createdAt: r.created_at,
  };
}

function readLocal(): SensitiveAuditEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as SensitiveAuditEntry[]) : [];
  } catch {
    return [];
  }
}

function writeLocal(entries: SensitiveAuditEntry[]) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(KEY, JSON.stringify(entries.slice(0, MAX)));
  } catch {
    /* quota */
  }
}

/**
 * Registra uma ação sensível.
 * - Cria um id/timestamp local imediatamente (uso síncrono nos callers).
 * - Envia para o Cloud em background (RLS: admins).
 */
export function logSensitiveAction(
  entry: Omit<SensitiveAuditEntry, "id" | "createdAt">,
): SensitiveAuditEntry {
  const record: SensitiveAuditEntry = {
    id: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
    ...entry,
  };
  // Cache local (curto prazo; será hidratado do Cloud na próxima leitura).
  writeLocal([record, ...readLocal()]);
  // Escrita autoritativa no Cloud, fire-and-forget.
  void logSensitiveActionCloud({
    data: {
      action: record.action,
      actorId: record.actorId,
      actorEmail: record.actorEmail,
      route: record.route,
      target: record.target ?? null,
      details: record.details ?? null,
    },
  }).catch(() => {
    /* offline / não-admin: mantém apenas no cache local */
  });
  return record;
}

/** Leitura legada síncrona (cache local). Prefira `loadSensitiveAudit()`. */
export function listSensitiveAudit(): SensitiveAuditEntry[] {
  return readLocal();
}

/** Leitura autoritativa (Cloud) com atualização do cache local. */
export async function loadSensitiveAudit(limit = 500): Promise<SensitiveAuditEntry[]> {
  const rows = (await listSensitiveAuditCloud({ data: { limit } })) as RemoteRow[];
  const mapped = rows.map(mapRow);
  writeLocal(mapped);
  return mapped;
}

/**
 * Paginação por cursor (keyset). Escala melhor que `loadSensitiveAudit`
 * porque não usa OFFSET — cada página é uma seek indexada por
 * `(created_at DESC, id DESC)`. Filtros de coluna são aplicados no
 * servidor.
 */
export type AuditCursor = { createdAt: string; id: string };
export async function loadSensitiveAuditPage(opts: {
  limit?: number;
  cursor?: AuditCursor | null;
  target?: string;
  actorEmail?: string;
  action?: SensitiveAction;
  from?: string;
  to?: string;
}): Promise<{ items: SensitiveAuditEntry[]; nextCursor: AuditCursor | null }> {
  const res = await listSensitiveAuditPage({
    data: {
      limit: opts.limit ?? 100,
      cursor: opts.cursor ?? null,
      target: opts.target,
      actorEmail: opts.actorEmail,
      action: opts.action,
      from: opts.from,
      to: opts.to,
    },
  });
  return { items: (res.items as RemoteRow[]).map(mapRow), nextCursor: res.nextCursor };
}

/** Limpa o Cloud e o cache local. */
export async function clearSensitiveAudit(): Promise<void> {
  try {
    await clearSensitiveAuditCloud();
  } finally {
    writeLocal([]);
  }
}

/**
 * Backfill único: envia entradas do `localStorage` para o Cloud e marca
 * como concluído. Idempotente por sessão via flag em `localStorage`.
 */
export async function backfillSensitiveAuditFromLocal(): Promise<{ inserted: number; skipped: boolean }> {
  if (typeof window === "undefined") return { inserted: 0, skipped: true };
  const started = Date.now();
  try {
    if (window.localStorage.getItem(BACKFILL_FLAG) === "1") return { inserted: 0, skipped: true };
    const local = readLocal();
    if (!local.length) {
      window.localStorage.setItem(BACKFILL_FLAG, "1");
      return { inserted: 0, skipped: true };
    }
    const res = await backfillSensitiveAuditCloud({
      data: {
        entries: local.slice(0, 1000).map((e) => ({
          action: e.action,
          actorId: e.actorId,
          actorEmail: e.actorEmail,
          route: e.route,
          target: e.target ?? null,
          details: e.details ?? null,
          createdAt: e.createdAt,
        })),
      },
    });
    window.localStorage.setItem(BACKFILL_FLAG, "1");
    // Registra no histórico de backfills (fire-and-forget).
    try {
      const { recordBackfillRun } = await import("@/lib/backfill-history.functions");
      const times = local.map((e) => new Date(e.createdAt).getTime()).filter((t) => Number.isFinite(t));
      void recordBackfillRun({
        data: {
          source: "sensitive_audit",
          status: "success",
          eventsCount: res.inserted,
          durationMs: Date.now() - started,
          windowFrom: times.length ? new Date(Math.min(...times)).toISOString() : null,
          windowTo: times.length ? new Date(Math.max(...times)).toISOString() : null,
        },
      }).catch(() => undefined);
    } catch { /* noop */ }
    return { inserted: res.inserted, skipped: false };
  } catch (e) {
    try {
      const { recordBackfillRun } = await import("@/lib/backfill-history.functions");
      void recordBackfillRun({
        data: {
          source: "sensitive_audit",
          status: "failure",
          eventsCount: 0,
          durationMs: Date.now() - started,
          error: e instanceof Error ? e.message : String(e),
        },
      }).catch(() => undefined);
    } catch { /* noop */ }
    return { inserted: 0, skipped: true };
  }
}
