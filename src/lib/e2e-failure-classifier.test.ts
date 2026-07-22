import { describe, it, expect } from "vitest";
import { classifyFailure } from "./e2e-failure-classifier";

describe("classifyFailure", () => {
  it("detects Auth on invalid credentials", () => {
    const r = classifyFailure({ errorMessage: "AuthApiError: Invalid login credentials", logs: "" });
    expect(r.category).toBe("Auth");
    expect(r.confidence).not.toBe("low");
  });

  it("detects DB on RLS violation", () => {
    const r = classifyFailure({
      errorMessage: 'new row violates row-level security policy for table "plans"',
      logs: "",
    });
    expect(r.category).toBe("DB");
  });

  it("detects Network on 5xx", () => {
    const r = classifyFailure({ errorMessage: "GET /api returned 502 Bad Gateway", logs: "" });
    expect(r.category).toBe("Network");
  });

  it("detects UI on locator timeout", () => {
    const r = classifyFailure({
      errorMessage: "Timeout 5000ms exceeded while waiting for locator('button')",
      logs: "",
    });
    expect(r.category).toBe("UI");
  });

  it("returns Unknown for empty input", () => {
    const r = classifyFailure({ errorMessage: "", logs: "" });
    expect(r.category).toBe("Unknown");
  });

  it("extracts highlights from logs", () => {
    const r = classifyFailure({
      errorMessage: "boom",
      logs: [
        "some noise",
        "GET /rest/v1/plans 401 Unauthorized",
        "    at Object.fetch (node_modules/x)",
        "permission denied for table subscription_plans",
      ].join("\n"),
    });
    expect(r.highlights.length).toBeGreaterThanOrEqual(2);
  });
});
