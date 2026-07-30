import { describe, it, expect } from "vitest";
import { evaluateStale, isPreviewHost, selectAppCacheKeys, describeVerdict } from "./pwa-stale";

const base = {
  hostname: "nertracker.lovable.app",
  isProd: true,
  inIframe: false,
  killSwitch: false,
  hasController: false,
  currentBuildId: "b2",
  storedBuildId: "b2",
};

describe("pwa-stale", () => {
  it("reconhece hosts de preview", () => {
    expect(isPreviewHost("id-preview--abc.lovable.app")).toBe(true);
    expect(isPreviewHost("x.lovableproject.com")).toBe(true);
    expect(isPreviewHost("nertracker.lovable.app")).toBe(false);
  });

  it("não faz nada quando produção está em dia", () => {
    const v = evaluateStale({ ...base, hasController: true });
    expect(v.stale).toBe(false);
    expect(v.shouldRegister).toBe(true);
    expect(describeVerdict(v)).toMatch(/em dia/);
  });

  it("detecta SW órfão no preview sem precisar de ?sw=off", () => {
    const v = evaluateStale({
      ...base,
      hostname: "id-preview--123.lovable.app",
      hasController: true,
    });
    expect(v.stale).toBe(true);
    expect(v.shouldRegister).toBe(false);
    expect(v.shouldReload).toBe(true);
    expect(v.reasons).toContain("preview_host");
    expect(v.reasons).toContain("controller_orphan");
  });

  it("detecta registro órfão mesmo sem controller", () => {
    const v = evaluateStale({
      ...base,
      inIframe: true,
      registeredScriptUrls: ["https://x/sw.js"],
    });
    expect(v.stale).toBe(true);
    expect(v.reasons).toContain("iframe");
  });

  it("detecta build diferente do cache em produção", () => {
    const v = evaluateStale({ ...base, hasController: true, storedBuildId: "b1" });
    expect(v.stale).toBe(true);
    expect(v.shouldReload).toBe(true);
    expect(v.reasons).toEqual(["build_mismatch"]);
    expect(describeVerdict(v)).toMatch(/Cache antigo/);
  });

  it("primeira visita nunca é considerada desatualizada", () => {
    const v = evaluateStale({ ...base, hasController: true, storedBuildId: null });
    expect(v.stale).toBe(false);
  });

  it("kill switch continua funcionando", () => {
    const v = evaluateStale({ ...base, killSwitch: true, hasController: true });
    expect(v.shouldRegister).toBe(false);
    expect(v.reasons).toContain("kill_switch");
  });

  it("seleciona apenas caches da app", () => {
    expect(selectAppCacheKeys(["workbox-precache-v2", "firebase-messaging", "runtime-x"])).toEqual([
      "workbox-precache-v2",
      "runtime-x",
    ]);
  });
});
