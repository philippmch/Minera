// Round NN: undoing a filter, or taking it off, shows the cases of before with all that was found out about them.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { helped, useFindingHelpers } from "../src/finding-help";
import { filtersKey, forgetViews, leaveView, viewAgain } from "../src/kept-views";
import { loadedTraces, loadTraces, markLiveTraces, retainTraces, traceLoad } from "../src/mine-traces";
import { readNativeResponse, nativeResponseJson } from "../src/native-response";
import { loadModels, modelsLoad } from "../src/pending-models";
import { inSlices, sharedSlices } from "../src/slices";
import { subtotalRows } from "../src/csv-closing";
import { sheetsTableSlices } from "../src/xlsx-table";
import type { HelperThread } from "../src/table-work";
import type { MineraExport } from "../src/types";

const RUN = "0123456789abcdef", CASES = 20_000, EACH = 3;
/** The backend's answer to a mine of `count` cases, which it names `id`. */
async function answer(id: string, { count = CASES, names = ["Receive", "Check", "Ship"], pending = true, run = RUN } = {}): Promise<MineraExport> {
  const body = {
    dataset: "orders.csv", source_id: id, active_source: { source_id: id }, trace_count: count, event_count: count * EACH, activities: names.map((name) => ({ name, count, start_count: 0, end_count: 0 })), edges: [],
    variants: [{ activities: [0, 1, 2], count }], ...(pending ? { models_pending: true } : {}),
    trace_summary: { traces: "on_demand", trace_count: count, event_count: count * EACH, max_trace_length: EACH, timestamped_trace_count: count, has_timestamps: true, has_lifecycles: false, lifecycles: [], run_id: run },
  };
  const value = await readNativeResponse(new Response(JSON.stringify(body)), { path: "/api/mine" }) as MineraExport;
  markLiveTraces(value);
  return value;
}
const asked: string[] = [];
const backend = () => vi.stubGlobal("fetch", vi.fn(async (url: string) => {
  asked.push(String(url));
  const query = new URL(String(url), "http://x").searchParams, count = query.get("source_id") === "2" ? CASES / 2 : CASES;
  if (String(url).includes("mine-models")) return new Response(JSON.stringify({ source_id: query.get("source_id"), trace_count: count, event_count: count * EACH, activities: ["Receive", "Check", "Ship"].map((name) => ({ name, count, start_count: 0, end_count: 0 })) }));
  const cases = Array.from({ length: count }, (_, at) => JSON.stringify({ case_id: `O-${at}`, events: [0, 1, 2].map((activity) => [activity, `2025-03-0${activity + 1}T08:00:00Z`]) }));
  return new Response(`{"family":"ANALYSIS_TRACES","source_id":"${query.get("source_id")}","run_id":"${query.get("run_id")}","trace_count":${count},"event_count":${count * EACH},"shape":"compact","traces":[\n${cases.join(",\n")}\n]}`);
}));
const casesOf = (data: MineraExport) => loadedTraces(traceLoad(data));
const KEPT = { attributeFilters: [{ key: "channel", values: ["Web"] }] };

beforeEach(() => { retainTraces(null); forgetViews(); asked.length = 0; backend(); });
afterEach(() => { retainTraces(null); forgetViews(); useFindingHelpers(null, { cores: 1 }); vi.unstubAllGlobals(); });

/** The log opened, and one filter put on it. */
async function filtered() {
  const whole = await answer("1");
  await loadTraces(whole);
  const cases = casesOf(whole), part = await answer("2", { count: CASES / 2 });
  leaveView("log", {}, whole);
  expect(viewAgain("log", KEPT, part)).toBe(part);
  retainTraces(part);
  await loadTraces(part);
  return { whole, cases, part };
}

