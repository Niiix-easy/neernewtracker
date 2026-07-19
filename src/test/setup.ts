import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, vi } from "vitest";
import { cleanup } from "@testing-library/react";

// Testes rodam em modo demo (memória) — persistência Cloud é validada
// separadamente por scripts de integração.
process.env.WEBHOOK_STORE_MODE = "memory";

// Mock leve do sonner — os testes só precisam checar chamadas.
vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    message: vi.fn(),
  },
  Toaster: () => null,
}));

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
});
