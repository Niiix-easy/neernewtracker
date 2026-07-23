/**
 * E2E: falha do `navigator.clipboard.writeText` no banner de erro do export
 * JSON deve acionar o fallback (execCommand copy via textarea) e emitir
 * telemetria de success com `fallback: true`, mantendo o feedback acessível
 * via `role="status" + aria-live="polite"`.
 */
import { test, expect, type Page } from "@playwright/test";
import { loginAdminOrMock } from "./support/mock-auth";

const KEY = "neertracker.admin.sensitive.log";
type TEvent = { event: string; level?: string; context?: Record<string, unknown> };

async function readTelemetry(page: Page): Promise<TEvent[]> {
  return page.evaluate(
    () => ((window as unknown as { __nertrackerTelemetry?: TEvent[] }).__nertrackerTelemetry ?? []) as TEvent[],
  );
}

async function seed(page: Page) {
  await page.addInitScript(({ key }) => {
    const now = Date.now();
    const items = [] as unknown[];
    for (let i = 0; i < 150; i++) {
      items.push({
        id: `corr_${i}`,
        action: "export_success",
        actorId: null,
        actorEmail: "admin@test.local",
        target: "integ",
        targetType: "integration",
        details: `p-${i}`,
        route: "/admin/audit-sensitive",
        createdAt: new Date(now - i * 1000).toISOString(),
      });
    }
    window.localStorage.setItem(key, JSON.stringify(items));
    (window as unknown as { __forceExportFailure?: string }).__forceExportFailure = "json";

    // Clipboard writeText SEMPRE falha; execCommand("copy") captura via
    // handler manual e grava no store, simulando o fallback do UA.
    const store: { text: string; execCalls: number } = { text: "", execCalls: 0 };
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async () => { throw new Error("clipboard denied by policy"); },
        readText: async () => store.text,
      },
    });
    document.addEventListener("copy", (ev) => {
      const ta = document.activeElement as HTMLTextAreaElement | null;
      if (ta && "value" in ta) store.text = ta.value;
      store.execCalls++;
      ev.preventDefault();
    }, true);
    // Sobrescreve execCommand para reportar sucesso e disparar o evento copy.
    document.execCommand = ((cmd: string) => {
      if (cmd === "copy") {
        document.dispatchEvent(new Event("copy", { bubbles: true }));
        return true;
      }
      return false;
    }) as typeof document.execCommand;
    (window as unknown as { __clipboardStore?: typeof store }).__clipboardStore = store;
  }, { key: KEY });
}

test("Copiar ID: writeText falha → fallback execCommand copia e feedback aria-live aparece", async ({ page }) => {
  test.setTimeout(60_000);
  await loginAdminOrMock(page, "");
  await seed(page);
  await page.goto("/admin/audit-sensitive");
  await page.getByTestId("audit-filtered-count-value").waitFor();

  await page.getByTestId("audit-export-json").click();
  await expect(page.getByTestId("audit-json-stream-error")).toBeVisible({ timeout: 10_000 });

  const raw = await page.getByTestId("audit-json-stream-error-correlation").innerText();
  const id = raw.match(/correlationId=([\w:-]+)/)![1];

  const status = page.getByTestId("audit-json-stream-copy-status");
  await expect(status).toHaveAttribute("role", "status");
  await expect(status).toHaveAttribute("aria-live", "polite");

  await page.getByTestId("audit-json-stream-error-copy").click();

  // Feedback acessível: menciona "fallback" e inclui o ID.
  await expect(status).toContainText("fallback", { timeout: 3000 });
  await expect(status).toContainText(id);

  const store = await page.evaluate(
    () => (window as unknown as { __clipboardStore?: { text: string; execCalls: number } }).__clipboardStore,
  );
  expect(store?.text).toBe(id);
  expect(store?.execCalls ?? 0).toBeGreaterThan(0);

  const events = await readTelemetry(page);
  const success = events.find(
    (e) => e.event === "export_json_copy_correlation_success" && e.context?.correlationId === id,
  );
  expect(success, "deve emitir success mesmo via fallback").toBeTruthy();
  expect(success!.context?.fallback).toBe(true);
  expect(success!.context?.scope).toBe("error-banner");
  expect(typeof success!.context?.primaryError).toBe("string");
});
