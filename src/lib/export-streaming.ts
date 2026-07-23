/**
 * Export JSON por chunking — evita segurar uma string única gigante na heap.
 * Estratégia: `JSON.stringify` cada entry individualmente e concatena via
 * `Blob` para que o navegador possa manter os segmentos em disco/páginas.
 * Retorna `fallback` se o payload estimado exceder o limite, para o chamador
 * migrar para background CSV.
 */

export const PAYLOAD_HARD_LIMIT_BYTES = 50 * 1024 * 1024; // 50MB

/**
 * Retorna o limite efetivo em bytes. Pode ser sobrescrito por
 * `globalThis.__auditStreamPayloadLimit` para forçar fallback em testes E2E.
 */
export function getPayloadLimitBytes(): number {
  const override = (globalThis as { __auditStreamPayloadLimit?: number })
    .__auditStreamPayloadLimit;
  return typeof override === "number" && override > 0 ? override : PAYLOAD_HARD_LIMIT_BYTES;
}

export type StreamProgress = { processed: number; total: number };

export type StreamJsonOptions<T, E> = {
  items: T[];
  header: Record<string, unknown>; // metadados (total, exported, correlationId, filters, …)
  buildEntry: (item: T) => E;
  chunkSize?: number;
  filename: string;
  onProgress?: (p: StreamProgress) => void;
  /** Se acionado, aborta o streaming antes de gerar o Blob/download. */
  signal?: AbortSignal;
};

export class StreamAbortError extends Error {
  constructor() { super("Streaming JSON cancelado pelo usuário"); this.name = "StreamAbortError"; }
}

export type StreamJsonResult =
  | { status: "success"; bytes: number; chunks: number }
  | { status: "fallback"; estimatedBytes: number }
  | { status: "cancelled"; processed: number; total: number };

/**
 * Estima bytes com base em amostra (primeiros 32 items × média) — barato e
 * conservador. Se estimativa > limite, retorna `fallback` sem alocar mais.
 */
function estimatePayloadBytes(sample: unknown[], total: number): number {
  if (sample.length === 0) return 512;
  let sum = 0;
  for (const s of sample) {
    try { sum += JSON.stringify(s).length; } catch { sum += 512; }
  }
  const avg = sum / sample.length;
  // fator de 1.15 para incluir vírgulas + wrapper + margem.
  return Math.ceil(avg * total * 1.15) + 2048;
}

export async function streamJsonExport<T, E>(
  opts: StreamJsonOptions<T, E>,
): Promise<StreamJsonResult> {
  const { items, header, buildEntry, chunkSize = 1000, filename, onProgress, signal } = opts;
  const limitBytes = getPayloadLimitBytes();

  const checkAborted = (processed: number): StreamJsonResult | null => {
    if (signal?.aborted) return { status: "cancelled", processed, total: items.length };
    return null;
  };
  const aborted0 = checkAborted(0);
  if (aborted0) return aborted0;

  // Pré-check de tamanho estimado.
  const sample = items.slice(0, Math.min(32, items.length)).map(buildEntry);
  const estimated = estimatePayloadBytes(sample, items.length);
  if (estimated > limitBytes) {
    return { status: "fallback", estimatedBytes: estimated };
  }

  const parts: BlobPart[] = [];
  const headerText = JSON.stringify(header);
  const openWrapper = headerText.slice(0, -1) + (headerText === "{}" ? '"entries":[' : ',"entries":[');
  parts.push(openWrapper);

  let first = true;
  let buf = "";
  const flush = () => {
    if (buf.length > 0) {
      parts.push(buf);
      buf = "";
    }
  };

  onProgress?.({ processed: 0, total: items.length });
  for (let i = 0; i < items.length; i++) {
    const entryJson = JSON.stringify(buildEntry(items[i]));
    buf += first ? entryJson : "," + entryJson;
    first = false;
    if ((i + 1) % chunkSize === 0) {
      flush();
      onProgress?.({ processed: i + 1, total: items.length });
      // yield para a UI (mantém a página responsiva em datasets grandes).
      // eslint-disable-next-line no-await-in-loop
      await new Promise<void>((r) => setTimeout(r, 0));
      const aborted = checkAborted(i + 1);
      if (aborted) return aborted;
    }
  }
  flush();
  parts.push("]}");
  onProgress?.({ processed: items.length, total: items.length });

  const abortedFinal = checkAborted(items.length);
  if (abortedFinal) return abortedFinal;

  const blob = new Blob(parts, { type: "application/json" });
  if (blob.size > limitBytes) {
    return { status: "fallback", estimatedBytes: blob.size };
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);

  return { status: "success", bytes: blob.size, chunks: parts.length };
}
