/**
 * ACL das funções internas de exportação.
 *
 * Garante que as funções `can_signed_export` / `can_batch_export` e as tabelas
 * de exportação continuem inacessíveis para visitantes anônimos e só
 * executáveis por usuários autenticados (e pelo service_role interno).
 */
import { execSync } from "node:child_process";
import { describe, it, expect } from "vitest";

const HAS_DB = !!process.env.PGHOST && !!process.env.PGUSER;

function q(sql: string): string {
  const flat = sql.replace(/\s+/g, " ").trim();
  return execSync(`psql -tAX -c ${JSON.stringify(flat)}`, { encoding: "utf8" }).trim();
}

const EXPORT_FNS = ["can_signed_export", "can_batch_export"];
const EXPORT_TABLES = [
  "export_privileges",
  "export_checkpoints",
  "export_resume_audit",
  "export_alert_thresholds",
  "export_failure_alerts",
  "alert_dead_letters",
];

describe.skipIf(!HAS_DB)("ACL — exportação assinada", { timeout: 20_000 }, () => {
  it("anon e public não executam as funções de privilégio de export", () => {
    const rows = q(
      `SELECT p.proname || '|' ||
              has_function_privilege('anon', p.oid, 'EXECUTE')::text || '|' ||
              has_function_privilege('public', p.oid, 'EXECUTE')::text
       FROM pg_proc p
       WHERE p.pronamespace='public'::regnamespace
         AND p.proname IN (${EXPORT_FNS.map((f) => `'${f}'`).join(",")});`,
    );
    expect(rows).not.toBe("");
    for (const line of rows.split("\n").filter(Boolean)) {
      expect(line.endsWith("|false|false")).toBe(true);
    }
  });

  it("usuários autenticados continuam podendo executar as funções", () => {
    const rows = q(
      `SELECT p.proname || '|' || has_function_privilege('authenticated', p.oid, 'EXECUTE')::text
       FROM pg_proc p
       WHERE p.pronamespace='public'::regnamespace
         AND p.proname IN (${EXPORT_FNS.map((f) => `'${f}'`).join(",")});`,
    );
    for (const line of rows.split("\n").filter(Boolean)) {
      expect(line.endsWith("|true")).toBe(true);
    }
  });

  it("anon não tem nenhum privilégio nas tabelas de exportação/alertas", () => {
    const out = q(
      `SELECT t || ':' || p || '=' || has_table_privilege('anon', 'public.' || t, p)::text
       FROM unnest(ARRAY[${EXPORT_TABLES.map((t) => `'${t}'`).join(",")}]) t,
            unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE']) p
       WHERE to_regclass('public.' || t) IS NOT NULL;`,
    );
    expect(out).not.toBe("");
    for (const line of out.split("\n").filter(Boolean)) {
      expect(line.endsWith("=false")).toBe(true);
    }
  });

  it("todas as tabelas de exportação têm RLS habilitada", () => {
    const out = q(
      `SELECT c.relname || '=' || c.relrowsecurity::text
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname='public'
         AND c.relname IN (${EXPORT_TABLES.map((t) => `'${t}'`).join(",")});`,
    );
    for (const line of out.split("\n").filter(Boolean)) {
      expect(line.endsWith("=true")).toBe(true);
    }
  });

  it("nenhuma política de exportação libera o papel anon", () => {
    const open = q(
      `SELECT count(*) FROM pg_policies
       WHERE schemaname='public'
         AND tablename IN (${EXPORT_TABLES.map((t) => `'${t}'`).join(",")})
         AND ('anon' = ANY(roles) OR 'public' = ANY(roles));`,
    );
    expect(open).toBe("0");
  });
});
