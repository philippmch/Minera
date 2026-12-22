// Round MJ: short answers of "Check this model" and "Find batches", put back into the shapes the app reads.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expandAlignmentReferences } from "../src/alignment-references";
import { batchError, batchesOf, expandBatches, findBatches } from "../src/batches-on-demand";
import { Batches } from "../src/components/Batches";
import type { MineraExport } from "../src/types";

afterEach(() => { vi.unstubAllGlobals(); });

const data = () => ({ dataset: "x", trace_count: 3, event_count: 9, activities: [{ name: "Send" }, { name: "Check" }], edges: [], variants: [] }) as unknown as MineraExport;
const short = {
  groups: [{ activity_label: "Check", resource: "Ann", event_count: 2, batch_count: 1, batches: [{ type: "concurrent" as const, start: 100, complete: 160, events: [100, 100, 0, 4, 1, 160, 160, 1, 7, 0] }] }],
  cases: ["k4", "k7"], variant: "log" as const,
};

describe("Find batches", () => {
  it("reads the short answer as the analysis' own batches", () => {
    expect(expandBatches(short, data())).toEqual({
      variant: "log",
      groups: [{ activity: 1, activity_label: "Check", resource: "Ann", event_count: 2, batch_count: 1, batches: [{ type: "concurrent", start: 100, complete: 160, events: [
        { start: 100, complete: 100, case_id: "k4", trace_index: 4, event_index: 1 },
        { start: 160, complete: 160, case_id: "k7", trace_index: 7, event_index: 0 },
      ] }] }],
    });
  });
  it("asks for the batches of the open log and keeps them with its analysis", async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ family: "TIMING_DISCOVERY", method: "batches", source_id: "4", batch_discovery: short })));
    vi.stubGlobal("fetch", fetch);
    const shown = data();
    expect(renderToStaticMarkup(createElement(Batches, { data: shown, sourceId: "4" }))).toContain("Find batches");
    await findBatches(shown, "4");
    const [url] = fetch.mock.calls[0] as unknown as [string];
    for (const part of ["/api/discover-timing?", "family=batches", "source_id=4", "batches_only=true", "batch_time_order=true"]) expect(url).toContain(part);
    expect(batchesOf(shown)?.groups).toHaveLength(1);
    expect(batchesOf(data())).toBeUndefined();
    const html = renderToStaticMarkup(createElement(Batches, { data: shown, sourceId: "4" }));
    expect(html).toContain("1 batch of 2 events in 1 step-and-person pair");
    expect(html).not.toContain("Find batches");
  });
  it("counts only batches whose events name a person", async () => {
    const [group] = short.groups;
    const shown = async (resources: string[]) => {
      vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ batch_discovery: { ...short, groups: resources.map((resource) => ({ ...group, resource })) } }))));
      const log = data();
      await findBatches(log, "4");
      return renderToStaticMarkup(createElement(Batches, { data: log, sourceId: "4" }));
    };
    const mixed = await shown(["", "Ann"]);
    expect(mixed).toContain("1 batch of 2 events in 1 step-and-person pair");
    expect(mixed).toContain("1 more is left out");
    expect(await shown([""])).toContain("does not say who did what");
  });
  it("says in words why there are none", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "batches: event is missing resource attribute 'org:resource'" }), { status: 400 })));
    await expect(findBatches(data(), "4")).rejects.toThrow("does not say who did what");
    expect(batchError("KeyError: 'org:resource'")).toContain("does not say who did what");
    expect(batchError("KeyError: 'team'")).toBe("KeyError: 'team'");
  });
});

describe("Check this model", () => {
  it("puts the moves and steps back where the answer names them by position", () => {
    const send = { type: "synchronous", activity: 0 }, check = { type: "log", activity: 1 }, skip = { type: "model", activity: 1 };
    const answer: Record<string, unknown> = {
      fitness: 0.8, move_list: [send, check, skip], step_list: [{ activity: 0, activity_name: "Send" }, { activity: null, activity_name: "Call" }],
      variants: [{ count: 2, path: [0, 1], moves: [0, 1] }, { count: 1, path: [0], moves: [0, 2], optimal_alignments: [[0, 2], [2, 0]] }],
      unaligned_variants: [{ count: 1, path: [1, 1] }],
    };
    expandAlignmentReferences(answer);
    expect(answer).toEqual({
      fitness: 0.8,
      variants: [
        { count: 2, activities: [0, null], activity_names: ["Send", "Call"], moves: [send, check], optimal_alignments: [[send, check]] },
        { count: 1, activities: [0], activity_names: ["Send"], moves: [send, skip], optimal_alignments: [[send, skip], [skip, send]] },
      ],
      unaligned_variants: [{ count: 1, activity_names: ["Call", "Call"] }],
    });
  });
  it("leaves a full answer alone and refuses a position outside the lists", () => {
    const full = { variants: [{ moves: [{ type: "log" }] }] };
    expandAlignmentReferences(full);
    expect(full).toEqual({ variants: [{ moves: [{ type: "log" }] }] });
    expect(() => expandAlignmentReferences({ move_list: [], step_list: [], variants: [{ path: [0], moves: [] }] })).toThrow("invalid alignment");
  });
});
