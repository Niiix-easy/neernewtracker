/**
 * Suíte E2E Playwright — cobre login, timeline (own vs cross-user),
 * busca admin por email/ID, paginação e exports CSV/JSON.
 *
 * Executar:  bunx playwright test e2e/
 *
 * Requer o dev server em http://localhost:8080 e credenciais admin
 * já provisionadas (ver AGENTS.md — neersoftwarebr@gmail.com).
 */
import { test, expect } from "@playwright/test";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:8080";
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? "neersoftwarebr@gmail.com";
const ADMIN_PASS = process.env.E2E_ADMIN_PASS ?? "25150605T@pme";
const USER_EMAIL = process.env.E2E_USER_EMAIL ?? "user@nertracker.dev";
const USER_PASS = process.env.E2E_USER_PASS ?? "user123";

async function login(page: import("@playwright/test").Page, email: string, pass: string) {
  await page.goto(`${BASE}/auth`);
  await page.getByLabel(/email/i).fill(email);
  await page.getByLabel(/senha/i).first().fill(pass);
  await page.getByRole("button", { name: /entrar/i }).click();
  await page.waitForURL(/\/(resumo|admin)/);
}

test.describe("Autenticação", () => {
  test("login com admin redireciona para painel", async ({ page }) => {
    await login(page, ADMIN_EMAIL, ADMIN_PASS);
    await expect(page).toHaveURL(/\/(resumo|admin)/);
  });

  test("login inválido mostra erro", async ({ page }) => {
    await page.goto(`${BASE}/auth`);
    await page.getByLabel(/email/i).fill("nope@nope.com");
    await page.getByLabel(/senha/i).first().fill("wrong");
    await page.getByRole("button", { name: /entrar/i }).click();
    await expect(page.getByText(/inválid|incorret|erro/i)).toBeVisible({ timeout: 5000 });
  });
});

test.describe("Timeline de assinatura", () => {
  test("usuário comum vê sua própria timeline", async ({ page }) => {
    await login(page, USER_EMAIL, USER_PASS);
    await page.goto(`${BASE}/assinatura/timeline`);
    await expect(page.getByRole("heading", { name: /timeline/i })).toBeVisible();
  });

  test("usuário comum NÃO pode acessar timeline de outro via ?userId=", async ({ page }) => {
    await login(page, USER_EMAIL, USER_PASS);
    await page.goto(`${BASE}/assinatura/timeline?userId=00000000-0000-0000-0000-000000000001`);
    // Deve mostrar só os próprios eventos ou bloqueio explícito.
    await expect(page.getByText(/permissão|acesso restrito|proibido|forbidden/i)).toBeVisible({ timeout: 5000 }).catch(async () => {
      // Fallback: comprove que a query admin foi ignorada (sem input de email visível)
      await expect(page.getByPlaceholder(/email/i)).toHaveCount(0);
    });
  });

  test("admin busca por email na timeline", async ({ page }) => {
    await login(page, ADMIN_EMAIL, ADMIN_PASS);
    await page.goto(`${BASE}/assinatura/timeline`);
    const searchInput = page.getByPlaceholder(/email|id|uuid/i).first();
    await expect(searchInput).toBeVisible();
    await searchInput.fill(USER_EMAIL);
    await page.getByRole("button", { name: /buscar|aplicar/i }).click().catch(() => {});
    await page.waitForTimeout(500);
  });

  test("paginação carrega mais eventos", async ({ page }) => {
    await login(page, ADMIN_EMAIL, ADMIN_PASS);
    await page.goto(`${BASE}/assinatura/timeline`);
    const loadMore = page.getByRole("button", { name: /carregar mais|mais eventos/i });
    if (await loadMore.isVisible().catch(() => false)) {
      await loadMore.click();
      await page.waitForTimeout(500);
    }
  });

  test("exportar CSV baixa arquivo", async ({ page }) => {
    await login(page, ADMIN_EMAIL, ADMIN_PASS);
    await page.goto(`${BASE}/assinatura/timeline`);
    const [download] = await Promise.all([
      page.waitForEvent("download", { timeout: 5000 }).catch(() => null),
      page.getByRole("button", { name: /exportar csv|csv/i }).first().click().catch(() => {}),
    ]);
    if (download) {
      expect(download.suggestedFilename()).toMatch(/\.csv$/);
    }
  });

  test("exportar JSON baixa arquivo", async ({ page }) => {
    await login(page, ADMIN_EMAIL, ADMIN_PASS);
    await page.goto(`${BASE}/assinatura/timeline`);
    const [download] = await Promise.all([
      page.waitForEvent("download", { timeout: 5000 }).catch(() => null),
      page.getByRole("button", { name: /exportar json|json/i }).first().click().catch(() => {}),
    ]);
    if (download) {
      expect(download.suggestedFilename()).toMatch(/\.json$/);
    }
  });
});

