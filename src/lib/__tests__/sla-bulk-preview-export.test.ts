/**
 * Testes dos módulos independentes desta entrega:
 * prévia do lote de SLA, idempotência/dedup do lote e exportação paginada
 * do histórico com progresso e tamanho estimado.
 */
import { describe, it, expect } from "vitest";
import { previewBulkAction, summarizePreview } from "@/lib/sla-bulk-actions";
import {
  DEDUPE_WINDOW_SECONDS,
  decideClaim,
  dedupeKey,
  idempotencyAuditBlock,
  stableHash,
  type ClaimRow,
} from "@/lib/sla-bulk-idempotency";
import {
  csvEscape,
  estimateBytes,
  exportColumns,
  humanBytes,
  progressOf,
  streamSlaHistoryExport,
} from "@/lib/sla-history-export";

/* eslint-disable @typescript-eslint/no-explicit-any */

const alert = (over: Partial<any> = {}): any => ({
  id: over.id ?? "11111111-1111-4111-8111-111111111111",
  profile_name: "Rollup diário",
  condition: "atraso médio > 30min",
  severity: "critical",
  rollup_kind: "campaign_metrics",
  trigger: "delay",
  acknowledged: false,
  resolved: false,
  created_at: new Date().toISOString(),
  ...over,
});

describe("prévia do lote de SLA", () => {
  it("separa alterados, ignorados e não encontrados", () => {
    const rows = [alert({ id: "a" }), alert({ id: "b", acknowledged: true }), alert({ id: "c", resolved: true })];
    const p = previewBulkAction(rows, ["a", "b", "c", "d"], "ack");
    expect(p.willChange.map((i) => i.id)).toEqual(["a"]);
    expect(p.willSkip.map((i) => i.id).sort()).toEqual(["b", "c"]);
    expect(p.missing).toEqual(["d"]);
    expect(summarizePreview(p)).toContain("1 serão reconhecidos");
  });

  it("resolver considera reconhecidos como elegíveis", () => {
    const rows = [alert({ id: "a", acknowledged: true }), alert({ id: "b", resolved: true })];
    const p = previewBulkAction(rows, ["a", "b"], "resolve");
    expect(p.willChange.map((i) => i.id)).toEqual(["a"]);
    expect(p.willSkip.map((i) => i.id)).toEqual(["b"]);
    expect(p.error).toBeNull();
  });

  it("erra quando nada muda", () => {
    const p = previewBulkAction([alert({ id: "a", resolved: true })], ["a"], "resolve");
    expect(p.error).toBeTruthy();
  });
});

