/**
 * Garante que apenas usuários com role `admin` conseguem executar as
 * operações privilegiadas (criar/editar planos, listar subscription_events
 * cross-user etc). O helper é o mesmo usado em:
 *   - subscription-plans.functions.ts (upsertPlan, togglePlanActive, deletePlan)
 *   - payments.functions.ts           (listAdminSubscriptionEvents,
 *                                     getSubscriptionTimeline com userId != self)
 */
import { describe, it, expect, vi } from "vitest";
import { assertAdmin, isAdmin, type SupabaseRoleClient } from "./admin-check";

function client(result: boolean | null, err?: string): SupabaseRoleClient {
  return {
    rpc: vi.fn().mockResolvedValue({
      data: result,
      error: err ? { message: err } : null,
    }),
  };
}

describe("isAdmin", () => {
  it("true quando RPC has_role devolve true", async () => {
    expect(await isAdmin(client(true), "u1")).toBe(true);
  });

  it("false quando RPC devolve false ou null", async () => {
    expect(await isAdmin(client(false), "u1")).toBe(false);
    expect(await isAdmin(client(null), "u1")).toBe(false);
  });

  it("fail-closed: false quando o RPC retorna erro", async () => {
    expect(await isAdmin(client(null, "boom"), "u1")).toBe(false);
  });

  it("chama has_role com userId e role admin", async () => {
    const c = client(true);
    await isAdmin(c, "user-42");
    expect(c.rpc).toHaveBeenCalledWith("has_role", {
      _user_id: "user-42",
      _role: "admin",
    });
  });
});

describe("assertAdmin", () => {
  it("resolve sem erro para admin", async () => {
    await expect(assertAdmin(client(true), "u1")).resolves.toBeUndefined();
  });

  it("lança Forbidden para usuário comum", async () => {
    await expect(assertAdmin(client(false), "u1")).rejects.toThrow("Forbidden");
  });

  it("lança Forbidden quando RPC falha (fail-closed)", async () => {
    await expect(assertAdmin(client(null, "network"), "u1")).rejects.toThrow(
      "Forbidden",
    );
  });
});
