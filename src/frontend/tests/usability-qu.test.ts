// Round QU: what the newer cases on a list share, and a later export held against the earlier one from the notice that names it.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { calendarSeconds } from "../src/calendar-seconds";
import { CarriedFiltersNotice } from "../src/components/CarriedFiltersNotice";
import { holdNewer, newerEventsAsked } from "../src/components/NewerEvents";
import { laterExport } from "../src/exports-together";
import { flatCaseSlices, forgetKeptLogs, keepWholeCases } from "../src/flat-cases";
import { UTC_CLOCK } from "../src/log-clock";
import { newerOdditySlices, type NewerCase } from "../src/newer-events";
import { newerJoinedSlices, newerKeptSlices } from "../src/newer-kept";
import { newerSharedSlices, sharedTables, shareRest, tellingColumns, withTelling, type NewerGroup } from "../src/newer-shared";
import { wholly } from "../src/slices";
import type { MineraExport, Trace } from "../src/types";

const DAY = 86_400_000, START = Date.UTC(2025, 2, 3, 8), STEPS = ["Received", "Checked", "Paid"];
const countries = ["DE", "FR", "PL", "IT"], clerks = ["Ann", "Bo", "Cy", "Di"];
const trace = (id: string, path: readonly number[], day: number, attributes: Record<string, string>, who = "Ann"): Trace => ({ case_id: id, events: path.map((activity, at) => ({ activity, timestamp: new Date(START + (day + at) * DAY).toISOString(), resource: who, attributes })) });
const kind = (at: number) => ({ country: countries[at % 4], invoice: `R${at}`, amount: String(100 + at * 7 % 900), note: at % 3 ? "" : `call ${at} back` });
const old = Array.from({ length: 200 }, (_, at) => trace(`O${at}`, [0, 1, 2], at / 4, kind(at), clerks[(at >> 2) % 4]));
const data = { activities: STEPS.map((name, at) => ({ name, start_count: at ? 0 : 200 })), edges: [{ source: 0, target: 1 }, { source: 1, target: 2 }] } as unknown as MineraExport;
const columns = withTelling(["who"], old);
const newer = (id: string, path: readonly number[], day: number, at: number, own: Record<string, string> = {}, who = clerks[(at >> 2) % 4]): NewerCase => {
  const { events } = trace(id, path, day, {}), cells: Record<string, string> = { ...kind(at), ...own };
  return { id, steps: events.map(({ activity }) => STEPS[activity]), at: events.map(({ timestamp }) => Date.parse(timestamp!)), more: events.map(() => columns.map((column) => column === "who" ? who : cells[column.slice(6)] ?? "")) };
};
const usual = Array.from({ length: 80 }, (_, at) => newer(`N${at}`, [0, 1, 2], 60 + at / 8, at));
const shared = (cases: readonly NewerCase[], groups: readonly NewerGroup[]) => wholly(newerSharedSlices(wholly(newerJoinedSlices(cases, columns, data, old, UTC_CLOCK)), groups));