describe("idempotência do lote", () => {
  it("chave é estável e independente da ordem dos ids", () => {
    expect(dedupeKey({ action: "ack", ids: ["a", "b"] })).toBe(dedupeKey({ action: "ack", ids: ["b", "a"] }));
    expect(dedupeKey({ action: "ack", ids: ["a"] })).not.toBe(dedupeKey({ action: "resolve", ids: ["a"] }));
    expect(stableHash("x")).toHaveLength(8);
  });

  it("bloqueia execução concorrente do mesmo usuário", () => {
    const now = new Date("2026-07-30T12:00:00Z");
    const rows: ClaimRow[] = [
      {
        id: "c1",
        user_id: "u1",
        action: "ack",
        dedupe_key: "other",
        ids_count: 2,
        status: "running",
        result: null,
        window_seconds: DEDUPE_WINDOW_SECONDS,
        created_at: "2026-07-30T11:59:30Z",
        finished_at: null,
      },
    ];
    const d = decideClaim(rows, { key: "k" }, now);
    expect(d.kind).toBe("locked");
  });

  it("deduplica execução idêntica recente e reaproveita o resultado", () => {
    const now = new Date("2026-07-30T12:00:00Z");
    const rows: ClaimRow[] = [
      {
        id: "c2",
        user_id: "u1",
        action: "ack",
        dedupe_key: "k",
        ids_count: 2,
        status: "done",
        result: { updated: 2, skipped: 0, failed: 0 },
        window_seconds: DEDUPE_WINDOW_SECONDS,
        created_at: "2026-07-30T11:59:20Z",
        finished_at: "2026-07-30T11:59:25Z",
      },
    ];
    const d = decideClaim(rows, { key: "k" }, now);
    expect(d.kind).toBe("duplicate");
    if (d.kind === "duplicate") expect((d.result as any).updated).toBe(2);
  });

  it("libera execução após a janela de dedup", () => {
    const now = new Date("2026-07-30T12:10:00Z");
    const rows: ClaimRow[] = [
      {
        id: "c3",
        user_id: "u1",
        action: "ack",
        dedupe_key: "k",
        ids_count: 1,
        status: "done",
        result: null,
        window_seconds: DEDUPE_WINDOW_SECONDS,
        created_at: "2026-07-30T12:00:00Z",
        finished_at: "2026-07-30T12:00:01Z",
      },
    ];
    expect(decideClaim(rows, { key: "k" }, now).kind).toBe("proceed");
  });

  it("registra os controles no bloco de auditoria", () => {
    const b = idempotencyAuditBlock({ key: "k", claimId: "c", decision: "proceed", window: 120, lock: 120 });
    expect(b.idempotency_key).toBe("k");
    expect(b.dedupe_window_seconds).toBe(120);
  });
});

describe("exportação paginada do histórico", () => {
  it("escapa CSV e estima tamanho", () => {
    expect(csvEscape('a,"b"')).toBe('"a,""b"""');
    expect(estimateBytes(100, 10, 50)).toBe(500);
    expect(humanBytes(2048)).toBe("2.0 KB");
  });

  it("progresso reflete páginas e percentual", () => {
    const p = progressOf({ fetched: 50, total: 200, bytes: 1000, page: 1, pageSize: 50, done: false });
    expect(p.percent).toBe(25);
    expect(p.pages).toBe(4);
  });

  it("streama CSV por páginas com cabeçalho único", async () => {
    const all = Array.from({ length: 5 }, (_, i) => alert({ id: `id-${i}` }));
    const res = await streamSlaHistoryExport({
      format: "csv",
      pageSize: 2,
      fetchPage: async (page, size) => ({
        rows: all.slice((page - 1) * size, page * size),
        total: all.length,
        error: null,
      }),
    });
    expect(res.error).toBeNull();
    const lines = res.content.trim().split("\n");
    expect(lines).toHaveLength(6);
    expect(lines[0]).toContain("Perfil");
    expect(res.progress.done).toBe(true);
    expect(res.progress.fetched).toBe(5);
  });

  it("streama JSON válido", async () => {
    const all = [alert({ id: "a" }), alert({ id: "b" })];
    const res = await streamSlaHistoryExport({
      format: "json",
      pageSize: 1,
      fetchPage: async (page, size) => ({
        rows: all.slice((page - 1) * size, page * size),
        total: all.length,
        error: null,
      }),
    });
    const parsed = JSON.parse(res.content);
    expect(parsed).toHaveLength(2);
    expect(Object.keys(parsed[0])).toEqual(exportColumns().map((c) => c.key));
  });

  it("cancela de forma cooperativa", async () => {
    let canceled = false;
    const res = await streamSlaHistoryExport({
      format: "csv",
      pageSize: 1,
      isCanceled: () => canceled,
      onProgress: () => {
        canceled = true;
      },
      fetchPage: async () => ({ rows: [alert()], total: 10, error: null }),
    });
    expect(res.error).toContain("cancelada");
    expect(res.content).toBe("");
  });

  it("propaga erro do servidor", async () => {
    const res = await streamSlaHistoryExport({
      format: "csv",
      fetchPage: async () => ({ rows: [], total: 0, error: "sem permissão" }),
    });
    expect(res.error).toBe("sem permissão");
  });
});
