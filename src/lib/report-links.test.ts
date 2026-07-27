/**
 * Testes de backend do link de download do relatório.
 *
 * 1) Regras puras (`evaluateReportLink`): expiração, uso único e correlação.
 * 2) Regressão de banco: a tabela `report_download_links` precisa manter as
 *    colunas/limites que garantem uso único e expiração (executa só com DB).
 */
import { execSync } from "node:child_process";
import { describe, it, expect } from "vitest";
import { evaluateReportLink, type ReportLinkRow } from "@/lib/report-links";

const NOW = Date.parse("2026-07-27T12:00:00Z");

function row(over: Partial<ReportLinkRow> = {}): ReportLinkRow {
  return {
    token: "rl_abc",
    user_id: "user-1",
    correlation_id: "corr-1",
    attempt_index: 1,
    expires_at: new Date(NOW + 60_000).toISOString(),
    used_at: null,
    max_uses: 1,
    uses: 0,
    ...over,
  };
}

describe("evaluateReportLink", () => {
  it("aceita token válido do mesmo usuário e correlação", () => {
    expect(evaluateReportLink(row(), { userId: "user-1", correlationId: "corr-1", now: NOW })).toEqual({ ok: true });
  });

  it("rejeita token inexistente ou de outro usuário", () => {
    expect(evaluateReportLink(null, { userId: "user-1", correlationId: "corr-1", now: NOW })).toEqual({
      ok: false,
      reason: "nao_encontrado",
    });
    expect(
      evaluateReportLink(row({ user_id: "outro" }), { userId: "user-1", correlationId: "corr-1", now: NOW }),
    ).toEqual({ ok: false, reason: "nao_encontrado" });
  });

  it("rejeita correlation id diferente do emitido", () => {
    expect(evaluateReportLink(row(), { userId: "user-1", correlationId: "corr-2", now: NOW })).toEqual({
      ok: false,
      reason: "correlacao_invalida",
    });
  });

  it("rejeita após expirar, mesmo sem uso", () => {
    const expired = row({ expires_at: new Date(NOW - 1).toISOString() });
    expect(evaluateReportLink(expired, { userId: "user-1", correlationId: "corr-1", now: NOW })).toEqual({
      ok: false,
      reason: "expirado",
    });
  });

  it("rejeita reutilização (uso único), por used_at ou por contador", () => {
    expect(
      evaluateReportLink(row({ used_at: new Date(NOW - 10).toISOString() }), {
        userId: "user-1",
        correlationId: "corr-1",
        now: NOW,
      }),
    ).toEqual({ ok: false, reason: "ja_utilizado" });
    expect(
      evaluateReportLink(row({ uses: 1, max_uses: 1 }), { userId: "user-1", correlationId: "corr-1", now: NOW }),
    ).toEqual({ ok: false, reason: "ja_utilizado" });
  });

  it("expiração tem precedência sobre uso único", () => {
    const both = row({ expires_at: new Date(NOW - 1).toISOString(), used_at: new Date(NOW - 5).toISOString() });
    expect(evaluateReportLink(both, { userId: "user-1", correlationId: "corr-1", now: NOW })).toEqual({
      ok: false,
      reason: "expirado",
    });
  });
});

const HAS_DB = !!process.env.PGHOST && !!process.env.PGUSER;

function q(sql: string): string {
  return execSync(`psql -tAX -c ${JSON.stringify(sql.replace(/\s+/g, " ").trim())}`, { encoding: "utf8" }).trim();
}

describe.skipIf(!HAS_DB)("report_download_links — regressão de schema", () => {
  it("mantém colunas de expiração e uso único", () => {
    const cols = q(
      `SELECT string_agg(column_name, ',' ORDER BY column_name)
       FROM information_schema.columns
       WHERE table_schema='public' AND table_name='report_download_links'
         AND column_name IN ('expires_at','used_at','uses','max_uses','correlation_id','user_id');`,
    );
    expect(cols).toBe("correlation_id,expires_at,max_uses,used_at,user_id,uses");
  });

  it("não permite leitura anônima dos tokens", () => {
    const grants = q(
      `SELECT count(*) FROM information_schema.role_table_grants
       WHERE table_schema='public' AND table_name='report_download_links' AND grantee='anon';`,
    );
    expect(grants).toBe("0");
  });
});
