import { beforeEach, describe, expect, it } from "vitest";
import {
  __resetStoreForTests,
  appendReprocessAttempt,
  queryReprocessAttempts,
  queryAttemptViews,
  recordAttemptView,
} from "./webhook-store";

function seed(count: number) {
  for (let i = 0; i < count; i++) {
    appendReprocessAttempt({
      provider: i % 2 === 0 ? "stripe" : "hotmart",
      failedId: `f${i}`,
      idempotencyKey: `k${i}`,
      status: i % 3 === 0 ? "failed" : i % 3 === 1 ? "success" : "duplicated",
      httpStatus: 200,
      durationMs: 10,
      actorSubject: `user-${i}`,
      actorEmail: i % 2 === 0 ? `alice-${i}@x.com` : `bob-${i}@y.com`,
    });
  }
}

describe("queryReprocessAttempts", () => {
  beforeEach(() => __resetStoreForTests());

  it("filters by provider, status and actor", () => {
    seed(30);
    const r = queryReprocessAttempts({
      provider: "stripe",
      status: "success",
      actor: "alice",
      pageSize: 100,
    });
    expect(r.items.length).toBeGreaterThan(0);
    for (const a of r.items) {
      expect(a.provider).toBe("stripe");
      expect(a.status).toBe("success");
      expect((a.actorEmail ?? "").toLowerCase()).toContain("alice");
    }
  });

  it("actor filter matches subject too", () => {
    seed(6);
    const r = queryReprocessAttempts({ actor: "user-3", pageSize: 100 });
    expect(r.total).toBe(1);
    expect(r.items[0]!.actorSubject).toBe("user-3");
  });

  it("paginates consistently and returns stable order across pages", () => {
    seed(25);
    const p1 = queryReprocessAttempts({ page: 1, pageSize: 10, sortBy: "at", sortDir: "desc" });
    const p2 = queryReprocessAttempts({ page: 2, pageSize: 10, sortBy: "at", sortDir: "desc" });
    const p3 = queryReprocessAttempts({ page: 3, pageSize: 10, sortBy: "at", sortDir: "desc" });
    expect(p1.total).toBe(25);
    expect(p1.totalPages).toBe(3);
    expect(p1.items).toHaveLength(10);
    expect(p2.items).toHaveLength(10);
    expect(p3.items).toHaveLength(5);
    const ids = [...p1.items, ...p2.items, ...p3.items].map((x) => x.id);
    expect(new Set(ids).size).toBe(25);
  });

  it("clamps out-of-range pages", () => {
    seed(5);
    const r = queryReprocessAttempts({ page: 99, pageSize: 10 });
    expect(r.page).toBe(1);
    expect(r.items).toHaveLength(5);
  });

  it("sorts by correlationId asc/desc deterministically", () => {
    seed(8);
    const asc = queryReprocessAttempts({ sortBy: "correlationId", sortDir: "asc", pageSize: 100 });
    const desc = queryReprocessAttempts({ sortBy: "correlationId", sortDir: "desc", pageSize: 100 });
    const ascIds = asc.items.map((x) => x.correlationId);
    const descIds = desc.items.map((x) => x.correlationId);
    expect([...ascIds].sort()).toEqual(ascIds);
    expect(descIds).toEqual([...ascIds].reverse());
  });

  it("sorts by provider then falls back stably", () => {
    seed(6);
    const r = queryReprocessAttempts({ sortBy: "provider", sortDir: "asc", pageSize: 100 });
    const providers = r.items.map((x) => x.provider);
    expect(providers).toEqual([...providers].sort());
  });

  it("filters by date range", () => {
    seed(3);
    const future = new Date(Date.now() + 60_000).toISOString();
    const r = queryReprocessAttempts({ from: future, pageSize: 100 });
    expect(r.total).toBe(0);
  });
});

describe("queryAttemptViews", () => {
  beforeEach(() => __resetStoreForTests());

  it("filters by provider and paginates", () => {
    for (let i = 0; i < 15; i++) {
      recordAttemptView({
        correlationId: `rp_x_${i}`,
        provider: i % 2 === 0 ? "stripe" : "hotmart",
        source: "deep_link",
      });
    }
    const r = queryAttemptViews({ provider: "stripe", page: 1, pageSize: 5 });
    expect(r.total).toBe(8);
    expect(r.totalPages).toBe(2);
    expect(r.items).toHaveLength(5);
    for (const v of r.items) expect(v.provider).toBe("stripe");
  });
});
