/**
 * Regressão de RLS para `user_notification_preferences`.
 * Trava a decisão intencional de manter esta tabela SEM admin override:
 *   - Toda linha só é lida/escrita pelo próprio dono (auth.uid() = user_id).
 *   - service_role escreve via backend (bypass), mas NÃO existe política
 *     que permita a admins humanos verem/alterarem preferências alheias.
 *
 * Se este teste falhar, alguém adicionou uma policy `USING (has_role(auth.uid(),'admin'))`
 * ou removeu o gate `auth.uid() = user_id` — abra revisão de segurança antes
 * de aprovar o merge.
 */
import { execSync } from "node:child_process";
import { describe, it, expect } from "vitest";

const HAS_DB = !!process.env.PGHOST && !!process.env.PGUSER;

function q(sql: string): string {
  const flat = sql.replace(/\s+/g, " ").trim();
  return execSync(`psql -tAX -c ${JSON.stringify(flat)}`, { encoding: "utf8" }).trim();
}

describe.skipIf(!HAS_DB)("user_notification_preferences — RLS invariants", () => {
  it("RLS está habilitado", () => {
    const out = q(
      `SELECT relrowsecurity FROM pg_class
       WHERE relnamespace='public'::regnamespace AND relname='user_notification_preferences';`,
    );
    expect(out).toBe("t");
  });

  it("todas as políticas restringem por auth.uid() = user_id", () => {
    const out = q(
      `SELECT policyname || '|' || cmd || '|' || COALESCE(qual,'') || '|' || COALESCE(with_check,'')
       FROM pg_policies
       WHERE schemaname='public' AND tablename='user_notification_preferences';`,
    );
    const lines = out.split("\n").filter(Boolean);
    expect(lines.length).toBeGreaterThan(0);
    for (const l of lines) {
      const [, cmd, using, wc] = l.split("|");
      const both = `${using} ${wc}`;
      // Todas as policies DML devem gatear pelo user_id do próprio caller
      if (cmd !== "SELECT" || using) {
        expect(both).toMatch(/auth\.uid\s*\(\s*\)\s*=\s*user_id/i);
      }
    }
  });

  it("não existe policy de admin override (has_role) nesta tabela", () => {
    const out = q(
      `SELECT count(*) FROM pg_policies
       WHERE schemaname='public' AND tablename='user_notification_preferences'
         AND (COALESCE(qual,'') ILIKE '%has_role%' OR COALESCE(with_check,'') ILIKE '%has_role%');`,
    );
    expect(out).toBe("0");
  });

  it("anon NÃO tem SELECT nesta tabela (dado pessoal)", () => {
    const out = q(
      `SELECT has_table_privilege('anon','public.user_notification_preferences','SELECT')::text;`,
    );
    expect(out).toBe("false");
  });
});
