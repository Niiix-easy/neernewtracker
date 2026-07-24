/**
 * E2E: cancelar o streaming de CSV e JSON no meio do processamento
 * NÃO deve emitir eventos de success. Deve emitir `export_<kind>_cancel`
 * (ou `failure`, quando cancelamento é modelado como falha) com o MESMO
 * correlationId do `start` correspondente. Também garante que:
 *  - O banner exibido tem `aria-live`, `aria-atomic` e `aria-describedby`
 *    apontando para um elemento existente ANTES de checarmos a ausência do
 *    evento de success.
 *  - Nenhum download é entregue completo em disco.
 *  - Se um `Content-Disposition` for observado durante o cancelamento, ele
 *    NÃO pode ter formato compatível com um export_*_success (attachment +
 *    filename contendo `cid-<correlationId do start>`).
 */
import { test, expect, type Page, type Response, type TestInfo } from "@playwright/test";
import { loginAdminOrMock } from "./support/mock-auth";
import { attachBannerOnFailure } from "./support/attach-banner-on-failure";

attachBannerOnFailure();

const KEY = "neertracker.admin.sensitive.log";
type TEvent = { event: string; context?: Record<string, unknown> };

async function readTelemetry(page: Page): Promise<TEvent[]> {
  return page.evaluate(
    () =>
      ((window as unknown as { __nertrackerTelemetry?: TEvent[] })
        .__nertrackerTelemetry ?? []) as TEvent[],
  );
}

async function seed(page: Page, n: number) {
  await page.addInitScript(
    ({ key, n }) => {
      const now = Date.now();
      const items: unknown[] = [];
      for (let i = 0; i < n; i++) {
        items.push({
          id: `corr_${i}`,
          action: i % 2 === 0 ? "export_success" : "app_settings_read",
          actorId: null,
          actorEmail: `admin${i % 3}@test.local`,
          target: `integ_${i % 5}`,
          targetType: "integration",
          details: `payload-${i}`,
          route: "/admin/audit-sensitive",
          createdAt: new Date(now - i * 1000).toISOString(),
        });
      }
      window.localStorage.setItem(key, JSON.stringify(items));
    },
    { key: KEY, n },
  );
}

