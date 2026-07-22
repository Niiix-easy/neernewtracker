/**
 * Helpers de validação de downloads Playwright: MIME, extensão, limites
 * de tamanho e magic bytes. Rode ANTES de parsear o conteúdo — falhar
 * cedo dá mensagens mais úteis do que quebrar no parser.
 */
import { expect, type Download } from "@playwright/test";
import { readFile, stat } from "node:fs/promises";

/** Assinaturas mínimas por tipo. */
const MAGIC = {
  pdf: (buf: Buffer) => buf.slice(0, 5).toString("latin1") === "%PDF-",
  json: (buf: Buffer) => {
    const s = buf.toString("utf8").trimStart();
    return s.startsWith("{") || s.startsWith("[");
  },
  csv: (buf: Buffer) => {
    // BOM opcional + primeira linha printable
    const s = buf.toString("utf8").replace(/^\uFEFF/, "");
    return /^[\x09\x20-\x7e#]/.test(s);
  },
} as const;

const MIME = {
  pdf: ["application/pdf"],
  json: ["application/json", "application/octet-stream"],
  csv: ["text/csv", "application/csv", "application/octet-stream", "text/plain"],
} as const;

export type ExpectedKind = keyof typeof MAGIC;

export interface DownloadCheckOptions {
  kind: ExpectedKind;
  /** Tamanho mínimo aceitável em bytes (default 32). */
  minBytes?: number;
  /** Tamanho máximo em bytes (default 20 MiB). */
  maxBytes?: number;
}

/**
 * Valida MIME/extensão/tamanho/magic bytes e devolve o buffer + path.
 * Falha com `expect` — chame antes de qualquer parse específico.
 */
export async function assertDownloadEnvelope(
  dl: Download,
  opts: DownloadCheckOptions,
): Promise<{ path: string; buffer: Buffer; name: string }> {
  const { kind, minBytes = 32, maxBytes = 20 * 1024 * 1024 } = opts;
  const name = dl.suggestedFilename();

  // extensão
  expect(name.toLowerCase(), `extensão .${kind}`).toMatch(new RegExp(`\\.${kind}$`));

  // MIME segundo header do response, quando disponível
  const headers = (await dl.page().context().request.storageState().catch(() => null)) && null; // no-op
  const suggestedMime = (dl as unknown as { _response?: { headers?: Record<string, string> } })
    ._response?.headers?.["content-type"];
  if (suggestedMime) {
    const bare = suggestedMime.split(";")[0].trim().toLowerCase();
    expect(MIME[kind], `MIME ${bare} ∈ ${MIME[kind].join("|")}`).toContain(bare);
  }

  // path + tamanho
  const p = await dl.path();
  if (!p) throw new Error("download sem path (browser context fechou?)");
  const st = await stat(p);
  expect(st.size, `tamanho ≥ ${minBytes}b`).toBeGreaterThanOrEqual(minBytes);
  expect(st.size, `tamanho ≤ ${maxBytes}b`).toBeLessThanOrEqual(maxBytes);

  // magic bytes
  const buffer = await readFile(p);
  expect(MAGIC[kind](buffer), `magic bytes de .${kind}`).toBe(true);

  return { path: p, buffer, name };
}