describe("a view shown before", () => {
  it("comes back with its cases, under the name the backend has it by now", async () => {
    const { whole, cases, part } = await filtered(), partCases = casesOf(part), summary = whole.trace_summary, found = vi.fn();
    const count = sharedSlices<number>(), work = function* () { found(); yield; return cases.length; };
    await inSlices(count(cases, [whole], work));
    delete whole.models_pending;
    leaveView("log", KEPT, part);
    const undone = await answer("3", { run: "fedcba9876543210" }), shown = viewAgain("log", {}, undone);
    retainTraces(shown);
    expect(shown).toBe(whole);
    expect(shown.source_id).toBe("3");
    expect(shown.trace_summary).toBe(summary);
    expect(shown.trace_summary!.run_id).toBe("fedcba9876543210");
    expect(nativeResponseJson(shown)).toContain('"source_id":"3"');
    // Its models are the new session's to work out.
    expect(modelsLoad(shown).status).toBe("pending");
    expect(casesOf(shown)).toBe(cases);
    await loadTraces(shown);
    expect(asked).toHaveLength(2);
    expect(await inSlices(count(casesOf(shown), [shown], work))).toBe(CASES);
    expect(found).toHaveBeenCalledTimes(1);
    await loadModels(shown);
    expect(asked.at(-1)).toContain("mine-models?source_id=3");
    expect(modelsLoad(shown).status).toBe("ready");
    // And done again.
    leaveView("log", {}, shown);
    const redone = viewAgain("log", { ...KEPT, removeActivities: [], minCases: undefined }, await answer("4", { count: CASES / 2 }));
    expect(redone).toBe(part);
    expect(casesOf(redone)).toBe(partCases);
  });

  it("is not taken for another answer, another log or cases that never came", async () => {
    const { whole } = await filtered();
    const other = await answer("3", { count: CASES - 1 });
    expect(viewAgain("log", {}, other)).toBe(other);
    leaveView("log", {}, whole);
    const renamed = await answer("3", { names: ["Receive", "Look at", "Ship"] });
    expect(viewAgain("log", {}, renamed)).toBe(renamed);
    // Only the view shown has its cases: one left before they came has none to keep.
    const early = await answer("5");
    leaveView("log", {}, early);
    const again = await answer("6");
    expect(viewAgain("log", {}, again)).toBe(again);
    const second = await filtered(), elsewhere = await answer("7");
    expect(viewAgain("another log", {}, elsewhere)).toBe(elsewhere);
    leaveView("another log", KEPT, second.part);
    expect(viewAgain("log", {}, elsewhere)).toBe(elsewhere);
  });

  it("keeps the log as opened, and of its filtered views the latest that fit", async () => {
    const { whole } = await filtered();
    const views: MineraExport[] = [];
    for (let at = 0; at < 3; at++) {
      const view = await answer("2", { count: CASES / 2 });
      await loadTraces(view);
      // As large as they say they are.
      view.event_count = 600_000;
      leaveView("log", { minCases: at }, view);
      views.push(view);
    }
    const like = async () => Object.assign(await answer("9", { count: CASES / 2 }), { event_count: 600_000 });
    expect(viewAgain("log", { minCases: 0 }, await like())).not.toBe(views[0]);
    expect(viewAgain("log", { minCases: 1 }, await like())).toBe(views[1]);
    expect(viewAgain("log", { minCases: 2 }, await like())).toBe(views[2]);
    expect(viewAgain("log", {}, await answer("10"))).toBe(whole);
  });

  it("keeps fewer of the smaller views, whose cases are objects", async () => {
    const { whole } = await filtered();
    leaveView("log", {}, whole);
    const views: MineraExport[] = [], like = async () => Object.assign(await answer("9", { count: CASES / 2 }), { event_count: 100_000 });
    for (let at = 0; at < 7; at++) {
      const view = await answer("2", { count: CASES / 2 });
      await loadTraces(view);
      view.event_count = 100_000;
      leaveView("log", { minCases: at }, view);
      views.push(view);
    }
    expect(viewAgain("log", { minCases: 0 }, await like())).not.toBe(views[0]);
    expect(viewAgain("log", { minCases: 1 }, await like())).toBe(views[1]);
  });

  it("starts helper threads again only for what they have not answered", async () => {
    const threads: { log?: { source_id: string }; jobs: string[]; over: boolean }[] = [];
    useFindingHelpers(() => {
      const own: (typeof threads)[number] = { jobs: [], over: false };
      threads.push(own);
      const thread: HelperThread = {
        onmessage: null, onerror: null, onmessageerror: null, terminate() { own.over = true; },
        postMessage(message) {
          const sent = message as { log?: { source_id: string }; ask?: number; job?: string };
          if (sent.log) own.log = sent.log;
          if (sent.ask !== undefined) { own.jobs.push(sent.job!); setTimeout(() => { if (!own.over) thread.onmessage?.({ data: { ask: sent.ask, answer: { value: sent.job } } } as MessageEvent); }); }
        },
      };
      return thread;
    }, { cores: 4, fewestEvents: CASES * EACH });
    const whole = await answer("1");
    await loadTraces(whole);
    const traces = casesOf(whole), names = whole.activities.map(({ name }) => name), wanted = { traces, activities: names }, own = function* () { yield; return "own"; };
    expect(await inSlices(helped("waits", wanted, own))).toBe("waits");
    const started = threads.length;
    leaveView("log", {}, whole);
    const part = await answer("2", { count: CASES / 2 });
    retainTraces(viewAgain("log", KEPT, part));
    expect(threads.every(({ over }) => over)).toBe(true);
    retainTraces(viewAgain("log", {}, await answer("3")));
    expect(await inSlices(helped("waits", wanted, own))).toBe("waits");
    expect(threads).toHaveLength(started);
    const { askAhead } = await import("../src/finding-help");
    expect(askAhead(wanted)).toBe(true);
    expect(await inSlices(helped("week", wanted, own))).toBe("week");
    expect(threads.length).toBeGreaterThan(started);
    expect(threads.at(-1)!.log!.source_id).toBe("3");
  });
});

