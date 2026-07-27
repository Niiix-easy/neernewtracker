/**
 * Testes de RLS/Realtime fail-closed para tabelas admin sensíveis:
 *   - webhook_notifications_sent
 *   - webhook_notification_delivery_failures
 *   - admin_sensitive_audit
 *   - admin_export_jobs
 *   - pixel_events
 *
 * Estratégia: sem DB real disponível no runner de unit, escaneamos migrations
 * estaticamente para provar que (a) RLS está habilitado, (b) apenas policies
 * admin/owner existem para SELECT/INSERT e (c) não há policy anon nem
 * authenticated ampla ("using (true)"). Testes E2E com DB real ficam em
 * .github/workflows/rls-coverage.yml.
 */
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";

const MIGR_DIR = join(process.cwd(), "supabase", "migrations");

function migrationText(): string {
  if (!existsSync(MIGR_DIR)) return "";
  return readdirSync(MIGR_DIR)
    .filter((f) => f.endsWith(".sql"))
    .map((f) => readFileSync(join(MIGR_DIR, f), "utf8"))
    .join("\n");
}

const ALL_SQL = migrationText().toLowerCase();

const TABLES = [
  "webhook_notifications_sent",
  "webhook_notification_delivery_failures",
  "admin_sensitive_audit",
  "admin_export_jobs",
  "pixel_events",
] as const;

describe("Admin tables RLS fail-closed (estático)", () => {
  it.each(TABLES)("%s tem RLS habilitado", (table) => {
    const re = new RegExp(`alter\\s+table\\s+(?:public\\.)?${table}\\s+enable\\s+row\\s+level\\s+security`);
    expect(re.test(ALL_SQL)).toBe(true);
  });

  it.each(TABLES)("%s não expõe policy anon ampla", (table) => {
    // Rejeita qualquer create policy ... on <table> ... to anon
    const re = new RegExp(`create\\s+policy[^;]*on\\s+(?:public\\.)?${table}[^;]*to\\s+anon`, "s");
    expect(re.test(ALL_SQL)).toBe(false);
  });

  it.each(TABLES)("%s não tem policy 'using (true)' pública/ampla", (table) => {
    const re = new RegExp(`create\\s+policy[^;]*on\\s+(?:public\\.)?${table}[^;]*using\\s*\\(\\s*true\\s*\\)`, "s");
    expect(re.test(ALL_SQL)).toBe(false);
  });

  it("pixel_events NÃO tem policy INSERT para anon/authenticated (fail-closed writes)", () => {
    // Policies `with check (false)` são restritivas e permitidas; só policies
    // permissivas para anon/authenticated caracterizam regressão.
    const permissive = ALL_SQL.split(";").filter(
      (s) =>
        /create\s+policy/i.test(s) &&
        /on\s+(?:public\.)?pixel_events/i.test(s) &&
        /for\s+insert/i.test(s) &&
        /to\s+[^)]*\b(anon|authenticated)\b/i.test(s) &&
        !/with\s+check\s*\(\s*false\s*\)/i.test(s),
    );
    expect(permissive).toEqual([]);
  });

  it("admin_sensitive_audit INSERT/SELECT/DELETE são scoped a has_role admin", () => {
    // Cada policy de admin_sensitive_audit precisa usar has_role(...,'admin')
    const block = ALL_SQL.match(
      /create\s+policy[^;]*on\s+(?:public\.)?admin_sensitive_audit[^;]*/gs,
    ) ?? [];
    expect(block.length).toBeGreaterThanOrEqual(3);
    for (const p of block) {
      expect(p).toMatch(/has_role\s*\(\s*auth\.uid\(\)\s*,\s*'admin'\s*\)/);
    }
  });

  it("admin_export_jobs SELECT/INSERT/UPDATE/DELETE são admin-only", () => {
    const block = ALL_SQL.match(
      /create\s+policy[^;]*on\s+(?:public\.)?admin_export_jobs[^;]*/gs,
    ) ?? [];
    expect(block.length).toBeGreaterThanOrEqual(4);
    for (const p of block) {
      expect(p).toMatch(/has_role\s*\(\s*auth\.uid\(\)\s*,\s*'admin'\s*\)/);
    }
  });

  it("webhook_notifications_sent SELECT é admin-only", () => {
    const p = ALL_SQL.match(
      /create\s+policy[^;]*on\s+(?:public\.)?webhook_notifications_sent[^;]*for\s+select[^;]*/s,
    );
    expect(p).not.toBeNull();
    expect(p![0]).toMatch(/has_role\s*\(\s*auth\.uid\(\)\s*,\s*'admin'\s*\)/);
  });

  it("webhook_notification_delivery_failures SELECT é admin-only", () => {
    const p = ALL_SQL.match(
      /create\s+policy[^;]*on\s+(?:public\.)?webhook_notification_delivery_failures[^;]*for\s+select[^;]*/s,
    );
    expect(p).not.toBeNull();
    expect(p![0]).toMatch(/has_role\s*\(\s*auth\.uid\(\)\s*,\s*'admin'\s*\)/);
  });

  it("pixel_events SELECT é admin-only", () => {
    const p = ALL_SQL.match(
      /create\s+policy[^;]*on\s+(?:public\.)?pixel_events[^;]*for\s+select[^;]*/s,
    );
    expect(p).not.toBeNull();
    expect(p![0]).toMatch(/has_role\s*\(\s*auth\.uid\(\)\s*,\s*'admin'\s*\)/);
  });
});

describe("Documentação de segurança referencia policies exatas", () => {
  const report = readFileSync(
    join(process.cwd(), "docs/security/findings-report.md"),
    "utf8",
  );

  it("cita nomes de policies conhecidas", () => {
    // Ao menos uma das policies exatas de cada tabela precisa aparecer no relatório.
    expect(report).toMatch(/admins read notifications sent/);
    expect(report).toMatch(/Admins can view delivery failures/);
    expect(report).toMatch(/Admins can read sensitive audit/);
    expect(report).toMatch(/admin_export_jobs_admin_select/);
    expect(report).toMatch(/admins read pixel_events/);
  });

  it("cita code paths responsáveis", () => {
    expect(report).toMatch(/src\/lib\/pixel-events\.functions\.ts/);
    expect(report).toMatch(/has_role/);
  });
});
