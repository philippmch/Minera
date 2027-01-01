// Round LM-C358: two lists of the open orders, a week apart: which are closed, moved on or were not touched, and where they pile up.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { carriedOverSlices } from "../src/carried-over";
import { runningCaseSlices } from "../src/case-target";
import { caseSpanSlices } from "../src/case-groups";
import { CarriedFiltersNotice } from "../src/components/CarriedFiltersNotice";
import { CaseEndNotes } from "../src/components/OpenCasesNote";
import { ALL_OPEN, carryEndSteps, endMarksOf, markAllOpen, markEnd, resetEndMarks, setEndMarks, showEndMarksOf, shownEndMarks, SOME_OVER, unmarkEnd } from "../src/end-marks";
import { everyLogSlices } from "../src/every-beside";
import { joinLogSlices, type FlatCases } from "../src/flat-cases";
import { UTC_CLOCK } from "../src/log-clock";
import { caseEndingSlices } from "../src/open-cases";
import { goneSince, sinceExportSlices, sinceHead, sinceRows, sinceStanding, sinceTables, standingInSlices } from "../src/since-export";
import { grewMost, standingHeads } from "../src/since-standing";
import { known, wholly } from "../src/slices";
import { asItsFileSays, onlyOpen, openOfKept, showStillOpen, shownStillOpen, type StillOpen } from "../src/still-open";
import type { Trace } from "../src/types";

