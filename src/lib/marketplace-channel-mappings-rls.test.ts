/**
 * Regressão de segurança para public.marketplace_channel_mappings.
 *
 * Garante que:
 *  - o papel `anon` nunca receba GRANT de escrita (nem leitura) na tabela;
 *  - o RLS permaneça habilitado;
 *  - exista policy escopada ao dono/admin (nunca `TO public`/`TO anon`).
 *
 * O teste é estático (lê as migrations do repositório) para rodar sem banco.
 * Quando `PGHOST` estiver disponível, o workflow de RLS complementa com a
 * checagem viva de `has_table_privilege`.
 */
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";

const TABLE = "marketplace_channel_mappings";
const DIR = join(process.cwd(), "supabase", "migrations");

function migrationsWithTable(): Array<{ file: string; sql: string }> {
  if (!existsSync(DIR)) return [];
  return readdirSync(DIR)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .map((f) => ({ file: f, sql: readFileSync(join(DIR, f), "utf8").toLowerCase() }))
    .filter((m) => m.sql.includes(TABLE));
}

/** Statements SQL que mencionam a tabela, já normalizados. */
function statements(): Array<{ file: string; stmt: string }> {
  return migrationsWithTable().flatMap(({ file, sql }) =>
    sql
      .replace(/--[^\n]*/g, " ")
      .split(";")
      .map((s) => s.replace(/\s+/g, " ").trim())
      .filter((s) => s.includes(TABLE))
      .map((stmt) => ({ file, stmt })),
  );
}

describe(`${TABLE} — GRANTs e RLS fail-closed`, () => {
  it("possui migration criando a tabela e habilitando RLS", () => {
    const all = statements();
    expect(all.length, "nenhuma migration referencia a tabela").toBeGreaterThan(0);
    const rls = all.filter((s) => /alter table .*enable row level security/.test(s.stmt));
    expect(rls.length, "ENABLE ROW LEVEL SECURITY ausente").toBeGreaterThan(0);
    const disable = all.filter((s) => /disable row level security/.test(s.stmt));
    expect(disable, "RLS não pode ser desabilitado").toEqual([]);
  });

  it("nunca concede privilégios ao papel anon", () => {
    const grantsToAnon = statements().filter(
      (s) => /^grant /.test(s.stmt) && /\bto\b[^;]*\banon\b/.test(s.stmt),
    );
    expect(
      grantsToAnon.map((g) => `${g.file}: ${g.stmt}`),
      "GRANT para anon encontrado",
    ).toEqual([]);
  });

  it("revoga explicitamente privilégios de anon (defesa em profundidade)", () => {
    const revokes = statements().filter(
      (s) => /^revoke /.test(s.stmt) && /\bfrom\b[^;]*\banon\b/.test(s.stmt),
    );
    expect(revokes.length, "REVOKE ... FROM anon ausente").toBeGreaterThan(0);
  });

  it("concede escrita apenas a authenticated e service_role", () => {
    const grants = statements().filter((s) => /^grant /.test(s.stmt));
    expect(grants.length).toBeGreaterThan(0);
    for (const g of grants) {
      const roles = g.stmt.split(" to ")[1] ?? "";
      expect(
        /\b(authenticated|service_role)\b/.test(roles),
        `GRANT para papel inesperado em ${g.file}: ${g.stmt}`,
      ).toBe(true);
      expect(/\b(public|anon|pg_\w+)\b/.test(roles), `papel amplo em ${g.file}: ${g.stmt}`).toBe(false);
    }
  });

  it("policies são escopadas a authenticated, nunca a public/anon", () => {
    const policies = statements().filter((s) => /^create policy/.test(s.stmt));
    expect(policies.length, "nenhuma policy definida").toBeGreaterThan(0);
    // A policy vigente é a última criada no repositório.
    const last = policies[policies.length - 1];
    expect(/\bto authenticated\b/.test(last.stmt), `policy sem TO authenticated: ${last.stmt}`).toBe(true);
    for (const p of policies) {
      const to = p.stmt.match(/\bto ([a-z_, ]+?)\s+(using|with check)/)?.[1] ?? "";
      expect(/\banon\b/.test(to), `policy concedida a anon em ${p.file}`).toBe(false);
    }
  });

  it("policy vigente restringe por user_id ou papel admin", () => {
    const policies = statements().filter((s) => /^create policy/.test(s.stmt));
    const last = policies[policies.length - 1].stmt;
    expect(/user_id\s*=\s*auth\.uid\(\)|has_role\(\s*auth\.uid\(\)/.test(last)).toBe(true);
  });
});
