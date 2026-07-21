/**
 * Teste de integração da idempotência de reprocessamento de entregas Stripe.
 *
 * Não conseguimos rodar o handler completo (usa `supabaseAdmin` e o
 * pipeline real do webhook) num vitest puro. Cobrimos aqui a lógica
 * chave: `findPriorReprocess` — que consulta `admin_sensitive_audit` e
 * decide se o operador precisa passar `force:true` para reprocessar de novo.
 */
import { describe, it, expect, vi } from "vitest";
import { findPriorReprocess } from "./monitor-admin.functions";

function makeAdmin(row: any | null) {
  const call = vi.fn().mockResolvedValue({ data: row, error: null });
  const chain: any = {};
  chain.from = vi.fn().mockReturnValue(chain);
  chain.select = vi.fn().mockReturnValue(chain);
  chain.eq = vi.fn().mockReturnValue(chain);
  chain.contains = vi.fn().mockReturnValue(chain);
  chain.order = vi.fn().mockReturnValue(chain);
  chain.limit = vi.fn().mockReturnValue(chain);
  chain.maybeSingle = call;
  return { chain, call };
}

describe("findPriorReprocess", () => {
  it("retorna null quando não há auditoria anterior — libera reprocesso", async () => {
    const { chain } = makeAdmin(null);
    const r = await findPriorReprocess(chain, "11111111-2222-3333-4444-555555555555");
    expect(r).toBeNull();
    expect(chain.from).toHaveBeenCalledWith("admin_sensitive_audit");
    expect(chain.eq).toHaveBeenCalledWith("action", "stripe_delivery_reprocess");
    expect(chain.contains).toHaveBeenCalledWith("payload", {
      originalDeliveryId: "11111111-2222-3333-4444-555555555555",
    });
  });

  it("retorna a última auditoria quando já houve reprocesso — força confirmação", async () => {
    const prior = {
      id: "audit-1",
      actor_id: "user-1",
      payload: { originalDeliveryId: "abc", newCorrelationId: "swh_replay_xyz" },
      details: "evt_123",
      created_at: "2026-07-20T10:00:00Z",
    };
    const { chain } = makeAdmin(prior);
    const r = await findPriorReprocess(chain, "abc");
    expect(r).toEqual(prior);
    // A UI usa isto pra bloquear o clique sem `force:true`.
    expect(r?.payload.newCorrelationId).toBe("swh_replay_xyz");
  });

  it("propaga erros do banco silenciosamente (retorna null)", async () => {
    const chain: any = {
      from: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      contains: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: null, error: { message: "boom" } }),
    };
    const r = await findPriorReprocess(chain, "abc");
    expect(r).toBeNull();
  });
});
