/**
 * Presets de filtros/ordenação/escopo para /admin/audit-sensitive.
 * Persistidos em localStorage. Campos voláteis (cursor, page, autoResume)
 * NÃO são gravados — presets devem ser estáveis entre sessões/reloads.
 *
 * Suporta: duplicar, favoritar em lote, excluir em lote, exportar/importar
 * JSON e compartilhar via link (payload base64 no hash) com validação de
 * schema e limites para uso seguro em outro dispositivo.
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
  favorite?: boolean;
  search: AuditPresetSearch;
};

const KEY = "neertracker.admin.sensitive.presets.v1";
const SCHEMA_VERSION = 1;
const MAX_PRESETS = 200;
const MAX_NAME = 60;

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
  return safeRead().sort((a, b) => {
    if (!!b.favorite !== !!a.favorite) return b.favorite ? 1 : -1;
    return b.createdAt - a.createdAt;
  });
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

function genId(): string {
  return `preset_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function savePreset(name: string, search: Record<string, unknown>): AuditPreset {
  const trimmed = name.trim().slice(0, MAX_NAME);
  if (!trimmed) throw new Error("Nome do preset é obrigatório");
  const list = safeRead();
  if (list.length >= MAX_PRESETS) throw new Error(`Limite de ${MAX_PRESETS} presets atingido`);
  const preset: AuditPreset = {
    id: genId(),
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

export function deletePresets(ids: string[]): number {
  const set = new Set(ids);
  const before = safeRead();
  const after = before.filter((p) => !set.has(p.id));
  safeWrite(after);
  return before.length - after.length;
}

export function duplicatePreset(id: string): AuditPreset | null {
  const src = getPreset(id);
  if (!src) return null;
  const list = safeRead();
  if (list.length >= MAX_PRESETS) throw new Error(`Limite de ${MAX_PRESETS} presets atingido`);
  const baseName = `${src.name} (cópia)`.slice(0, MAX_NAME);
  let name = baseName;
  let n = 2;
  while (list.some((p) => p.name === name)) {
    name = `${baseName.slice(0, MAX_NAME - 4)} ${n++}`;
  }
  const copy: AuditPreset = {
    ...src,
    id: genId(),
    name,
    createdAt: Date.now(),
    favorite: false,
  };
  list.push(copy);
  safeWrite(list);
  return copy;
}

export function toggleFavorite(id: string): boolean {
  const list = safeRead();
  const p = list.find((x) => x.id === id);
  if (!p) return false;
  p.favorite = !p.favorite;
  safeWrite(list);
  return !!p.favorite;
}

export function setFavoriteBulk(ids: string[], favorite: boolean): number {
  const set = new Set(ids);
  const list = safeRead();
  let changed = 0;
  for (const p of list) {
    if (set.has(p.id) && !!p.favorite !== favorite) {
      p.favorite = favorite;
      changed++;
    }
  }
  safeWrite(list);
  return changed;
}

export function clearPresets(): void {
  safeWrite([]);
}

// ---------------- Export / Import / Share ----------------

export type PresetExportFile = {
  schema: "neertracker.audit-presets";
  version: number;
  exportedAt: number;
  presets: AuditPreset[];
};

function isValidSearch(x: unknown): x is AuditPresetSearch {
  if (!x || typeof x !== "object") return false;
  for (const [k, v] of Object.entries(x as Record<string, unknown>)) {
    if (typeof k !== "string" || k.length > 60) return false;
    if (v === null || v === undefined) continue;
    if (typeof v === "number") { if (!Number.isFinite(v)) return false; continue; }
    if (typeof v !== "string") return false;
    if (v.length > 500) return false;
  }
  return true;
}

function isValidPreset(x: unknown): x is AuditPreset {
  if (!x || typeof x !== "object") return false;
  const p = x as Record<string, unknown>;
  return (
    typeof p.id === "string" && p.id.length > 0 && p.id.length <= 80 &&
    typeof p.name === "string" && p.name.length > 0 && p.name.length <= MAX_NAME &&
    typeof p.createdAt === "number" && Number.isFinite(p.createdAt) &&
    (p.favorite === undefined || typeof p.favorite === "boolean") &&
    isValidSearch(p.search)
  );
}

export function exportPresetsToFile(ids?: string[]): PresetExportFile {
  const all = safeRead();
  const chosen = ids && ids.length ? all.filter((p) => ids.includes(p.id)) : all;
  return {
    schema: "neertracker.audit-presets",
    version: SCHEMA_VERSION,
    exportedAt: Date.now(),
    presets: chosen,
  };
}

export function serializePresetsJson(ids?: string[]): string {
  return JSON.stringify(exportPresetsToFile(ids), null, 2);
}

export type ImportResult = { imported: number; skipped: number; errors: string[] };

export function importPresetsFromJson(raw: string, opts: { rename?: boolean } = {}): ImportResult {
  const errors: string[] = [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { imported: 0, skipped: 0, errors: ["Arquivo inválido: JSON malformado"] };
  }
  if (!parsed || typeof parsed !== "object") {
    return { imported: 0, skipped: 0, errors: ["Arquivo inválido: estrutura inesperada"] };
  }
  const file = parsed as Partial<PresetExportFile>;
  if (file.schema !== "neertracker.audit-presets") {
    return { imported: 0, skipped: 0, errors: ["Arquivo não é um preset válido do NeerTracker"] };
  }
  if (typeof file.version !== "number" || file.version > SCHEMA_VERSION) {
    return { imported: 0, skipped: 0, errors: [`Versão de schema não suportada: ${String(file.version)}`] };
  }
  if (!Array.isArray(file.presets)) {
    return { imported: 0, skipped: 0, errors: ["Arquivo inválido: 'presets' ausente"] };
  }
  const list = safeRead();
  const existingNames = new Set(list.map((p) => p.name));
  let imported = 0;
  let skipped = 0;
  for (const raw of file.presets) {
    if (list.length >= MAX_PRESETS) {
      errors.push(`Limite de ${MAX_PRESETS} presets atingido — importação interrompida`);
      break;
    }
    if (!isValidPreset(raw)) {
      skipped++;
      errors.push("Preset ignorado: falhou validação de schema");
      continue;
    }
    let name = raw.name;
    if (existingNames.has(name)) {
      if (opts.rename) {
        let i = 2;
        let candidate = `${name} (importado)`.slice(0, MAX_NAME);
        while (existingNames.has(candidate)) {
          candidate = `${name} (importado ${i++})`.slice(0, MAX_NAME);
        }
        name = candidate;
      } else {
        skipped++;
        continue;
      }
    }
    const copy: AuditPreset = {
      id: genId(),
      name,
      createdAt: Date.now(),
      favorite: !!raw.favorite,
      search: sanitizeForPreset(raw.search as Record<string, unknown>),
    };
    list.push(copy);
    existingNames.add(name);
    imported++;
  }
  safeWrite(list);
  return { imported, skipped, errors };
}

// ---- Share via link (payload no hash — não vaza no referer HTTP) ----

const SHARE_MAX_BYTES = 8_000;
const DEFAULT_SHARE_EXPIRY_MS = 7 * 24 * 60 * 60 * 1000; // 7 dias

function b64urlEncode(s: string): string {
  const bytes = new TextEncoder().encode(s);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function b64urlDecode(s: string): string {
  const pad = s.length % 4 === 0 ? "" : "=".repeat(4 - (s.length % 4));
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + pad);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}
function b64urlDecodeBytes(s: string): Uint8Array {
  const pad = s.length % 4 === 0 ? "" : "=".repeat(4 - (s.length % 4));
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + pad);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}
function b64urlEncodeBytes(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function deriveKey(password: string, salt: Uint8Array): Promise<CryptoKey> {
  const baseKey = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: salt as BufferSource, iterations: 150_000, hash: "SHA-256" },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

async function encryptWithPassword(plaintext: string, password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(password, salt);
  const ct = new Uint8Array(await crypto.subtle.encrypt(
    { name: "AES-GCM", iv }, key, new TextEncoder().encode(plaintext),
  ));
  const out = new Uint8Array(1 + 16 + 12 + ct.length);
  out[0] = 1;
  out.set(salt, 1);
  out.set(iv, 17);
  out.set(ct, 29);
  return b64urlEncodeBytes(out);
}

async function decryptWithPassword(encoded: string, password: string): Promise<string | null> {
  try {
    const bytes = b64urlDecodeBytes(encoded);
    if (bytes[0] !== 1 || bytes.length < 29) return null;
    const salt = bytes.slice(1, 17);
    const iv = bytes.slice(17, 29);
    const ct = bytes.slice(29);
    const key = await deriveKey(password, salt);
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ct);
    return new TextDecoder().decode(pt);
  } catch {
    return null;
  }
}

export type BuildShareLinkOptions = {
  origin?: string;
  path?: string;
  expiresInMs?: number | null; // null desativa expiração; default 7 dias
  password?: string;
};

export type BuildShareLinkResult = {
  url: string;
  bytes: number;
  truncated: boolean;
  token: string;
  expiresAt: number | null;
  hasPassword: boolean;
};

export async function buildPresetShareLink(
  ids: string[],
  opts: BuildShareLinkOptions = {},
): Promise<BuildShareLinkResult> {
  const origin = opts.origin ?? (typeof window !== "undefined" ? window.location.origin : "http://localhost");
  const path = opts.path ?? "/admin/audit-sensitive";
  const file = exportPresetsToFile(ids);
  const json = JSON.stringify(file);
  const bytes = new TextEncoder().encode(json).length;
  const truncated = bytes > SHARE_MAX_BYTES;
  if (truncated) {
    throw new Error(`Payload de compartilhamento excede ${SHARE_MAX_BYTES} bytes (${bytes}). Exporte via arquivo JSON.`);
  }
  const token = `lnk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  const expiresInMs = opts.expiresInMs === null ? null : (opts.expiresInMs ?? DEFAULT_SHARE_EXPIRY_MS);
  const expiresAt = expiresInMs && expiresInMs > 0 ? Date.now() + expiresInMs : null;
  const hasPassword = !!opts.password;
  const payload = hasPassword ? await encryptWithPassword(json, opts.password!) : b64urlEncode(json);
  const params = [
    `${hasPassword ? "epresets" : "presets"}=${payload}`,
    `t=${token}`,
  ];
  if (expiresAt) params.push(`e=${expiresAt.toString(36)}`);
  const url = `${origin}${path}#${params.join("&")}`;
  recordShareLink({
    id: token,
    createdAt: Date.now(),
    presetIds: file.presets.map((p) => p.id),
    presetNames: file.presets.map((p) => p.name),
    bytes,
    expiresAt,
    hasPassword,
  });
  return { url, bytes, truncated, token, expiresAt, hasPassword };
}

export type ParsedShareHash =
  | { kind: "plain"; file: PresetExportFile; token?: string; expiresAt: number | null }
  | { kind: "encrypted"; encoded: string; token?: string; expiresAt: number | null }
  | { kind: "invalid"; reason: "malformed" | "revoked" | "expired" | "schema" };

function readHashParam(hash: string, name: string): string | undefined {
  const m = hash.match(new RegExp(`(?:^#|&)${name}=([^&]+)`));
  return m?.[1];
}

export function inspectPresetShareHash(hash: string): ParsedShareHash {
  const token = readHashParam(hash, "t");
  const expStr = readHashParam(hash, "e");
  const expiresAt = expStr ? parseInt(expStr, 36) : null;
  if (token) {
    const rec = readShareLinks().find((x) => x.id === token);
    if (rec?.revoked) return { kind: "invalid", reason: "revoked" };
  }
  if (expiresAt && Number.isFinite(expiresAt) && expiresAt < Date.now()) {
    return { kind: "invalid", reason: "expired" };
  }
  const encEncrypted = readHashParam(hash, "epresets");
  if (encEncrypted) return { kind: "encrypted", encoded: encEncrypted, token, expiresAt };
  const encPlain = readHashParam(hash, "presets");
  if (!encPlain) return { kind: "invalid", reason: "malformed" };
  try {
    const json = b64urlDecode(encPlain);
    if (new TextEncoder().encode(json).length > SHARE_MAX_BYTES) return { kind: "invalid", reason: "malformed" };
    const parsed = JSON.parse(json) as PresetExportFile;
    if (parsed.schema !== "neertracker.audit-presets") return { kind: "invalid", reason: "schema" };
    if (!Array.isArray(parsed.presets)) return { kind: "invalid", reason: "schema" };
    if (!parsed.presets.every(isValidPreset)) return { kind: "invalid", reason: "schema" };
    return { kind: "plain", file: parsed, token, expiresAt };
  } catch {
    return { kind: "invalid", reason: "malformed" };
  }
}

export function parsePresetShareHash(hash: string): PresetExportFile | null {
  const r = inspectPresetShareHash(hash);
  return r.kind === "plain" ? r.file : null;
}

export async function importPresetsFromShareLink(
  hash: string,
  opts: { rename?: boolean; password?: string } = {},
): Promise<ImportResult> {
  const info = inspectPresetShareHash(hash);
  if (info.kind === "invalid") {
    const reasonMsg =
      info.reason === "expired" ? "Link expirado" :
      info.reason === "revoked" ? "Link revogado" :
      info.reason === "schema"  ? "Payload com schema inválido" :
      "Link malformado";
    return { imported: 0, skipped: 0, errors: [reasonMsg] };
  }
  let json: string;
  if (info.kind === "encrypted") {
    if (!opts.password) return { imported: 0, skipped: 0, errors: ["Senha obrigatória para este link"] };
    const dec = await decryptWithPassword(info.encoded, opts.password);
    if (!dec) return { imported: 0, skipped: 0, errors: ["Senha incorreta ou payload corrompido"] };
    try {
      const parsed = JSON.parse(dec) as PresetExportFile;
      if (parsed.schema !== "neertracker.audit-presets" || !Array.isArray(parsed.presets) || !parsed.presets.every(isValidPreset)) {
        return { imported: 0, skipped: 0, errors: ["Payload com schema inválido"] };
      }
      json = JSON.stringify(parsed);
    } catch {
      return { imported: 0, skipped: 0, errors: ["Payload corrompido"] };
    }
  } else {
    json = JSON.stringify(info.file);
  }
  return importPresetsFromJson(json, opts);
}

// ---- Share link registry (best-effort local revocation) ----

const LINK_KEY = "neertracker.admin.sensitive.shareLinks.v1";
const MAX_LINKS = 50;

export type ShareLinkRecord = {
  id: string;
  createdAt: number;
  presetIds: string[];
  presetNames: string[];
  bytes: number;
  revoked?: boolean;
  revokedAt?: number;
  expiresAt?: number | null;
  hasPassword?: boolean;
};

function readShareLinks(): ShareLinkRecord[] {
  try {
    const r = localStorage.getItem(LINK_KEY);
    return r ? (JSON.parse(r) as ShareLinkRecord[]) : [];
  } catch { return []; }
}
function writeShareLinks(l: ShareLinkRecord[]): void {
  try { localStorage.setItem(LINK_KEY, JSON.stringify(l.slice(-MAX_LINKS))); } catch { /* noop */ }
}
function recordShareLink(rec: ShareLinkRecord): void {
  const list = readShareLinks();
  list.push(rec);
  writeShareLinks(list);
}

export function listShareLinks(): ShareLinkRecord[] {
  return readShareLinks().sort((a, b) => b.createdAt - a.createdAt);
}

export function shareLinkStatus(rec: ShareLinkRecord): "expired" | "revoked" | "active" {
  if (rec.revoked) return "revoked";
  if (rec.expiresAt && rec.expiresAt < Date.now()) return "expired";
  return "active";
}

export function revokeShareLink(id: string): boolean {
  const list = readShareLinks();
  const rec = list.find((x) => x.id === id);
  if (!rec || rec.revoked) return false;
  rec.revoked = true;
  rec.revokedAt = Date.now();
  writeShareLinks(list);
  return true;
}

export function deleteShareLinkRecord(id: string): void {
  writeShareLinks(readShareLinks().filter((x) => x.id !== id));
}

// ---- Snapshot / restore (undo para ações em lote) ----

export function snapshotPresets(): AuditPreset[] {
  return safeRead();
}

export function restorePresets(list: AuditPreset[]): void {
  safeWrite(list.slice(0, MAX_PRESETS));
}
