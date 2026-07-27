/**
 * ACL — visitantes anônimos não podem executar funções internas nem ler
 * tabelas sensíveis. Roda no CI quando PGHOST/PGUSER estão configurados.
 */
import { execSync } from "node:child_process";
import { describe, it, expect } from "vitest";

const HAS_DB = !!process.env.PGHOST && !!process.env.PGUSER;

function q(sql: string): string {
  const flat = sql.replace(/\s+/g, " ").trim();
  return execSync(`psql -tAX -c ${JSON.stringify(flat)}`, { encoding: "utf8" }).trim();
}

describe.skipIf(!HAS_DB)("ACL anônima", { timeout: 20_000 }, () => {
  it("anon não executa funções internas de referral", () => {
    const rows = q(
      `SELECT p.proname || '|' ||
              has_function_privilege('anon', p.oid, 'EXECUTE')::text || '|' ||
              has_function_privilege('public', p.oid, 'EXECUTE')::text
       FROM pg_proc p
       WHERE p.pronamespace='public'::regnamespace
         AND p.proname IN ('referral_invite_status','referral_code_exists');`,
    );
    expect(rows).not.toBe("");
    for (const line of rows.split("\n").filter(Boolean)) {
      expect(line.endsWith("|false|false")).toBe(true);
    }
  });

  it("anon não tem privilégio em referral_invites nem pixel_events", () => {
    const out = q(
      `SELECT t || ':' || p || '=' ||
              has_table_privilege('anon', 'public.' || t, p)::text
       FROM unnest(ARRAY['referral_invites','pixel_events']) t,
            unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE']) p;`,
    );
    for (const line of out.split("\n").filter(Boolean)) {
      expect(line.endsWith("=false")).toBe(true);
    }
  }, 20_000);

  it("pixel_events exige política de SELECT restrita (sem anon/public)", () => {
    const open = q(
      `SELECT count(*) FROM pg_policies
       WHERE schemaname='public' AND tablename='pixel_events' AND cmd='SELECT'
         AND ('public' = ANY(roles) OR 'anon' = ANY(roles));`,
    );
    expect(open).toBe("0");
    const total = q(
      `SELECT count(*) FROM pg_policies
       WHERE schemaname='public' AND tablename='pixel_events' AND cmd IN ('SELECT','ALL');`,
    );
    expect(Number(total)).toBeGreaterThan(0);
  });

  it("app_notification_queue é privada ao dono e ao service_role", () => {
    expect(q(`SELECT has_table_privilege('anon','public.app_notification_queue','SELECT')::text;`)).toBe(
      "false",
    );
    const rls = q(
      `SELECT rowsecurity::text FROM pg_tables WHERE schemaname='public' AND tablename='app_notification_queue';`,
    );
    expect(rls).toBe("true");
  });
});
