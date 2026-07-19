/**
 * Utilitário para gerar/copiar o deep link de uma correlationId.
 * Extraído para permitir testes unitários do toast e da URL gerada.
 */
import { toast } from "sonner";

export type DeepLinkSource = "deep_link" | "modal" | "admin_alert";

export function buildDeepLinkUrl(
  correlationId: string,
  opts: { origin?: string; source?: DeepLinkSource } = {},
): string {
  const origin =
    opts.origin ??
    (typeof window !== "undefined" ? window.location.origin : "http://localhost");
  const source = opts.source ?? "admin_alert";
  return `${origin}/webhooks?corr=${encodeURIComponent(correlationId)}&source=${source}`;
}

export async function copyDeepLink(
  correlationId: string,
  opts: { origin?: string; source?: DeepLinkSource } = {},
): Promise<boolean> {
  const url = buildDeepLinkUrl(correlationId, opts);
  try {
    if (!navigator?.clipboard?.writeText) throw new Error("clipboard indisponível");
    await navigator.clipboard.writeText(url);
    toast.success("Deep link copiado.");
    return true;
  } catch {
    toast.error("Falha ao copiar deep link.");
    return false;
  }
}