for (const kind of ["csv", "json"] as const) {
  test(`Cancelar ${kind.toUpperCase()} no meio do streaming não emite success`, async ({ page }, testInfo: TestInfo) => {
    async function snap(label: string) {
      try {
        const buf = await page.screenshot({ fullPage: false });
        await testInfo.attach(`banner-cancel-${kind}-${label}`, {
          body: buf,
          contentType: "image/png",
        });
      } catch {
        // screenshot é diagnóstico; falha silenciosa.
      }
    }
    test.setTimeout(60_000);
    await loginAdminOrMock(page, "");
    await seed(page, 4000);

    const downloads: import("@playwright/test").Download[] = [];
    page.on("download", (d) => downloads.push(d));

    // Captura Content-Disposition de qualquer response durante o fluxo
    // para validar depois que um cancelamento NÃO se comporta como success.
    const dispositions: { url: string; value: string }[] = [];
    page.on("response", (r: Response) => {
      const cd =
        r.headers()["content-disposition"] ??
        r.headers()["Content-Disposition"];
      if (cd) dispositions.push({ url: r.url(), value: cd });
    });

    await page.goto("/admin/audit-sensitive");
    await page.getByTestId("audit-filtered-count-value").waitFor();

    await page.getByTestId(`audit-export-${kind}`).click();

    const progress = page.getByTestId(`audit-${kind}-stream-progress`);
    await expect(progress).toBeVisible({ timeout: 5000 });

    // === Validação ARIA no banner antes de olhar telemetria/success ===
    // O banner de progresso/estado tem aria-live e aria-atomic; o
    // aria-describedby deve apontar para um elemento existente.
    const liveAttr = await progress.getAttribute("aria-live");
    expect(liveAttr, "aria-live presente no banner").toMatch(/polite|assertive/);
    const atomicAttr = await progress.getAttribute("aria-atomic");
    expect(atomicAttr, "aria-atomic presente no banner").toBe("true");
    const describedBy = await progress.getAttribute("aria-describedby");
    expect(describedBy, "aria-describedby presente no banner").toBeTruthy();
    if (describedBy) {
      for (const id of describedBy.split(/\s+/).filter(Boolean)) {
        const target = page.locator(`#${CSS.escape(id)}`);
        await expect(
          target,
          `elemento referenciado por aria-describedby (#${id}) deve existir`,
        ).toHaveCount(1);
      }
    }

    const cancelBtn = page.getByTestId(`audit-${kind}-stream-cancel`);
    await expect(cancelBtn).toBeVisible();
    // Snapshot ANTES do cancel para inspeção do banner "em progresso".
    await snap("during");
    await cancelBtn.click();

    // Estado final do banner: ou desaparece por completo, ou aparece o
    // banner de erro/cancelamento (nunca o banner de sucesso).
    const errorBanner = page.getByTestId(`audit-${kind}-stream-error`);
    const successBanner = page.getByTestId(`audit-${kind}-stream-success`);
    await expect
      .poll(
        async () => {
          const [prog, err, ok] = await Promise.all([
            progress.isVisible().catch(() => false),
            errorBanner.isVisible().catch(() => false),
            successBanner.isVisible().catch(() => false),
          ]);
          if (ok) return "success";
          if (!prog && !err) return "cleared";
          if (!prog && err) return "error";
          return "still-progressing";
        },
        { timeout: 5000, message: "banner de cancelamento deve concluir" },
      )
      .toMatch(/^(cleared|error)$/);
    // Nunca deve terminar no estado de sucesso.
    // Snapshot do estado final do banner (cleared/error) para diagnóstico.
    await snap("final");
    await expect(successBanner).toBeHidden();



    // Nenhum download entregue completo ao cancelar.
    await page.waitForTimeout(400);
    for (const d of downloads) {
      const p = await d.path().catch(() => null);
      if (p) {
        const { statSync, existsSync } = await import("node:fs");
        const exists = existsSync(p);
        const size = exists ? statSync(p).size : 0;
        expect(
          !exists || size === 0,
          `download cancelado não pode ter conteúdo (path=${p}, size=${size})`,
        ).toBe(true);
      }
    }

    const events = await readTelemetry(page);
    const startIdx = events.findIndex((e) => e.event === `export_${kind}_start`);
    expect(startIdx, "start emitido").toBeGreaterThanOrEqual(0);
    const cid = String(events[startIdx].context?.correlationId ?? "");
    expect(cid).toBeTruthy();

    // Content-Disposition observado NÃO pode indicar um download completo
    // (attachment) com filename contendo o cid do start. Um cancelamento
    // legítimo pode até não emitir header algum — o que importa é que, se
    // emitir, não pode ser compatível com o padrão de success.
    for (const d of dispositions) {
      const v = d.value.toLowerCase();
      const looksLikeSuccess =
        v.includes("attachment") && v.includes(`cid-${cid.toLowerCase()}`);
      expect(
        looksLikeSuccess,
        `Content-Disposition de cancelamento não pode ser compatível com success (url=${d.url}, header=${d.value})`,
      ).toBe(false);
    }
    // Também: nenhum suggestedFilename de download entregue pode conter o cid.
    for (const dl of downloads) {
      const name = dl.suggestedFilename();
      expect(
        name.toLowerCase().includes(`cid-${cid.toLowerCase()}`),
        `suggestedFilename do cancel não pode conter cid- do start (name=${name})`,
      ).toBe(false);
    }

    // Success NUNCA deve ocorrer para este correlationId.
    const successForCid = events.find(
      (e) => e.event === `export_${kind}_success` && e.context?.correlationId === cid,
    );
    expect(successForCid, "não deve emitir success após cancel").toBeUndefined();

    // Deve haver cancel (ou failure) com o MESMO correlationId após o start.
    const cancelIdx = events.findIndex(
      (e, i) =>
        i > startIdx &&
        e.context?.correlationId === cid &&
        (e.event === `export_${kind}_cancel` || e.event === `export_${kind}_failure`),
    );
    expect(cancelIdx, "cancel/failure com mesmo cid emitido").toBeGreaterThan(startIdx);

    // Após o cancel, NENHUM evento de sucesso ou conclusão pode ocorrer
    // para o mesmo correlationId — nem os alias comuns de conclusão.
    const forbiddenAfterCancel = new Set([
      `export_${kind}_success`,
      `export_${kind}_complete`,
      `export_${kind}_completed`,
      `export_${kind}_finish`,
      `export_${kind}_finished`,
      `export_${kind}_done`,
    ]);
    // Coleta eventos residuais por até 1s para pegar telemetria assíncrona.
    await page.waitForTimeout(1000);
    const afterEvents = await readTelemetry(page);
    const leaked = afterEvents.filter(
      (e, i) =>
        i > cancelIdx &&
        e.context?.correlationId === cid &&
        forbiddenAfterCancel.has(e.event),
    );
    expect(
      leaked,
      `nenhum evento de sucesso/conclusão pode ser emitido após cancel para o mesmo cid (vazou: ${leaked
        .map((e) => e.event)
        .join(", ")})`,
    ).toEqual([]);


    // UI segue responsiva: botão de export volta a ficar habilitado.
    await expect(page.getByTestId(`audit-export-${kind}`)).toBeEnabled();
  });
}
