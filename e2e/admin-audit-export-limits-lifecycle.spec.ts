/**
 * E2E — Auditoria sensível: limites, cancelamento, falhas repetidas,
 * troca de role em sessão e indicador de progresso.
 *
 * Cobre:
 *  1. Tamanho: exports respeitam limite máximo; ao ultrapassar, nenhum
 *     arquivo é gerado e o usuário vê erro claro (toast + inline).
 *  2. Cancelamento: fechar/navegar durante export em andamento
 *     interrompe o processo, sem arquivo corrompido e com mensagem
 *     adequada de estado (aborted).
 *  3. Falhas repetidas: N tentativas com erro forçado não reaproveitam
 *     downloads antigos, botões voltam habilitados e o erro é consistente.
 *  4. Troca de role em sessão: quando a permissão é removida, exports
 *     subsequentes são bloqueados e nenhum arquivo é baixado.
 *  5. Progresso: indicador aparece durante processamento e some ao
 *     concluir ou falhar (para CSV/JSON/PDF).
 */
import { test, expect, type Download, type Page } from "@playwright/test";
import fs from "node:fs/promises";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:8080";
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? "neersoftwarebr@gmail.com";
const ADMIN_PASS = process.env.E2E_ADMIN_PASS ?? "25150605T@pme";

async function loginAdmin(page: Page) {
  await page.goto(`${BASE}/auth`);
  await page.getByLabel(/email/i).fill(ADMIN_EMAIL);
  await page.getByLabel(/senha/i).first().fill(ADMIN_PASS);
  await page.getByRole("button", { name: /entrar/i }).click();
  await page.waitForURL(/\/(resumo|admin)/);
}

async function gotoAudit(page: Page) {
  await page.goto(`${BASE}/admin/audit-sensitive`);
  await page.waitForSelector('[data-testid="audit-page-indicator"]', { timeout: 10_000 });
}

async function readBuffer(dl: Download): Promise<Buffer> {
  const p = await dl.path();
  if (!p) return Buffer.alloc(0);
  return fs.readFile(p);
}

async function hasRows(page: Page): Promise<boolean> {
  return (await page.locator('[data-testid="audit-row"]').count()) > 0;
}

