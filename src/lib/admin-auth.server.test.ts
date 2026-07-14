/**
 * Testes do guard admin server-side (`admin-auth.server.ts`).
 * Cobre 401 (sem credencial), 403 (assinatura/expiração/token errado)
 * e 200 (bearer válido, shared token válido).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  denyIfNotAdmin,
  requireAdmin,
  signAdminToken,
} from "@/lib/admin-auth.server";

const ORIGINAL_ENV = { ...process.env };

beforeEach(() => {
  process.env.ADMIN_SIGNING_SECRET = "test-signing-secret";
  process.env.WEBHOOKS_ADMIN_TOKEN = "test-shared-token";
});

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
  vi.useRealTimers();
});

function req(headers: Record<string, string> = {}) {
  return new Request("https://x.test/api/admin", { headers });
}

describe("requireAdmin", () => {
  it("retorna 401 sem credencial", () => {
    const r = requireAdmin(req());
    expect(r).toEqual({ ok: false, status: 401, error: "unauthorized" });
  });

  it("retorna 403 para bearer com assinatura inválida", () => {
    const bad = "admin:user-1:99999999999.deadbeef";
    const r = requireAdmin(req({ authorization: `Bearer ${bad}` }));
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.status).toBe(403);
      expect(r.error).toBe("bad_signature");
    }
  });

  it("retorna 403 para bearer expirado", () => {
    // Assina com TTL negativo (já expirado)
    const token = signAdminToken("user-1", -1000);
    const r = requireAdmin(req({ authorization: `Bearer ${token}` }));
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.status).toBe(403);
      expect(r.error).toBe("expired");
    }
  });

  it("retorna 200 para bearer válido", () => {
    const token = signAdminToken("user-42");
    const r = requireAdmin(req({ authorization: `Bearer ${token}` }));
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.subject).toBe("user-42");
      expect(r.via).toBe("bearer");
    }
  });

  it("retorna 403 para shared token errado", () => {
    const r = requireAdmin(req({ "x-admin-token": "wrong" }));
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.status).toBe(403);
      expect(r.error).toBe("bad_token");
    }
  });

  it("retorna 200 para shared token válido", () => {
    const r = requireAdmin(req({ "x-admin-token": "test-shared-token" }));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.via).toBe("shared");
  });

  it("bearer malformado (sem dot) retorna 403", () => {
    const r = requireAdmin(req({ authorization: "Bearer semponto" }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.status).toBe(403);
  });
});

describe("denyIfNotAdmin", () => {
  it("devolve Response 401 sem credencial e www-authenticate", async () => {
    const res = denyIfNotAdmin(req());
    expect(res).not.toBeNull();
    expect(res!.status).toBe(401);
    expect(res!.headers.get("www-authenticate")).toContain("Bearer");
  });

  it("devolve Response 403 com credencial inválida", async () => {
    const res = denyIfNotAdmin(req({ "x-admin-token": "wrong" }));
    expect(res!.status).toBe(403);
    const body = await res!.json();
    expect(body.error).toBe("bad_token");
  });

  it("devolve null (autorizado) com bearer válido", () => {
    const token = signAdminToken("u");
    const res = denyIfNotAdmin(req({ authorization: `Bearer ${token}` }));
    expect(res).toBeNull();
  });
});
