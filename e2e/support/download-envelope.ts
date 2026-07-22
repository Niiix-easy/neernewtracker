/**
 * Helpers de validação de downloads Playwright: MIME, extensão, limites
 * de tamanho e magic bytes. Rode ANTES de parsear o conteúdo — falhar
 * cedo dá mensagens mais úteis do que quebrar no parser.
 *
 * Também expõe validadores específicos por tipo:
 *   • assertPdfContent      — trailer %%EOF + extração textual
 *   • assertPdfSummaryContent — header/seções/status/reason na ordem canônica
 *   • assertCsvEncoding     — UTF-8 (com/sem BOM), normaliza CR/LF, sem lixo
 *                             antes do primeiro "# " ou "section"
 *   • assertAttachmentFilename — checa Content-Disposition (quando presente,
 *     ex. downloads via HTTP) e o suggestedFilename() do browser (blobs).
 */
import {
  expect,
  type Download,
  type TestInfo,
  type Response as PWResponse,
  type APIResponse,
} from "@playwright/test";
import { readFile, stat } from "node:fs/promises";
import { SUMMARY_REPORT } from "./summary-report-labels";
import { attachEnvelopeArtifacts } from "./artifact-attach";

/**
 * Wrapper de `assertDownloadEnvelope` que, em caso de falha, anexa o
 * arquivo baixado + `envelope-<kind>.json` (Content-Type, Content-Disposition,
 * MD5, SHA-256) ao TestInfo antes de relançar o erro. Preferido em specs
 * que precisam de diagnóstico rico cross-browser.
 */
export async function assertEnvelopeWithArtifacts(
  testInfo: TestInfo,
  dl: Download,
  opts: DownloadCheckOptions,
  response?: PWResponse | APIResponse | null,
): Promise<{ path: string; buffer: Buffer; name: string }> {
  try {
    return await assertDownloadEnvelope(dl, opts);
  } catch (error) {
    await attachEnvelopeArtifacts(testInfo, {
      dl,
      kind: opts.kind,
      response: response ?? null,
      error,
    });
    throw error;
  }
}

/** Assinaturas mínimas por tipo. */
const MAGIC = {
  pdf: (buf: Buffer) => buf.slice(0, 5).toString("latin1") === "%PDF-",
  json: (buf: Buffer) => {
    const s = buf.toString("utf8").trimStart();
    return s.startsWith("{") || s.startsWith("[");
  },
  csv: (buf: Buffer) => {
    const s = buf.toString("utf8").replace(/^\uFEFF/, "");
    // eslint-disable-next-line no-control-regex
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
  minBytes?: number;
  maxBytes?: number;
}

/** Lê o header content-type do response subjacente ao download, se existir. */
function responseContentType(dl: Download): string | undefined {
  return (dl as unknown as { _response?: { headers?: Record<string, string> } })
    ._response?.headers?.["content-type"];
}

/** Lê Content-Disposition do response subjacente, se existir. */
function responseContentDisposition(dl: Download): string | undefined {
  return (dl as unknown as { _response?: { headers?: Record<string, string> } })
    ._response?.headers?.["content-disposition"];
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

  expect(name.toLowerCase(), `extensão .${kind}`).toMatch(new RegExp(`\\.${kind}$`));

  const suggestedMime = responseContentType(dl);
  if (suggestedMime) {
    const bare = suggestedMime.split(";")[0].trim().toLowerCase();
    expect(MIME[kind], `MIME ${bare} ∈ ${MIME[kind].join("|")}`).toContain(bare);
  }

  const p = await dl.path();
  if (!p) throw new Error("download sem path (browser context fechou?)");
  const st = await stat(p);
  expect(st.size, `tamanho ≥ ${minBytes}b`).toBeGreaterThanOrEqual(minBytes);
  expect(st.size, `tamanho ≤ ${maxBytes}b`).toBeLessThanOrEqual(maxBytes);

  const buffer = await readFile(p);
  expect(MAGIC[kind](buffer), `magic bytes de .${kind}`).toBe(true);

  return { path: p, buffer, name };
}

// ─────────────────────────────────────────────────────────────
// PDF
// ─────────────────────────────────────────────────────────────

/** Extrai texto (`(...) Tj`) e valida trailer %%EOF. */
export function assertPdfContent(buffer: Buffer): { text: string } {
  const s = buffer.toString("latin1");
  // Trailer obrigatório do PDF — falhar aqui indica arquivo truncado.
  expect(s.trimEnd().endsWith("%%EOF"), 'trailer "%%EOF" presente').toBe(true);
  const chunks: string[] = [];
  const re = /\(((?:\\.|[^()\\])*)\)\s*Tj/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) chunks.push(m[1].replace(/\\(.)/g, "$1"));
  const text = chunks.join(" ");
  expect(text.length, "PDF contém texto extraível").toBeGreaterThan(0);
  return { text };
}

