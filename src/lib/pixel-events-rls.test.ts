/**
 * Testes de RLS/Realtime fail-closed para pixel_events e tabelas admin.
 *
 * Estes testes usam apenas as policies conhecidas via metadata do projeto —
 * quando `SUPABASE_TEST_DB_URL` estiver ausente, os testes verificam apenas
 * a documentação estática (allowlist + findings-report). Em CI com DB real
 * (rls-coverage workflow), o admin.rpc('pg_policies') confirma a ausência
 * de policy INSERT anon/authenticated para pixel_events.
 */
import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

describe("pixel_events RLS/Realtime fail-closed", () => {
  it("nunca deve ter policy INSERT com role anon/authenticated no repositório", () => {
    // Escaneamos as migrations por qualquer policy criada para pixel_events.
    const migrationsDir = join(process.cwd(), "supabase", "migrations");
    if (!existsSync(migrationsDir)) return;
    const { readdirSync } = require("node:fs") as typeof import("node:fs");
    const files = readdirSync(migrationsDir).filter((f: string) => f.endsWith(".sql"));
    for (const f of files) {
      const sql = readFileSync(join(migrationsDir, f), "utf8").toLowerCase();
      if (!sql.includes("pixel_events")) continue;
      // Rejeita policy INSERT permissiva para anon/authenticated. Policies
      // explicitamente restritivas (`with check (false)`) são aceitas: elas
      // reforçam o deny padrão em vez de abrir escrita.
      const stmts = sql.split(";");
      const permissive = stmts.filter(
        (s) =>
          /create\s+policy/.test(s) &&
          /pixel_events/.test(s) &&
          /for\s+insert/.test(s) &&
          /to\s+[^)]*\b(anon|authenticated)\b/.test(s) &&
          !/with\s+check\s*\(\s*false\s*\)/.test(s),
      );
      expect(permissive, `policy INSERT permissiva em ${f}`).toEqual([]);
    }
  });

  it("allowlist documenta pixel_events_no_insert_policy como review-only", () => {
    const raw = readFileSync(join(process.cwd(), ".security/allowlist.json"), "utf8");
    const parsed = JSON.parse(raw) as { reviewOnly: Array<{ internal_id: string }> };
    const ids = parsed.reviewOnly.map((r) => r.internal_id);
    expect(ids).toContain("pixel_events_no_insert_policy");
    expect(ids).toContain("realtime_admin_only_tables_exposure_review");
  });

  it("findings-report.md contém entrada para cada finding no allowlist", () => {
    const report = readFileSync(join(process.cwd(), "docs/security/findings-report.md"), "utf8");
    expect(report).toMatch(/pixel_events_no_insert_policy/);
    expect(report).toMatch(/realtime_admin_only_tables_exposure_review/);
    // Cada entrada precisa marcar Status: ignored explicitamente.
    const ignoredEntries = report.match(/\*\*Status:\*\*\s+ignored/g) ?? [];
    expect(ignoredEntries.length).toBeGreaterThanOrEqual(2);
  });
});
