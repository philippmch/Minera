// Round LM-C257: a map opens on the steps nearly all cases go through; the title of a log dropped
// on the page has no ring; a stage is not what became of a ticket; and a limit few cases pass is told where it lies.
import { describe, expect, it, vi } from "vitest";
import { closingStep } from "../src/closing-step";
import { plainText } from "../src/log-parts";
import { focusOn } from "../src/page-focus";
import { activitiesAtDetail, defaultActivityDetail, defaultPathDetail, pathsAtDetail, rareStepsNote } from "../src/process-map-detail";
import { reportSections } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import { END, type MineraExport, type Trace } from "../src/types";

vi.stubGlobal("document", { createElement: () => ({ getContext: () => ({ font: "", measureText: (text: string) => ({ width: text.length * 6.2 }) }) }) });

/** The same numbers on every run. */
function drawn(seed: number): () => number {
  return () => { seed = (Math.imul(seed, 1_103_515_245) + 12_345) & 0x7fffffff; return seed / 0x80000000; };
}
/** What the server says of a log whose cases go these ways, so many of them each. */
function mined(names: readonly string[], ways: readonly (readonly [number, readonly number[]])[]): MineraExport {
  const activities = names.map((name) => ({ name, count: 0, start_count: 0, end_count: 0 })), edges = new Map<string, { source: number; target: number; count: number }>();
  let cases = 0, events = 0;
  for (const [count, steps] of ways) {
    cases += count; events += count * steps.length; activities[steps[0]].start_count += count; activities[steps.at(-1)!].end_count += count;
    steps.forEach((step, at) => { activities[step].count += count; if (at) { const key = `${steps[at - 1]}>${step}`, edge = edges.get(key) ?? { source: steps[at - 1], target: step, count: 0 }; edge.count += count; edges.set(key, edge); } });
  }
  return { dataset: "log", activities, edges: [...edges.values()], trace_count: cases, event_count: events, variants: ways.map(([count, steps]) => ({ count, activities: [...steps] })), resources: { resources: [] } } as unknown as MineraExport;
}

describe("round LM-C257: the steps a map opens with", () => {
  const names = (count: number) => Array.from({ length: count }, (_, at) => `Step ${at}`), MAIN = [0, 1, 2, 3, 4, 5];
  /** A town's permits: six steps every case goes through, and `rare` others that `cases` of a thousand go through each. */
  const permits = (rare: number, cases: number) => mined(names(6 + rare), [[1000 - rare * cases, MAIN], ...Array.from({ length: rare }, (_, at) => [cases, [0, 1, 6 + at, 2, 3, 4, 5]] as const)]);
  const opened = (data: MineraExport) => activitiesAtDetail(data, defaultActivityDetail(data));
  it("are those nearly all cases go through where many are rare, and what is left off is said", () => {
    const data = permits(21, 30), map = opened(data);
    expect([map.shown, map.total]).toEqual([6, 27]); expect([...map.hidden].every((id) => id > 5)).toBe(true);
    expect(rareStepsNote(data, map)).toEqual({ text: "21 rare steps are left off, each in under 5% of the cases.", all: true });
  });
  it("are all of them in a map of few steps, where few are rare, and where many cases go through one or another", () => {
    for (const data of [permits(8, 30), permits(3, 30), permits(12, 60)]) { expect(opened(data).hidden.size).toBe(0); expect(rareStepsNote(data, opened(data))).toBeNull(); }
    // Ten common steps and three rare ones, and thirty that together are most of the work.
    const few = mined(names(16), [[985, Array.from({ length: 13 }, (_, at) => at)], [5, [0, 13]], [5, [0, 14]], [5, [0, 15]]]), often = mined(names(36), [[100, MAIN], ...Array.from({ length: 30 }, (_, at) => [30, [0, 1, 6 + at, 6 + at, 5]] as const)]);
    expect(opened(few).hidden.size).toBe(0); expect(opened(often).hidden.size).toBe(0);
  });
  it("says of a log with hundreds of steps that the slider has the others", () => {
    const data = mined(names(400), [[1000, names(400).map((_, at) => at)]]);
    expect(rareStepsNote(data, opened(data))).toEqual({ text: "350 steps done less often are left off.", all: false });
  });
});

