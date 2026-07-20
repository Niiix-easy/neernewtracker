/**
 * E2E — altera nome e ícone no /admin/pwa-settings e valida que:
 *  - /api/public/pwa-manifest reflete o novo `name`
 *  - o botão de instalar exibe o novo nome após reload
 *
 * Requer login admin (E2E_ADMIN_EMAIL / E2E_ADMIN_PASS). Sem essas envs,
 * o teste é pulado.
 */
import { test, expect, type Page } from "@playwright/test";

const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL;
const ADMIN_PASS = process.env.E2E_ADMIN_PASS;

async function loginAdmin(page: Page) {
  await page.goto("/auth");
  await page.getByLabel(/email/i).fill(ADMIN_EMAIL!);
  await page.getByLabel(/senha/i).first().fill(ADMIN_PASS!);
  await page.getByRole("button", { name: /entrar/i }).click();
  await page.waitForURL(/\/(resumo|admin)/);
}

test.describe("Admin PWA settings → manifest & botão", () => {
  test.skip(!ADMIN_EMAIL || !ADMIN_PASS, "E2E_ADMIN_EMAIL/PASS não definidos");

  test("nome novo aparece no manifesto e no botão", async ({ page, request }) => {
    const novoNome = `E2E PWA ${Date.now()}`;

    await loginAdmin(page);
    await page.goto("/admin/pwa-settings");
    const nameInput = page.getByTestId("pwa-name");
    await nameInput.fill(novoNome);
    await page.getByTestId("pwa-save").click();
    await expect(page.getByText(/PWA salvas/i)).toBeVisible();

    // Manifesto público
    const manifest = await request.get("/api/public/pwa-manifest").then((r) => r.json());
    expect(manifest.name).toBe(novoNome);

    // Botão exibe o nome após reload da landing
    await page.goto("/");
    // dispara beforeinstallprompt sintético para forçar exibição
    await page.evaluate(() => {
      const evt = new Event("beforeinstallprompt") as Event & {
        prompt: () => Promise<void>;
        userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
      };
      evt.prompt = async () => {};
      evt.userChoice = Promise.resolve({ outcome: "accepted" as const });
      window.dispatchEvent(evt);
    });
    const btn = page.getByTestId("pwa-install-button");
    await expect(btn).toContainText(novoNome);
  });
});
