import { describe, expect, it } from "vitest";
import {
  buildBulkPlan,
  chunkBulkPlan,
  describeBulkSummary,
  summarizeBulk,
} from "./security-bulk-actions";

const t = (id: string, rationale?: string) => ({
  scanner_name: "agent_security",
  internal_id: id,
  rationale,
});

describe("security-bulk-actions", () => {
  it("usa o rationale compartilhado quando o item não tem o seu", () => {
    const plan = buildBulkPlan({
      mode: "accept",
      items: [t("a"), t("b")],
      sharedRationale: "Aceito porque a tabela é interna e sem PII exposta.",
    });
    expect(plan.items).toHaveLength(2);
    expect(plan.usedShared).toBe(2);
    expect(plan.invalid).toHaveLength(0);
  });

  it("prioriza o rationale por item sobre o compartilhado", () => {
    const plan = buildBulkPlan({
      mode: "accept",
      items: [t("a", "Motivo especifico e suficientemente longo aqui.")],
      sharedRationale: "Motivo generico suficientemente longo para passar.",
    });
    expect(plan.usedPerItem).toBe(1);
    expect(plan.usedShared).toBe(0);
    expect(plan.items[0].rationale).toContain("especifico");
  });

  it("rejeita itens sem rationale válido em vez de silenciar", () => {
    const plan = buildBulkPlan({ mode: "accept", items: [t("a"), t("b", "curto")] });
    expect(plan.items).toHaveLength(0);
    expect(plan.invalid).toHaveLength(2);
  });

  it("aplica mínimo menor para revogação", () => {
    const plan = buildBulkPlan({
      mode: "revoke",
      items: [t("a")],
      sharedRationale: "Revisado hoje",
    });
    expect(plan.items).toHaveLength(1);
  });

  it("remove duplicados por scanner+internal_id", () => {
    const plan = buildBulkPlan({
      mode: "revoke",
      items: [t("a"), t("a")],
      sharedRationale: "Revisado hoje",
    });
    expect(plan.items).toHaveLength(1);
  });

  it("divide o plano em lotes", () => {
    const plan = buildBulkPlan({
      mode: "revoke",
      items: Array.from({ length: 7 }, (_, i) => t(`id${i}`)),
      sharedRationale: "Revisado hoje",
    });
    expect(chunkBulkPlan(plan, 3).map((c) => c.length)).toEqual([3, 3, 1]);
  });

  it("resume os resultados incluindo ignorados", () => {
    const plan = buildBulkPlan({
      mode: "accept",
      items: [t("a"), t("b", "x")],
      sharedRationale: "Justificativa longa o suficiente para aceitar.",
    });
    const summary = summarizeBulk(plan, [{ internal_id: "a", ok: true }]);
    expect(summary.succeeded).toBe(1);
    expect(summary.skipped).toBe(1);
    expect(describeBulkSummary(summary)).toContain("aceito(s)");
  });
});
