import { describe, expect, it } from "vitest";
import {
  buildDeadLetterRows,
  deadLettersToCsv,
  deadLettersToJson,
  filterDeadLetterGroups,
  paginateDeadLetters,
  selectDeadLettersForReplay,
} from "./security-dead-letter-export";
import type { DeadLetterGroup } from "./security-dead-letters";

function group(id: string, at: string, recovered = false, internalIds: string[] = ["finding_a"]): DeadLetterGroup {
  return {
    correlation_id: id,
    kind: "scan_new_findings",
    channels: ["slack"],
    attempts: 3,
    first_at: at,
    last_at: at,
    lastError: "HTTP 500",
    recovered,
    rows: [
      {
        id: `${id}-1`,
        correlation_id: id,
        kind: "scan_new_findings",
        channel: "slack",
        status: "dead_letter",
        attempt: 3,
        http_status: 500,
        error: "HTTP 500",
        created_at: at,
        internal_ids: internalIds,
      } as never,
    ],
  };
}

const groups = [
  group("corr-a", "2026-07-01T10:00:00.000Z"),
  group("corr-b", "2026-07-15T10:00:00.000Z", true, ["finding_b"]),
  group("corr-c", "2026-07-20T10:00:00.000Z", false, ["finding_a", "finding_c"]),
];

describe("filterDeadLetterGroups", () => {
  it("filtra por correlation id", () => {
    expect(filterDeadLetterGroups(groups, { correlationId: "corr-b" }).map((g) => g.correlation_id)).toEqual(["corr-b"]);
  });

  it("filtra por internal id", () => {
    expect(filterDeadLetterGroups(groups, { internalId: "finding_c" }).map((g) => g.correlation_id)).toEqual(["corr-c"]);
  });

  it("filtra por intervalo de datas", () => {
    const out = filterDeadLetterGroups(groups, { from: "2026-07-10T00:00:00.000Z", to: "2026-07-16T00:00:00.000Z" });
    expect(out.map((g) => g.correlation_id)).toEqual(["corr-b"]);
  });

  it("filtra por status", () => {
    expect(filterDeadLetterGroups(groups, { status: "open" }).map((g) => g.correlation_id)).toEqual(["corr-a", "corr-c"]);
    expect(filterDeadLetterGroups(groups, { status: "recovered" }).map((g) => g.correlation_id)).toEqual(["corr-b"]);
  });
});

describe("export", () => {
  it("gera linhas ordenadas e paginadas", () => {
    const rows = buildDeadLetterRows(groups);
    expect(rows).toHaveLength(3);
    expect(rows[0].correlation_id).toBe("corr-c");
    const page = paginateDeadLetters(rows, 2, 2);
    expect(page.page).toBe(2);
    expect(page.totalPages).toBe(2);
    expect(page.rows).toHaveLength(1);
    expect(page.hasMore).toBe(false);
  });

  it("gera CSV com header apenas na primeira página", () => {
    const rows = buildDeadLetterRows(groups);
    expect(deadLettersToCsv(rows).split("\n")[0]).toContain("correlation_id");
    expect(deadLettersToCsv(rows, false).split("\n")[0]).not.toContain("correlation_id");
  });

  it("gera JSON com metadados do schema", () => {
    const page = paginateDeadLetters(buildDeadLetterRows(groups), 1, 10);
    const parsed = JSON.parse(deadLettersToJson(page, { status: "all" }));
    expect(parsed.schema_version).toBe(1);
    expect(parsed.total).toBe(3);
    expect(parsed.rows).toHaveLength(3);
  });
});

describe("selectDeadLettersForReplay", () => {
  it("seleciona apenas os abertos por padrão", () => {
    const sel = selectDeadLettersForReplay(groups);
    expect(sel.correlationIds).toEqual(["corr-a", "corr-c"]);
    expect(sel.totalRows).toBe(2);
  });

  it("respeita o teto máximo", () => {
    const sel = selectDeadLettersForReplay(groups, { max: 1 });
    expect(sel.correlationIds).toHaveLength(1);
    expect(sel.summary).toContain("limitado a 1");
  });

  it("filtra por faixa de timestamps", () => {
    const sel = selectDeadLettersForReplay(groups, { from: "2026-07-18T00:00:00.000Z" });
    expect(sel.correlationIds).toEqual(["corr-c"]);
  });
});