describe("the same filters", () => {
  it("are the same in any order, with those that are off named or not", () => {
    expect(filtersKey({ minCases: 2, removeActivities: ["B", "A"], fromDate: undefined, keepActivities: [] })).toBe(filtersKey({ removeActivities: ["B", "A"], minCases: 2 }));
    expect(filtersKey({ removeActivities: ["A", "B"] })).not.toBe(filtersKey({ removeActivities: ["B", "A"] }));
    expect(filtersKey({ activityWithLifecycle: false })).not.toBe(filtersKey({}));
  });
});

describe("a large sheet", () => {
  const rows = [["Order", "Step", "Time", "Hours"], ...Array.from({ length: 40 }, (_, at) => [`O-${at >> 1}`, at % 2 ? "Shipped" : "Received", `2025-03-${10 + (at % 9)} 08:00:00`, "2"])];
  it("gives the page a turn between the looks at all its rows", () => {
    const work = sheetsTableSlices([{ name: "Events", hidden: false, rows: [...rows, ["Total", "", "", "80"]] }]);
    let turns = 0, step = work.next();
    for (; !step.done; step = work.next()) turns++;
    expect(turns).toBeGreaterThanOrEqual(3);
    expect(step.value).toMatchObject({ opened: ["Events"], rows: 40, closing: ["Total 80"] });
  });
  it("has the same sums between its rows, however their cells begin", () => {
    const between = (...sum: string[]) => [...rows.slice(0, 9), sum, ...rows.slice(9), ["", " ", "\u00a0", "\t"]];
    expect(subtotalRows(between("", " Subtotal O-3 ", "", "16"), 4)).toEqual([9]);
    expect(subtotalRows(between("\u00a0", "Zwischensumme", " 16 "), 4)).toEqual([9]);
    expect(subtotalRows(between("Ändern", "", "", "16"), 4)).toEqual([]);
    expect(subtotalRows(rows, 4)).toEqual([]);
  });
});
