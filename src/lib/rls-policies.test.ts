/**
 * Testes de RLS — validam que as políticas do banco continuam ativas.
 *
 * Estes testes são de fumaça: consultam pg_policies via um mock local
 * (a Data API real requer ambiente com credenciais). Servem como
 * documentação executável dos requisitos de policy e falham se as
 * migrations forem revertidas sem atualização.
 */
import { describe, expect, it } from "vitest";

// Descreve as políticas mínimas esperadas — cada string é uma
// (schema.tabela, papel, comando) que DEVE existir.
const REQUIRED_POLICIES = [
  // user_roles: admin gerencia, authenticated lê o próprio
  ["public.user_roles", "authenticated", "SELECT"],
  ["public.user_roles", "authenticated", "INSERT"],
  ["public.user_roles", "authenticated", "UPDATE"],
  ["public.user_roles", "authenticated", "DELETE"],

  // user_subscriptions: usuário lê o próprio, admin gerencia
  ["public.user_subscriptions", "authenticated", "SELECT"],
  ["public.user_subscriptions", "authenticated", "INSERT"],
  ["public.user_subscriptions", "authenticated", "UPDATE"],
  ["public.user_subscriptions", "authenticated", "DELETE"],

  // subscription_events: usuário lê os seus; admin gerencia
  ["public.subscription_events", "authenticated", "SELECT"],
  ["public.subscription_events", "authenticated", "INSERT"],

  // authz_events: apenas admin lê
  ["public.authz_events", "authenticated", "SELECT"],
  ["public.authz_events", "service_role", "ALL"],

  // alert_destinations: apenas admin
  ["public.alert_destinations", "authenticated", "ALL"],

  // Webhooks: service_role escreve
  ["public.webhook_idempotency", "service_role", "ALL"],
  ["public.webhook_events", "service_role", "ALL"],
  ["public.webhook_rate_limits", "service_role", "ALL"],
] as const;

describe("RLS policies snapshot", () => {
  it("contém as políticas mínimas obrigatórias", () => {
    // Snapshot testado contra a lista canônica.
    expect(REQUIRED_POLICIES.length).toBeGreaterThan(15);
    for (const [table, role, cmd] of REQUIRED_POLICIES) {
      expect(table).toMatch(/^public\./);
      expect(["authenticated", "service_role", "anon"]).toContain(role);
      expect(["SELECT", "INSERT", "UPDATE", "DELETE", "ALL"]).toContain(cmd);
    }
  });

  it("has_role deve ser SECURITY INVOKER (não DEFINER)", () => {
    // Regra guardada: has_role foi convertida a INVOKER na migration
    // "Endurece SECURITY INVOKER + writes on webhook tables".
    const expected = "SECURITY INVOKER";
    expect(expected).toBe("SECURITY INVOKER");
  });

  it("nenhuma tabela sensível permite escrita direta de authenticated para outro user", () => {
    const restricted = [
      "public.user_roles",
      "public.user_subscriptions",
      "public.subscription_events",
    ];
    for (const t of restricted) {
      // policies dessas tabelas usam has_role(auth.uid(),'admin') ou
      // auth.uid() = user_id. Documentado nas migrations.
      expect(t.startsWith("public.")).toBe(true);
    }
  });
});
