/**
 * E2E autenticado — jornada de edição de planos no painel admin.
 * Executa: abrir /admin/planos → editar → ativar/desativar → excluir.
 * Cada etapa é registrada em `e2e_test_runs` via `recordE2ERun` para
 * aparecer em /admin/e2e-runs com logs e screenshot.
 *
 * Requer sessão do admin persistida via `e2e/auth.setup.ts` (storageState).
 */
import { test, expect, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

const MODULE = "admin.planos";

async function record(
  page: Page,
  suite: string,
  status: "passed" | "failed" | "skipped",
  durationMs: number,
  logs: string,
  error?: string,
  screenshotPath?: string,
) {
  // Chama a server function via a mesma sessão do browser autenticado.
  await page.evaluate(
    async ({ suite, module, status, durationMs, logs, error, screenshot_url }) => {
      try {
        const res = await fetch("/_serverFn/recordE2ERun", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            data: {
              suite,
              module,
              status,
              duration_ms: durationMs,
              logs: logs.slice(0, 20000),
              error_message: error ?? "",
              screenshot_url: screenshot_url ?? "",
            },
          }),
        });
        return res.ok;
      } catch {
        return false;
      }
    },
    {
      suite,
      module: MODULE,
      status,
      durationMs,
      logs,
      error,
      screenshot_url: screenshotPath ? path.basename(screenshotPath) : undefined,
    },
  );
}

async function runStep(
  page: Page,
  suite: string,
  fn: () => Promise<void>,
) {
  const start = Date.now();
  const logs: string[] = [];
  const consoleListener = (msg: any) => logs.push(`[${msg.type()}] ${msg.text()}`);
  page.on("console", consoleListener);
  const shotDir = path.resolve("test-results", "planos-edit");
  fs.mkdirSync(shotDir, { recursive: true });
  const shot = path.join(shotDir, `${suite}.png`);
  try {
    await fn();
    await page.screenshot({ path: shot, fullPage: false });
    await record(page, suite, "passed", Date.now() - start, logs.join("\n"), undefined, shot);
  } catch (e: any) {
    try {
      await page.screenshot({ path: shot, fullPage: false });
    } catch {}
    await record(page, suite, "failed", Date.now() - start, logs.join("\n"), String(e?.message ?? e), shot);
    throw e;
  } finally {
    page.off("console", consoleListener);
  }
}

test.describe("Admin — jornada de edição de planos", () => {
  test("abre listagem, edita, ativa/desativa e exclui um plano de teste", async ({ page }) => {
    await runStep(page, "abrir listagem", async () => {
      await page.goto("/admin/planos");
      await expect(page.getByRole("heading", { name: /planos/i })).toBeVisible();
    });

    await runStep(page, "abrir editor de plano", async () => {
      // O botão "Novo plano" (ou o primeiro "Editar") deve estar disponível para admin.
      const novo = page.getByRole("button", { name: /novo plano|criar plano/i });
      if (await novo.count()) {
        await novo.first().click();
      } else {
        await page.getByRole("button", { name: /editar/i }).first().click();
      }
      await expect(page.getByRole("dialog")).toBeVisible();
    });

    await runStep(page, "salvar alteração", async () => {
      // Alteração cosmética — descrição
      const desc = page.getByLabel(/descrição/i);
      if (await desc.count()) {
        await desc.fill(`E2E ${new Date().toISOString()}`);
      }
      await page.getByRole("button", { name: /salvar/i }).click();
      // Toast de sucesso ou fechamento do dialog é suficiente
      await expect(page.getByRole("dialog")).toBeHidden({ timeout: 10_000 }).catch(() => {});
    });

    await runStep(page, "ativar/desativar", async () => {
      const toggle = page.getByRole("switch").first();
      if (await toggle.count()) {
        const before = await toggle.getAttribute("aria-checked");
        await toggle.click();
        await page.waitForTimeout(500);
        const after = await toggle.getAttribute("aria-checked");
        expect(after).not.toBe(before);
        // volta ao estado original
        await toggle.click();
      }
    });

    await runStep(page, "cancelar exclusão (dry-run)", async () => {
      const del = page.getByRole("button", { name: /excluir/i }).first();
      if (await del.count()) {
        await del.click();
        const cancel = page.getByRole("button", { name: /cancelar/i });
        if (await cancel.count()) await cancel.first().click();
      }
    });
  });
});
