import { describe, it, expect } from "vitest";
import { signCampaignExportToken, verifyCampaignExportToken } from "./campaign-export-token";

const SECRET = "test-secret-campaign-export";

describe("Token assinado do export de campanhas", () => {
  it("assina e verifica um token válido", async () => {
    const exp = Date.now() + 60_000;
    const t = await signCampaignExportToken({ jobId: "job-1", uid: "user-1", exp }, SECRET);
    const res = await verifyCampaignExportToken(t, SECRET);
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.payload.jobId).toBe("job-1");
  });

  it("rejeita assinatura inválida", async () => {
    const t = await signCampaignExportToken({ jobId: "job-1", uid: "u", exp: Date.now() + 60_000 }, SECRET);
    const res = await verifyCampaignExportToken(t, "outro-secret");
    expect(res).toEqual({ ok: false, reason: "signature" });
  });

  it("rejeita token expirado", async () => {
    const t = await signCampaignExportToken({ jobId: "job-1", uid: "u", exp: Date.now() - 1 }, SECRET);
    const res = await verifyCampaignExportToken(t, SECRET);
    expect(res).toEqual({ ok: false, reason: "expired" });
  });

  it("rejeita token malformado", async () => {
    expect(await verifyCampaignExportToken("abc", SECRET)).toEqual({ ok: false, reason: "malformed" });
  });
});
