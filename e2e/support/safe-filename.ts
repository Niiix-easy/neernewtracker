/**
 * Mirror do `safeFilename` de `src/components/admin/bg-csv-history-panel.tsx`.
 *
 * Reproduzido no suite de E2E porque a implementação de produção vive dentro
 * de um módulo TSX que importa React/hooks — importar direto em Node quebra
 * o transformer do Playwright. Mantenha os dois em sincronia; há teste
 * unitário garantindo o comportamento do original (safe-filename.test.ts)
 * e specs E2E cruzando expected vs suggestedFilename com este helper.
 */
export function safeFilename(name: string, maxLen = 200): string {
  const cleaned = String(name)
    // eslint-disable-next-line no-control-regex
    .replace(/[\\/:*?"<>|\x00-\x1f\x7f]/g, "_")
    .replace(/_+/g, "_")
    .replace(/^[._-]+/, "")
    .trim();
  const safe = cleaned.length > 0 ? cleaned : "download";
  if (safe.length <= maxLen) return safe;
  let h = 5381;
  for (let i = 0; i < safe.length; i++) h = ((h << 5) + h + safe.charCodeAt(i)) | 0;
  const hash = (h >>> 0).toString(36).padStart(7, "0").slice(0, 7);
  const dot = safe.lastIndexOf(".");
  if (dot > 0 && safe.length - dot <= 10) {
    const ext = safe.slice(dot);
    const suffix = `~${hash}${ext}`;
    return safe.slice(0, Math.max(1, maxLen - suffix.length)) + suffix;
  }
  const suffix = `~${hash}`;
  return safe.slice(0, Math.max(1, maxLen - suffix.length)) + suffix;
}
