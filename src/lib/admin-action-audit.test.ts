/**
 * Testes do módulo de auditoria de ações do Admin (unificação, filtros e
 * exportação CSV/JSON) e do schema Zod dos filtros do servidor.
 */
import { describe, it, expect } from "vitest";
import {
  adminAuditFilename,
  adminAuditToCsv,
  adminAuditToJson,
  classifySensitiveAction,
  filterAdminAudit,
  unifyAdminAudit,
} from "./admin-action-audit";
import { AdminAuditQuerySchema } from "./admin-action-audit.functions";

const raw = {
  cancels: [
    {
      id: "c1",
      actor_user_id: "u-1",
      actor_email: "a@x.com",
      correlation_id: "corr-1",
      rows_returned: 42,
      filters: { reason: "cancelado, pelo admin", exportKey: "exp-1" },
      created_at: "2026-07-10T10:00:00.000Z",
    },
  ],
  resumes: [
    {
      id: "r1",
      user_id: "u-2",
      actor_email: "b@x.com",
      export_key: "exp-2",
      correlation_ids: ["corr-2"],
      reason: "network",
      resumed_rows: 100,
      rows_added: 20,
      created_at: "2026-07-11T10:00:00.000Z",
    },
  ],
  sensitive: [
    {
      id: "s1",
      action: "export_integrity_revalidate",
      actor_id: "u-1",
      actor_email: "a@x.com",
      route: "/admin/export-metrics",
      target: "exp-1",
      details: "hash confere",
      payload: { correlationId: "corr-1" },
      created_at: "2026-07-12T10:00:00.000Z",
    },
    {
      id: "s2",
      action: "manual_replay",
      actor_id: "u-3",
      actor_email: "c@x.com",
      route: "/admin/export-metrics",
      target: "dl-9",
      details: null,
      payload: {},
      created_at: "2026-07-09T10:00:00.000Z",
    },
  ],
};

describe("unificação da auditoria", () => {
  const rows = unifyAdminAudit(raw);

  it("mapeia os quatro módulos", () => {
    expect(rows.map((r) => r.module).sort()).toEqual(
      ["acao_manual", "cancelamento", "retomada", "revalidacao"].sort(),
    );
  });

  it("ordena do mais recente para o mais antigo", () => {
    expect(rows[0].createdAt).toBe("2026-07-12T10:00:00.000Z");
    expect(rows[rows.length - 1].createdAt).toBe("2026-07-09T10:00:00.000Z");
  });

  it("classifica revalidações separadamente das ações manuais", () => {
    expect(classifySensitiveAction("export_integrity_revalidate")).toBe("revalidacao");
    expect(classifySensitiveAction("manual_replay")).toBe("acao_manual");
  });

  it("filtra por usuário, módulo e período", () => {
    expect(
      filterAdminAudit(rows, { userId: "u-1", module: null, from: null, to: null }),
    ).toHaveLength(2);
    expect(
      filterAdminAudit(rows, { userId: null, module: "retomada", from: null, to: null }),
    ).toHaveLength(1);
    expect(
      filterAdminAudit(rows, {
        userId: null,
        module: null,
        from: "2026-07-10T00:00:00.000Z",
        to: "2026-07-11T23:59:59.000Z",
      }),
    ).toHaveLength(2);
  });
});

describe("exportação", () => {
  const rows = unifyAdminAudit(raw);

  it("CSV tem cabeçalho e escapa vírgulas", () => {
    const csv = adminAuditToCsv(rows);
    const [head, ...body] = csv.split("\n");
    expect(head.startsWith("created_at,module,action")).toBe(true);
    expect(body).toHaveLength(rows.length);
    expect(csv).toContain('"cancelado, pelo admin"');
  });

  it("JSON carrega filtros e total", () => {
    const parsed = JSON.parse(
      adminAuditToJson(rows, { userId: "u-1", module: null, from: null, to: null }),
    );
    expect(parsed.total).toBe(rows.length);
    expect(parsed.filters.userId).toBe("u-1");
    expect(parsed.entries).toHaveLength(rows.length);
  });

  it("nome do arquivo reflete o módulo", () => {
    expect(
      adminAuditFilename("csv", { userId: null, module: "retomada", from: null, to: null }),
    ).toMatch(/^auditoria-admin_retomada_geral_.*\.csv$/);
  });
});

describe("schema Zod dos filtros (servidor)", () => {
  it("aplica defaults seguros", () => {
    const p = AdminAuditQuerySchema.parse({});
    expect(p).toMatchObject({ userId: null, module: null, from: null, to: null, limit: 500 });
  });

  it("rejeita userId não-uuid, módulo desconhecido, data inválida e limite absurdo", () => {
    expect(() => AdminAuditQuerySchema.parse({ userId: "'; drop table--" })).toThrow();
    expect(() => AdminAuditQuerySchema.parse({ module: "tudo" })).toThrow();
    expect(() => AdminAuditQuerySchema.parse({ from: "ontem" })).toThrow();
    expect(() => AdminAuditQuerySchema.parse({ limit: 99999 })).toThrow();
  });
});
