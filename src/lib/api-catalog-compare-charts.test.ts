import { describe, it, expect } from "vitest";
import {
  renderCompareTimelineSvg,
  renderCompareHeatmapSvg,
  compareChartFilename,
  type CompareChartInput,
} from "@/lib/api-catalog-compare-charts";

const base: CompareChartInput = {
  method: "GET",
  path: "/api/admin/users",
  a: { ranAt: 1_700_000_100_000, viewport: "1280x800", status: 200, durationMs: 120, ok: true },
  b: { ranAt: 1_700_000_000_000, viewport: "375x812", status: 500, durationMs: 480, ok: false },
};

describe("compare charts", () => {
  it("timeline SVG contém método, rota e ambos os status", () => {
    const svg = renderCompareTimelineSvg(base);
    expect(svg).toContain("<svg");
    expect(svg).toContain("GET /api/admin/users");
    expect(svg).toMatch(/200/);
    expect(svg).toMatch(/500/);
    expect(svg).toMatch(/1280x800/);
    expect(svg).toMatch(/375x812/);
  });

  it("heatmap SVG contém ambos os viewports", () => {
    const svg = renderCompareHeatmapSvg(base);
    expect(svg).toContain("<svg");
    expect(svg).toContain("1280x800");
    expect(svg).toContain("375x812");
  });

  it("filename combina cmpA/cmpB, viewports, status e timestamps", () => {
    const n = compareChartFilename(base, "timeline", "svg");
    expect(n).toMatch(/^compare_GET_api_admin_users_timeline_vp-1280x800-vs-375x812_st-200-500_ts-1700000100000-1700000000000\.svg$/);
    const n2 = compareChartFilename(base, "heatmap", "png");
    expect(n2).toContain("_heatmap_");
    expect(n2.endsWith(".png")).toBe(true);
  });

  it("cores refletem estado (ok/timeout/error)", () => {
    const ok = renderCompareHeatmapSvg({
      ...base,
      a: { ...base.a, ok: true, timedOut: false },
      b: { ...base.b, ok: false, timedOut: false },
    });
    // verde ok e vermelho erro
    expect(ok).toMatch(/#10b981/);
    expect(ok).toMatch(/#ef4444/);
    const to = renderCompareHeatmapSvg({
      ...base,
      a: { ...base.a, ok: false, timedOut: true },
      b: base.b,
    });
    expect(to).toMatch(/#fb923c/);
  });
});
