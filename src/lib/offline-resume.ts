/**
 * Retomada segura de download offline: valida SHA-256 das páginas lidas do
 * IndexedDB. Se qualquer página estiver corrompida, remove o cache, registra
 * o evento `sha_mismatch` (via `recordOfflineEvent`) e devolve
 * `{ blocked: true }` para o chamador NÃO servir o download.
 */
import { loadAllPagesVerified, purgeCorrelation, type CachedPage } from "@/lib/offline-export-cache";
import { recordOfflineEvent } from "@/lib/offline-download-events.functions";

export type ResumeResult<T> =
  | { blocked: false; pages: CachedPage<T>[] }
  | { blocked: true; corrupted: Array<{ offset: number; expected?: string; actual: string }> };

export async function resumeVerifiedPages<T>(
  correlationId: string,
  filterSignature: string,
  meta: { format: "csv" | "json" | "xlsx" | "pdf" | "zip" | "other"; route?: string; filters?: Record<string, unknown> },
): Promise<ResumeResult<T>> {
  const { pages, corrupted } = await loadAllPagesVerified<T>(correlationId, filterSignature);
  if (corrupted.length > 0) {
    // Cache já foi limpo em loadAllPagesVerified — reforça purge do resto para
    // impedir retomadas parciais e registra o evento no backend.
    await purgeCorrelation(correlationId);
    try {
      await recordOfflineEvent({
        data: {
          correlationId,
          format: meta.format,
          phase: "sha_mismatch",
          route: meta.route ?? "",
          filters: (meta.filters ?? {}) as Record<string, unknown>,
          errorMessage: `SHA-256 divergente em ${corrupted.length} página(s): offsets ${corrupted.map((c) => c.offset).join(", ")}`,
        },
      });
    } catch { /* best-effort */ }
    return { blocked: true, corrupted };
  }
  return { blocked: false, pages };
}
