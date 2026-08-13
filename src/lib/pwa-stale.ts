/**
 * MÓDULO INDEPENDENTE — Detecção automática de preview servindo build antigo
 * por causa de service worker/precache. Puro: sem I/O, testável isoladamente.
 */

export type StaleReason =
  | "preview_host"
  | "iframe"
  | "dev"
  | "kill_switch"
  | "build_mismatch"
  | "controller_orphan";

export type StaleInput = {
  hostname: string;
  isProd: boolean;
  inIframe: boolean;
  killSwitch: boolean;
  hasController: boolean;
  /** Build atual do bundle carregado. */
  currentBuildId: string;
  /** Build registrado na última visita (localStorage). */
  storedBuildId?: string | null;
  /** Registros de service worker presentes. */
  registeredScriptUrls?: string[];
  /** Caminho do SW oficial da app. */
  appSwPath?: string;
};

export type StaleVerdict = {
  stale: boolean;
  shouldRegister: boolean;
  shouldReload: boolean;
  reasons: StaleReason[];
};

export function isPreviewHost(hostname: string): boolean {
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
 * Decide se o ambiente atual está com service worker/precache desatualizado
 * e se é preciso limpar, registrar ou recarregar — sem depender de `?sw=off`.
 */
export function evaluateStale(input: StaleInput): StaleVerdict {
  const reasons: StaleReason[] = [];
  const swPath = input.appSwPath ?? "/sw.js";

  if (!input.isProd) reasons.push("dev");
  if (input.inIframe) reasons.push("iframe");
  if (isPreviewHost(input.hostname)) reasons.push("preview_host");
  if (input.killSwitch) reasons.push("kill_switch");

  const blocked = reasons.length > 0;

  // Em ambiente bloqueado, qualquer SW ativo da app é lixo de build anterior.
  const orphan =
    blocked &&
    (input.hasController || (input.registeredScriptUrls ?? []).some((u) => u.endsWith(swPath)));
  if (orphan) reasons.push("controller_orphan");

  // Em produção, build diferente do registrado com SW controlando a página
  // significa HTML/precache antigo servido pelo worker.
  const mismatch =
    !blocked &&
    input.hasController &&
    !!input.storedBuildId &&
    input.storedBuildId !== input.currentBuildId;
  if (mismatch) reasons.push("build_mismatch");

  return {
    stale: orphan || mismatch,
    shouldRegister: !blocked,
    shouldReload: orphan || mismatch,
    reasons,
  };
}

/** Nomes de cache que pertencem ao precache/runtime da app. */
export function selectAppCacheKeys(keys: string[]): string[] {
  // Protege tokens do Supabase de serem limpos no preview
  return keys.filter((k) => /workbox|precache|runtime|-cache|nertracker/i.test(k) && !k.includes('auth-token'));
}

export function describeVerdict(v: StaleVerdict): string {
  if (!v.stale) return "Service worker em dia.";
  const map: Record<StaleReason, string> = {
    preview_host: "preview do editor",
    iframe: "execução em iframe",
    dev: "ambiente de desenvolvimento",
    kill_switch: "desligamento manual",
    build_mismatch: "build diferente do cache",
    controller_orphan: "service worker órfão de build anterior",
  };
  return `Cache antigo detectado (${v.reasons.map((r) => map[r]).join(", ")}); limpando automaticamente.`;
}