const DAY = 86_400_000, T0 = Date.UTC(2026, 0, 5), NAMES = ["Ordered", "Approved", "Sent", "Delivered", "Invoiced", "Paid"], SUPPLIERS = ["Siemens", "Nordlicht", "Brandt", "Weber"];
const dealer = (seed: number) => () => { seed += 0x6D2B79F5; let t = Math.imul(seed ^ seed >>> 15, seed | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
interface Order { id: string; supplier: number; at: number[] }
/** Six a day for a year; nothing of Nordlicht's is delivered between `stuck` and the end of the year. */
const year = (seed: number, stuck = Infinity): Order[] => { const next = dealer(seed); return Array.from({ length: 2190 }, (_, n) => { let time = 365 * next(); const supplier = n % 4; return { id: `o${n}`, supplier, at: NAMES.map((_, step) => { if (step) time += 1 + 14 * next() * next(); if (step === 3 && supplier === 1 && time > stuck) time += 400; return time; }) }; }); };
const until = (orders: readonly Order[], day: number, keep: (order: Order) => boolean = () => true) => orders.filter((order) => order.at[0] < day && keep(order)).map((order) => ({ ...order, at: order.at.filter((time) => time < day) }));
const openOn = (orders: readonly Order[], day: number) => until(orders, day, ({ at }) => at[5] >= day);
const tableOf = (orders: readonly Order[]): FlatCases => ({
  names: NAMES, ids: orders.map(({ id }) => id), offsets: Int32Array.from([0, ...orders.map(((sum) => ({ at }: Order) => sum += at.length)(0))]), steps: Int32Array.from(orders.flatMap(({ at }) => at.map((_, step) => step))),
  ends: Float64Array.from(orders.flatMap(({ at }) => at.map((day) => T0 + day * DAY))), starts: null,
  columns: new Map([["case:Supplier", { label: "Supplier", values: SUPPLIERS, of: Uint8Array.from(orders, ({ supplier }) => supplier), tells: true }]]),
});
const listedOf = (table: FlatCases): StillOpen => ({ ids: table.ids, until: table.ids.map(() => null), end: table.ends.reduce((most, time) => Math.max(most, time), 0), listed: true });
const since = (first: FlatCases, second: FlatCases, listed: readonly [boolean, boolean]) => {
  const log = (table: FlatCases) => ({ table, clock: UTC_CLOCK }), both = wholly(joinLogSlices(log(first), log(second))), running = new Uint8Array(both.table.ids.length);
  [first, second].forEach((table, place) => running.set(wholly(asItsFileSays(listed[place] ? listedOf(table) : null, () => runningCaseSlices(table))), place ? first.ids.length : 0));
  const found = wholly(sinceExportSlices(both, running, (from, to) => (to - from) / 1000, listed))!;
  return { found, both, of: (kind: Parameters<typeof found.cases.get>[0]) => found.cases.get(kind)?.length ?? 0, rows: sinceRows(found, NAMES, { day: "1 Jul 2026", duration: String, filtered: [false, false] }) };
};
const orders = year(1, 290), then = openOn(orders, 300), now = openOn(orders, 307), ids = new Set(now.map(({ id }) => id)), before = new Map(then.map((order) => [order.id, order]));
const truth = { closed: then.filter(({ id }) => !ids.has(id)).length, still: now.filter(({ id, at }) => before.get(id)?.at.length === at.length).length, moved: now.filter(({ id, at }) => before.has(id) && before.get(id)!.at.length < at.length).length, fresh: now.filter(({ id }) => !before.has(id)).length };

afterEach(() => { showStillOpen(null); resetEndMarks(); });

describe("round LM-C358: two lists of open orders a week apart", () => {
  it("tells the closed ones by their being gone, and the others by whether they had a step since", () => {
    expect(Math.min(...Object.values(truth))).toBeGreaterThan(10);
    for (const listed of [[true, true], [true, false], [false, true]] as const) {
      const { found, of, rows } = since(tableOf(then), tableOf(now), listed);
      expect(found.listed).toBe(true);
      expect([of("closed"), of("still"), of("moved"), of("newOpen")]).toEqual([truth.closed, truth.still, truth.moved, truth.fresh]);
      expect([of("finished"), of("newOver"), of("gone"), of("again")]).toEqual([0, 0, 0, 0]);
      expect(found.wereOpen).toBe(then.length);
      expect(sinceHead(found)).toBe(`${truth.closed} of the ${then.length} cases open then are closed now`);
      expect(rows.find(({ what }) => what === "Open then, closed since")).toMatchObject({ of: then.length, keep: null });
    }
  });
  it("says the same whichever of the two is open", () => {
    const one = since(tableOf(then), tableOf(now), [true, true]), other = since(tableOf(now), tableOf(then), [true, true]);
    expect(other.found.earlier).toBe(1);
    expect(other.rows.map(({ what, cases, more }) => [what, cases.length, more])).toEqual(one.rows.map(({ what, cases, more }) => [what, cases.length, more]));
    expect(other.found.standing).toEqual(one.found.standing);
  });
  it("does not take a later export of all orders for a list of open ones, nor an earlier one", () => {
    const all = since(tableOf(then), tableOf(until(orders, 307)), [true, false]);
    expect(all.found.listed).toBe(false);
    expect([all.of("closed"), all.of("gone")]).toEqual([0, 0]);
    expect(all.of("finished")).toBeGreaterThanOrEqual(truth.closed);
    const later = since(tableOf(until(orders, 300)), tableOf(now), [false, true]);
    expect(later.found.listed).toBe(true);
    // Those paid by then are not told as closed since.
    expect(later.of("closed")).toBeLessThanOrEqual(truth.closed);
    expect(later.found.standing.some(({ step }) => step === 5)).toBe(false);
  });
  it("counts at each step who stood there, came and went", () => {
    const { found } = since(tableOf(then), tableOf(now), [true, true]), at = (list: readonly Order[], step: number) => list.filter((order) => order.at.length === step + 1).length;
    for (const { step, then: was, now: is, came, left } of found.standing) expect([was, is, was - left + came]).toEqual([at(then, step), at(now, step), at(now, step)]);
    expect(found.standing.reduce((sum, item) => sum + item.now, 0)).toBe(now.length);
    expect(found.moves.every(({ from, to }) => from < to)).toBe(true);
    expect(found.moves.reduce((sum, { cases }) => sum + cases, 0)).toBe(truth.moved);
  });
  it("names whose orders have not moved, with those cases", () => {
    const { found, both } = since(tableOf(then), tableOf(now), [true, true]), [first, ...others] = found.behind;
    expect(others).toEqual([]);
    expect(first).toMatchObject({ step: 2, column: "Supplier", value: "Nordlicht" });
    const waiting = then.filter(({ supplier, at }) => supplier === 1 && at.length === 3);
    expect(first.cases).toBe(waiting.length);
    expect(first.still.map((place) => both.table.ids[place]).sort()).toEqual(waiting.filter(({ id }) => now.some((order) => order.id === id && order.at.length === 3)).map(({ id }) => id).sort());
    expect(sinceStanding(found, NAMES, "8 Jul 2026").lines.some(({ text }) => /cases with Supplier “Nordlicht” that stood at “Sent” ha(s|ve) gone on since; \d+% of the \d+ others there have\./.test(text))).toBe(true);
  });
  it("names nobody where nothing is wrong", () => {
    for (const seed of [2, 3, 4, 5, 6, 7, 8, 9]) { const same = year(seed), { found } = since(tableOf(openOn(same, 300)), tableOf(openOn(same, 307)), [true, true]); expect(found.behind).toEqual([]); }
  });
  it("calls a step grown only beyond what comes and goes there", () => {
    const at = (then: number, now: number, came: number, left: number) => ({ step: 0, then, now, came, left });
    expect(grewMost([at(100, 110, 60, 50)], true)).toBeNull();
    expect(grewMost([at(100, 160, 70, 10)], true)).not.toBeNull();
    expect(grewMost([at(100, 160, 70, 10)], false)).toBeNull();
  });
  it("has the steps in the workbook", () => {
    const { found, both, rows } = since(tableOf(then), tableOf(now), [true, true]), tables = sinceTables(rows, both.table, { ...sinceStanding(found, NAMES, "8 Jul 2026"), day: "1 Jul 2026" });
    expect(tables.map(({ name }) => name)).toEqual(["Since the earlier export", "Where the open cases stand", "Ages of the open cases then", "Late or old, then and now", "Cases since then"]);
    expect([...tables[1].rows]).toHaveLength(found.standing.length);
  });
  it("says in the workbook where each case stands and since when", () => {
    const { found, both, rows } = since(tableOf(then), tableOf(now), [true, true]), cases = sinceTables(rows, both.table, { ...sinceStanding(found, NAMES, "8 Jul 2026"), day: "1 Jul 2026", wall: (time) => time })[4];
    expect(cases.columns.map(({ header }) => header)).toEqual(["Case", "Since the earlier export", "Last step", "On"]);
    const all = [...cases.rows], latest = new Map([...then, ...now].map(({ id, at }) => [id, at]));
    expect(all.length).toBeGreaterThan(now.length);
    for (const [id, , step, on] of all) { const at = latest.get(id as string)!; expect([step, on]).toEqual([NAMES[at.length - 1], T0 + at[at.length - 1] * DAY]); }
  });
  it("has a column for each earlier list", () => {
    const earlier = tableOf(openOn(orders, 293)), counts = wholly(standingInSlices(earlier, new Uint8Array(earlier.ids.length).fill(1)));
    expect([...counts.values()].reduce((sum, one) => sum + one, 0)).toBe(earlier.ids.length);
    const { found, both, rows } = since(tableOf(then), tableOf(now), [true, true]), standing = sinceStanding(found, NAMES, "8 Jul 2026"), at = found.standing.map(({ step }) => counts.get(NAMES[step]) ?? 0);
    const sheet = sinceTables(rows, both.table, { ...standing, day: "1 Jul 2026", older: [{ day: "24 Jun 2026", at }] })[1];
    expect(sheet.columns.map(({ header }) => header).slice(0, 4)).toEqual(["Step", "24 Jun 2026", "1 Jul 2026", "8 Jul 2026"]);
    expect([...sheet.rows].map((row) => row[1])).toEqual(at);
    expect(standingHeads(["24 Jun 2026", "1 Jul 2026", "8 Jul 2026"]).slice(0, 4)).toEqual(["Step", "24 Jun 2026", "1 Jul 2026", "8 Jul 2026"]);
  });
  it("sets several lists side by side as they are, none of their cases left out", () => {
    const days = [293, 300, 307], logs = (listed: boolean) => days.map((day, place) => { const table = tableOf(openOn(orders, day)), name = `${place}.csv`; return { group: { id: `log${place}`, name: { short: name, words: name }, holds: () => true }, log: { table, clock: UTC_CLOCK, stillOpen: listed ? listedOf(table) : null }, span: null }; });
    const value = wholly(everyLogSlices(logs(true), [], { targets: [], rules: [], measure: (from, to) => (to - from) / 1000, duration: String, amountPicks: [] })).value!;
    expect(value.beside).toBeFalsy();
    expect(value.rows.map(({ cases }) => cases)).toEqual(days.map((day) => openOn(orders, day).length));
  });
  it("says on opening the later one how many are gone", () => {
    const own = tableOf(now), earlier = { id: "a", name: "a.csv", table: tableOf(then), clock: UTC_CLOCK, filtered: false, stillOpen: listedOf(tableOf(then)) };
    expect(goneSince(earlier, own.ids)).toBeNull();
    showStillOpen(listedOf(own));
    const gone = goneSince(earlier, own.ids)!;
    expect(gone).toEqual({ gone: truth.closed, cases: then.length });
    expect(goneSince({ ...earlier, stillOpen: null }, own.ids)).toBeNull();
    expect(goneSince(earlier, ["x1", "x2"])).toBeNull();
    const notice = renderToStaticMarkup(createElement(CarriedFiltersNotice, { carried: { from: "a.csv", filters: {}, setup: { targets: [], compare: null } }, dataset: "b.csv", activities: NAMES, resources: [], onApply: () => undefined, onCompare: () => undefined, onTogether: () => undefined, onDismiss: () => undefined, gone } as never));
    expect(notice).toContain("This is a later list of open cases than <strong>a.csv</strong>.");
    expect(notice).toContain(`<strong>${truth.closed}</strong> of the ${then.length} cases open then are no longer in it.`);
    expect(notice).toContain("What happened since?");
    expect(notice).not.toContain("Open both as one log");
  });
  it("does not offer to leave out the oldest of a list", () => {
    // A quarter's events: those begun before it are in it with what was left of them.
    const cut = tableOf(until(orders, 200, ({ at }) => at[5] >= 100)), over = () => wholly(carriedOverSlices(wholly(caseSpanSlices(cut, (from, to) => (to - from) / 1000))));
    expect(over()).not.toBeNull();
    showStillOpen(listedOf(cut));
    expect(over()).toBeNull();
  });
});

describe("round LM-C358: what a file says of its cases", () => {
  it("is heeded for the log it is of, and the one on the screen keeps its own", () => {
    const first = tableOf(then), own = listedOf(tableOf(now));
    showStillOpen(own);
    const work = asItsFileSays(null, function* () { const was = onlyOpen(); yield; return [was, onlyOpen()]; });
    expect(work.next().done).toBe(false);
    expect(shownStillOpen()).toBe(own);
    expect(work.next()).toEqual({ done: true, value: [false, false] });
    expect(onlyOpen()).toBe(true);
    expect(wholly(asItsFileSays(listedOf(first), () => runningCaseSlices(first))).every((state) => state === 1)).toBe(true);
    expect(() => wholly(asItsFileSays(null, () => { throw new Error("no"); }))).toThrow("no");
    expect(shownStillOpen()).toBe(own);
  });
  it("is taken back for a log of which somebody said that some are over, and given where they said that all are open", () => {
    const own = listedOf(tableOf(then));
    setEndMarks("a.csv", [SOME_OVER]); setEndMarks("b.csv", [ALL_OPEN]);
    expect(openOfKept({ name: "a.csv", stillOpen: own })).toBeNull();
    expect(openOfKept({ name: "c.csv", stillOpen: own })).toBe(own);
    expect(openOfKept({ name: "b.csv", stillOpen: null })?.listed).toBe(true);
    expect(wholly(asItsFileSays(openOfKept({ name: "b.csv", stillOpen: null }), () => known(onlyOpen())))).toBe(true);
  });
});

describe("round LM-C358: all cases are open, as somebody says", () => {
  const traces = then.map(({ id, at }) => ({ case_id: id, attributes: {}, events: at.map((day, activity) => ({ activity, timestamp: new Date(T0 + day * DAY).toISOString(), resource: null, attributes: {} })) }) as unknown as Trace);
  const note = () => renderToStaticMarkup(createElement(CaseEndNotes, { endings: wholly(caseEndingSlices(traces, NAMES)), timeText: () => "1 Nov 2026", onFilter: () => undefined }));
  it("is offered where the page tells finished cases, and can be taken back", () => {
    showEndMarksOf("open.csv");
    expect(note()).toContain("All of these cases are still open");
    markAllOpen();
    const endings = wholly(caseEndingSlices(traces, NAMES));
    expect(endings.stopped).toBeNull();
    expect(endings.open?.end?.ids).toHaveLength(traces.length);
    expect(note()).toContain("The log holds only cases that are still open</strong>, as you said.");
    expect(note()).toContain("All of these cases count as still open, as you said.");
    expect(note()).not.toContain("All of these cases are still open</button>");
    unmarkEnd(ALL_OPEN);
    expect(onlyOpen()).toBe(false);
  });
  it("outdoes that some are over, and keeps the steps marked as ends", () => {
    showEndMarksOf("open.csv");
    markEnd("Invoiced"); markEnd(SOME_OVER); markAllOpen();
    expect(shownEndMarks()).toEqual(["Invoiced", ALL_OPEN]);
    expect(onlyOpen()).toBe(true);
  });
  it("is not said of another log set beside it", () => {
    setEndMarks("a.csv", [ALL_OPEN, "Invoiced"]); carryEndSteps("a.csv", "b.csv");
    expect(endMarksOf("b.csv")).toEqual(["Invoiced"]);
  });
});
