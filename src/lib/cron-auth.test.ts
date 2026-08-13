import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { requireCronAuth } from "@/lib/cron-auth.server";

const ORIGINAL = { ...process.env };

beforeEach(() => {
  delete process.env.CRON_SHARED_SECRET;
  delete process.env.MONITOR_SHARED_SECRET;
});
afterEach(() => {
  process.env = { ...ORIGINAL };
});

function req(headers: Record<string, string> = {}) {
  return new Request("https://x/api/public/hooks/campaign-rollup", {
    method: "POST",
    headers,
  });
}

describe("requireCronAuth", () => {
  it("falha fechado quando nenhum segredo está configurado", () => {
    expect(requireCronAuth(req({ "x-cron-secret": "qualquer" }))?.status).toBe(401);
  });

  it("rejeita a chave publishable pública", () => {
    process.env.CRON_SHARED_SECRET = "s3cr3t-server-only";
    process.env.SUPABASE_PUBLISHABLE_KEY = "public-anon-key";
    expect(requireCronAuth(req({ apikey: "public-anon-key" }))?.status).toBe(401);
    expect(
      requireCronAuth(req({ "x-cron-secret": "public-anon-key" }))?.status,
    ).toBe(401);
  });

  it("aceita o segredo correto em x-cron-secret ou x-monitor-secret", () => {
    process.env.CRON_SHARED_SECRET = "s3cr3t-server-only";
    expect(requireCronAuth(req({ "x-cron-secret": "s3cr3t-server-only" }))).toBeNull();
    expect(
      requireCronAuth(req({ "x-monitor-secret": "s3cr3t-server-only" })),
    ).toBeNull();
  });

  it("aceita MONITOR_SHARED_SECRET como fallback", () => {
    process.env.MONITOR_SHARED_SECRET = "monitor-secret";
    expect(requireCronAuth(req({ "x-cron-secret": "monitor-secret" }))).toBeNull();
    expect(requireCronAuth(req({ "x-cron-secret": "outro" }))?.status).toBe(401);
  });
});
