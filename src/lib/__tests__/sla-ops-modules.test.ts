import { describe, expect, it } from "vitest";
import {
  emptyProfileInput,
  normalizeProfile,
  pickProfileForScope,
  scopeLabel,
  validateProfile,
  type SlaProfile,
} from "@/lib/sla-profiles";
import { evaluateSlaAlert, isWithinCooldown, summarizeSlaAlerts, type SlaAlertRow } from "@/lib/sla-alerts";
import { buildOpsIndicators, formatRelative, opsHeadline, overallOpsHealth } from "@/lib/ops-status";
import { runOpsExport, opsExportFilename } from "@/lib/ops-export";
import { deriveFixResult, reconFixAuditToCsv, serializeSteps, summarizeReconFixAudit } from "@/lib/recon-fix-audit";
import { initialFixSteps, updateFixStep } from "@/lib/recon-fix";

const profile = (over: Partial<SlaProfile> = {}): SlaProfile => ({
  id: "p1",
  name: "Diário geral",
  rollup_kind: "daily",
  scope_source: null,
  scope_campaign: null,
  window_days: 14,
  target_hour_utc: 3,
  max_delay_hours: 2,
  max_failure_rate_pct: 20,
  alerts_enabled: true,
  cooldown_minutes: 60,
  active: true,
  version: 1,
  notify_channels: ["internal"],
  notify_email: null,
  notify_slack_webhook: null,
  notify_webhook_url: null,
  created_at: "2026-07-01T00:00:00Z",
  updated_at: "2026-07-01T00:00:00Z",
  ...over,
});

describe("sla-profiles", () => {
  it("aceita um perfil válido", () => {
    const input = { ...emptyProfileInput(), name: "Diário geral" };
    expect(validateProfile(input).valid).toBe(true);
  });

  it("recusa nome duplicado e limites fora da faixa", () => {
    const bad = { ...emptyProfileInput(), name: "Diário", window_days: 120, max_delay_hours: 0, max_failure_rate_pct: 150 };
    const res = validateProfile(bad, ["diário"]);
    expect(res.valid).toBe(false);
    expect(Object.keys(res.errors).sort()).toEqual(["max_delay_hours", "max_failure_rate_pct", "name", "window_days"]);
  });

  it("exige origem quando há campanha", () => {
    const res = validateProfile({ ...emptyProfileInput(), name: "Campanha X", scope_campaign: "black-friday" });
    expect(res.errors.scope_source).toBeTruthy();
  });

  it("normaliza espaços e arredonda valores", () => {
    const n = normalizeProfile({ ...emptyProfileInput(), name: "  Teste  ", scope_source: "  ", max_delay_hours: 2.129 });
    expect(n.name).toBe("Teste");
    expect(n.scope_source).toBeNull();
    expect(n.max_delay_hours).toBe(2.13);
  });

  it("escolhe o perfil mais específico para o escopo", () => {
    const generic = profile({ id: "g" });
    const bySource = profile({ id: "s", scope_source: "meta" });
    const byCampaign = profile({ id: "c", scope_source: "meta", scope_campaign: "bf" });
    const picked = pickProfileForScope([generic, bySource, byCampaign], { source: "meta", campaign: "bf" });
    expect(picked?.id).toBe("c");
    expect(pickProfileForScope([generic, bySource], { source: "google" })?.id).toBe("g");
    expect(scopeLabel(byCampaign)).toBe("meta · bf");
  });
});

describe("sla-alerts", () => {
  it("não gera alerta dentro dos limites", () => {
    expect(evaluateSlaAlert(profile(), { avgDelayHours: 1, failureRatePct: 5, totalRuns: 10 })).toBeNull();
  });

  it("gera alerta de atraso com a condição registrada", () => {
    const draft = evaluateSlaAlert(profile(), { avgDelayHours: 3, failureRatePct: 0, totalRuns: 10 });
    expect(draft?.trigger).toBe("delay");
    expect(draft?.condition).toContain("atraso médio 3h");
    expect(draft?.severity).toBe("warning");
  });

  it("marca como crítico quando atraso e falhas estouram juntos", () => {
    const draft = evaluateSlaAlert(profile(), { avgDelayHours: 5, failureRatePct: 60, totalRuns: 10 });
    expect(draft?.trigger).toBe("both");
    expect(draft?.severity).toBe("critical");
  });

  it("ignora perfis com avisos desligados ou sem execuções", () => {
    expect(evaluateSlaAlert(profile({ alerts_enabled: false }), { avgDelayHours: 9, failureRatePct: 90, totalRuns: 5 })).toBeNull();
    expect(evaluateSlaAlert(profile(), { avgDelayHours: 9, failureRatePct: 90, totalRuns: 0 })).toBeNull();
  });

  it("respeita o intervalo mínimo entre avisos", () => {
    const now = new Date("2026-07-30T12:00:00Z");
    expect(isWithinCooldown(profile(), "2026-07-30T11:30:00Z", now)).toBe(true);
    expect(isWithinCooldown(profile(), "2026-07-30T10:00:00Z", now)).toBe(false);
    expect(isWithinCooldown(profile(), null, now)).toBe(false);
  });

  it("resume alertas abertos e críticos", () => {
    const rows = [
      { id: "1", severity: "critical", acknowledged: false, created_at: "2026-07-01T00:00:00Z" },
      { id: "2", severity: "warning", acknowledged: true, created_at: "2026-07-02T00:00:00Z" },
    ] as SlaAlertRow[];
    const s = summarizeSlaAlerts(rows);
    expect(s).toMatchObject({ total: 2, open: 1, critical: 1, acknowledged: 1 });
    expect(s.lastAt).toBe("2026-07-02T00:00:00Z");
  });
});

