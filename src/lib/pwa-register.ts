/**
 * Registro guardado do service worker gerado pelo vite-plugin-pwa.
 * Detecta automaticamente preview/build antigo servido por cache e limpa
 * tudo sem depender de `?sw=off` (o kill-switch segue funcionando).
 */
import { evaluateStale, selectAppCacheKeys, describeVerdict } from "@/lib/pwa-stale";

const APP_SW_PATH = "/sw.js";
const BUILD_KEY = "nertracker:build-id";
const RELOAD_KEY = "nertracker:sw-reloaded";

/** Identificador do build atual (muda a cada deploy do bundle). */
function currentBuildId(): string {
  const env = import.meta.env as Record<string, string | undefined>;
  return env.VITE_BUILD_ID || env.MODE || "dev";
}

/** Apaga os caches gerados pelo Workbox/vite-plugin-pwa (precache e runtime). */
export async function clearAppCaches(): Promise<number> {
  if (typeof caches === "undefined") return 0;
  try {
    const stale = selectAppCacheKeys(await caches.keys());
    await Promise.allSettled(stale.map((k) => caches.delete(k)));
    return stale.length;
  } catch {
    return 0;
  }
}

/** Remove o SW da app e apaga os caches associados. */
export async function unregisterAppSW(): Promise<number> {
  if (!("serviceWorker" in navigator)) return 0;
  let removed = 0;
  try {
    const regs = await navigator.serviceWorker.getRegistrations();
    for (const r of regs) {
      const url = r.active?.scriptURL ?? r.waiting?.scriptURL ?? r.installing?.scriptURL ?? "";
      if (url.endsWith(APP_SW_PATH)) {
        await r.unregister();
        removed += 1;
      }
    }
  } catch {
    /* ignora */
  }
  await clearAppCaches();
  return removed;
}

async function registeredScriptUrls(): Promise<string[]> {
  try {
    const regs = await navigator.serviceWorker.getRegistrations();
    return regs
      .map((r) => r.active?.scriptURL ?? r.waiting?.scriptURL ?? r.installing?.scriptURL ?? "")
      .filter(Boolean);
  } catch {
    return [];
  }
}

/**
 * Executa a limpeza automática. Recarrega no máximo uma vez por sessão
 * para não entrar em laço de reload.
 */
export async function ensureFreshApp(): Promise<void> {
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;

  const build = currentBuildId();
  const url = new URL(window.location.href);

  // Força limpeza se houver parâmetro de debug ou build mismatch severo
  const force = url.searchParams.has("sw-clear") || url.searchParams.has("fresh");

  const verdict = evaluateStale({
    hostname: window.location.hostname,
    isProd: !!import.meta.env.PROD,
    inIframe: window.self !== window.top,
    killSwitch: url.searchParams.get("sw") === "off",
    hasController: !!navigator.serviceWorker.controller,
    currentBuildId: build,
    storedBuildId: safeGet(BUILD_KEY),
    registeredScriptUrls: await registeredScriptUrls(),
    appSwPath: APP_SW_PATH,
  });

  safeSet(BUILD_KEY, build);

  if (verdict.stale || force) {
    console.info("[pwa]", force ? "Force clearing" : describeVerdict(verdict));
    await unregisterAppSW();
    // Limpeza ultra-agressiva de caches e storage para resolver "preview behind latest changes"
    if (typeof caches !== "undefined") {
      try {
        const keys = await caches.keys();
        await Promise.all(keys.map(k => caches.delete(k)));
      } catch (e) {
        console.warn("[pwa] cache clear failed", e);
      }
    }
    // Opcional: limpar também localStorage em caso de força bruta extrema se o usuário pedir 'sw-clear=all'
    if (url.searchParams.get("sw-clear") === "all") {
      localStorage.clear();
      sessionStorage.clear();
    }
    if ((verdict.shouldReload || force) && !sessionFlag(RELOAD_KEY)) {
      window.location.reload();
      return;
    }
  } else if (!verdict.shouldRegister) {
    await unregisterAppSW();
  }

  if (!verdict.shouldRegister) return;

  try {
    const reg = await navigator.serviceWorker.register(APP_SW_PATH, { scope: "/" });
    // Um worker novo aguardando significa build mais recente disponível:
    // assume o controle imediatamente para não servir HTML antigo.
    reg.addEventListener("updatefound", () => {
      const sw = reg.installing;
      sw?.addEventListener("statechange", () => {
        if (sw.state === "installed" && navigator.serviceWorker.controller) {
          void clearAppCaches();
        }
      });
    });
  } catch (err) {
    console.warn("[pwa] registration failed", err);
  }
}

export async function registerPWA(): Promise<void> {
  await ensureFreshApp();
}

function safeGet(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* ignora */
  }
}

function sessionFlag(key: string): boolean {
  try {
    if (window.sessionStorage.getItem(key)) return true;
    window.sessionStorage.setItem(key, "1");
    return false;
  } catch {
    return true;
  }
}
