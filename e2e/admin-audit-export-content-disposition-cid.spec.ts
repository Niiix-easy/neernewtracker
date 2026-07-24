/**
 * E2E: valida que o download do export CSV/JSON carrega o `cid-<correlationId>`
 * no nome do arquivo entregue (Content-Disposition quando o download vem via
 * HTTP; fallback para o filename anunciado pelo blob quando é gerado
 * client-side). Em ambos os caminhos, o cid do filename deve bater com o
 * correlationId exibido no banner e com o correlationId emitido na
 * telemetria de success.
 */
import { test, expect, type Page } from "@playwright/test";
import { loginAdminOrMock } from "./support/mock-auth";

const KEY = "neertracker.admin.sensitive.log";
type TEvent = { event: string; context?: Record<string, unknown> };

async function readTelemetry(page: Page): Promise<TEvent[]> {
  return page.evaluate(
    () =>
      ((window as unknown as { __nertrackerTelemetry?: TEvent[] })
        .__nertrackerTelemetry ?? []) as TEvent[],
  );
}

function san(s: string) {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "")
    .slice(0, 40);
}

async function seed(page: Page, n: number) {
  await page.addInitScript(
    ({ key, n }) => {
      const now = Date.now();
      const items: unknown[] = [];
      for (let i = 0; i < n; i++) {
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
    },
    { key: KEY, n },
  );
}

function parseCdFilename(cd: string | null): string | null {
  if (!cd) return null;
  const star = cd.match(/filename\*\s*=\s*[^']+''([^;]+)/i);
  if (star) {
    try {
      return decodeURIComponent(star[1].trim());
    } catch {
      return star[1].trim();
    }
  }
  const quoted = cd.match(/filename\s*=\s*"((?:[^"\\]|\\.)*)"/i);
  if (quoted) return quoted[1].replace(/\\(.)/g, "$1");
  const bare = cd.match(/filename\s*=\s*([^;]+)/i);
  return bare ? bare[1].trim() : null;
}

for (const kind of ["csv", "json"] as const) {
  test(`Download ${kind.toUpperCase()}: Content-Disposition/filename carrega cid- coerente com banner e telemetria`, async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await loginAdminOrMock(page, "");
    await seed(page, 250);
    await page.goto("/admin/audit-sensitive");
    await page.getByTestId("audit-filtered-count-value").waitFor();

    // Captura a última resposta com Content-Disposition (se houver).
    let capturedCd: string | null = null;
    page.on("response", async (resp) => {
      try {
        const h = await resp.allHeaders();
        const cd = h["content-disposition"];
        if (cd && /attachment/i.test(cd)) capturedCd = cd;
      } catch {
        /* ignore */
      }
    });

    const dlP = page.waitForEvent("download", { timeout: 30_000 });
    await page.getByTestId(`audit-export-${kind}`).click();
    const dl = await dlP;

    await page.getByTestId(`audit-${kind}-stream-success`).waitFor({ timeout: 15_000 });
    const cidText = await page
      .getByTestId(`audit-${kind}-stream-success-correlation`)
      .innerText();
    const bannerCid = cidText.match(/correlationId=([\w:-]+)/)![1];
    const sanitized = san(bannerCid);

    const suggested = dl.suggestedFilename();
    const cdFilename = parseCdFilename(capturedCd);
    // Regra: pelo menos um dos dois (Content-Disposition ou filename
    // sugerido pelo blob) precisa exibir cid-<sanitized>.
    const cdMatches = !!cdFilename && cdFilename.includes(`cid-${sanitized}`);
    const suggestedMatches = suggested.includes(`cid-${sanitized}`);
    expect(
      cdMatches || suggestedMatches,
      `esperado cid-${sanitized} no filename (cd=${cdFilename}, suggested=${suggested})`,
    ).toBe(true);

    // Se veio Content-Disposition, ele deve anunciar attachment.
    if (capturedCd) {
      expect(capturedCd.toLowerCase()).toContain("attachment");
    }
    // Se o servidor anunciou filename, ele deve bater com o suggested.
    if (cdFilename) {
      expect(suggested).toBe(cdFilename);
    }

    // Telemetria: success com o mesmo correlationId.
    const events = await readTelemetry(page);
    const ok = events.find(
      (e) => e.event === `export_${kind}_success` && e.context?.correlationId === bannerCid,
    );
    expect(ok, "success com cid do banner").toBeTruthy();
  });
}
