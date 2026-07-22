/**
 * Verificações de envelope no nível do Response Playwright — validam
 * `Content-Type` e `Content-Disposition` ANTES de ler o corpo do
 * download. Rode contra `page.waitForResponse(...)` ou contra o response
 * associado ao download; blob URLs (a: href="blob:...") não geram
 * response HTTP e o helper vira no-op silencioso (retorna `null`).
 *
 * Serve para pegar regressões em cada browser (Chromium/Firefox/WebKit)
 * onde o servidor pode negociar MIME/encoding de forma diferente e o
 * conteúdo em disco ainda parecer OK.
 */
import { expect, type Response as PWResponse, type APIResponse } from "@playwright/test";

export type ExpectedKind = "pdf" | "csv" | "json";

const ALLOWED_MIME: Record<ExpectedKind, string[]> = {
  pdf: ["application/pdf"],
  csv: ["text/csv", "application/csv", "text/plain", "application/octet-stream"],
  json: ["application/json", "application/octet-stream"],
};

async function getHeaders(
  resp: PWResponse | APIResponse,
): Promise<Record<string, string>> {
  const asAny = resp as unknown as {
    headers?: () => Record<string, string> | Promise<Record<string, string>>;
  };
  const raw = await Promise.resolve(asAny.headers?.() ?? {});
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) out[k.toLowerCase()] = v;
  return out;
}

export interface ResponseEnvelopeResult {
  contentType: string;
  contentDisposition: string | null;
  filename: string | null;
}

/**
 * Valida headers da resposta. Falha via `expect` se `Content-Type` não
 * couber no `kind`, se `Content-Disposition` (quando presente) não for
 * `attachment`, ou se o filename anunciado não bater com `expectedFilename`
 * (quando fornecido). Retorna os headers normalizados.
 */
export async function assertResponseEnvelope(
  resp: PWResponse | APIResponse,
  kind: ExpectedKind,
  opts: { expectedFilename?: string } = {},
): Promise<ResponseEnvelopeResult> {
  const headers = await getHeaders(resp);
  const contentType = headers["content-type"] ?? "";
  const contentDisposition = headers["content-disposition"] ?? null;

  const bare = contentType.split(";")[0].trim().toLowerCase();
  expect(
    ALLOWED_MIME[kind],
    `response Content-Type "${bare}" ∈ ${ALLOWED_MIME[kind].join("|")}`,
  ).toContain(bare);

  let filename: string | null = null;
  if (contentDisposition) {
    expect(
      contentDisposition.toLowerCase(),
      'Content-Disposition anuncia "attachment"',
    ).toContain("attachment");
    const star = contentDisposition.match(/filename\*\s*=\s*[^']+''([^;]+)/i);
    if (star) {
      try {
        filename = decodeURIComponent(star[1].trim());
      } catch {
        filename = star[1].trim();
      }
    } else {
      const quoted = contentDisposition.match(/filename\s*=\s*"((?:[^"\\]|\\.)*)"/i);
      const bare2 = contentDisposition.match(/filename\s*=\s*([^;]+)/i);
      filename = quoted ? quoted[1].replace(/\\(.)/g, "$1") : bare2 ? bare2[1].trim() : null;
    }
    if (opts.expectedFilename && filename) {
      expect(filename, `Content-Disposition filename === "${opts.expectedFilename}"`).toBe(
        opts.expectedFilename,
      );
    }
  }

  return { contentType, contentDisposition, filename };
}