export interface PdfSummaryExpectations {
  jobId: string;
  /** ISO/date/simples — precisa aparecer no header. */
  from?: string;
  to?: string;
  /** Reasons filtrados; todos precisam aparecer com contagem numérica. */
  reasons?: string[];
}

/**
 * Valida no texto do PDF: header EXATO, seções "Status" antes de "Reason",
 * linhas de status na ordem canônica (SUMMARY_REPORT.statusOrder), e cada
 * reason listado aparece com contagem numérica adjacente.
 */
export function assertPdfSummaryContent(
  text: string,
  exp: PdfSummaryExpectations,
): void {
  expect(text, "título canônico do PDF").toContain(SUMMARY_REPORT.headerTitle);
  expect(text, `jobId "${exp.jobId}" impresso`).toContain(exp.jobId);
  if (exp.from) expect(text).toContain(exp.from);
  if (exp.to) expect(text).toContain(exp.to);

  const idxStatus = text.indexOf(SUMMARY_REPORT.statusSectionLabel);
  const idxReason = text.indexOf(SUMMARY_REPORT.reasonSectionLabel);
  expect(idxStatus, 'seção "Status" presente').toBeGreaterThanOrEqual(0);
  expect(idxReason, 'seção "Reason" presente').toBeGreaterThanOrEqual(0);
  expect(idxStatus, '"Status" antes de "Reason"').toBeLessThan(idxReason);

  const statusBlock = text.slice(idxStatus, idxReason);
  let cursor = 0;
  for (const key of SUMMARY_REPORT.statusOrder) {
    const at = statusBlock.indexOf(key, cursor);
    expect(at, `status "${key}" em ordem canônica`).toBeGreaterThanOrEqual(0);
    expect(statusBlock.slice(at, at + 40)).toMatch(/\d+/);
    cursor = at + key.length;
  }

  if (exp.reasons && exp.reasons.length > 0) {
    const reasonBlock = text.slice(idxReason);
    for (const r of exp.reasons) {
      const idx = reasonBlock.indexOf(r);
      expect(idx, `reason "${r}" na seção Reason`).toBeGreaterThanOrEqual(0);
      expect(reasonBlock.slice(idx, idx + 40)).toMatch(/\d+/);
    }
  }
}

// ─────────────────────────────────────────────────────────────
// CSV
// ─────────────────────────────────────────────────────────────

export interface CsvEncodingResult {
  /** Texto UTF-8 decodificado, com BOM removido e line-endings normalizados para LF. */
  text: string;
  /** True quando o buffer começa com o BOM UTF-8 (EF BB BF). */
  hasBom: boolean;
  /** True quando a fonte usava CRLF (\r\n) — normalizado para \n em `text`. */
  hadCrlf: boolean;
}

/**
 * Valida encoding do CSV baixado:
 *   • Decodifica como UTF-8 estrito (rejeita bytes inválidos)
 *   • Aceita BOM UTF-8 opcional (EF BB BF)
 *   • Normaliza CRLF/CR para LF e devolve `hadCrlf` para o chamador
 *   • Rejeita bytes de controle antes do primeiro "# " (metadata) ou "section" (header)
 *   • Confirma que a primeira linha útil é o metadata ("# ") ou o header CSV canônico
 */
