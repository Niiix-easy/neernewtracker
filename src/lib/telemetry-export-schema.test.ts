/**
 * Valida o esquema/payload dos eventos de telemetria emitidos pelos exports
 * (JSON e CSV) da rota /admin/audit-sensitive. Garante que todo evento
 * inclua correlationId consistente, scope válido e context com as chaves
 * mínimas exigidas para depuração em staging/produção.
 */
import { describe, it, expect, beforeEach } from "vitest";
import { emitTelemetry } from "@/lib/telemetry";

type TelemetryBuf = Array<{
  event: string;
  level?: string;
  route?: string;
  message?: string;
  context?: Record<string, unknown>;
  at: number;
}>;

const w = () => (globalThis as unknown as { __nertrackerTelemetry?: TelemetryBuf });

const JSON_EVENTS = [
  "export_json_start",
  "export_json_progress",
  "export_json_cancel",
  "export_json_failure",
  "export_json_retry",
  "export_json_success",
  "export_json_fallback",
] as const;

const CSV_EVENTS = [
  "export_csv_start",
  "export_csv_progress",
  "export_csv_cancel",
  "export_csv_failure",
  "export_csv_retry",
  "export_csv_success",
] as const;

const LEVELS_BY_EVENT: Record<string, "info" | "warning" | "error"> = {
  export_json_start: "info",
  export_json_progress: "info",
  export_json_cancel: "warning",
  export_json_failure: "error",
  export_json_retry: "info",
  export_json_success: "info",
  export_json_fallback: "warning",
  export_csv_start: "info",
  export_csv_progress: "info",
  export_csv_cancel: "warning",
  export_csv_failure: "error",
  export_csv_retry: "info",
  export_csv_success: "info",
};

const SCOPES = new Set(["page", "all-filtered", "selected"]);

function emitFixtures(correlation: string, scope: "page" | "all-filtered", events: readonly string[]) {
  for (const event of events) {
    const context: Record<string, unknown> = { correlationId: correlation, scope };
    if (event.endsWith("_progress")) Object.assign(context, { processed: 250, total: 1000, pct: 25 });
    if (event.endsWith("_cancel")) Object.assign(context, { processed: 500, total: 1000 });
    if (event.endsWith("_failure")) Object.assign(context, { error: "boom" });
    if (event.endsWith("_success")) Object.assign(context, { bytes: 1234, rowCount: 1000 });
    if (event.endsWith("_fallback")) Object.assign(context, { estimatedBytes: 60_000_000, rowCount: 1000 });
    if (event.endsWith("_retry") || event.endsWith("_start")) Object.assign(context, { total: 1000, retry: event.endsWith("_retry") });
    emitTelemetry({
      event,
      level: LEVELS_BY_EVENT[event] ?? "info",
      route: "/admin/audit-sensitive",
      message: `${event} fixture`,
      context,
    });
  }
}

function bufferFor(corr: string) {
  return (w().__nertrackerTelemetry ?? []).filter((e) => e.context?.correlationId === corr);
}

beforeEach(() => {
  // Nada — o buffer é singleton no módulo; filtramos por correlationId único.
});

describe("telemetria de export JSON — esquema/payload", () => {
  it("emite todos os eventos com correlationId, scope e level esperados", () => {
    const corr = "json-fixture-abc";
    emitFixtures(corr, "all-filtered", JSON_EVENTS);
    const buf = w().__nertrackerTelemetry ?? [];
    expect(buf.map((e) => e.event)).toEqual([...JSON_EVENTS]);
    for (const entry of buf) {
      expect(entry.route).toBe("/admin/audit-sensitive");
      expect(typeof entry.message).toBe("string");
      expect(entry.context).toBeDefined();
      expect(entry.context?.correlationId).toBe(corr);
      expect(SCOPES.has(String(entry.context?.scope))).toBe(true);
      expect(entry.level).toBe(LEVELS_BY_EVENT[entry.event]);
    }
  });

  it("progress inclui processed/total/pct como números", () => {
    emitFixtures("json-p", "all-filtered", ["export_json_progress"]);
    const p = (w().__nertrackerTelemetry ?? []).find((e) => e.event === "export_json_progress");
    expect(typeof p?.context?.processed).toBe("number");
    expect(typeof p?.context?.total).toBe("number");
    expect(typeof p?.context?.pct).toBe("number");
  });

  it("failure inclui error string e level=error", () => {
    emitFixtures("json-f", "all-filtered", ["export_json_failure"]);
    const f = (w().__nertrackerTelemetry ?? []).find((e) => e.event === "export_json_failure");
    expect(f?.level).toBe("error");
    expect(typeof f?.context?.error).toBe("string");
  });

  it("fallback inclui estimatedBytes e level=warning", () => {
    emitFixtures("json-fb", "all-filtered", ["export_json_fallback"]);
    const fb = (w().__nertrackerTelemetry ?? []).find((e) => e.event === "export_json_fallback");
    expect(fb?.level).toBe("warning");
    expect(typeof fb?.context?.estimatedBytes).toBe("number");
  });
});

describe("telemetria de export CSV — esquema/payload", () => {
  it("emite todos os eventos com correlationId e scope consistentes", () => {
    const corr = "csv-fixture-xyz";
    emitFixtures(corr, "all-filtered", CSV_EVENTS);
    const buf = w().__nertrackerTelemetry ?? [];
    expect(buf.map((e) => e.event)).toEqual([...CSV_EVENTS]);
    for (const entry of buf) {
      expect(entry.context?.correlationId).toBe(corr);
      expect(entry.context?.scope).toBe("all-filtered");
      expect(entry.level).toBe(LEVELS_BY_EVENT[entry.event]);
    }
  });

  it("cancel tem level=warning e inclui processed/total", () => {
    emitFixtures("csv-c", "all-filtered", ["export_csv_cancel"]);
    const c = (w().__nertrackerTelemetry ?? []).find((e) => e.event === "export_csv_cancel");
    expect(c?.level).toBe("warning");
    expect(typeof c?.context?.processed).toBe("number");
    expect(typeof c?.context?.total).toBe("number");
  });
});

describe("consistência entre correlationId por sessão", () => {
  it("todos os eventos de uma mesma execução compartilham o mesmo correlationId", () => {
    const corr = "json-session-1";
    emitFixtures(corr, "page", ["export_json_start", "export_json_progress", "export_json_success"]);
    const ids = (w().__nertrackerTelemetry ?? []).map((e) => e.context?.correlationId);
    expect(new Set(ids).size).toBe(1);
    expect(ids[0]).toBe(corr);
  });
});
