/**
 * Presets de filtros/ordenação/escopo para /admin/audit-sensitive.
 * Persistidos em localStorage. Campos voláteis (cursor, page, autoResume)
 * NÃO são gravados — presets devem ser estáveis entre sessões/reloads.
 */

export type AuditPresetSearch = {
  integration?: string;
  incident?: string;
  user?: string;
  action?: string;
  q?: string;
  from?: string;
  to?: string;
  sort?: string;
  dir?: string;
  size?: number;
  scope?: string;
  bgScope?: string;
  corr?: string;
  sha?: string;
};

export type AuditPreset = {
  id: string;
  name: string;
  createdAt: number;
  search: AuditPresetSearch;
};

const KEY = "neertracker.admin.sensitive.presets.v1";

function safeRead(): AuditPreset[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? (arr as AuditPreset[]) : [];
  } catch {
    return [];
  }
}

function safeWrite(list: AuditPreset[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    /* noop */
  }
}

export function listPresets(): AuditPreset[] {
  return safeRead().sort((a, b) => b.createdAt - a.createdAt);
}

export function getPreset(id: string): AuditPreset | null {
  return safeRead().find((p) => p.id === id) ?? null;
}

const VOLATILE_KEYS = new Set(["cursor", "page", "autoResume"]);

export function sanitizeForPreset(search: Record<string, unknown>): AuditPresetSearch {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(search)) {
    if (VOLATILE_KEYS.has(k)) continue;
    if (v === "" || v === null || v === undefined) continue;
    out[k] = v;
  }
  return out as AuditPresetSearch;
}

export function savePreset(name: string, search: Record<string, unknown>): AuditPreset {
  const trimmed = name.trim().slice(0, 60);
  if (!trimmed) throw new Error("Nome do preset é obrigatório");
  const list = safeRead();
  const preset: AuditPreset = {
    id: `preset_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    name: trimmed,
    createdAt: Date.now(),
    search: sanitizeForPreset(search),
  };
  list.push(preset);
  safeWrite(list);
  return preset;
}

export function deletePreset(id: string): void {
  const list = safeRead().filter((p) => p.id !== id);
  safeWrite(list);
}

export function clearPresets(): void {
  safeWrite([]);
}
