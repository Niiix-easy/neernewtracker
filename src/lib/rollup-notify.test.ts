import { describe, it, expect } from "vitest";
import {
  DEFAULT_ROLLUP_NOTIFY_SETTINGS,
  activeChannels,
  buildRollupNotifyPayload,
  buildRollupNotifyText,
  requeueLink,
  shouldNotify,
} from "@/lib/rollup-notify";

const input = {
  kind: "failure" as const,
  detail: "timeout no RPC",
  delayHours: 30,
  lastSuccessAt: "2026-07-29T03:10:00Z",
  alertId: "11111111-1111-1111-1111-111111111111",
};

describe("rollup notify", () => {
  it("monta link de reenfileiramento", () => {
    expect(requeueLink("https://app.com/", input.alertId)).toBe(
      `https://app.com/admin/rollup-alerts?requeue=${input.alertId}`,
    );
    expect(requeueLink(null, null)).toBe("/admin/rollup-alerts?requeue=latest");
  });

  it("monta texto com erro e link", () => {
    const link = requeueLink("https://app.com", input.alertId);
    const text = buildRollupNotifyText(input, link);
    expect(text).toContain("falhou");
    expect(text).toContain("timeout no RPC");
    expect(text).toContain(link);
  });

  it("monta payload estruturado", () => {
    const p = buildRollupNotifyPayload(input, "/x");
    expect(p.type).toBe("campaign_rollup_alert");
    expect(p.kind).toBe("failure");
    expect(p.requeueLink).toBe("/x");
  });

  it("respeita cooldown", () => {
    const now = new Date("2026-07-30T12:00:00Z");
    const s = { ...DEFAULT_ROLLUP_NOTIFY_SETTINGS, cooldown_minutes: 60 };
    expect(shouldNotify(null, s, now)).toBe(true);
    expect(shouldNotify(new Date(now.getTime() - 30 * 60_000).toISOString(), s, now)).toBe(false);
    expect(shouldNotify(new Date(now.getTime() - 61 * 60_000).toISOString(), s, now)).toBe(true);
    expect(shouldNotify(null, { ...s, enabled: false }, now)).toBe(false);
  });

  it("lista canais ativos", () => {
    expect(activeChannels({ ...DEFAULT_ROLLUP_NOTIFY_SETTINGS, slack_webhook_url: "https://s" })).toEqual([
      "slack",
      "internal",
    ]);
  });
});
