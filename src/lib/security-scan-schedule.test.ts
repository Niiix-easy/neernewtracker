import { describe, expect, it } from "vitest";
import {
  computeNextRun,
  DEFAULT_SCHEDULE,
  describeSchedule,
  isWithinWindow,
  shouldRunNow,
  validateSchedule,
} from "./security-scan-schedule";

const cfg = {
  enabled: true,
  frequency: "daily" as const,
  window_start_hour: 3,
  window_end_hour: 5,
  timezone: "UTC",
};

describe("security-scan-schedule", () => {
  it("valida janela e webhook", () => {
    expect(validateSchedule({ ...DEFAULT_SCHEDULE, window_start_hour: 30 })).not.toHaveLength(0);
    expect(validateSchedule({ ...DEFAULT_SCHEDULE, window_start_hour: 3, window_end_hour: 3 })).not.toHaveLength(0);
    expect(
      validateSchedule({ ...DEFAULT_SCHEDULE, notify_webhook: true, webhook_url: "http://x.com" }),
    ).toContain("A URL do webhook precisa usar HTTPS.");
    expect(validateSchedule(DEFAULT_SCHEDULE)).toHaveLength(0);
  });

  it("trata janelas que cruzam a meia-noite", () => {
    expect(isWithinWindow(23, 22, 4)).toBe(true);
    expect(isWithinWindow(2, 22, 4)).toBe(true);
    expect(isWithinWindow(10, 22, 4)).toBe(false);
    expect(isWithinWindow(3, 3, 5)).toBe(true);
    expect(isWithinWindow(5, 3, 5)).toBe(false);
  });

  it("não agenda quando desativado", () => {
    expect(computeNextRun({ cfg: { ...cfg, enabled: false } })).toBeNull();
  });

  it("agenda a próxima execução dentro da janela", () => {
    const next = computeNextRun({
      cfg,
      lastRunAt: "2026-07-29T03:00:00Z",
      now: new Date("2026-07-29T12:00:00Z"),
    });
    expect(next).not.toBeNull();
    expect(next!.getUTCHours()).toBeGreaterThanOrEqual(3);
    expect(next!.getUTCHours()).toBeLessThan(5);
  });

  it("decide corretamente se deve rodar agora", () => {
    expect(shouldRunNow({ cfg, now: new Date("2026-07-30T12:00:00Z") }).reason).toBe("fora_da_janela");
    expect(shouldRunNow({ cfg, now: new Date("2026-07-30T03:30:00Z") }).run).toBe(true);
    expect(
      shouldRunNow({
        cfg,
        lastRunAt: "2026-07-30T03:00:00Z",
        now: new Date("2026-07-30T03:30:00Z"),
      }).reason,
    ).toBe("intervalo_nao_atingido");
    expect(shouldRunNow({ cfg: { ...cfg, enabled: false } }).run).toBe(false);
  });

  it("descreve o agendamento em pt-BR", () => {
    expect(describeSchedule({ ...DEFAULT_SCHEDULE, enabled: false })).toContain("desativados");
    expect(describeSchedule({ ...DEFAULT_SCHEDULE, enabled: true })).toContain("Diário");
  });
});
