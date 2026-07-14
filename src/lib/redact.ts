/**
 * Redação de dados sensíveis client-side.
 *
 * Aplica em objetos (audit entries, payloads) mascarando valores cujas
 * chaves batem (case-insensitive, match parcial) com uma lista
 * configurável. A lista é persistida em localStorage e pode ser
 * editada pelo admin.
 *
 * Também detecta valores óbvios (JWT-like) e mascara.
 */
export const DEFAULT_REDACT_KEYS = [
  "password",
  "senha",
  "token",
  "secret",
  "authorization",
  "apikey",
  "api_key",
  "access_token",
  "refresh_token",
  "signature",
  "cpf",
  "cnpj",
  "cardnumber",
  "card_number",
  "cvv",
  "cvc",
];

const STORAGE_KEY = "neertracker.redact.keys";
const MASK = "[REDACTED]";
const JWT_LIKE = /^[A-Za-z0-9-_]{20,}\.[A-Za-z0-9-_]{20,}\.[A-Za-z0-9-_]{20,}$/;

export function loadRedactKeys(): string[] {
  if (typeof window === "undefined") return DEFAULT_REDACT_KEYS;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_REDACT_KEYS;
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return DEFAULT_REDACT_KEYS;
    return arr.filter((k) => typeof k === "string" && k.length > 0);
  } catch {
    return DEFAULT_REDACT_KEYS;
  }
}

export function saveRedactKeys(keys: string[]) {
  if (typeof window === "undefined") return;
  const clean = Array.from(new Set(keys.map((k) => k.trim().toLowerCase()).filter(Boolean)));
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(clean));
}

function shouldMaskKey(key: string, needles: string[]): boolean {
  const k = key.toLowerCase();
  return needles.some((n) => k.includes(n));
}

/** Redação profunda: preserva a forma do valor, apenas mascara valores. */
export function redactDeep<T>(value: T, keys: string[] = loadRedactKeys()): T {
  const needles = keys.map((k) => k.toLowerCase());
  const seen = new WeakSet<object>();

  const walk = (v: unknown, parentKey?: string): unknown => {
    if (v == null) return v;
    if (typeof v === "string") {
      if (parentKey && shouldMaskKey(parentKey, needles)) return MASK;
      if (JWT_LIKE.test(v)) return MASK;
      return v;
    }
    if (typeof v !== "object") {
      if (parentKey && shouldMaskKey(parentKey, needles)) return MASK;
      return v;
    }
    if (seen.has(v as object)) return "[Circular]";
    seen.add(v as object);
    if (Array.isArray(v)) return v.map((item) => walk(item, parentKey));
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
      if (shouldMaskKey(k, needles)) {
        out[k] = MASK;
      } else {
        out[k] = walk(val, k);
      }
    }
    return out;
  };

  return walk(value) as T;
}

/** Redação de string livre — usado em `before`/`after` do audit. */
export function redactString(value: string | null | undefined, keys: string[] = loadRedactKeys()): string {
  if (!value) return value ?? "";
  const needles = keys.map((k) => k.toLowerCase());
  // Se o próprio texto contém "key=value" com chave sensível → mascara valor
  const kvRegex = /([A-Za-z0-9_.-]+)\s*[:=]\s*("[^"]*"|'[^']*'|\S+)/g;
  const masked = value.replace(kvRegex, (full, k: string, v: string) =>
    shouldMaskKey(k, needles) ? `${k}=${MASK}` : full,
  );
  if (JWT_LIKE.test(masked.trim())) return MASK;
  return masked;
}