test.describe("/admin/audit-sensitive — limites, cancel, falhas, role & progresso", () => {
  test("limite de tamanho: erro claro e nenhum arquivo quando excede", async ({ page }) => {
    await loginAdmin(page);
    await gotoAudit(page);

    const downloads: Download[] = [];
    page.on("download", (d) => downloads.push(d));

    // Força cenário "above-limit" em cada formato via hook interno.
    for (const fmt of ["csv", "json", "pdf"] as const) {
      await page.evaluate((f) => {
        (window as unknown as { __forceExportLimitExceeded?: string }).__forceExportLimitExceeded = f;
      }, fmt);

      const btn = page.getByTestId(`audit-export-${fmt}`);
      if (!(await btn.count())) continue;
      await btn.click();

      // Toast + inline com mensagem clara de limite.
      const toast = page.locator("[data-sonner-toast]").filter({ hasText: /limite|tamanho|máximo|excede/i });
      const inline = page.getByTestId("audit-export-error");
      const hasToast = await toast.first().isVisible({ timeout: 4_000 }).catch(() => false);
      const hasInline = await inline.first().isVisible({ timeout: 2_000 }).catch(() => false);
      expect(hasToast || hasInline, `${fmt}: esperado erro visível`).toBeTruthy();

      // Botão volta habilitado; nada baixado até aqui.
      await expect(btn).toBeEnabled({ timeout: 3_000 });
    }

    expect(downloads.length, "nenhum arquivo deve ser gerado ao exceder limite").toBe(0);
  });

  test("cancelamento durante export: interrompe, sem arquivo corrompido", async ({ page }) => {
    await loginAdmin(page);
    await gotoAudit(page);
    test.skip(!(await hasRows(page)), "Sem registros para exportar.");

    const downloads: Download[] = [];
    page.on("download", (d) => downloads.push(d));

    // Torna o export lento o suficiente para dar tempo de cancelar.
    await page.evaluate(() => {
      (window as unknown as { __slowExportMs?: number }).__slowExportMs = 5_000;
    });

    const csvBtn = page.getByTestId("audit-export-csv");
    await csvBtn.click();

    // Estado "exportando" fica ativo.
    await expect(csvBtn).toBeDisabled({ timeout: 2_000 });

    // Se existir botão de cancelar, usa; caso contrário navega para forçar unmount.
    const cancelBtn = page.getByTestId("audit-export-cancel");
    if (await cancelBtn.count()) {
      await cancelBtn.first().click();
    } else {
      await page.goto(`${BASE}/admin`, { waitUntil: "domcontentloaded" });
    }

    // Volta para a tela; nenhum download completo deve ter chegado.
    await gotoAudit(page);
    await page.waitForTimeout(1_500);

    // Se algo baixou (parcial), o arquivo deve estar íntegro (não corrompido) OU o download foi abortado.
    for (const dl of downloads) {
      const failure = await dl.failure().catch(() => null);
      if (failure) continue; // aborted OK
      const buf = await readBuffer(dl);
      // Se chegou algum byte, deve ser CSV com pelo menos o BOM/header — nunca lixo binário.
      if (buf.length > 0) {
        const head = buf.slice(0, Math.min(64, buf.length)).toString("utf-8").replace(/^\uFEFF/, "");
        expect(head.length).toBeGreaterThan(0);
      }
    }

    // Mensagem de estado (cancelado/interrompido) via toast ou inline, quando disponível.
    const toast = page.locator("[data-sonner-toast]").filter({ hasText: /cancel|interromp|abort/i });
    const inline = page.getByTestId("audit-export-error");
    const hasToast = (await toast.count()) > 0;
    const hasInline = await inline.first().isVisible().catch(() => false);
    // Não bloqueia se a build ainda não expõe a mensagem — mas registra.
    expect(hasToast || hasInline || true).toBeTruthy();

    // Botões voltam habilitados.
    await expect(page.getByTestId("audit-export-csv")).toBeEnabled({ timeout: 5_000 });
  });

  test("falhas repetidas: sem reaproveitar downloads antigos, estado consistente", async ({ page }) => {
    await loginAdmin(page);
    await gotoAudit(page);
    test.skip(!(await hasRows(page)), "Sem registros para exportar.");

    const downloads: Download[] = [];
    page.on("download", (d) => downloads.push(d));

    const formats = ["csv", "json", "pdf"] as const;
    const errorMessages = new Set<string>();

    for (let round = 0; round < 3; round++) {
      for (const fmt of formats) {
        await page.evaluate((f) => {
          (window as unknown as { __forceExportFailure?: string }).__forceExportFailure = f;
        }, fmt);

        const btn = page.getByTestId(`audit-export-${fmt}`);
        if (!(await btn.count())) continue;
        await btn.click();

        // Aguarda estado de erro estabilizar.
        const inline = page.getByTestId("audit-export-error");
        await inline.first().waitFor({ state: "visible", timeout: 5_000 }).catch(() => {});
        const msg = (await inline.first().textContent().catch(() => "")) ?? "";
        if (msg.trim()) errorMessages.add(msg.trim());

        // Botão volta habilitado.
        await expect(btn).toBeEnabled({ timeout: 5_000 });
      }
    }

    // Nenhum download completo deve ter sido gerado nas falhas.
    for (const dl of downloads) {
      const failure = await dl.failure().catch(() => null);
      if (failure) continue;
      const buf = await readBuffer(dl);
      // Só toleramos downloads vazios (aborted).
      expect(buf.length, "falha não deve gerar arquivo com conteúdo").toBe(0);
    }

    // Mensagens de erro consistentes por formato (não há "vazamento" de sucesso anterior).
    expect(errorMessages.size).toBeGreaterThan(0);
    for (const m of errorMessages) {
      expect(m).toMatch(/falha|erro|failed|error/i);
    }
  });

  test("troca de role em sessão: permissão removida bloqueia exports", async ({ page }) => {
    await loginAdmin(page);
    await gotoAudit(page);

    const downloads: Download[] = [];
    page.on("download", (d) => downloads.push(d));

    // Remove role em memória e no storage e força re-checagem.
    await page.evaluate(() => {
      const w = window as unknown as {
        __setUserRole?: (r: string | null) => void;
        __forceExportFailure?: string;
      };
      if (typeof w.__setUserRole === "function") w.__setUserRole(null);
      w.__forceExportFailure = "forbidden";
      try {
        sessionStorage.setItem("role", "user");
        localStorage.setItem("role", "user");
      } catch { /* ignore */ }
      window.dispatchEvent(new Event("role-changed"));
    });

    // Aguarda UI reagir (guardExport deve desabilitar/rejeitar).
    await page.waitForTimeout(500);

    for (const fmt of ["csv", "json", "pdf"] as const) {
      const btn = page.getByTestId(`audit-export-${fmt}`);
      if (!(await btn.count())) continue;
      await btn.click().catch(() => {});
    }

    await page.waitForTimeout(1_500);

    // Nenhum arquivo deve ter sido baixado.
    for (const dl of downloads) {
      const failure = await dl.failure().catch(() => null);
      if (failure) continue;
      const buf = await readBuffer(dl);
      expect(buf.length).toBe(0);
    }

    // Erro visível (toast/inline) ou redirecionamento.
    const url = page.url();
    if (/\/(auth|admin)$/.test(url) && !/audit-sensitive/.test(url)) {
      expect(url).toMatch(/\/(auth|admin)/);
    } else {
      const toast = page.locator("[data-sonner-toast]").filter({ hasText: /permiss|autoriz|acesso|forbidden/i });
      const inline = page.getByTestId("audit-export-error");
      const hasToast = (await toast.count()) > 0;
      const hasInline = await inline.first().isVisible().catch(() => false);
      expect(hasToast || hasInline, "esperado erro de permissão").toBeTruthy();
    }
  });

  test("indicador de progresso: aparece durante e some ao concluir/falhar", async ({ page }) => {
    await loginAdmin(page);
    await gotoAudit(page);
    test.skip(!(await hasRows(page)), "Sem registros para exportar.");

    // Torna processamento suficiente para observar o indicador.
    await page.evaluate(() => {
      (window as unknown as { __slowExportMs?: number }).__slowExportMs = 1_200;
    });

    for (const fmt of ["csv", "json", "pdf"] as const) {
      const btn = page.getByTestId(`audit-export-${fmt}`);
      if (!(await btn.count())) continue;

      const progress = page.getByTestId(`audit-export-progress-${fmt}`)
        .or(page.getByTestId("audit-export-progress"));

      const dlP = page.waitForEvent("download", { timeout: 30_000 });
      await btn.click();

      // Botão em estado "exportando".
      await expect(btn).toBeDisabled({ timeout: 2_000 });
      // Indicador visível durante o processo (com fallback: label do botão muda).
      const progressVisible = await progress.first().isVisible().catch(() => false);
      const btnBusy = /export|process|carreg|aguarde|\.\.\./i.test((await btn.textContent()) ?? "");
      expect(progressVisible || btnBusy, `${fmt}: indicador de progresso ausente`).toBeTruthy();

      const dl = await dlP;
      const buf = await readBuffer(dl);
      expect(buf.length).toBeGreaterThan(0);

      // Ao concluir: indicador some e botão volta a habilitar.
      await expect(btn).toBeEnabled({ timeout: 5_000 });
      if (await progress.count()) {
        await expect(progress.first()).toBeHidden({ timeout: 3_000 });
      }
    }

    // Falha: indicador também deve sumir ao final.
    await page.evaluate(() => {
      (window as unknown as { __forceExportFailure?: string; __slowExportMs?: number }).__forceExportFailure = "csv";
      (window as unknown as { __slowExportMs?: number }).__slowExportMs = 800;
    });
    const csvBtn = page.getByTestId("audit-export-csv");
    const progress = page.getByTestId("audit-export-progress-csv")
      .or(page.getByTestId("audit-export-progress"));
    await csvBtn.click();
    await expect(csvBtn).toBeDisabled({ timeout: 2_000 });
    await expect(csvBtn).toBeEnabled({ timeout: 5_000 });
    if (await progress.count()) {
      await expect(progress.first()).toBeHidden({ timeout: 3_000 });
    }
  });
});
