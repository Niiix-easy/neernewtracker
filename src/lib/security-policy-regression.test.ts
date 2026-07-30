import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  POLICY_INVARIANTS,
  invariantIds,
  invariantsForFinding,
} from "@/lib/security-policy-invariants";
import {
  SECURITY_FIXES,
  buildSecurityFixCsv,
  buildSecurityFixJson,
  filterFixes,
  securityFixFilename,
} from "@/lib/security-fix-report";

const FIXED_IDS = [
  "SUPA_anon_security_definer_function_executable",
  "account_members_insert_privilege_escalation",
  "marketplace_orders_customer_pii_admin_only_review",
  "visitors_table_no_insert_policy_but_pii",
];

describe("regressão das quatro correções de segurança", () => {
  it("mantém um invariante por achado corrigido", () => {
    for (const id of FIXED_IDS) {
      expect(invariantsForFinding(id).length, id).toBeGreaterThan(0);
    }
    expect(new Set(invariantIds()).size).toBe(POLICY_INVARIANTS.length);
  });

  it("cada invariante é uma consulta que deve retornar zero linhas", () => {
    for (const inv of POLICY_INVARIANTS) {
      expect(inv.sql.trim().toUpperCase().startsWith("SELECT"), inv.id).toBe(true);
      expect(/;\s*$/.test(inv.sql.trim())).toBe(true);
      expect(inv.description.length).toBeGreaterThan(20);
    }
  });

  it("o script do CI executa todos os invariantes", () => {
    const script = readFileSync("scripts/security-policy-regression.sh", "utf8");
    for (const inv of POLICY_INVARIANTS) {
      expect(script, inv.id).toContain(inv.id);
    }
  });
});

describe("relatório antes/depois das correções", () => {
  it("cobre exatamente os quatro internal_ids corrigidos", () => {
    expect(SECURITY_FIXES.map((f) => f.internal_id).sort()).toEqual([...FIXED_IDS].sort());
    for (const f of SECURITY_FIXES) {
      expect(f.before_status).toBe("open");
      expect(f.after_status).toBe("fixed");
      expect(f.reason.length).toBeGreaterThan(20);
    }
  });

  it("gera CSV com cabeçalho e uma linha por correção", () => {
    const lines = buildSecurityFixCsv().trim().split("\n");
    expect(lines[0]).toContain("internal_id,scanner_name");
    expect(lines).toHaveLength(SECURITY_FIXES.length + 1);
  });

  it("gera JSON com internal_ids e severidades", () => {
    const json = buildSecurityFixJson(SECURITY_FIXES, new Date("2026-07-30T23:00:00Z"));
    expect(json.total).toBe(4);
    expect(json.internal_ids).toEqual(SECURITY_FIXES.map((f) => f.internal_id));
    expect(json.severities[0]).toHaveProperty("before");
  });

  it("filtra por internal_id e nomeia o arquivo", () => {
    expect(filterFixes(["visitors_table_no_insert_policy_but_pii"])).toHaveLength(1);
    expect(filterFixes([])).toHaveLength(4);
    expect(securityFixFilename("json", new Date("2026-07-30T23:00:00Z"))).toBe(
      "security-fixes-2026-07-30-23-00-00.json",
    );
  });
});