describe("round LM-C257: the paths a map opens with", () => {
  /** 2,000 invoices; `few` stop at each step on the way. */
  const invoices = (few: number) => mined(["Received", "Registered", "Approved", "Paid"], [[2000 - 3 * few, [0, 1, 2, 3]], ...[1, 2, 3].map((steps) => [few, [0, 1, 2, 3].slice(0, steps)] as const)]);
  const drawnTo = (data: MineraExport) => [0, 1, 2, 3].filter((step) => pathsAtDetail(data, defaultPathDetail(data)).shown.has(`${step}>${END}`));
  it("are without the lines to the end of the few cases still at each step", () => { expect(drawnTo(invoices(8))).toEqual([3]); });
  it("are with them where more cases end there, and in a small log", () => {
    expect(drawnTo(invoices(40))).toEqual([0, 1, 2, 3]);
    expect(defaultPathDetail(mined(["Asked", "Answered"], [[9, [0, 1]], [1, [0]]]))).toBe(100);
  });
});

describe("round LM-C257: the focus after a file is dropped", () => {
  it("is on the title without the ring", () => {
    const attrs = new Map<string, string>(), title = { tagName: "H1", hasAttribute: (name: string) => attrs.has(name), setAttribute: (name: string, value: string) => { attrs.set(name, value); }, focus: () => {}, matches: () => true };
    focusOn([".title"], { querySelector: () => title } as unknown as Document);
    expect([...attrs.keys()]).toEqual(["tabindex", "data-quiet-focus"]);
  });
});

describe("round LM-C257: what a ticket was when it was closed", () => {
  /** 400 tickets that are at one of two steps before they are closed, 340 of them at the first. */
  const closing = (first: string, second: string) => {
    const names = ["Opened", first, second, "Closed"], steps: number[] = [], offsets = [0], ids: string[] = [];
    for (let at = 0; at < 400; at++) { steps.push(0, at < 340 ? 1 : 2, 3); offsets.push(steps.length); ids.push(String(at)); }
    return closingStep({ names, ids, steps: Int32Array.from(steps), offsets: Int32Array.from(offsets) } as never, () => true);
  };
  it.each([["Waiting for customer", "Resolved"], ["In Progress", "Resolved"], ["Wartet auf Kunde", "Gelöst"], ["En attente", "Résolu"], ["Pending", "Solved"]])("is a stage and no outcome: %s", (first, second) => { expect(closing(first, second)).toBeNull(); });
  it.each([["Refunded", "Refused"], ["Resolved", "Waiting for customer"], ["Rolled back", "Implemented"]])("is an outcome: %s", (first, second) => { expect(closing(first, second)).toBe(3); });
});

describe("round LM-C257: a limit few cases pass", () => {
  it("is told where it lies", () => {
    const HOUR = 3_600_000, DAY = 24 * HOUR, draw = drawn(257), names = ["Arrived", "Discharged", "Cleared", "Demurrage charged", "Gate out"];
    // 4,000 containers, cleared within five days but for one in twenty; 70% of those pay.
    const traces = Array.from({ length: 4000 }, (_, index) => {
      let at = Date.UTC(2025, 0, 6) + Math.floor(draw() * 330 * DAY); const events: unknown[] = [], add = (activity: number) => events.push({ activity, timestamp: new Date(at).toISOString(), attributes: {} }), late = draw() < 0.05;
      add(0); at += (6 + 66 * draw()) * HOUR; add(1); at += (late ? 5.05 + 4 * draw() : 0.3 + 4.6 * draw()) * DAY; add(2);
      if (draw() < (late ? 0.7 : 0.01)) { at += 6 * HOUR * draw(); add(3); }
      at += (0.5 + draw()) * DAY; add(4);
      return { case_id: `C${index}`, attributes: {}, events } as unknown as Trace;
    });
    const data = mined(names, [...new Map(traces.map(({ events }) => [events.map(({ activity }) => activity).join(), events.map(({ activity }) => activity)])).values()].map((steps) => [1, steps] as const));
    const found = wholly(reportFindingSlices({ data: { ...data, trace_count: traces.length }, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never));
    const lines = reportSections(found).flatMap(({ blocks }) => blocks.flatMap((block) => block.kind === "text" ? [block.text] : block.kind === "list" ? block.items : [])).map((text) => typeof text === "string" ? text : plainText(text as never));
    expect(lines).toContainEqual(expect.stringMatching(/^When “Cleared” comes more than 5 days after “Discharged”, (?:6|7)\d% of the cases go on to “Demurrage charged”, otherwise (?:under )?[12]%\.$/));
  });
});
