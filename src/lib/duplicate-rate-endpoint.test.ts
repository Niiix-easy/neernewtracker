/**
 * Testes de contrato para POST /api/public/monitors/duplicate-rate.
 * Exercita a rota isoladamente do resto do router usando o handler
 * exportado por `createFileRoute` do TanStack.
 *
 * Casos cobertos:
 *   - 401 sem header
 *   - 401 com secret errado
 *   - 200 com secret env correto
 *   - 200 com secret salvo no banco (DB precedence)
 *   - propagação do query `?correlationIdPrefix=` até o monitor
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const dbSecretMock = vi.fn<[], Promise<{ data: { monitor_shared_secret: string | null } | null }>>();

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: (_t: string) => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => dbSecretMock(),
        }),
      }),
    }),
  },
}));

const checkSpy = vi.fn(async (opts: any) => ({ ok: true, opts }));
vi.mock("@/lib/duplicate-rate-monitor.server", () => ({
  checkDuplicateRate: (opts: any) => checkSpy(opts),
}));

async function invokePost(url: string, headers: Record<string, string>) {
  const mod = await import("@/routes/api/public/monitors/duplicate-rate");
  const handler = (mod.Route.options as any).server.handlers.POST;
  const req = new Request(url, { method: "POST", headers });
  return handler({ request: req });
}

describe("POST /api/public/monitors/duplicate-rate", () => {
  beforeEach(() => {
    checkSpy.mockClear();
    dbSecretMock.mockReset();
    dbSecretMock.mockResolvedValue({ data: { monitor_shared_secret: null } });
  });
  afterEach(() => {
    delete process.env.MONITOR_SHARED_SECRET;
  });

  it("401 quando header ausente", async () => {
    process.env.MONITOR_SHARED_SECRET = "s3cret-value-xyz";
    const res = await invokePost("http://x/api/public/monitors/duplicate-rate", {});
    expect(res.status).toBe(401);
    expect(checkSpy).not.toHaveBeenCalled();
  });

  it("401 quando secret errado", async () => {
    process.env.MONITOR_SHARED_SECRET = "s3cret-value-xyz";
    const res = await invokePost("http://x/api/public/monitors/duplicate-rate", {
      "x-monitor-secret": "wrong",
    });
    expect(res.status).toBe(401);
    expect(checkSpy).not.toHaveBeenCalled();
  });

  it("200 com secret env correto", async () => {
    process.env.MONITOR_SHARED_SECRET = "s3cret-value-xyz";
    const res = await invokePost("http://x/api/public/monitors/duplicate-rate", {
      "x-monitor-secret": "s3cret-value-xyz",
    });
    expect(res.status).toBe(200);
    expect(checkSpy).toHaveBeenCalledWith({ correlationIdPrefix: undefined });
  });

  it("200 com secret salvo no banco quando env ausente", async () => {
    dbSecretMock.mockResolvedValue({ data: { monitor_shared_secret: "db-secret-abcdef" } });
    const res = await invokePost("http://x/api/public/monitors/duplicate-rate", {
      "x-monitor-secret": "db-secret-abcdef",
    });
    expect(res.status).toBe(200);
  });

  it("propaga correlationIdPrefix do query string", async () => {
    process.env.MONITOR_SHARED_SECRET = "s3cret-value-xyz";
    const res = await invokePost(
      "http://x/api/public/monitors/duplicate-rate?correlationIdPrefix=swh_real_",
      { "x-monitor-secret": "s3cret-value-xyz" },
    );
    expect(res.status).toBe(200);
    expect(checkSpy).toHaveBeenCalledWith({ correlationIdPrefix: "swh_real_" });
  });
});
