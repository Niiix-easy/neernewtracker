/**
 * Cobre a validação automática do SHA-256 do arquivo baixado e a política de
 * expiração/limpeza da auditoria local de exports.
 */
import { describe, it, expect, beforeEach } from "vitest";
import {
  verifyDownloadedCsv,
  logBgCsvExportAudit,
  listBgCsvExportAudit,
  clearBgCsvExportAudit,
  pruneBgCsvExportAudit,
  applyBgCsvRetention,
  getBgCsvRetentionDays,
  setBgCsvRetentionDays,
  BG_CSV_RETENTION_DEFAULT_DAYS,
  type BgCsvAuditEntry,
} from "@/lib/background-export";

const sha256 = async (text: string) => {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
};

const entry = (over: Partial<BgCsvAuditEntry>): Omit<BgCsvAuditEntry, "at"> => ({
  correlationId: "csv_x",
  route: "/dev/bg-exports",
  periodoId: "all",
  statusFiltro: "all",
  escopo: "todos",
  jobs: 1,
  jobIds: 0,
  incluiJobIds: false,
  status: "success",
  attempts: 1,
  ...over,
});

beforeEach(() => {
  localStorage.clear();
});

describe("verifyDownloadedCsv", () => {
  it("confirma integridade quando o hash bate com o conteúdo entregue", async () => {
    const content = "a,b\n1,2\n";
    const blob = new Blob([content], { type: "text/csv" });
    const v = await verifyDownloadedCsv(blob, await sha256(content));
    expect(v.status).toBe("ok");
    expect(v.actualSha256).toBe(v.expectedSha256);
    expect(v.bytes).toBe(blob.size);
  });

  it("detecta divergência quando o arquivo não corresponde ao resumo", async () => {
    const blob = new Blob(["conteudo adulterado"], { type: "text/csv" });
    const v = await verifyDownloadedCsv(blob, await sha256("original"));
    expect(v.status).toBe("mismatch");
    expect(v.actualSha256).not.toBe(v.expectedSha256);
  });

  it("preserva o BOM do CSV ao reler o arquivo baixado", async () => {
    const content = "\ufeffperiodo,total\n24h,3\n";
    const v = await verifyDownloadedCsv(new Blob([content], { type: "text/csv" }), await sha256(content));
    expect(v.status).toBe("ok");
  });

  it("permite desligar a verificação", async () => {
    const v = await verifyDownloadedCsv(new Blob(["x"]), "abc", false);
    expect(v.status).toBe("skipped");
  });
});

describe("política de expiração dos exports", () => {
  it("usa 30 dias por padrão e persiste o valor configurado", () => {
    expect(getBgCsvRetentionDays()).toBe(BG_CSV_RETENTION_DEFAULT_DAYS);
    setBgCsvRetentionDays(7);
    expect(getBgCsvRetentionDays()).toBe(7);
  });

  it("applyBgCsvRetention descarta entradas fora da janela", () => {
    const now = Date.now();
    const kept = applyBgCsvRetention(
      [
        { ...entry({}), at: now - 1_000 } as BgCsvAuditEntry,
        { ...entry({}), at: now - 40 * 86_400_000 } as BgCsvAuditEntry,
      ],
      30,
      now,
    );
    expect(kept).toHaveLength(1);
  });

  it("pruneBgCsvExportAudit remove por idade e status e mantém os recentes", () => {
    clearBgCsvExportAudit();
    logBgCsvExportAudit(entry({ correlationId: "recente" }));
    // Entrada antiga inserida diretamente para controlar o timestamp.
    const old = [
      { ...entry({ correlationId: "antiga", status: "error" }), at: Date.now() - 60 * 86_400_000 },
      ...listBgCsvExportAudit(),
    ];
    localStorage.setItem("neertracker.bg-export.csv-audit.v1", JSON.stringify(old));

    const removed = pruneBgCsvExportAudit({ olderThanDays: 30, statuses: ["error"] });
    expect(removed).toBe(1);
    const rest = listBgCsvExportAudit();
    expect(rest.map((e) => e.correlationId)).toEqual(["recente"]);
  });

  it("logBgCsvExportAudit aplica a retenção ao gravar", () => {
    setBgCsvRetentionDays(1);
    localStorage.setItem(
      "neertracker.bg-export.csv-audit.v1",
      JSON.stringify([{ ...entry({ correlationId: "velha" }), at: Date.now() - 5 * 86_400_000 }]),
    );
    logBgCsvExportAudit(entry({ correlationId: "nova" }));
    expect(listBgCsvExportAudit().map((e) => e.correlationId)).toEqual(["nova"]);
  });
});
