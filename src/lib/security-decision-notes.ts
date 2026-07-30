/**
 * MÓDULO INDEPENDENTE — Notas adicionais por internal_id nas decisões
 * (aceite/revogação). As notas complementam o rationale e aparecem nos
 * exports e no diff do histórico. Puro: sem I/O.
 */

export const NOTE_MAX = 1000;

export type DecisionNote = {
  internal_id: string;
  note: string;
};

/** Limpa a nota: recorta, normaliza quebras e aplica limite máximo. */
export function sanitizeNote(raw?: string | null): string {
  const s = (raw ?? "").replace(/\r\n/g, "\n").trim();
  if (!s) return "";
  return s.length > NOTE_MAX ? `${s.slice(0, NOTE_MAX - 1)}…` : s;
}

/** Valida uma nota. Nota é sempre opcional; só falha se exceder o limite bruto. */
export function validateNote(raw?: string | null): string | null {
  const s = (raw ?? "").trim();
  if (s.length > NOTE_MAX * 4) return `nota muito longa (máximo ${NOTE_MAX} caracteres)`;
  return null;
}

/**
 * Resolve a nota efetiva de cada item: nota própria quando existir,
 * caso contrário a nota compartilhada da seleção.
 */
export function resolveNotes(input: {
  internalIds: string[];
  perItem?: Record<string, string | null | undefined>;
  shared?: string | null;
}): DecisionNote[] {
  const shared = sanitizeNote(input.shared);
  const seen = new Set<string>();
  const out: DecisionNote[] = [];
  for (const rawId of input.internalIds) {
    const id = (rawId ?? "").trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const own = sanitizeNote(input.perItem?.[id]);
    const note = own || shared;
    if (note) out.push({ internal_id: id, note });
  }
  return out;
}

export type NoteRef = {
  internal_id: string;
  note?: string | null;
  notes_updated_at?: string | null;
};

/** Indexa notas por internal_id para uso em exports e diffs. */
export function indexNotes(rows: NoteRef[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const r of rows) {
    const id = (r.internal_id ?? "").trim();
    const note = sanitizeNote(r.note);
    if (id && note) map.set(id, note);
  }
  return map;
}

/** Anexa a nota correspondente a cada linha (diff, export, etc.). */
export function attachNotes<T extends { internal_id: string }>(
  rows: T[],
  notes: Map<string, string> | NoteRef[],
): Array<T & { note: string }> {
  const map = Array.isArray(notes) ? indexNotes(notes) : notes;
  return rows.map((r) => ({ ...r, note: map.get(r.internal_id) ?? "" }));
}

/** Resumo curto para toast/auditoria. */
export function describeNotes(notes: DecisionNote[]): string {
  if (!notes.length) return "sem notas adicionais";
  return `${notes.length} nota(s) adicional(is) registrada(s)`;
}
