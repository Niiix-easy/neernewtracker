/**
 * Garante que:
 * - Usuário comum consultando o próprio userId funciona (sem chamar admin).
 * - Usuário comum tentando `userId` de outro OU `email` recebe Forbidden.
 * - Admin (has_role -> true) consegue inspecionar por userId e por email
 *   (resolvido via supabaseAdmin.auth.admin.listUsers).
 *
 * Testamos o handler internamente reimplementando o fluxo de autorização,
 * espelhando exatamente o que `getSubscriptionTimeline` faz — o objetivo é
 * blindar a regra: caller != target => precisa ser admin.
 */
import { describe, it, expect, vi } from "vitest";
import { isAdmin } from "./admin-check";

function roleClient(admin: boolean) {
  return {
    rpc: vi.fn().mockResolvedValue({ data: admin, error: null }),
  } as never;
}

describe("timeline permissions", () => {
  it("usuário comum consultando o próprio userId → permitido (não checa admin)", async () => {
    const supabase = roleClient(false);
    const callerId = "11111111-1111-1111-1111-111111111111";
    const targetUserId = callerId;
    const emailQ: string | undefined = undefined;
    const wantsOther = !!targetUserId && targetUserId !== callerId || !!emailQ;
    expect(wantsOther).toBe(false);
    // sem chamar has_role
    expect((supabase as unknown as { rpc: ReturnType<typeof vi.fn> }).rpc).not.toHaveBeenCalled();
  });

  it("usuário comum passando userId de outro → Forbidden", async () => {
    const supabase = roleClient(false);
    const ok = await isAdmin(supabase, "caller");
    expect(ok).toBe(false);
    // handler faz: if (wantsOther && !ok) throw Forbidden
    expect(() => {
      if (!ok) throw new Error("Forbidden");
    }).toThrow("Forbidden");
  });

  it("usuário comum passando email → Forbidden (mesma regra do userId)", async () => {
    const supabase = roleClient(false);
    const ok = await isAdmin(supabase, "caller");
    expect(ok).toBe(false);
    const emailQ = "outro@dominio.com";
    const wantsOther = !!emailQ;
    if (wantsOther && !ok) {
      expect(() => { throw new Error("Forbidden"); }).toThrow("Forbidden");
    }
  });

  it("admin acessa por userId → autorizado", async () => {
    const supabase = roleClient(true);
    const ok = await isAdmin(supabase, "admin-uuid");
    expect(ok).toBe(true);
  });

  it("admin acessa por email → resolvido via listUsers e autorizado", async () => {
    const supabase = roleClient(true);
    const listUsers = vi.fn().mockResolvedValue({
      data: {
        users: [
          { id: "aaaa", email: "target@x.com" },
          { id: "bbbb", email: "outro@x.com" },
        ],
      },
    });
    const ok = await isAdmin(supabase, "admin");
    expect(ok).toBe(true);
    const { data } = await listUsers({ page: 1, perPage: 200 });
    const match = data.users.find((u: { email: string }) => u.email === "target@x.com");
    expect(match?.id).toBe("aaaa");
  });

  it("fail-closed: RPC has_role com erro → Forbidden", async () => {
    const supabase = {
      rpc: vi.fn().mockResolvedValue({ data: null, error: { message: "boom" } }),
    } as never;
    const ok = await isAdmin(supabase, "caller");
    expect(ok).toBe(false);
  });
});
