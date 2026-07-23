/**
 * E2E: negação de permissão do Clipboard API ao clicar em "Copiar ID"
 * no banner de erro do export JSON. Valida que o feedback acessível
 * (role="status" / aria-live="polite") anuncia o correlationId e que
 * o fallback via textarea/execCommand é utilizado quando disponível.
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
    for (let i = 0; i < 220; i++) {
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

    // Nega Clipboard API — writeText lança NotAllowedError, obrigando o fallback.
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async () => {
          const err = new Error("NotAllowedError: permission denied");
          (err as unknown as { name: string }).name = "NotAllowedError";
          throw err;
        },
        readText: async () => "",
      },
    });

    // Espelha execCommand('copy') em um buffer inspecionável.
    const store: { text: string; called: number } = { text: "", called: 0 };
    (window as unknown as { __clipboardStore?: typeof store }).__clipboardStore = store;
    const origExec = document.execCommand.bind(document);
    document.execCommand = ((cmd: string, ...rest: unknown[]) => {
      if (cmd === "copy") {
        store.called++;
        const active = document.activeElement as HTMLTextAreaElement | null;
        if (active && "value" in active) store.text = active.value;
        return true;
      }
      return origExec(cmd, ...(rest as [boolean?, string?]));
    }) as typeof document.execCommand;
  }, { key: KEY });
}

test("Clipboard negado: usa fallback e anuncia feedback acessível", async ({ page }) => {
  test.setTimeout(60_000);
  await loginAdminOrMock(page, "");
  await seed(page);
  await page.goto("/admin/audit-sensitive");
  await page.getByTestId("audit-filtered-count-value").waitFor();

  await page.getByTestId("audit-export-json").click();
  await expect(page.getByTestId("audit-json-stream-error")).toBeVisible({ timeout: 10_000 });

  const raw = await page.getByTestId("audit-json-stream-error-correlation").innerText();
  const m = raw.match(/correlationId=([\w:-]+)/);
  expect(m).not.toBeNull();
  const id = m![1];

  const status = page.getByTestId("audit-json-stream-copy-status");
  await expect(status).toHaveAttribute("role", "status");
  await expect(status).toHaveAttribute("aria-live", "polite");

  await page.getByTestId("audit-json-stream-error-copy").click();

  // Feedback deve indicar fallback e conter o correlationId.
  await expect(status).toContainText("fallback", { timeout: 3000 });
  await expect(status).toContainText(id, { timeout: 3000 });

  // O buffer do execCommand recebeu exatamente o id.
  const buf = await page.evaluate(
    () => (window as unknown as { __clipboardStore?: { text: string; called: number } }).__clipboardStore ?? { text: "", called: 0 },
  );
  expect(buf.called).toBeGreaterThan(0);
  expect(buf.text).toBe(id);

  // Telemetria: success com fallback=true e primaryError contendo NotAllowed.
  const events = await readTelemetry(page);
  const success = events.find(
    (e) => e.event === "export_json_copy_correlation_success" && e.context?.correlationId === id,
  );
  expect(success, "deve emitir success").toBeTruthy();
  expect(success!.context?.fallback).toBe(true);
  expect(String(success!.context?.primaryError ?? "")).toMatch(/NotAllowed|permission|denied/i);
  expect(success!.context?.scope).toBe("error-banner");
});
