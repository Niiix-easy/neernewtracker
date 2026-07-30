/**
 * MÓDULO INDEPENDENTE — Ações em lote de ack/resolução de alertas de SLA.
 *
 * Lógica pura: valida a seleção, decide quais alertas podem receber cada
 * ação, divide em blocos e resume o resultado. Sem banco, rede ou React.
 */
import type { SlaAlertRow } from "@/lib/sla-alerts";

export type BulkAction = "ack" | "resolve";

export const BULK_MAX = 200;
export const BULK_CHUNK = 25;

export type BulkPlan = {
  /** IDs que serão efetivamente alterados. */
  eligible: string[];
  /** IDs ignorados porque já estavam no estado final. */
  skipped: string[];
  error: string | null;
};

/** A observação é obrigatória em lote quando a ação é resolver. */
export function validateBulkNote(note: string, action: BulkAction): string | null {
  const t = note.trim();
  if (action === "resolve" && t.length < 5)
    return "Descreva em pelo menos 5 caracteres o motivo da correção em lote.";
  if (t.length > 500) return "A observação deve ter no máximo 500 caracteres.";
  return null;
}

/** Permissão necessária para cada ação em lote. */
export function bulkPermission(action: BulkAction): "sla.ack" | "sla.resolve" {
  return action === "resolve" ? "sla.resolve" : "sla.ack";
}

export function planBulkAction(rows: SlaAlertRow[], ids: string[], action: BulkAction): BulkPlan {
  const unique = [...new Set(ids.filter((id) => id.trim().length > 0))];
  if (unique.length === 0) return { eligible: [], skipped: [], error: "Selecione ao menos um alerta." };
  if (unique.length > BULK_MAX)
    return { eligible: [], skipped: [], error: `Selecione no máximo ${BULK_MAX} alertas por vez.` };

  const byId = new Map(rows.map((r) => [r.id, r]));
  const eligible: string[] = [];
  const skipped: string[] = [];
  for (const id of unique) {
    const row = byId.get(id);
    // Sem a linha em memória (ex.: chamada direta), tratamos como elegível.
    if (!row) {
      eligible.push(id);
      continue;
    }
    const done = action === "resolve" ? row.resolved : row.acknowledged || row.resolved;
    if (done) skipped.push(id);
    else eligible.push(id);
  }
  if (eligible.length === 0)
    return { eligible: [], skipped, error: "Todos os alertas selecionados já estão nesse estado." };
  return { eligible, skipped, error: null };
}

export type BulkPreviewItem = {
  id: string;
  profileName: string;
  condition: string;
  severity: string;
  state: "aberto" | "reconhecido" | "resolvido";
  willChange: boolean;
  reason: string;
};

export type BulkPreview = {
  action: BulkAction;
  requested: number;
  willChange: BulkPreviewItem[];
  willSkip: BulkPreviewItem[];
  missing: string[];
  error: string | null;
};

function stateOf(row: SlaAlertRow): BulkPreviewItem["state"] {
  if (row.resolved) return "resolvido";
  if (row.acknowledged) return "reconhecido";
  return "aberto";
}

/**
 * Prévia da ação em lote: mostra exatamente quais alertas serão alterados,
 * quais serão ignorados (e por quê) e quais não foram encontrados.
 */
export function previewBulkAction(rows: SlaAlertRow[], ids: string[], action: BulkAction): BulkPreview {
  const unique = [...new Set(ids.filter((id) => id.trim().length > 0))];
  const byId = new Map(rows.map((r) => [r.id, r]));
  const willChange: BulkPreviewItem[] = [];
  const willSkip: BulkPreviewItem[] = [];
  const missing: string[] = [];

  for (const id of unique) {
    const row = byId.get(id);
    if (!row) {
      missing.push(id);
      continue;
    }
    const state = stateOf(row);
    const done = action === "resolve" ? row.resolved : row.acknowledged || row.resolved;
    const item: BulkPreviewItem = {
      id,
      profileName: row.profile_name,
      condition: row.condition,
      severity: row.severity,
      state,
      willChange: !done,
      reason: done
        ? action === "resolve"
          ? "Já está resolvido."
          : state === "resolvido"
            ? "Já resolvido — o reconhecimento não se aplica."
            : "Já reconhecido."
        : action === "resolve"
          ? state === "reconhecido"
            ? "Será resolvido (já reconhecido)."
            : "Será reconhecido e resolvido."
          : "Será reconhecido.",
    };
    if (done) willSkip.push(item);
    else willChange.push(item);
  }

  let error: string | null = null;
  if (unique.length === 0) error = "Selecione ao menos um alerta.";
  else if (unique.length > BULK_MAX) error = `Selecione no máximo ${BULK_MAX} alertas por vez.`;
  else if (willChange.length === 0 && missing.length === 0)
    error = "Todos os alertas selecionados já estão nesse estado.";

  return { action, requested: unique.length, willChange, willSkip, missing, error };
}

export function summarizePreview(p: BulkPreview): string {
  const verb = p.action === "resolve" ? "serão resolvidos" : "serão reconhecidos";
  const parts = [`${p.willChange.length} ${verb}`];
  if (p.willSkip.length > 0) parts.push(`${p.willSkip.length} ignorado(s)`);
  if (p.missing.length > 0) parts.push(`${p.missing.length} não encontrado(s)`);
  return parts.join(" · ");
}


export function chunkIds(ids: string[], size: number = BULK_CHUNK): string[][] {
  const out: string[][] = [];
  for (let i = 0; i < ids.length; i += size) out.push(ids.slice(i, i + size));
  return out;
}

export type BulkResult = {
  action: BulkAction;
  requested: number;
  updated: number;
  skipped: number;
  failed: number;
  errors: string[];
};

export function summarizeBulkResult(r: BulkResult): string {
  const verb = r.action === "resolve" ? "resolvido(s)" : "reconhecido(s)";
  const parts = [`${r.updated} ${verb}`];
  if (r.skipped > 0) parts.push(`${r.skipped} já estavam no estado`);
  if (r.failed > 0) parts.push(`${r.failed} com falha`);
  return parts.join(" · ");
}

/** Alterna a seleção de um id em um conjunto imutável. */
export function toggleSelection(selected: string[], id: string): string[] {
  return selected.includes(id) ? selected.filter((s) => s !== id) : [...selected, id];
}

/** Seleciona/desmarca todos os visíveis, preservando a seleção fora da página. */
export function toggleAllVisible(selected: string[], visibleIds: string[], checked: boolean): string[] {
  const set = new Set(selected);
  for (const id of visibleIds) {
    if (checked) set.add(id);
    else set.delete(id);
  }
  return [...set];
}

export function selectableIds(rows: SlaAlertRow[], action: BulkAction): string[] {
  return rows
    .filter((r) => (action === "resolve" ? !r.resolved : !r.acknowledged && !r.resolved))
    .map((r) => r.id);
}
