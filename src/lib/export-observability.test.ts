import { describe, it, expect } from "vitest";
import {
  signExportToken,
  verifyExportToken,
  SIGNED_EXPORT_TTL_SECONDS,
  type SignedExportPayload,
} from "@/lib/export-signing";
import {
  computeExportRates,
  groupPersistentFailures,
  bucketByPeriod,
} from "@/lib/export-metrics";
import { decideDispatch } from "@/lib/queue-alert-dispatch.server";
import { classifyErrorType } from "@/lib/notification-trail-filters";

const SECRET = "test-secret-abcdefghijklmnopqrstuvwxyz";

function payload(over: Partial<SignedExportPayload> = {}): SignedExportPayload {
  const now = Date.now();
  return {
    cids: ["corr-1", "corr-2"],
    offset: 0,
    limit: 1000,
    format: "csv",
    includeArchive: false,
    from: null,
    to: null,
    sources: [],
    errorTypes: [],
    search: null,
    uid: "user-1",
    email: "a@b.com",
    iat: now,
    exp: now + SIGNED_EXPORT_TTL_SECONDS * 1000,
    jti: "jti-1",
    key: "key-1",
    resume: false,
    ...over,
  };
}

describe("export-signing", () => {
  it("assina e valida um token íntegro", async () => {
    const token = await signExportToken(payload(), SECRET);
    const res = await verifyExportToken(token, SECRET);
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.payload.cids).toEqual(["corr-1", "corr-2"]);
  });

  it("rejeita assinatura adulterada", async () => {
    const token = await signExportToken(payload(), SECRET);
    const [body] = token.split(".");
    const res = await verifyExportToken(`${body}.AAAA`, SECRET);
    expect(res).toEqual({ ok: false, reason: "bad_signature" });
  });

  it("rejeita outro segredo", async () => {
    const token = await signExportToken(payload(), SECRET);
    const res = await verifyExportToken(token, "outro-segredo");
    expect(res.ok).toBe(false);
  });

  it("rejeita token expirado", async () => {
    const token = await signExportToken(payload({ exp: Date.now() - 1000 }), SECRET);
    const res = await verifyExportToken(token, SECRET);
    expect(res).toEqual({ ok: false, reason: "expired" });
  });

  it("rejeita token malformado", async () => {
    expect(await verifyExportToken("abc", SECRET)).toEqual({ ok: false, reason: "malformed" });
  });
});

describe("export-metrics", () => {
  const now = "2026-01-10T10:00:00.000Z";
  it("agrupa falhas por tipo de erro e correlação", () => {
    const groups = groupPersistentFailures(
      [
        { correlation_id: "c1", error: "network timeout", created_at: now },
        { correlation_id: "c1", error: "network timeout", created_at: "2026-01-10T11:00:00.000Z" },
        { correlation_id: "c2", error: "unauthorized 401", created_at: now },
      ],
      classifyErrorType,
    );
    expect(groups[0].count).toBe(2);
    expect(groups[0].correlationId).toBe("c1");
    expect(groups[0].lastAt).toBe("2026-01-10T11:00:00.000Z");
    expect(groups).toHaveLength(2);
  });

  it("filtra grupos por mínimo de ocorrências", () => {
    const groups = groupPersistentFailures(
      [{ correlation_id: "c1", error: "boom", created_at: now }],
      classifyErrorType,
      2,
    );
    expect(groups).toHaveLength(0);
  });

  it("calcula taxa de 429 e de truncados", () => {
    const rates = computeExportRates([
      { status: "allowed", truncated: false, format: "csv", bytes: 1000, rows_returned: 10, created_at: now },
      { status: "allowed", truncated: true, format: "csv", bytes: 2000, rows_returned: 20, created_at: now },
      { status: "rate_limited", truncated: false, format: "json", bytes: 0, rows_returned: 0, created_at: now },
      { status: "rate_limited", truncated: false, format: "json", bytes: 0, rows_returned: 0, created_at: now },
    ]);
    expect(rates.total).toBe(4);
    expect(rates.rateLimited).toBe(2);
    expect(rates.rateLimitedPct).toBe(50);
    expect(rates.truncatedPct).toBe(50);
    expect(rates.totalBytes).toBe(3000);
    expect(rates.byFormat[0].count).toBe(2);
  });

  it("agrupa a série por hora e por dia", () => {
    const rows = [
      { status: "allowed", truncated: false, format: "csv", bytes: 0, rows_returned: 0, created_at: "2026-01-10T10:05:00.000Z" },
      { status: "rate_limited", truncated: false, format: "csv", bytes: 0, rows_returned: 0, created_at: "2026-01-10T10:45:00.000Z" },
      { status: "allowed", truncated: true, format: "csv", bytes: 0, rows_returned: 0, created_at: "2026-01-11T02:00:00.000Z" },
    ];
    const byHour = bucketByPeriod(rows, "hour");
    expect(byHour).toHaveLength(2);
    expect(byHour[0].total).toBe(2);
    expect(byHour[0].rateLimited).toBe(1);
    const byDay = bucketByPeriod(rows, "day");
    expect(byDay.map((b) => b.bucket)).toEqual(["2026-01-10", "2026-01-11"]);
    expect(byDay[1].truncated).toBe(1);
  });
});

describe("queue alert dispatch throttling", () => {
  const dest = {
    enabled: true,
    slack_webhook_url: "https://hooks.slack.com/x",
    email_to: null,
    min_severity: "warn" as const,
    cooldown_minutes: 15,
  };
  const now = new Date("2026-01-10T12:00:00.000Z");

  it("envia quando habilitado, severo o bastante e fora do cooldown", () => {
    expect(decideDispatch(dest, "error", "2026-01-10T11:00:00.000Z", now)).toEqual({ send: true });
  });

  it("suprime dentro do cooldown (anti-spam)", () => {
    expect(decideDispatch(dest, "error", "2026-01-10T11:50:00.000Z", now)).toEqual({
      send: false,
      reason: "throttled",
    });
  });

  it("suprime severidade abaixo do mínimo", () => {
    expect(decideDispatch(dest, "info", null, now)).toEqual({ send: false, reason: "severity" });
  });

  it("suprime quando desabilitado ou sem canal", () => {
    expect(decideDispatch({ ...dest, enabled: false }, "critical", null, now).send).toBe(false);
    expect(
      decideDispatch({ ...dest, slack_webhook_url: null, email_to: null }, "critical", null, now),
    ).toEqual({ send: false, reason: "no_channel" });
    expect(decideDispatch(null, "critical", null, now)).toEqual({ send: false, reason: "disabled" });
  });
});
