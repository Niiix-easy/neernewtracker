/**
 * Suporte a autenticação mock para E2E.
 *
 * Ativado por `E2E_MOCK_AUTH=1`. Injeta uma sessão Supabase válida em
 * localStorage e intercepta chamadas ao endpoint de identidade para que o
 * layout `_authenticated/route.tsx` (que executa `supabase.auth.getUser()`)
 * enxergue um admin autenticado — sem tocar no backend real.
 *
 * Não substitui dados de RLS: testes que dependem de reads/writes reais
 * devem continuar exigindo `TEST_ADMIN_EMAIL/PASSWORD` (ver
 * `scripts/run-e2e-admin.sh`). O modo mock cobre downloads, filenames
 * sanitizados e parse client-side de CSV/JSON/PDF.
 */
import type { Page, BrowserContext } from "@playwright/test";

export const MOCK_ENABLED = process.env.E2E_MOCK_AUTH === "1";

const PROJECT_REF =
  process.env.VITE_SUPABASE_PROJECT_ID ??
  process.env.SUPABASE_PROJECT_ID ??
  "uqthwwgsoreikotbzdjn";

const STORAGE_KEY = `sb-${PROJECT_REF}-auth-token`;
const USER_ID = "00000000-0000-4000-8000-000000000e2e";
const EMAIL = process.env.TEST_ADMIN_EMAIL ?? "mock-admin@e2e.local";

function fakeSession() {
  const now = Math.floor(Date.now() / 1000);
  const user = {
    id: USER_ID,
    aud: "authenticated",
    role: "authenticated",
    email: EMAIL,
    email_confirmed_at: new Date().toISOString(),
    app_metadata: { provider: "email", roles: ["admin"] },
    user_metadata: { name: "E2E Mock Admin" },
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
  return {
    access_token: "e2e.mock.access-token",
    refresh_token: "e2e.mock.refresh-token",
    token_type: "bearer",
    expires_in: 3600,
    expires_at: now + 3600,
    user,
  };
}

/** Registra intercepts do endpoint de identidade retornando um admin fake. */
export async function installMockAuthRoutes(context: BrowserContext): Promise<void> {
  if (!MOCK_ENABLED) return;
  const session = fakeSession();
  await context.route(/\/auth\/v1\/(user|token|session)(\?.*)?$/, async (route) => {
    const url = route.request().url();
    if (url.includes("/auth/v1/user")) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(session.user),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(session),
    });
  });
}

/** Semeia a sessão em localStorage do origin atual e injeta cookies opcionais. */
export async function seedMockSession(page: Page): Promise<void> {
  if (!MOCK_ENABLED) return;
  const session = JSON.stringify(fakeSession());
  await page.addInitScript(
    ({ key, value }) => {
      try {
        window.localStorage.setItem(key, value);
      } catch {
        // ignore — pode falhar antes do origin resolver
      }
    },
    { key: STORAGE_KEY, value: session },
  );
}

/** Login helper: usa mock quando `E2E_MOCK_AUTH=1`; caso contrário loga real. */
export async function loginAdminOrMock(page: Page, base: string): Promise<void> {
  if (MOCK_ENABLED) {
    await installMockAuthRoutes(page.context());
    await seedMockSession(page);
    await page.goto(`${base}/`, { waitUntil: "domcontentloaded" });
    return;
  }
  const email = process.env.TEST_ADMIN_EMAIL ?? process.env.E2E_ADMIN_EMAIL;
  const pass = process.env.TEST_ADMIN_PASSWORD ?? process.env.E2E_ADMIN_PASS;
  if (!email || !pass) throw new Error("TEST_ADMIN_EMAIL/PASSWORD ausentes e E2E_MOCK_AUTH=0");
  await page.goto(`${base}/auth?tab=signin`);
  await page.getByLabel(/e-?mail/i).fill(email);
  await page.getByLabel(/senha/i).first().fill(pass);
  await page.getByRole("button", { name: /entrar/i }).click();
  await page.waitForURL(/\/(resumo|admin|dashboard|marketplaces)/i, { timeout: 15_000 });
}

/**
 * Injeta a sessão mockada como cookie + localStorage no origin atual.
 * Devolve `false` quando o modo mock está desligado, permitindo que o teste
 * caia no fluxo de login real.
 */
export async function attachMockAuthCookie(page: Page): Promise<boolean> {
  if (!MOCK_ENABLED) return false;
  const session = fakeSession();
  await installMockAuthRoutes(page.context());
  await seedMockSession(page);
  try {
    await page.context().addCookies([
      {
        name: STORAGE_KEY,
        value: encodeURIComponent(JSON.stringify(session)),
        url: page.url().startsWith("http") ? new URL(page.url()).origin : "http://localhost:8080",
      },
    ]);
  } catch {
    // cookie é best-effort — localStorage já cobre clientes SPA
  }
  return true;
}
