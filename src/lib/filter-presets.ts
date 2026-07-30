/**
 * MÓDULO INDEPENDENTE — Presets de filtros salvos e compartilháveis.
 *
 * Lógica pura (sem banco/rede/React): valida nome/escopo, normaliza o conjunto
 * de filtros, gera token de compartilhamento, monta/parseia o link e converte
 * preset <-> query string das telas (/admin/retention-runs e
 * /marketplaces/connection-tests).
 */

export const PRESET_SCOPES = ["retention-runs", "connection-tests"] as const;
export type PresetScope = (typeof PRESET_SCOPES)[number];

export type PresetFilters = Record<string, string | undefined>;

export type FilterPreset = {
  id: string;
  scope: string;
  name: string;
  filters: PresetFilters;
  owner_user_id: string;
  shared: boolean;
  share_token: string | null;
  use_count: number;
  created_at: string;
  updated_at: string;
};

const ALLOWED_KEYS: Record<PresetScope, string[]> = {
  "retention-runs": ["from", "to", "source", "status", "correlationId"],
  "connection-tests": ["from", "to", "connectionId", "result", "platform"],
};

export function isPresetScope(value: unknown): value is PresetScope {
  return typeof value === "string" && (PRESET_SCOPES as readonly string[]).includes(value);
}

/** Mantém só chaves conhecidas do escopo, com valores string não vazios. */
export function normalizePresetFilters(scope: string, filters: unknown): PresetFilters {
  const allowed = isPresetScope(scope) ? ALLOWED_KEYS[scope] : [];
  const src = (filters ?? {}) as Record<string, unknown>;
  const out: PresetFilters = {};
  for (const key of allowed) {
    const raw = src[key];
    if (raw === undefined || raw === null) continue;
    const value = String(raw).trim().slice(0, 200);
    if (value) out[key] = value;
  }
  return out;
}

export function validatePresetName(name: unknown): { ok: true; name: string } | { ok: false; error: string } {
  const value = typeof name === "string" ? name.trim() : "";
  if (value.length < 2) return { ok: false, error: "Informe um nome com pelo menos 2 caracteres." };
  if (value.length > 60) return { ok: false, error: "Nome muito longo (máximo 60 caracteres)." };
  return { ok: true, name: value };
}

/** Token opaco e URL-safe para o link de compartilhamento. */
export function generateShareToken(random: () => number = Math.random): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
  let out = "";
  for (let i = 0; i < 24; i++) {
    out += alphabet[Math.floor(Math.min(0.999999, Math.max(0, random())) * alphabet.length)];
  }
  return out;
}

export function presetShareUrl(baseUrl: string, path: string, token: string): string {
  const base = (baseUrl ?? "").replace(/\/+$/, "");
  const clean = path.startsWith("/") ? path : `/${path}`;
  return `${base}${clean}?preset=${encodeURIComponent(token)}`;
}

export function readShareToken(search: string | Record<string, unknown> | null | undefined): string | null {
  if (!search) return null;
  if (typeof search === "string") {
    const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
    const t = params.get("preset");
    return t && t.length <= 64 ? t : null;
  }
  const t = search["preset"];
  return typeof t === "string" && t.length <= 64 ? t : null;
}

/** Filtros do preset -> query string estável (ordenada) para a URL da tela. */
export function presetToSearch(scope: string, filters: PresetFilters): string {
  const normalized = normalizePresetFilters(scope, filters);
  const params = new URLSearchParams();
  for (const key of Object.keys(normalized).sort()) {
    const value = normalized[key];
    if (value) params.set(key, value);
  }
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

/** Query string/objeto da tela -> filtros do preset. */
export function searchToPreset(scope: string, search: string | Record<string, unknown>): PresetFilters {
  if (typeof search === "string") {
    const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
    return normalizePresetFilters(scope, Object.fromEntries(params.entries()));
  }
  return normalizePresetFilters(scope, search);
}

/** Descrição curta para listar o preset na barra. */
export function describePreset(preset: Pick<FilterPreset, "filters">): string {
  const entries = Object.entries(preset.filters ?? {}).filter(([, v]) => Boolean(v));
  if (!entries.length) return "sem filtros";
  return entries.map(([k, v]) => `${k}=${v}`).join(" · ");
}

/** Dois presets são equivalentes quando os filtros normalizados coincidem. */
export function samePresetFilters(scope: string, a: PresetFilters, b: PresetFilters): boolean {
  return presetToSearch(scope, a) === presetToSearch(scope, b);
}
