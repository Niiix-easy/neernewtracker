import { describe, it, expect } from "vitest";
import {
  channelLabel,
  filterNotifySends,
  notifySendsToCsv,
  prettyPayload,
  summarizeNotifySends,
  type NotifySendRow,
} from "./rollup-notify-log";

let n = 0;
const row = (o: Partial<NotifySendRow> = {}): NotifySendRow => ({
  id: `n-${++n}`,
  alert_id: null,
  kind: "delay",
  channel: "slack",
  status: "sent",
  detail: "rollup atrasado",
  error: null,
  payload: null,
  target: "https://hooks.slack.test/x",
  requeue_link: null,
  duration_ms: 120,
  created_at: "2026-01-05T10:00:00Z",
  ...o,
});

describe("rollup-notify-log", () => {
  it("traduz canais conhecidos", () => {
    expect(channelLabel("slack")).toBe("Slack");
    expect(channelLabel("internal")).toContain("interna");
    expect(channelLabel("outro")).toBe("outro");
  });

  it("filtra por canal e situação de entrega", () => {
    const rows = [row(), row({ channel: "webhook", status: "failed", error: "500" })];
    expect(filterNotifySends(rows, { channel: "webhook" })).toHaveLength(1);
    expect(filterNotifySends(rows, { status: "failed" })[0].error).toBe("500");
    expect(filterNotifySends(rows, { channel: "all", status: "all" })).toHaveLength(2);
  });

  it("filtra por período e busca textual", () => {
    const rows = [row({ created_at: "2026-01-01T10:00:00Z" }), row({ created_at: "2026-02-01T10:00:00Z" })];
    expect(filterNotifySends(rows, { from: "2026-01-15" })).toHaveLength(1);
    expect(filterNotifySends(rows, { to: "2026-01-15" })).toHaveLength(1);
    expect(filterNotifySends(rows, { search: "atrasado" })).toHaveLength(2);
    expect(filterNotifySends(rows, { search: "inexistente" })).toHaveLength(0);
  });

  it("resume totais por canal e taxa de sucesso", () => {
    const s = summarizeNotifySends([row(), row({ status: "failed", error: "x" })]);
    expect(s.total).toBe(2);
    expect(s.sent).toBe(1);
    expect(s.failed).toBe(1);
    expect(s.successRatePct).toBe(50);
    expect(s.byChannel.slack.failed).toBe(1);
  });

  it("formata payload em JSON legível e tolera conteúdo inválido", () => {
    expect(prettyPayload('{"a":1}')).toContain('"a": 1');
    expect(prettyPayload(null)).toBeTruthy();
    expect(prettyPayload("texto solto")).toBe("texto solto");
  });

  it("exporta CSV com cabeçalho e escape de aspas", () => {
    const csv = notifySendsToCsv([row({ detail: 'com "aspas"' })]);
    const [head, line] = csv.split("\n");
    expect(head).toContain("channel");
    expect(line).toContain('""aspas""');
  });
});
