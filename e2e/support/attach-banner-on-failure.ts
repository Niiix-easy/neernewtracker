/**
 * Registra um `afterEach` que, quando o teste falha, tira uma captura
 * do banner de erro/cancel/progress do export (o que estiver visível)
 * e anexa ao TestInfo como screenshot dedicado — além dos screenshots
 * automáticos do Playwright. Facilita ler o relatório agregado sem
 * abrir o trace inteiro.
 *
 * Uso, no topo de um spec:
 *   import { attachBannerOnFailure } from "./support/attach-banner-on-failure";
 *   attachBannerOnFailure();
 */
import { test } from "@playwright/test";

const BANNER_TESTIDS = [
  "audit-csv-stream-error",
  "audit-json-stream-error",
  "audit-csv-stream-progress",
  "audit-json-stream-progress",
  "audit-csv-stream-success",
  "audit-json-stream-success",
];

export function attachBannerOnFailure(): void {
  test.afterEach(async ({ page }, testInfo) => {
    if (testInfo.status === testInfo.expectedStatus) return;
    for (const tid of BANNER_TESTIDS) {
      const loc = page.getByTestId(tid);
      const count = await loc.count().catch(() => 0);
      if (!count) continue;
      const visible = await loc.first().isVisible().catch(() => false);
      if (!visible) continue;
      try {
        const buf = await loc.first().screenshot({ timeout: 2000 });
        await testInfo.attach(`banner-${tid}.png`, {
          body: buf,
          contentType: "image/png",
        });
      } catch {
        /* ignore */
      }
    }
    // Fallback: se nenhum banner estava visível, snapshot da região do topo.
    try {
      const buf = await page.screenshot({
        timeout: 2000,
        clip: { x: 0, y: 0, width: 1280, height: 400 },
      });
      await testInfo.attach("banner-fallback-top.png", {
        body: buf,
        contentType: "image/png",
      });
    } catch {
      /* ignore */
    }
  });
}
