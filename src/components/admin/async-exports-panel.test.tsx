/**
 * Testes unitários das utilidades puras do painel de exports assíncronos.
 *
 * Cobrem:
 *  - Migração de presets (PRESET_VERSION) descartando colunas/status desconhecidos.
 *  - Rehidratação de tentativas selecionadas respeitando `finished_at + 24h`.
 *  - Renderização da prévia CSV/JSON antes do download.
 */
import { describe, it, expect } from "vitest";
import {
  PRESET_VERSION,
  ATTEMPT_COL_KEYS,
  migrateAttemptsPreset,
  migrateDrawerPreset,
  parseAttemptCols,
  renderAttemptsContent,
  hydrateSelectedAttempts,
} from "./async-exports-panel";

describe("migrateAttemptsPreset", () => {
  it("preenche defaults, descarta colunas/status desconhecidos e normaliza versão", () => {
    const migrated = migrateAttemptsPreset({
      name: "Legacy",
      search: 123, // tipo errado -> default ""
      page: -5, // valor inválido -> 0
      statuses: ["completed", "hacker"], // "hacker" descartado
      cols: ["status", "nao_existe", "duration_ms"], // "nao_existe" descartado
      version: 1,
    });
    expect(migrated.version).toBe(PRESET_VERSION);
    expect(migrated.name).toBe("Legacy");
    expect(migrated.search).toBe("");
    expect(migrated.page).toBe(0);
    expect(migrated.statuses).toEqual(["completed"]);
    expect(migrated.cols).toEqual(["status", "duration_ms"]);
  });

  it("usa colunas padrão quando todas foram descartadas na migração", () => {
    const migrated = migrateAttemptsPreset({ name: "x", cols: ["obsoleta"] });
    expect(migrated.cols).toEqual([...ATTEMPT_COL_KEYS]);
  });

  it("migrateDrawerPreset normaliza sort e previewLimit", () => {
    const m = migrateDrawerPreset({ name: "d", txSort: "?", previewLimit: 0 });
    expect(m.txSort).toBe("desc");
    expect(m.previewLimit).toBeGreaterThanOrEqual(1);
    expect(m.version).toBe(PRESET_VERSION);
  });

  it("parseAttemptCols cai para defaults quando JSON inválido", () => {
    expect(parseAttemptCols("not-json")).toEqual([...ATTEMPT_COL_KEYS]);
    expect(parseAttemptCols("[]")).toEqual([...ATTEMPT_COL_KEYS]);
    expect(parseAttemptCols(JSON.stringify(["status", "invalid"]))).toEqual(["status"]);
  });
});

describe("hydrateSelectedAttempts", () => {
  const jobId = "job-abc";

  it("retorna IDs quando payload é válido e está dentro da janela", () => {
    const now = 1_000_000;
    const raw = JSON.stringify({ jobId, ids: [1, 2, 3], expiresAt: now + 60_000 });
    expect(hydrateSelectedAttempts(raw, jobId, now)).toEqual([1, 2, 3]);
  });

  it("descarta quando expiresAt está no passado (finished_at + 24h vencido)", () => {
    const now = 1_000_000;
    const raw = JSON.stringify({ jobId, ids: [1], expiresAt: now - 1 });
    expect(hydrateSelectedAttempts(raw, jobId, now)).toEqual([]);
  });

  it("descarta quando jobId difere", () => {
    const now = 1_000_000;
    const raw = JSON.stringify({ jobId: "outro", ids: [1], expiresAt: now + 60_000 });
    expect(hydrateSelectedAttempts(raw, jobId, now)).toEqual([]);
  });

  it("é resiliente a JSON inválido / null", () => {
    expect(hydrateSelectedAttempts(null, jobId, 0)).toEqual([]);
    expect(hydrateSelectedAttempts("{not json", jobId, 0)).toEqual([]);
  });

  it("filtra IDs não numéricos preservando os válidos", () => {
    const now = 1_000_000;
    const raw = JSON.stringify({ jobId, ids: [1, "x", "abc", 4], expiresAt: now + 60_000 });
    expect(hydrateSelectedAttempts(raw, jobId, now)).toEqual([1, 4]);
  });
});

describe("renderAttemptsContent", () => {
  const rows = [
    { attempt: 1, status: "failed", error_message: "boom", duration_ms: 500 },
    { attempt: 2, status: "completed", error_message: null, duration_ms: 800 },
  ];

  it("renderiza CSV com cabeçalho e colunas selecionadas", () => {
    const csv = renderAttemptsContent(rows, "csv", ["attempt", "status"]);
    const lines = csv.split("\n");
    expect(lines[0]).toBe("attempt,status");
    expect(lines[1]).toBe("1,failed");
    expect(lines[2]).toBe("2,completed");
  });

  it("renderiza JSON projetado nas colunas selecionadas", () => {
    const json = renderAttemptsContent(rows, "json", ["attempt", "duration_ms"]);
    const parsed = JSON.parse(json);
    expect(parsed).toEqual([
      { attempt: 1, duration_ms: 500 },
      { attempt: 2, duration_ms: 800 },
    ]);
  });

  it("escapa vírgulas/quebras/aspas em CSV", () => {
    const csv = renderAttemptsContent(
      [{ a: 'x,"y', b: "linha\nquebra" }],
      "csv",
      ["a", "b"],
    );
    expect(csv).toContain('"x,""y"');
    expect(csv).toContain('"linha\nquebra"');
  });
});
