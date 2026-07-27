/**
 * Registro guardado do service worker gerado pelo vite-plugin-pwa.
 * Só ativa em produção, mesma origem, fora de iframes e fora do preview Lovable.
 * Suporta kill-switch via `?sw=off`.
 */
const APP_SW_PATH = "/sw.js";

function isPreviewHost(hostname: string): boolean {
  return (
    hostname.startsWith("id-preview--") ||
    hostname.startsWith("preview--") ||
    hostname === "lovableproject.com" ||
    hostname.endsWith(".lovableproject.com") ||
    hostname === "lovableproject-dev.com" ||
    hostname.endsWith(".lovableproject-dev.com") ||
    hostname === "beta.lovable.dev" ||
    hostname.endsWith(".beta.lovable.dev")
  );
}

/**
 * Remove o SW da app e apaga os caches do Workbox.
 * Sem a limpeza dos caches, o preview continua servindo o precache antigo
 * (build anterior) mesmo depois do unregister.
 */
async function unregisterAppSW() {
  if (!("serviceWorker" in navigator)) return;
  const regs = await navigator.serviceWorker.getRegistrations();
  await Promise.allSettled(
    regs
      .filter((r) => r.active?.scriptURL?.endsWith(APP_SW_PATH))
      .map((r) => r.unregister()),
  );
  await clearAppCaches();
}

/** Apaga os caches gerados pelo Workbox/vite-plugin-pwa (precache e runtime). */
export async function clearAppCaches(): Promise<number> {
  if (typeof caches === "undefined") return 0;
  try {
    const keys = await caches.keys();
    const stale = keys.filter((k) => /workbox|precache|-cache|nertracker/i.test(k));
    await Promise.allSettled(stale.map((k) => caches.delete(k)));
    return stale.length;
  } catch {
    return 0;
  }
}


export async function registerPWA(): Promise<void> {
  if (typeof window === "undefined") return;
  if (!("serviceWorker" in navigator)) return;

  const isProd = import.meta.env.PROD;
  const inIframe = window.self !== window.top;
  const url = new URL(window.location.href);
  const killed = url.searchParams.get("sw") === "off";
  const preview = isPreviewHost(window.location.hostname);

  if (!isProd || inIframe || preview || killed) {
    await unregisterAppSW();
    return;
  }

  try {
    await navigator.serviceWorker.register(APP_SW_PATH, { scope: "/" });
  } catch (err) {
    console.warn("[pwa] registration failed", err);
  }
}
