/**
 * Regressão de segurança — trava as correções de findings específicos.
 * Executado no CI (workflow `security.yml`). Falha se qualquer política
 * ou ACL protegida for revertida.
 *
 * Requer PGHOST/PGUSER/PGPASSWORD/PGDATABASE apontando para o Supabase.
 * Quando as vars não existem (dev local sem DB), o teste é pulado.
 */
import { execSync } from "node:child_process";
import { describe, it, expect } from "vitest";

const HAS_DB = !!process.env.PGHOST && !!process.env.PGUSER;

function q(sql: string): string {
  const flat = sql.replace(/\s+/g, " ").trim();
  return execSync(`psql -tAX -c ${JSON.stringify(flat)}`, { encoding: "utf8" }).trim();
}

describe.skipIf(!HAS_DB)("security findings regression", () => {
  it("SUPA_authenticated_security_definer_function_executable — admin_cron_* não é EXECUTÁVEL por authenticated/anon/public", () => {
    const rows = q(
      `SELECT has_function_privilege('authenticated', p.oid, 'EXECUTE')::text || '|' ||
              has_function_privilege('anon', p.oid, 'EXECUTE')::text
       FROM pg_proc p
       WHERE p.pronamespace='public'::regnamespace
         AND p.proname IN ('admin_cron_health','admin_cron_recent_runs');`,
    );
    for (const line of rows.split("\n").filter(Boolean)) {
      expect(line).toBe("false|false");
    }
  });

  it("pwa_settings_public_select — sem política de SELECT para public/anon", () => {
    const out = q(
      `SELECT count(*) FROM pg_policies
       WHERE schemaname='public' AND tablename='pwa_settings' AND cmd='SELECT'
         AND ('public' = ANY(roles) OR 'anon' = ANY(roles));`,
    );
    expect(out).toBe("0");
    const grant = q(
      `SELECT has_table_privilege('anon','public.pwa_settings','SELECT')::text;`,
    );
    expect(grant).toBe("false");
  });

  it("lgpd_requests_no_update_delete — políticas UPDATE e DELETE para admin existem + trigger de auditoria", () => {
    const pols = q(
      `SELECT string_agg(cmd, ',' ORDER BY cmd)
       FROM pg_policies WHERE tablename='lgpd_requests' AND cmd IN ('UPDATE','DELETE');`,
    );
    expect(pols).toContain("UPDATE");
    expect(pols).toContain("DELETE");
    const trig = q(
      `SELECT count(*) FROM pg_trigger WHERE tgname='trg_audit_lgpd_requests' AND NOT tgisinternal;`,
    );
    expect(trig).toBe("1");
  });

  it("lgpd_exports_bucket_incomplete_policies — cobertura de SELECT/INSERT/UPDATE/DELETE no bucket", () => {
    const cmds = q(
      `SELECT string_agg(DISTINCT cmd, ',' ORDER BY cmd)
       FROM pg_policies WHERE schemaname='storage' AND tablename='objects'
         AND (qual ILIKE '%lgpd-exports%' OR with_check ILIKE '%lgpd-exports%');`,
    );
    for (const c of ["SELECT", "INSERT", "UPDATE", "DELETE"]) {
      expect(cmds).toContain(c);
    }
  });

  it("marketplace_products_public_role_scope — policies em tabelas marketplace escopadas a 'authenticated' (sem public/anon)", () => {
    const tables = [
      "marketplace_products",
      "marketplace_sync_runs",
      "marketplace_orders",
      "marketplace_webhook_events",
    ];
    for (const t of tables) {
      const bad = q(
        `SELECT count(*) FROM pg_policies
         WHERE schemaname='public' AND tablename='${t}'
           AND ('public' = ANY(roles) OR 'anon' = ANY(roles));`,
      );
      expect(bad, `${t} tem policy pública/anon`).toBe("0");
      const anonGrant = q(
        `SELECT has_table_privilege('anon','public.${t}','INSERT')::text || '|' ||
                has_table_privilege('anon','public.${t}','UPDATE')::text || '|' ||
                has_table_privilege('anon','public.${t}','DELETE')::text;`,
      );
      expect(anonGrant, `${t} concede escrita a anon`).toBe("false|false|false");
    }
  }, 30000);

  it("pixel_events_no_insert_policy_review — anon/authenticated não conseguem INSERT/UPDATE/DELETE", () => {
    // Não deve haver policies INSERT/UPDATE/DELETE para public/anon/authenticated.
    const perms = q(
      `SELECT string_agg(DISTINCT r || ':' || cmd, ',' ORDER BY r || ':' || cmd)
       FROM (
         SELECT unnest(roles) AS r, cmd
         FROM pg_policies
         WHERE schemaname='public' AND tablename='pixel_events'
           AND cmd IN ('INSERT','UPDATE','DELETE')
       ) x
       WHERE r IN ('anon','authenticated','public');`,
    );
    // Aceita nulo/vazio (nenhuma policy) OU policies restritivas explícitas
    // (using=false / with_check=false). Regressão dispara se surgir uma policy
    // permissiva.
    if (perms) {
      const rows = q(
        `SELECT count(*) FROM pg_policies
         WHERE schemaname='public' AND tablename='pixel_events'
           AND cmd IN ('INSERT','UPDATE','DELETE')
           AND (qual IS NULL OR qual NOT ILIKE '%false%')
           AND (with_check IS NULL OR with_check NOT ILIKE '%false%')
           AND ('anon' = ANY(roles) OR 'authenticated' = ANY(roles) OR 'public' = ANY(roles));`,
      );
      expect(rows, `pixel_events tem policy permissiva para escrita: ${perms}`).toBe("0");
    }
    const grants = q(
      `SELECT has_table_privilege('anon','public.pixel_events','INSERT')::text || '|' ||
              has_table_privilege('authenticated','public.pixel_events','INSERT')::text;`,
    );
    // Escrita só via service_role no backend. Nenhum grant direto para anon/authenticated.
    expect(grants).toBe("false|false");
  });
});