export function assertCsvEncoding(buffer: Buffer): CsvEncodingResult {
  const hasBom =
    buffer.length >= 3 &&
    buffer[0] === 0xef &&
    buffer[1] === 0xbb &&
    buffer[2] === 0xbf;
  const body = hasBom ? buffer.subarray(3) : buffer;

  // UTF-8 estrito — a API do Node throw quando fatal:true encontra bytes inválidos.
  let decoded: string;
  try {
    decoded = new TextDecoder("utf-8", { fatal: true }).decode(body);
  } catch (e) {
    throw new Error(`CSV não é UTF-8 válido: ${(e as Error).message}`);
  }

  const hadCrlf = /\r\n/.test(decoded) || /\r(?!\n)/.test(decoded);
  const text = decoded.replace(/\r\n/g, "\n").replace(/\r/g, "\n");

  // Antes da primeira linha "útil" só aceitamos whitespace ASCII (LF/tab/space).
  // Bytes de controle "de sujeira" (NULs, escapes, form-feeds etc.) falham aqui.
  const firstLineBreak = text.indexOf("\n");
  const firstLine = firstLineBreak >= 0 ? text.slice(0, firstLineBreak) : text;
  // eslint-disable-next-line no-control-regex
  const CTRL = /[\x00-\x08\x0b-\x1f\x7f]/;
  expect(CTRL.test(firstLine), "sem caracteres de controle na primeira linha").toBe(false);

  const trimmedStart = text.replace(/^[\s\ufeff]+/, "");
  const startsWithMeta = trimmedStart.startsWith("# ");
  const startsWithHeader = trimmedStart.startsWith(SUMMARY_REPORT.csvHeader.join(","));
  expect(
    startsWithMeta || startsWithHeader,
    'CSV começa com "# " (metadados) ou header canônico',
  ).toBe(true);

  return { text, hasBom, hadCrlf };
}

// ─────────────────────────────────────────────────────────────
// Filename / Content-Disposition
// ─────────────────────────────────────────────────────────────

/** Parse RFC-6266 do header (aceita `filename="..."` e `filename*=UTF-8''...`). */
function parseContentDispositionFilename(cd: string): string | null {
  // filename*=UTF-8''<pct-encoded>
  const starMatch = cd.match(/filename\*\s*=\s*[^']+''([^;]+)/i);
  if (starMatch) {
    try {
      return decodeURIComponent(starMatch[1].trim());
    } catch {
      /* fallthrough */
    }
  }
  const quoted = cd.match(/filename\s*=\s*"((?:[^"\\]|\\.)*)"/i);
  if (quoted) return quoted[1].replace(/\\(.)/g, "$1");
  const bare = cd.match(/filename\s*=\s*([^;]+)/i);
  if (bare) return bare[1].trim();
  return null;
}

/**
 * Confere que o nome de arquivo do download bate com `expected`:
 *   • sempre confere `dl.suggestedFilename()` (fonte para downloads via blob)
 *   • se o response HTTP subjacente enviou `Content-Disposition`, confere
 *     também o filename anunciado por ele (deve ser attachment)
 *
 * Vale por browser porque tanto o attribute `<a download>` quanto o header
 * são resolvidos pelo Chromium/Firefox/WebKit sem transformar o nome.
 */
export function assertAttachmentFilename(dl: Download, expected: string): void {
  const suggested = dl.suggestedFilename();
  expect(suggested, `suggestedFilename === "${expected}"`).toBe(expected);
  // eslint-disable-next-line no-control-regex
  const FORBIDDEN = /[\\/:*?"<>|\x00-\x1f\x7f]/;
  expect(suggested, "filename sem chars reservados").not.toMatch(FORBIDDEN);
  expect(suggested.length, "filename ≤ 200 chars").toBeLessThanOrEqual(200);

  const cd = responseContentDisposition(dl);
  if (cd) {
    expect(cd.toLowerCase(), 'Content-Disposition anuncia "attachment"').toContain(
      "attachment",
    );
    const cdName = parseContentDispositionFilename(cd);
    expect(cdName, "Content-Disposition traz um filename parsável").not.toBeNull();
    if (cdName) expect(cdName, `Content-Disposition filename === "${expected}"`).toBe(expected);
  }
}