describe("what newer cases share", () => {
  it("is looked for in the columns that tell cases apart, not in texts and numbers of their own", () => {
    expect(tellingColumns(old)).toEqual(["event:country", "event:amount"]);
    expect(tellingColumns([])).toEqual([]);
    // A column that changes on the way of a case tells of its steps.
    expect(tellingColumns(old.map((one) => ({ ...one, events: one.events.map((event, at) => ({ ...event, attributes: { room: `R${at}` } })) })))).toEqual([]);
  });
  it("names a value many of them have and few of the others", () => {
    const cases = [...usual, ...Array.from({ length: 12 }, (_, at) => newer(`P${at}`, [0, 1], 60, at, at < 10 ? { country: "PL" } : { country: "DE" }))];
    const [found, all, few] = shared(cases, [{ ids: cases.slice(80).map(({ id }) => id) }, { ids: usual.map(({ id }) => id) }, { ids: ["P1", "P2", "P3"] }]);
    expect(found).toEqual({ words: "country “PL”", share: 10 / 12, otherwise: 0.25, by: false });
    expect(shareRest(found!)).toBe(": 83% of these, 25% of the other newer cases");
    // What all others have is no news, and three cases are read one by one.
    expect(all).toBeNull();
    expect(few).toBeNull();
    const [sheet] = sharedTables([{ what: "Take far longer", cases: 12, shared: found! }]);
    expect([...sheet.rows as Iterable<unknown[]>]).toEqual([["Take far longer", 12, "country “PL”", 10 / 12, 0.25]]);
    expect(sharedTables([])).toEqual([]);
  });
  it("names an amount from which on they are", () => {
    const cases = [...usual, ...Array.from({ length: 14 }, (_, at) => newer(`A${at}`, [0, 1], 60, at, { amount: String(5000 + at * 100) }))];
    expect(shared(cases, [{ ids: cases.slice(80).map(({ id }) => id) }])[0]).toMatchObject({ words: expect.stringMatching(/^amount of [\d,]+ or more$/), share: 1, otherwise: 0 });
  });
  it("says who did what no case of the open log does", () => {
    const cases = [...usual, ...Array.from({ length: 20 }, (_, at) => newer(`S${at}`, [0, 2], 60, at, {}, at < 18 ? "Cy" : "Bo"))];
    const found = wholly(newerOdditySlices(cases, data, old)), [{ oddity, ids }] = found.kinds;
    expect(oddity).toEqual({ kind: "next", from: "Received", step: "Paid" });
    expect(ids).toHaveLength(20);
    const [share] = shared(cases, [{ ids, deed: oddity }]);
    expect(share).toMatchObject({ words: "Cy", share: 0.9, otherwise: 0.25, by: true });
    expect(shareRest(share!, "Paid")).toBe(" did 90% of these, and “Paid” in 25% of the other newer cases");
  });
  it("holds the cases that break a rule against those that keep it", () => {
    const cases = [...usual, ...Array.from({ length: 12 }, (_, at) => newer(`B${at}`, [0, 1, 1, 2], 60, at, { country: "IT" }))];
    const kept = wholly(newerKeptSlices(cases, columns, data, old, { rules: [{ kind: "once", a: "Checked", b: "" }], targets: [], measure: calendarSeconds, clock: UTC_CLOCK, words: String })), [{ broke, held }] = kept.each;
    expect([broke.length, held.length]).toEqual([12, 80]);
    expect(shared(cases, [{ ids: broke, beside: held }])[0]).toMatchObject({ words: "country “IT”", share: 1, otherwise: 0.25 });
  });
});

describe("a later export beside an earlier one", () => {
  beforeEach(forgetKeptLogs);
  const keep = (name: string, traces: readonly Trace[]) => keepWholeCases(`${name}\u0000${name}\u0000{}`, wholly(flatCaseSlices(traces, STEPS)), name);
  const later = Array.from({ length: 50 }, (_, at) => trace(`L${at}`, [0, 1, 2], 60 + at / 4, kind(at)));
  it("is told by when the two begin and end, whichever is open", () => {
    keep("march.csv", old); keep("april.csv", later);
    expect(laterExport("march.csv", "april.csv\u0000april.csv\u0000{}")).toBe("open");
    expect(laterExport("april.csv", "march.csv\u0000march.csv\u0000{}")).toBe("other");
    expect(laterExport("may.csv", "april.csv\u0000april.csv\u0000{}")).toBeNull();
  });
  it("is none where the two cover the same time or number their cases anew", () => {
    keep("north.csv", old); keep("south.csv", old.map((one, at) => ({ ...one, case_id: `S${at}` })));
    expect(laterExport("north.csv", "south.csv\u0000south.csv\u0000{}")).toBeNull();
    keep("april.csv", later.map((one, at) => ({ ...one, case_id: `O${at}` })));
    expect(laterExport("north.csv", "april.csv\u0000april.csv\u0000{}")).toBeNull();
  });
  it("can be held against it from the notice", () => {
    const notice = (dataset: string, onHold?: { later: string; earlier: string; go: () => void }) => renderToStaticMarkup(createElement(CarriedFiltersNotice, { carried: { from: "march.csv", filters: {}, setup: { targets: [], compare: null } }, dataset, activities: STEPS, resources: [], onHold, onApply: vi.fn(), onDismiss: vi.fn() }));
    expect(notice("april.csv", { later: "april.csv", earlier: "march.csv", go: vi.fn() })).toContain(">What is unusual in this one?<");
    expect(notice("february.csv", { later: "march.csv", earlier: "february.csv", go: vi.fn() })).toContain(">What is unusual in march.csv?<");
    expect(notice("april.csv")).not.toContain("What is unusual");
  });
  it("opens the page only on the log it is held against", () => {
    expect(newerEventsAsked("march.csv")).toBe(false);
    holdNewer(new File(["a"], "april.csv"), "march.csv");
    expect([newerEventsAsked("march.csv"), newerEventsAsked("other.csv")]).toEqual([true, false]);
  });
});
