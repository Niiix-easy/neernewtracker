/**
 * Testes unitários para o utilitário de deep link.
 * Valida a URL gerada (preserva source/filtros no destino) e que
 * o toast correto é disparado em sucesso e falha de clipboard.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { toast } from "sonner";
import { buildDeepLinkUrl, copyDeepLink } from "./deep-link";

describe("buildDeepLinkUrl", () => {
  it("gera URL com correlationId codificado e source=admin_alert por padrão", () => {
    const url = buildDeepLinkUrl("rp_stripe_abc/123", { origin: "https://app.local" });
    expect(url).toBe(
      "https://app.local/webhooks?corr=rp_stripe_abc%2F123&source=admin_alert",
    );
  });

  it("respeita source explícito (preserva contexto do filtro)", () => {
    const url = buildDeepLinkUrl("corr-1", { origin: "https://x.io", source: "modal" });
    expect(url).toContain("source=modal");
    expect(url).toContain("corr=corr-1");
  });
});

describe("copyDeepLink", () => {
  beforeEach(() => {
    vi.mocked(toast.success).mockClear();
    vi.mocked(toast.error).mockClear();
  });

  it("dispara toast.success e retorna true quando clipboard funciona", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    const ok = await copyDeepLink("corr-ok", { origin: "https://a.io", source: "admin_alert" });

    expect(ok).toBe(true);
    expect(writeText).toHaveBeenCalledWith(
      "https://a.io/webhooks?corr=corr-ok&source=admin_alert",
    );
    expect(toast.success).toHaveBeenCalledWith("Deep link copiado.");
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("dispara toast.error quando o clipboard rejeita", async () => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: vi.fn().mockRejectedValue(new Error("blocked")) },
    });

    const ok = await copyDeepLink("corr-x", { origin: "https://a.io" });

    expect(ok).toBe(false);
    expect(toast.error).toHaveBeenCalledWith("Falha ao copiar deep link.");
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("dispara toast.error quando clipboard não existe", async () => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: undefined,
    });

    const ok = await copyDeepLink("corr-y", { origin: "https://a.io" });

    expect(ok).toBe(false);
    expect(toast.error).toHaveBeenCalledWith("Falha ao copiar deep link.");
  });
});
