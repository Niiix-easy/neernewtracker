/**
 * Anexa artefatos ricos ao TestInfo do Playwright quando uma validação de
 * envelope de download falha: salva o arquivo bruto (PDF/CSV/JSON) e um
 * relatório em JSON com Content-Type, Content-Disposition, MD5, SHA-256 e
 * o filename sugerido. Facilita diagnosticar regressões cross-browser sem
 * precisar re-executar localmente.
 *
 * Uso:
 *   try { await assertDownloadEnvelope(dl, opts); }
 *   catch (e) { await attachEnvelopeArtifacts(testInfo, { dl, kind, response }); throw e; }
 *
 * Ou via `assertEnvelopeWithArtifacts()` (wrapper de `download-envelope.ts`).
 */
import type { TestInfo, Download, APIResponse, Response as PWResponse } from "@playwright/test";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { extname } from "node:path";

export interface EnvelopeArtifactContext {
  dl: Download;
  kind: "pdf" | "csv" | "json";
  /** Response HTTP subjacente ao download, quando disponível. */
  response?: PWResponse | APIResponse | null;
  /** Erro que motivou o attach; incluído no relatório JSON. */
  error?: unknown;
}

interface HeaderPair {
  contentType?: string;
  contentDisposition?: string;
}

function readHeaders(resp: EnvelopeArtifactContext["response"]): HeaderPair {
  if (!resp) return {};
  const asAny = resp as unknown as {
    headers?: () => Record<string, string> | Promise<Record<string, string>>;
  };
  const h = asAny.headers?.();
  if (!h || typeof (h as Promise<unknown>).then !== "function") {
    const map = (h as Record<string, string>) ?? {};
    return {
      contentType: map["content-type"],
      contentDisposition: map["content-disposition"],
    };
  }
  return {};
}

async function readHeadersAsync(
  resp: EnvelopeArtifactContext["response"],
): Promise<HeaderPair> {
  if (!resp) return {};
  try {
    const asAny = resp as unknown as {
      headers?: () => Record<string, string> | Promise<Record<string, string>>;
    };
    const raw = await Promise.resolve(asAny.headers?.() ?? {});
    return {
      contentType: raw["content-type"],
      contentDisposition: raw["content-disposition"],
    };
  } catch {
    return readHeaders(resp);
  }
}

/**
 * Anexa: (1) o arquivo baixado com o nome sugerido, (2) um `envelope.json`
 * com headers, checksums e metadados. Silencioso se o download não tiver path.
 */
export async function attachEnvelopeArtifacts(
  testInfo: TestInfo,
  ctx: EnvelopeArtifactContext,
): Promise<void> {
  const { dl, kind, response, error } = ctx;
  const suggested = dl.suggestedFilename();
  const path = await dl.path().catch(() => null);
  let buffer: Buffer | null = null;
  if (path) {
    try {
      buffer = await readFile(path);
    } catch {
      buffer = null;
    }
  }

  const headers = await readHeadersAsync(response ?? null);
  const md5 = buffer ? createHash("md5").update(buffer).digest("hex") : null;
  const sha256 = buffer ? createHash("sha256").update(buffer).digest("hex") : null;

  const report = {
    kind,
    suggestedFilename: suggested,
    extension: extname(suggested).toLowerCase(),
    byteLength: buffer?.length ?? null,
    checksums: { md5, sha256 },
    headers,
    error: error ? String((error as Error).message ?? error) : null,
    capturedAt: new Date().toISOString(),
  };

  await testInfo.attach(`envelope-${kind}.json`, {
    body: Buffer.from(JSON.stringify(report, null, 2), "utf8"),
    contentType: "application/json",
  });

  if (buffer) {
    const mime =
      kind === "pdf"
        ? "application/pdf"
        : kind === "csv"
          ? "text/csv"
          : "application/json";
    await testInfo.attach(suggested || `download.${kind}`, {
      body: buffer,
      contentType: mime,
    });
  }

  // Debug mode: quando E2E_ENVELOPE_DEBUG=1, também salvamos a resposta
  // crua (todos os headers) e os primeiros 512 bytes do corpo em hex+ascii
  // para investigação rápida sem precisar re-executar localmente.
  if (process.env.E2E_ENVELOPE_DEBUG === "1") {
    await attachDebugArtifacts(testInfo, { kind, response: response ?? null, buffer });
  }
}

/** Snapshot cru dos headers + primeiros bytes do corpo. Só roda em debug. */
async function attachDebugArtifacts(
  testInfo: TestInfo,
  ctx: { kind: string; response: PWResponse | APIResponse | null; buffer: Buffer | null },
): Promise<void> {
  const { kind, response, buffer } = ctx;
  let rawHeaders: Record<string, string> = {};
  if (response) {
    try {
      const asAny = response as unknown as {
        headers?: () => Record<string, string> | Promise<Record<string, string>>;
      };
      rawHeaders = (await Promise.resolve(asAny.headers?.() ?? {})) as Record<string, string>;
    } catch {
      rawHeaders = {};
    }
  }

  const preview = buffer ? buffer.subarray(0, 512) : Buffer.alloc(0);
  const hex = preview.toString("hex").match(/.{1,32}/g)?.join("\n") ?? "";
  const ascii = preview.toString("latin1").replace(/[^\x20-\x7e]/g, ".");

  const debug = {
    kind,
    capturedAt: new Date().toISOString(),
    rawHeaders,
    firstBytes: {
      byteLength: preview.length,
      hex,
      ascii,
    },
  };
  await testInfo.attach(`envelope-debug-${kind}.json`, {
    body: Buffer.from(JSON.stringify(debug, null, 2), "utf8"),
    contentType: "application/json",
  });
}
