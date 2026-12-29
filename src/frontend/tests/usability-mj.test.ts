// Round MJ: short answers of "Check this model" and "Find batches", put back into the shapes the app reads.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expandAlignmentReferences } from "../src/alignment-references";
import { batchError, findBatches, foundBatchesOf } from "../src/batches-on-demand";
import { Batches } from "../src/components/Batches";
import type { MineraExport } from "../src/types";

afterEach(() => { vi.unstubAllGlobals(); });

const data = () => ({ dataset: "x", trace_count: 3, event_count: 9, activities: [{ name: "Send" }, { name: "Check" }], edges: [], variants: [] }) as unknown as MineraExport;
// Round PQ: the backend's answer names the batches of each pair of a step and a person, the first ones with it.
const batch = { start: 100, complete: 160, event_count: 2, case_count: 2, events: ["k4", 100, "k7", 160] };
const short = { family: "BATCH_OUTLINE", source_id: "4", batch_count: 1, event_count: 2, nobodys: 0, untimed: 0, outside: 0, first: 100, last: 160, names: ["Check", "Ann"], pairs: [0, 1, 1, 2], batches: [[batch]] };

describe("Find batches", () => {
  it("asks for the batches of the open log and keeps them with its analysis", async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify(short)));
    vi.stubGlobal("fetch", fetch);
    const shown = data();
    expect(renderToStaticMarkup(createElement(Batches, { data: shown, sourceId: "4" }))).toContain("Find batches");
    await findBatches(shown, "4");
    const [url] = fetch.mock.calls[0] as unknown as [string];
    expect(url).toContain("/api/batch-outline?source_id=4");
    expect(foundBatchesOf(shown)?.pairs).toEqual([{ activity: "Check", resource: "Ann", batches: 1, events: 2 }]);
    expect(foundBatchesOf(data())).toBeUndefined();
    const html = renderToStaticMarkup(createElement(Batches, { data: shown, sourceId: "4" }));
    expect(html).toContain("1 batch of 2 events in 1 step-and-person pair");
    expect(html).not.toContain("Find batches");
  });
  it("counts only batches whose events name a person", async () => {
    const shown = async (more: Record<string, unknown>) => {
      vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ...short, ...more }))));
      const log = data();
      await findBatches(log, "4");
      return renderToStaticMarkup(createElement(Batches, { data: log, sourceId: "4" }));
    };
    const mixed = await shown({ nobodys: 1 });
    expect(mixed).toContain("1 batch of 2 events in 1 step-and-person pair");
    expect(mixed).toContain("1 more is left out");
    expect(await shown({ nobodys: 3, batch_count: 0, event_count: 0, names: [], pairs: [], batches: [] })).toContain("does not say who did what");
  });
  it("says in words why there are none", () => {
    expect(batchError("batches: event is missing resource attribute 'org:resource'")).toContain("does not say who did what");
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
