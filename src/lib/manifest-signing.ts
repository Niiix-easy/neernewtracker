/**
 * Utilitários para assinatura e verificação de manifestos de exportação.
 *
 * - `sha256Hex`: hash SHA-256 hex de uma string (Web Crypto).
 * - `canonicalize`: JSON estável (keys ordenadas) para hash reprodutível.
 * - `buildManifest`: metadata do export (filters, sha256, totais, timestamps).
 * - `signShareState`: sig curto usado em links compartilháveis.
 * - `verifyShareState`: recompara o sig ao reabrir o link.
 */

export type ExportManifest = {
  schema_version: 1;
  correlation_id: string;
  generated_at: string;
  filters: Record<string, unknown>;
  format: "csv" | "json" | "xlsx" | "pdf";
  total_expected: number;
  total_delivered: number;
  consistent: boolean;
  resumed_from: number;
  sha256_data: string;
  sha256_manifest: string;
  integrity: { algo: "SHA-256"; scope: "rows_payload" };
};

export async function sha256Hex(input: string | ArrayBuffer | Uint8Array): Promise<string> {
  let data: ArrayBuffer;
  if (typeof input === "string") {
    const enc = new TextEncoder().encode(input);
    data = enc.buffer.slice(enc.byteOffset, enc.byteOffset + enc.byteLength) as ArrayBuffer;
  } else if (input instanceof Uint8Array) {
    data = input.buffer.slice(input.byteOffset, input.byteOffset + input.byteLength) as ArrayBuffer;
  } else {
    data = input;
  }
  const buf = await crypto.subtle.digest("SHA-256", data);
  const bytes = new Uint8Array(buf);
  let hex = "";
  for (const b of bytes) hex += b.toString(16).padStart(2, "0");
  return hex;
}

/** JSON com chaves ordenadas para hashes reprodutíveis entre execuções. */
export function canonicalize(value: unknown): string {
  const seen = new WeakSet();
  const walk = (v: unknown): unknown => {
    if (v === null || typeof v !== "object") return v;
    if (seen.has(v as object)) return null;
    seen.add(v as object);
    if (Array.isArray(v)) return v.map(walk);
    const obj = v as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(obj).sort()) out[k] = walk(obj[k]);
    return out;
  };
  return JSON.stringify(walk(value));
}

export async function buildManifest(params: {
  correlationId: string;
  filters: Record<string, unknown>;
  format: ExportManifest["format"];
  totalExpected: number;
  totalDelivered: number;
  resumedFrom: number;
  rowsCanonicalJson: string;
}): Promise<ExportManifest> {
  const sha256_data = await sha256Hex(params.rowsCanonicalJson);
  const manifest: Omit<ExportManifest, "sha256_manifest"> = {
    schema_version: 1,
    correlation_id: params.correlationId,
    generated_at: new Date().toISOString(),
    filters: params.filters,
    format: params.format,
    total_expected: params.totalExpected,
    total_delivered: params.totalDelivered,
    consistent: params.totalExpected === params.totalDelivered,
    resumed_from: params.resumedFrom,
    sha256_data,
    integrity: { algo: "SHA-256", scope: "rows_payload" },
  };
  const sha256_manifest = await sha256Hex(canonicalize(manifest));
  return { ...manifest, sha256_manifest };
}

/** Sig curto (12 hex) usado como query param `sig=` em links compartilháveis. */
export async function signShareState(state: Record<string, unknown>): Promise<string> {
  const full = await sha256Hex(canonicalize(state));
  return full.slice(0, 12);
}

export async function verifyShareState(
  state: Record<string, unknown>,
  expectedSig: string,
): Promise<boolean> {
  const actual = await signShareState(state);
  // timing-safe compare
  if (actual.length !== expectedSig.length) return false;
  let diff = 0;
  for (let i = 0; i < actual.length; i++) diff |= actual.charCodeAt(i) ^ expectedSig.charCodeAt(i);
  return diff === 0;
}
