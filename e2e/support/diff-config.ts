/**
 * Config versionada de tolerâncias e estrutura esperada — carregada de
 * um JSON no repositório em vez de flags CLI/hardcode nos specs.
 *
 * Schema esperado (arquivo JSON):
 * {
 *   "version": 1,
 *   "tolerance": {
 *     "mode": "strict" | "absolute" | "relative",
 *     "defaultTolerance": 0,
 *     "perReason": { "timeout": 2 }
 *   },
 *   "expectedKeys": {
 *     "default": ["timeout","network","quota","auth"],
 *     "perCombo": { "single-reason-25-strict": ["timeout"] }
 *   },
 *   "structure": {
 *     "exact": false,
 *     "ordering": "alphabetical" | "as-provided"
 *   }
 * }
 *
 * Caminho padrão: `e2e/config/cross-format-diff.config.json`.
 * Override via env `E2E_DIFF_CONFIG=/path/to.json`.
 */
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { ToleranceConfig } from "./reason-diff";
import type { Ordering } from "./structure-validation";

export interface DiffConfigFile {
  version: number;
  tolerance: Required<ToleranceConfig>;
  expectedKeys: { default: string[]; perCombo?: Record<string, string[]> };
  structure: { exact: boolean; ordering: Ordering };
}

const DEFAULT_PATH = "e2e/config/cross-format-diff.config.json";

export async function loadDiffConfig(pathOverride?: string): Promise<DiffConfigFile> {
  const path = resolve(pathOverride ?? process.env.E2E_DIFF_CONFIG ?? DEFAULT_PATH);
  const raw = await readFile(path, "utf8");
  const parsed = JSON.parse(raw) as unknown;
  return assertDiffConfig(parsed, path);
}

/** Escolhe expectedKeys para um combo (fallback: `default`). */
export function expectedKeysFor(cfg: DiffConfigFile, combo: string): string[] {
  return cfg.expectedKeys.perCombo?.[combo] ?? cfg.expectedKeys.default;
}

/** Valida e devolve tipado. Lança com mensagem clara se malformado. */
export function assertDiffConfig(raw: unknown, path: string): DiffConfigFile {
  const errs: string[] = [];
  const ok = (cond: boolean, msg: string) => {
    if (!cond) errs.push(msg);
  };
  const obj = (raw ?? {}) as Record<string, unknown>;
  ok(typeof obj.version === "number", "version: number obrigatório");

  const tol = (obj.tolerance ?? {}) as Record<string, unknown>;
  ok(
    ["strict", "absolute", "relative"].includes(String(tol.mode)),
    `tolerance.mode inválido: ${String(tol.mode)}`,
  );
  ok(typeof tol.defaultTolerance === "number", "tolerance.defaultTolerance: number obrigatório");
  ok(
    !!tol.perReason && typeof tol.perReason === "object" && !Array.isArray(tol.perReason),
    "tolerance.perReason: objeto obrigatório",
  );

  const ek = (obj.expectedKeys ?? {}) as Record<string, unknown>;
  ok(Array.isArray(ek.default), "expectedKeys.default: array obrigatório");

  const st = (obj.structure ?? {}) as Record<string, unknown>;
  ok(typeof st.exact === "boolean", "structure.exact: boolean obrigatório");
  ok(
    ["alphabetical", "as-provided"].includes(String(st.ordering)),
    `structure.ordering inválido: ${String(st.ordering)}`,
  );

  if (errs.length) {
    throw new Error(
      `Config de diff inválida em ${path}:\n${errs.map((e) => `  • ${e}`).join("\n")}`,
    );
  }
  return raw as DiffConfigFile;
}
