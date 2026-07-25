/**
 * Gera o payload PIX BR Code (EMV Copia-e-Cola) — estático, com valor.
 * Especificação: BCB Manual do BR Code (EMVCo TLV) — Padrão nacional.
 *
 * Estrutura mínima:
 *  00 — Payload Format Indicator ("01")
 *  01 — Point of Initiation Method ("12" para transação única, opcional)
 *  26 — Merchant Account Info (PIX)
 *      00 GUI = "br.gov.bcb.pix"
 *      01 Chave PIX (CPF sem pontuação, e-mail, telefone com +55, etc.)
 *      02 Descrição opcional
 *  52 — Merchant Category Code ("0000")
 *  53 — Transaction Currency ("986" = BRL)
 *  54 — Transaction Amount ("R.CC")
 *  58 — Country Code ("BR")
 *  59 — Merchant Name (até 25 chars, ASCII, MAIÚSCULAS)
 *  60 — Merchant City (até 15 chars, ASCII, MAIÚSCULAS)
 *  62 — Additional Data (05 = txid)
 *  63 — CRC16-CCITT-FALSE (polinômio 0x1021, seed 0xFFFF)
 */

function tlv(id: string, value: string) {
  const len = value.length.toString().padStart(2, "0");
  return `${id}${len}${value}`;
}

function stripAccents(s: string) {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

function normalizeAscii(s: string, max: number) {
  return stripAccents(s).toUpperCase().replace(/[^A-Z0-9 ]/g, "").slice(0, max).trim();
}

function crc16Ccitt(payload: string): string {
  let crc = 0xffff;
  for (let i = 0; i < payload.length; i++) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

export type BrCodeInput = {
  pixKey: string;
  merchantName: string;
  merchantCity: string;
  /** Valor em centavos (opcional — sem valor gera QR "aberto"). */
  amountCents?: number;
  /** txid até 25 chars alfanuméricos; default "***" (sem txid definido). */
  txid?: string;
  description?: string;
};

export function buildPixBrCode(input: BrCodeInput): string {
  const merchantName = normalizeAscii(input.merchantName, 25) || "PAGADOR";
  const merchantCity = normalizeAscii(input.merchantCity, 15) || "BRASIL";
  const txidRaw = (input.txid ?? "***").replace(/[^A-Za-z0-9*]/g, "").slice(0, 25) || "***";

  const macc =
    tlv("00", "br.gov.bcb.pix") +
    tlv("01", input.pixKey) +
    (input.description ? tlv("02", normalizeAscii(input.description, 40)) : "");

  const parts: string[] = [
    tlv("00", "01"),
    tlv("01", "12"),
    tlv("26", macc),
    tlv("52", "0000"),
    tlv("53", "986"),
  ];

  if (typeof input.amountCents === "number" && input.amountCents > 0) {
    const amount = (input.amountCents / 100).toFixed(2);
    parts.push(tlv("54", amount));
  }

  parts.push(tlv("58", "BR"));
  parts.push(tlv("59", merchantName));
  parts.push(tlv("60", merchantCity));
  parts.push(tlv("62", tlv("05", txidRaw)));

  const partial = parts.join("") + "6304";
  const crc = crc16Ccitt(partial);
  return partial + crc;
}
