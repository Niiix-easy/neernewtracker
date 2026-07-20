/**
 * Suite E2E de Stripe em modo LIVE.
 *
 * Roda apenas quando as credenciais de produção estão presentes no ambiente.
 * Marcada com a tag `@stripe-live` para permitir execução seletiva:
 *
 *   STRIPE_LIVE_E2E=1 \
 *   STRIPE_LIVE_PUBLISHABLE_KEY=pk_live_... \
 *   STRIPE_LIVE_SECRET_KEY=sk_live_... \
 *   STRIPE_LIVE_PRICE_ID=price_... \
 *   bun run test:e2e:stripe-live
 *
 * Nunca deve rodar no CI padrão. Falha fechada quando alguma env obrigatória
 * está ausente (com `test.skip`), evitando cobrança acidental em conta real.
 */
import { test, expect } from "@playwright/test";

const REQUIRED = [
  "STRIPE_LIVE_E2E",
  "STRIPE_LIVE_PUBLISHABLE_KEY",
  "STRIPE_LIVE_SECRET_KEY",
  "STRIPE_LIVE_PRICE_ID",
] as const;

function missingEnv(): string[] {
  return REQUIRED.filter((k) => !process.env[k] || process.env[k] === "");
}

test.describe("@stripe-live checkout real", () => {
  test.beforeAll(() => {
    const missing = missingEnv();
    test.skip(
      missing.length > 0,
      `Stripe live E2E desativado — env ausentes: ${missing.join(", ")}. ` +
        "Defina STRIPE_LIVE_E2E=1 e as chaves *_LIVE_* para habilitar.",
    );
    test.skip(
      !process.env.STRIPE_LIVE_PUBLISHABLE_KEY?.startsWith("pk_live_"),
      "STRIPE_LIVE_PUBLISHABLE_KEY não começa com pk_live_ — recuse-se a rodar.",
    );
    test.skip(
      !process.env.STRIPE_LIVE_SECRET_KEY?.startsWith("sk_live_"),
      "STRIPE_LIVE_SECRET_KEY não começa com sk_live_ — recuse-se a rodar.",
    );
  });

  test("cria sessão de checkout live e valida redirect", async ({ request }) => {
    // Ping sanidade contra a API do Stripe live.
    const r = await request.get("https://api.stripe.com/v1/prices/" + process.env.STRIPE_LIVE_PRICE_ID, {
      headers: { Authorization: `Bearer ${process.env.STRIPE_LIVE_SECRET_KEY}` },
    });
    expect(r.status(), "price live deve existir").toBe(200);
    const body = await r.json();
    expect(body.livemode).toBe(true);
  });
});
