// Round MF: the views a big log opens on answer sooner.
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DOTTED_SVG_LIMIT, DottedChartView } from "../src/components/DottedChart";
import type { MineraExport, Trace } from "../src/types";

describe("the dotted chart of a large log", () => {
  const activities = [{ name: "Register", count: 1, start_count: 1, end_count: 0 }, { name: "Ship", count: 1, start_count: 0, end_count: 1 }];
  const trace = (i: number, events: number): Trace => ({
    case_id: `c${i}`,
    events: Array.from({ length: events }, (_, e) => ({ activity: e % 2, timestamp: new Date(Date.UTC(2024, 0, 1) + (i * 10 + e) * 60_000).toISOString() })),
  });
  it("draws its dots into a canvas under the plot instead of an encoded picture", () => {
    const perCase = 10, cases = Math.ceil((DOTTED_SVG_LIMIT + 1) / perCase);
    const traces = Array.from({ length: cases }, (_, i) => trace(i, perCase));
    const data = { dataset: "x.csv", trace_count: cases, event_count: cases * perCase, activities, edges: [], variants: [], traces } as unknown as MineraExport;
    const html = renderToStaticMarkup(createElement(DottedChartView, { data }));
    // Round LM-C352: under the drawing instead of in a foreignObject, which Safari draws in the wrong size.
    expect(html).toMatch(/<div class="dotted-plot"><canvas class="dotted-raster" aria-hidden="true"><\/canvas><svg class="dotted-chart/);
    expect(html).not.toContain("<foreignObject");
    expect(html).not.toContain("<image");
    expect(html).not.toContain("<circle");
  });
});