describe("ops-status", () => {
  const base = {
    sla: {
      slaCompliancePct: 100,
      avgDelayHours: 0.5,
      failureRatePct: 0,
      totalRuns: 14,
      lastSuccessAt: "2026-07-30T03:10:00Z",
      status: "ok" as const,
    },
    openAlerts: 0,
    criticalAlerts: 0,
    pendingJobs: 0,
    blockedJobs: 0,
    nextRetryAt: null,
    failedNotifications: 0,
    lastFixAt: null,
  };

  it("monta seis indicadores com links diretos", () => {
    const ind = buildOpsIndicators(base);
    expect(ind).toHaveLength(6);
    expect(ind.every((i) => i.href.startsWith("/admin/"))).toBe(true);
    expect(overallOpsHealth(ind)).toBe("ok");
  });

  it("fica crítico quando há alerta crítico ou job bloqueado", () => {
    const ind = buildOpsIndicators({ ...base, openAlerts: 2, criticalAlerts: 1, blockedJobs: 3 });
    expect(overallOpsHealth(ind)).toBe("critical");
    expect(opsHeadline("critical", { ...base, criticalAlerts: 1 })).toContain("crítico");
  });

  it("formata tempos relativos", () => {
    const now = new Date("2026-07-30T12:00:00Z");
    expect(formatRelative("2026-07-30T12:30:00Z", now)).toBe("em 30 min");
    expect(formatRelative("2026-07-30T10:00:00Z", now)).toBe("há 2 h");
    expect(formatRelative(null, now)).toBe("—");
  });
});

describe("ops-export", () => {
  const rows = Array.from({ length: 25 }, (_, i) => ({ id: i, nome: `linha ${i}` }));
  const columns = [
    { key: "id", label: "ID", value: (r: { id: number }) => r.id },
    { key: "nome", label: "Nome", value: (r: { nome: string }) => r.nome },
  ];

  it("gera CSV com cabeçalho e todas as linhas", async () => {
    const res = await runOpsExport({ rows, format: "csv", name: "teste", columns, chunkSize: 10 });
    expect(res.canceled).toBe(false);
    expect(res.rows).toBe(25);
    expect(res.content.split("\n")).toHaveLength(26);
    expect(res.content.startsWith('"ID","Nome"')).toBe(true);
  });

  it("gera JSON estruturado", async () => {
    const res = await runOpsExport({ rows, format: "json", name: "teste", columns, chunkSize: 10 });
    const parsed = JSON.parse(res.content);
    expect(parsed.count).toBe(25);
    expect(parsed.rows[0]).toEqual({ id: 0, nome: "linha 0" });
  });

  it("reporta progresso crescente", async () => {
    const seen: number[] = [];
    await runOpsExport({ rows, format: "csv", name: "t", columns, chunkSize: 5, onProgress: (p) => seen.push(p.pct) });
    expect(seen.at(-1)).toBe(100);
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
  });

  it("cancela no meio do processamento", async () => {
    const signal = { aborted: false };
    const res = await runOpsExport({
      rows,
      format: "csv",
      name: "t",
      columns,
      chunkSize: 5,
      signal,
      onProgress: (p) => {
        if (p.processed >= 10) signal.aborted = true;
      },
    });
    expect(res.canceled).toBe(true);
    expect(res.content).toBe("");
  });

  it("escapa aspas no CSV", async () => {
    const res = await runOpsExport({
      rows: [{ id: 1, nome: 'a "b" c' }],
      format: "csv",
      name: "t",
      columns,
    });
    expect(res.content).toContain('"a ""b"" c"');
  });

  it("nomeia o arquivo com data e extensão", () => {
    expect(opsExportFilename("sla", "json", new Date("2026-07-30T12:00:00Z"))).toBe("sla-2026-07-30-12-00-00.json");
  });
});

describe("recon-fix-audit", () => {
  it("deriva sucesso quando todas as etapas terminam sem divergências", () => {
    let steps = initialFixSteps();
    for (const id of ["reconcile", "analyze", "recompute", "revalidate"] as const) {
      steps = updateFixStep(steps, id, { state: "done" });
    }
    expect(deriveFixResult(steps, 0)).toBe("success");
    expect(deriveFixResult(steps, 3)).toBe("partial");
  });

  it("deriva erro quando alguma etapa falha", () => {
    const steps = updateFixStep(initialFixSteps(), "recompute", { state: "error", detail: "boom" });
    expect(deriveFixResult(steps, 0)).toBe("error");
  });

  it("serializa etapas com duração", () => {
    let steps = initialFixSteps();
    steps = updateFixStep(steps, "reconcile", { state: "running" });
    steps = updateFixStep(steps, "reconcile", { state: "done" });
    const out = serializeSteps(steps);
    expect(out).toHaveLength(4);
    expect(out[0].state).toBe("done");
  });

  it("resume e exporta a auditoria em CSV", () => {
    const rows = [
      {
        id: "1",
        actor_user_id: "u1",
        actor_email: "a@b.com",
        correlation_id: "fix-1",
        window_days: 14,
        recompute_days: 3,
        divergences_found: 2,
        divergences_remaining: 0,
        rows_upserted: 10,
        steps: [{ id: "reconcile", label: "Reconciliar", state: "done", durationMs: 100 }],
        result: "success",
        error: null,
        duration_ms: 1200,
        created_at: "2026-07-30T00:00:00Z",
      },
    ];
    const s = summarizeReconFixAudit(rows);
    expect(s).toMatchObject({ total: 1, success: 1, partial: 0, errors: 0, avgDurationMs: 1200 });
    const csv = reconFixAuditToCsv(rows);
    expect(csv.split("\n")).toHaveLength(2);
    expect(csv).toContain("fix-1");
  });
});
