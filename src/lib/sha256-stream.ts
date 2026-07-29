/**
 * SHA-256 incremental (streaming) em JS puro.
 *
 * A Web Crypto (`crypto.subtle.digest`) só aceita o buffer completo, o que é
 * inviável em exports que passam de centenas de MB. Este hasher consome
 * chunks conforme eles são emitidos no `ReadableStream`, permitindo:
 *
 * - registrar o hash final do conteúdo realmente entregue (mesmo truncado);
 * - validar no navegador o arquivo baixado;
 * - detectar arquivos inconsistentes gerados por retomada/cancelamento
 *   (o ETag combina os hashes de cada parte na ordem em que foram baixadas).
 */

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

export class Sha256Stream {
  private h = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  private buffer = new Uint8Array(64);
  private bufferLen = 0;
  private totalBytes = 0;
  private w = new Uint32Array(64);

  /** Bytes já consumidos pelo hasher. */
  get bytes(): number {
    return this.totalBytes;
  }

  update(chunk: Uint8Array): this {
    this.totalBytes += chunk.byteLength;
    let offset = 0;
    if (this.bufferLen > 0) {
      const need = 64 - this.bufferLen;
      const take = Math.min(need, chunk.byteLength);
      this.buffer.set(chunk.subarray(0, take), this.bufferLen);
      this.bufferLen += take;
      offset = take;
      if (this.bufferLen === 64) {
        this.block(this.buffer, 0);
        this.bufferLen = 0;
      }
    }
    while (offset + 64 <= chunk.byteLength) {
      this.block(chunk, offset);
      offset += 64;
    }
    if (offset < chunk.byteLength) {
      this.buffer.set(chunk.subarray(offset), 0);
      this.bufferLen = chunk.byteLength - offset;
    }
    return this;
  }

  updateText(text: string): this {
    return this.update(new TextEncoder().encode(text));
  }

  /** Fecha o hash e devolve o hex (o objeto não deve ser reutilizado). */
  digestHex(): string {
    const bitLen = this.totalBytes * 8;
    const pad = new Uint8Array(this.bufferLen < 56 ? 64 : 128);
    pad.set(this.buffer.subarray(0, this.bufferLen), 0);
    pad[this.bufferLen] = 0x80;
    const view = new DataView(pad.buffer);
    // comprimento em bits (64 bits big-endian)
    view.setUint32(pad.length - 8, Math.floor(bitLen / 0x100000000));
    view.setUint32(pad.length - 4, bitLen >>> 0);
    for (let i = 0; i < pad.length; i += 64) this.block(pad, i);
    let out = "";
    for (const v of this.h) out += v.toString(16).padStart(8, "0");
    return out;
  }

  private block(data: Uint8Array, offset: number) {
    const w = this.w;
    for (let i = 0; i < 16; i++) {
      const j = offset + i * 4;
      w[i] = ((data[j] << 24) | (data[j + 1] << 16) | (data[j + 2] << 8) | data[j + 3]) >>> 0;
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = this.h;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e;
      e = (d + t1) >>> 0;
      d = c; c = b; b = a;
      a = (t1 + t2) >>> 0;
    }
    const hh = this.h;
    hh[0] = (hh[0] + a) >>> 0;
    hh[1] = (hh[1] + b) >>> 0;
    hh[2] = (hh[2] + c) >>> 0;
    hh[3] = (hh[3] + d) >>> 0;
    hh[4] = (hh[4] + e) >>> 0;
    hh[5] = (hh[5] + f) >>> 0;
    hh[6] = (hh[6] + g) >>> 0;
    hh[7] = (hh[7] + h) >>> 0;
  }
}

export function sha256Hex(input: string | Uint8Array): string {
  const h = new Sha256Stream();
  if (typeof input === "string") h.updateText(input);
  else h.update(input);
  return h.digestHex();
}

export type ExportPart = {
  /** Índice da parte (0 = download inicial, 1+ = retomadas). */
  index: number;
  sha256: string;
  rows: number;
  bytes: number;
  status: string;
  at: string;
};

/**
 * ETag do arquivo consolidado: hash da concatenação ordenada dos hashes de
 * cada parte. Se uma retomada trocar de ordem, duplicar ou pular uma parte,
 * o ETag muda — é isso que denuncia um arquivo inconsistente.
 */
export function computeExportEtag(parts: ExportPart[]): string {
  const ordered = [...parts].sort((a, b) => a.index - b.index);
  const seed = ordered.map((p) => `${p.index}:${p.sha256}:${p.rows}:${p.bytes}`).join("|");
  return `W/"${sha256Hex(seed).slice(0, 32)}"`;
}

export type IntegrityVerdict = {
  ok: boolean;
  reason:
    | "ok"
    | "sem_partes"
    | "sequencia_quebrada"
    | "parte_duplicada"
    | "parte_incompleta"
    | "hash_divergente";
  expectedEtag: string;
  totalRows: number;
  totalBytes: number;
};

/**
 * Verifica se o conjunto de partes gera um arquivo consistente:
 * sequência sem buracos nem duplicatas e nenhuma parte em execução.
 */
export function verifyExportParts(parts: ExportPart[], expectedEtag?: string | null): IntegrityVerdict {
  const base = {
    expectedEtag: computeExportEtag(parts),
    totalRows: parts.reduce((s, p) => s + p.rows, 0),
    totalBytes: parts.reduce((s, p) => s + p.bytes, 0),
  };
  if (parts.length === 0) return { ok: false, reason: "sem_partes", ...base };
  const idx = parts.map((p) => p.index).sort((a, b) => a - b);
  if (new Set(idx).size !== idx.length) return { ok: false, reason: "parte_duplicada", ...base };
  for (let i = 0; i < idx.length; i++) {
    if (idx[i] !== i) return { ok: false, reason: "sequencia_quebrada", ...base };
  }
  if (parts.some((p) => p.status === "running" || !p.sha256)) {
    return { ok: false, reason: "parte_incompleta", ...base };
  }
  if (expectedEtag && expectedEtag !== base.expectedEtag) {
    return { ok: false, reason: "hash_divergente", ...base };
  }
  return { ok: true, reason: "ok", ...base };
}