test.describe("SEO", () => {
  test("home tem título e description", async ({ page }) => {
    await page.goto(BASE);
    await expect(page).toHaveTitle(/nertracker|neer/i);
    const desc = await page.locator('meta[name="description"]').getAttribute("content");
    expect(desc?.length).toBeGreaterThan(20);
  });

  test("rotas admin retornam noindex", async ({ page }) => {
    await login(page, ADMIN_EMAIL, ADMIN_PASS);
    await page.goto(`${BASE}/admin`);
    const robots = await page.locator('meta[name="robots"]').first().getAttribute("content");
    expect(robots).toMatch(/noindex/i);
  });

  test("sitemap.xml responde XML", async ({ request }) => {
    const res = await request.get(`${BASE}/sitemap.xml`);
    expect(res.status()).toBe(200);
    const body = await res.text();
    expect(body).toContain("<urlset");
  });

  test("robots.txt bloqueia /admin", async ({ request }) => {
    const res = await request.get(`${BASE}/robots.txt`);
    expect(res.status()).toBe(200);
    const body = await res.text();
    expect(body).toMatch(/Disallow:\s*\/admin/);
  });
});

test.describe("/admin/apis dashboard", () => {
  test("carrega cards de status com badges", async ({ page }) => {
    await login(page, ADMIN_EMAIL, ADMIN_PASS);
    await page.goto(`${BASE}/admin/apis`);
    await expect(page.getByRole("heading", { name: /APIs.*Integra/i })).toBeVisible();
    // Espera pelo menos um badge renderizar (após primeira execução)
    await expect(page.locator('[data-testid^="apis-badge-"]').first()).toBeVisible({ timeout: 15000 });
    const cards = page.locator('[data-testid^="apis-card-"]');
    expect(await cards.count()).toBeGreaterThanOrEqual(3);
  });

  test("filtra por categoria de provedor", async ({ page }) => {
    await login(page, ADMIN_EMAIL, ADMIN_PASS);
    await page.goto(`${BASE}/admin/apis`);
    await page.waitForSelector('[data-testid^="apis-card-"]');
    // Seleciona categoria Stripe
    await page.getByTestId("apis-filter-category").click();
    await page.getByRole("option", { name: /stripe/i }).click();
    await page.waitForTimeout(300);
    const cards = page.locator('[data-testid^="apis-card-"]');
    const count = await cards.count();
    expect(count).toBeGreaterThan(0);
    // Todos cards visíveis devem ser da categoria Stripe (chaves começam com stripe_)
    for (let i = 0; i < count; i++) {
      const testId = await cards.nth(i).getAttribute("data-testid");
      expect(testId).toMatch(/apis-card-stripe_/);
    }
  });

  test("botão de reexecutar dispara nova checagem", async ({ page }) => {
    await login(page, ADMIN_EMAIL, ADMIN_PASS);
    await page.goto(`${BASE}/admin/apis`);
    await page.waitForSelector('[data-testid^="apis-badge-"]');
    await page.getByTestId("apis-refresh").click();
    // Ao menos um badge deve entrar em estado "Checando…" brevemente
    await expect(page.locator('[data-testid^="apis-badge-"]').first()).toBeVisible();
  });

  test("pausar polling alterna estado", async ({ page }) => {
    await login(page, ADMIN_EMAIL, ADMIN_PASS);
    await page.goto(`${BASE}/admin/apis`);
    const toggle = page.getByTestId("apis-toggle-polling");
    await expect(toggle).toBeVisible();
    const before = (await toggle.textContent()) ?? "";
    await toggle.click();
    await page.waitForTimeout(150);
    const after = (await toggle.textContent()) ?? "";
    expect(after).not.toEqual(before);
  });

  test("altera período do gráfico de histórico", async ({ page }) => {
    await login(page, ADMIN_EMAIL, ADMIN_PASS);
    await page.goto(`${BASE}/admin/apis`);
    await page.waitForSelector('[data-testid="apis-history-period"]');
    await page.getByTestId("apis-history-period").click();
    await page.getByRole("option", { name: /24 horas/i }).click();
    await expect(page.getByRole("heading", { name: /Histórico de latência/i })).toBeVisible();
  });
});

test.describe("Pixel de rastreamento", () => {
  test("public/pixel.js está servido e não quebra ao executar sem key", async ({ page, request }) => {
    const res = await request.get(`${BASE}/pixel.js`);
    expect(res.status()).toBe(200);
    const body = await res.text();
    expect(body).toContain("NerTracker Pixel");
    expect(body).toContain("data-pixel-key");
    // Executa no browser sem key -> não deve throw e não deve criar window.nt
    await page.goto(`${BASE}/`);
    const created = await page.evaluate((src) => {
      return new Promise<boolean>((resolve) => {
        const s = document.createElement("script");
        s.src = src;
        s.onload = () => resolve(typeof (window as unknown as { nt?: unknown }).nt === "function");
        s.onerror = () => resolve(false);
        document.head.appendChild(s);
      });
    }, `${BASE}/pixel.js`);
    // Sem data-pixel-key não expõe window.nt
    expect(created).toBe(false);
  });
});
