/**
 * Normalização e validação dos parâmetros do deep-link do /admin/fiscal-sefaz.
 *
 * Objetivos:
 * - Detectar valores inválidos (charset/tipo) e devolver mensagens claras
 *   com a regra esperada — reutilizadas no banner da UI e nos testes.
 * - Normalizar `received` (o que veio) para logging seguro:
 *   - trim e truncamento de `deliveryId` (evita logs enormes),
 *   - mascaramento de caracteres não imprimíveis,
 *   - lower-case dos flags textuais para comparação.
 * - Nunca lança — sempre retorna um objeto estável.
 *
 * A UI usa `errors` para renderizar o banner e `received` (já
 * truncado/normalizado) no payload de auditoria enviado ao Cloud.
 */
export const DELIVERY_ID_RE = /^[A-Za-z0-9_\-:.]{1,128}$/;
export const DELIVERY_ID_MAX = 128;
/** Limite defensivo do valor cru antes de truncar para o log. */
export const DELIVERY_ID_LOG_MAX = 160;

export type FiscalDeepLinkRawParams = {
  deliveryId?: string | null;
  deliveryIdMode?: string | null;
  onlyErrors?: string | null;
};

export type FiscalDeepLinkNormalized = {
  errors: string[];
  /** Mapa dos params efetivamente recebidos (após normalize), pronto para audit. */
  received: Record<string, string>;
  /** Indica se cada campo problemático foi detectado. */
  invalid: { deliveryId: boolean; deliveryIdMode: boolean; onlyErrors: boolean };
  /** Valores seguros para popular o form (nunca null/undefined). */
  safe: {
    deliveryId: string;
    deliveryIdMode: "exact" | "contains";
    onlyErrors: boolean;
  };
};

const CONTROL_CHARS = /[\u0000-\u001F\u007F]/g;

function normalizeString(v: string | null | undefined, max: number): string {
  if (v == null) return "";
  // Remove chars de controle (evita quebra visual/log injection), mantém demais.
  const cleaned = v.replace(CONTROL_CHARS, "").trim();
  if (cleaned.length <= max) return cleaned;
  return `${cleaned.slice(0, max)}…`;
}

export function normalizeFiscalDeepLink(
  raw: FiscalDeepLinkRawParams,
  present: { deliveryId: boolean; deliveryIdMode: boolean; onlyErrors: boolean },
): FiscalDeepLinkNormalized {
  const errors: string[] = [];
  const received: Record<string, string> = {};
  const invalid = { deliveryId: false, deliveryIdMode: false, onlyErrors: false };

  // deliveryId
  let safeDelivery = "";
  if (present.deliveryId) {
    const original = raw.deliveryId ?? "";
    const normalizedForLog = normalizeString(original, DELIVERY_ID_LOG_MAX);
    received.deliveryId = normalizedForLog;
    const trimmed = original.replace(CONTROL_CHARS, "").trim();
    if (trimmed.length === 0) {
      errors.push(`deliveryId inválido — valor vazio ou apenas espaços não é permitido.`);
      invalid.deliveryId = true;
    } else if (!DELIVERY_ID_RE.test(trimmed)) {
      errors.push(
        `deliveryId inválido — permitido apenas letras, números, "-", "_", ":", "." (máx. ${DELIVERY_ID_MAX} chars).`,
      );
      invalid.deliveryId = true;
    } else {
      safeDelivery = trimmed;
    }
  }

  // deliveryIdMode
  let safeMode: "exact" | "contains" = "exact";
  if (present.deliveryIdMode) {
    const v = (raw.deliveryIdMode ?? "").toString();
    received.deliveryIdMode = normalizeString(v, 32);
    if (v === "exact" || v === "contains") {
      safeMode = v;
    } else {
      errors.push(`deliveryIdMode inválido — use "exact" ou "contains".`);
      invalid.deliveryIdMode = true;
    }
  }

  // onlyErrors
  let safeOnlyErr = false;
  if (present.onlyErrors) {
    const v = (raw.onlyErrors ?? "").toString();
    received.onlyErrors = normalizeString(v, 32);
    if (v === "true") safeOnlyErr = true;
    else if (v === "false") safeOnlyErr = false;
    else {
      errors.push(`onlyErrors inválido — use "true" ou "false".`);
      invalid.onlyErrors = true;
    }
  }

  return {
    errors,
    received,
    invalid,
    safe: {
      deliveryId: safeDelivery,
      deliveryIdMode: safeMode,
      onlyErrors: safeOnlyErr,
    },
  };
}

/** Lê params de uma URLSearchParams e roda a normalização. */
export function normalizeFiscalDeepLinkFromSearch(search: URLSearchParams): FiscalDeepLinkNormalized {
  return normalizeFiscalDeepLink(
    {
      deliveryId: search.get("deliveryId"),
      deliveryIdMode: search.get("deliveryIdMode"),
      onlyErrors: search.get("onlyErrors"),
    },
    {
      deliveryId: search.has("deliveryId"),
      deliveryIdMode: search.has("deliveryIdMode"),
      onlyErrors: search.has("onlyErrors"),
    },
  );
}
