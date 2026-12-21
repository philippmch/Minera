// Round MF: the views a big log opens on answer sooner.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { checkTemporalProfile, expandCompactConformance, unusualTiming } from "../src/temporal-overview";
import { DOTTED_SVG_LIMIT, DottedChartView } from "../src/components/DottedChart";
import type { MineraExport, Trace } from "../src/types";

afterEach(() => { vi.unstubAllGlobals(); });

const answer = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });

describe("the Behavior view's timing check", () => {
  it("asks for the deviations alone and reads the compact answer", async () => {
    const fetch = vi.fn(async () => answer({ result: null, native_result: null, conformance: {
      family: "TEMPORAL_PROFILE_CONFORMANCE", trace_count: 3, deviation_count: 3,
      pairs: [["A", "B"], ["B", "C"]],
      traces: [["c1", 0, 600, 108, 1, 5, 2.5], [], ["c\"3", 0, 1.5, 9223372036854775807]],
    } }));
    vi.stubGlobal("fetch", fetch);
    const traces = await checkTemporalProfile("3", [["A", "B", 60, 5], ["B", "C", 1, 1.5]], 3);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain("conformance_only=true");
    expect(url).toContain("temporal_zeta=3");
    expect(init.body).toBe('[["A","B",60,5],["B","C",1,1.5]]');
    expect(traces).toEqual([
      [{ case_id: "c1", source: "A", target: "B", elapsed_seconds: 600, standard_deviation_distance: 108 },
       { case_id: "c1", source: "B", target: "C", elapsed_seconds: 5, standard_deviation_distance: 2.5 }],
      [],
      [{ case_id: "c\"3", source: "A", target: "B", elapsed_seconds: 1.5, standard_deviation_distance: 9223372036854775807 }],
    ]);
    expect(unusualTiming(traces, [{ source: "A", target: "B", mean: 60, deviation: 5, cases: 2 }, { source: "B", target: "C", mean: 1, deviation: 1.5, cases: 1 }]))
      .toMatchObject({ cases: 3, flagged: 2 });
  });
  it("still reads the full answer (a trace naming two cases)", async () => {
    const full = [[{ case_id: "c1", source: "A", target: "B", elapsed_seconds: 600, standard_deviation_distance: 108 }], []];
    vi.stubGlobal("fetch", vi.fn(async () => answer({ conformance: { family: "TEMPORAL_PROFILE_CONFORMANCE", trace_count: 2, deviation_count: 1, traces: full } })));
    expect(await checkTemporalProfile("3", [["A", "B", 60, 5]], 3)).toEqual(full);
  });
  it("refuses a compact answer naming a pair it does not list", () => {
    expect(() => expandCompactConformance([["A", "B"]], [["c1", 4, 1, 2]])).toThrow("incomplete");
    expect(expandCompactConformance([], [[], ["c2"]])).toEqual([[], []]);
  });
});

describe("the dotted chart of a large log", () => {
  const activities = [{ name: "Register", count: 1, start_count: 1, end_count: 0 }, { name: "Ship", count: 1, start_count: 0, end_count: 1 }];
  const trace = (i: number, events: number): Trace => ({
    case_id: `c${i}`,
    events: Array.from({ length: events }, (_, e) => ({ activity: e % 2, timestamp: new Date(Date.UTC(2024, 0, 1) + (i * 10 + e) * 60_000).toISOString() })),
  });
  it("draws its dots into a canvas inside the plot instead of an encoded picture", () => {
    const perCase = 10, cases = Math.ceil((DOTTED_SVG_LIMIT + 1) / perCase);
    const traces = Array.from({ length: cases }, (_, i) => trace(i, perCase));
    const data = { dataset: "x.csv", trace_count: cases, event_count: cases * perCase, activities, edges: [], variants: [], traces } as unknown as MineraExport;
    const html = renderToStaticMarkup(createElement(DottedChartView, { data }));
    expect(html).toMatch(/<foreignObject x="0" y="0" width="880" height="\d+"><canvas class="dotted-raster"><\/canvas><\/foreignObject>/);
    expect(html).not.toContain("<image");
    expect(html).not.toContain("<circle");
  });
});
