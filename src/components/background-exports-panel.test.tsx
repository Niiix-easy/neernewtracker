/**
 * Testes do painel de exportações em background:
 * resumo por período (CSV + filtro por clique), reexecução só de falhados
 * e logs por etapa no painel de detalhes.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { BackgroundExportsPanel } from "./background-export-scheduler";

const KEY = "neertracker.bg-export.jobs.v1";

function job(id: string, status: string, extra: Record<string, unknown> = {}) {
  const now = Date.now();
  return {
    id,
    createdAt: now,
    runAt: now,
    filename: `${id}.csv`,
    format: "csv",
    header: ["A"],
    keys: ["a"],
    rows: [{ a: 1 }],
    status,
    attempts: 1,
    maxAttempts: 5,
    stageLog: [
      { at: now, phase: "preparing", level: "info", message: "Preparando dados…", attempt: 1 },
      { at: now, phase: "streaming", level: "info", message: "1 linhas", attempt: 1, processed: 1 },
      ...(status === "error"
        ? [{ at: now, phase: "streaming", level: "error", message: "boom", attempt: 1 }]
        : []),
    ],
    ...extra,
  };
}

describe("BackgroundExportsPanel", () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem(
      KEY,
      JSON.stringify([job("a1", "done"), job("a2", "error", { error: "boom" }), job("a3", "canceled")]),
    );
    vi.restoreAllMocks();
  });

  it("renderiza resumo, ações em lote e filtros", async () => {
    render(<BackgroundExportsPanel />);
    await waitFor(() => expect(screen.getByTestId("bg-exports-panel")).toBeTruthy());
    expect(screen.getByTestId("bg-exports-stats")).toBeTruthy();
    expect(screen.getByTestId("bg-exports-stats-csv")).toBeTruthy();
    expect(screen.getByTestId("bg-exports-bulk-retry-failed")).toBeTruthy();
  });

  it("clicar em 'Falhados' aplica o filtro de status na lista", async () => {
    render(<BackgroundExportsPanel />);
    await waitFor(() => expect(screen.getByTestId("bg-exports-stat-error")).toBeTruthy());
    fireEvent.click(screen.getByTestId("bg-exports-stat-error"));
    await waitFor(() => {
      const sel = screen.getByTestId("bg-exports-filter-status") as HTMLSelectElement;
      expect(sel.value).toBe("error");
    });
    expect(screen.queryByTestId("bg-export-a1")).toBeNull();
    expect(screen.getByTestId("bg-export-a2")).toBeTruthy();
  });

  it("exibe logs por etapa com timestamps no detalhe do job", async () => {
    render(<BackgroundExportsPanel />);
    await waitFor(() => expect(screen.getByTestId("bg-export-toggle-a2")).toBeTruthy());
    fireEvent.click(screen.getByTestId("bg-export-toggle-a2"));
    await waitFor(() => expect(screen.getByTestId("bg-export-stage-logs-a2")).toBeTruthy());
    const text = screen.getByTestId("bg-export-stage-logs-a2").textContent ?? "";
    expect(text).toContain("Buscar dados");
    expect(text).toContain("Gerar arquivo");
    expect(text).toContain("boom");
  });

  it("exportar resumo CSV mostra progresso e resumo de arquivo pronto", async () => {
    // Evita download real em jsdom.
    const createURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:mock");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    render(<BackgroundExportsPanel />);
    await waitFor(() => expect(screen.getByTestId("bg-exports-stats-csv")).toBeTruthy());

    // Habilita a seção opcional de job_ids.
    fireEvent.click(screen.getByTestId("bg-exports-stats-csv-ids"));
    fireEvent.click(screen.getByTestId("bg-exports-stats-csv"));

    await waitFor(() => expect(screen.getByTestId("bg-exports-stats-csv-summary")).toBeTruthy());
    const summary = screen.getByTestId("bg-exports-stats-csv-summary").textContent ?? "";
    expect(summary).toContain("Arquivo pronto");
    expect(summary).toContain("3 job(s) processados");
    expect(summary).toContain("3 job_id(s)");
    expect(createURL).toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("bg-exports-stats-csv-dismiss"));
    await waitFor(() => expect(screen.queryByTestId("bg-exports-stats-csv-summary")).toBeNull());
  });
});

