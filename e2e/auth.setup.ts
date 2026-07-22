import { test as setup, expect } from "@playwright/test";
import path from "node:path";
import fs from "node:fs";

// Reusable authenticated storage state for E2E when preview session is signed_out.
// Requires TEST_ADMIN_EMAIL and TEST_ADMIN_PASSWORD env vars (never hardcode).
const authFile = path.join(__dirname, ".auth", "admin.json");

setup("authenticate as admin", async ({ page }) => {
  const email = process.env.TEST_ADMIN_EMAIL;
  const password = process.env.TEST_ADMIN_PASSWORD;
  if (!email || !password) {
    setup.skip(true, "TEST_ADMIN_EMAIL / TEST_ADMIN_PASSWORD não configurados");
    return;
  }

  fs.mkdirSync(path.dirname(authFile), { recursive: true });

  await page.goto("/auth?tab=signin");
  await page.getByLabel(/e-?mail/i).fill(email);
  await page.getByLabel(/senha/i).fill(password);
  await page.getByRole("button", { name: /entrar/i }).click();

  // Wait for authenticated redirect
  await expect(page).toHaveURL(/\/(dashboard|admin|marketplaces)?/i, { timeout: 15_000 });

  // Persist Supabase session (localStorage) for reuse
  await page.context().storageState({ path: authFile });
});
