// Round LM-C357: a file of the open cases alone: nothing in it is over, and it does not say so.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { attributeBreakdownSlices } from "../src/attribute-breakdown";
import { calendarSeconds } from "../src/calendar-seconds";
import { standingSlices, standingTotal, standingWords } from "../src/case-worth";
import { CaseEndNotes } from "../src/components/OpenCasesNote";
import { markEnd, resetEndMarks, SOME_OVER, unmarkEnd } from "../src/end-marks";
import { UTC_CLOCK } from "../src/log-clock";
import { logChangeSlices } from "../src/log-changes";
import { casePeriodSlices } from "../src/log-parts";
import { caseEndingSlices } from "../src/open-cases";
import { onlyOpenCases, openListIn } from "../src/open-list";
import { logCasesSlices } from "../src/over-time";
import { wholly } from "../src/slices";
import { onlyOpen, showStillOpen } from "../src/still-open";
import { statedOpenIn } from "../src/stated-open";
import type { Trace } from "../src/types";

const DAY = 86_400_000, T0 = Date.UTC(2025, 0, 6), NAMES = ["Ordered", "Approved", "Sent", "Delivered", "Invoiced", "Paid"];
const dealer = (seed: number) => () => { seed += 0x6D2B79F5; let t = Math.imul(seed ^ seed >>> 15, seed | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
interface Order { id: string; at: number[] }
/** Six a day for a year, 4 to 60 days to each next step; nothing changes. */
const year = (seed: number, orders = 2190, slower = (_n: number) => 1): Order[] => { const next = dealer(seed); return Array.from({ length: orders }, (_, n) => { let time = 365 * next(); return { id: `o${n}`, at: NAMES.map((_, step) => step ? time += slower(n) * (1 + 14 * next() * next()) : time) }; }); };
const until = (orders: readonly Order[], day: number, keep: (order: Order) => boolean) => orders.filter((order) => order.at[0] < day && keep(order)).map(({ id, at }) => ({ id, at: at.filter((time) => time < day) }));
const openOn = (seed: number, day: number) => until(year(seed), day, ({ at }) => at[5] >= day);
const wholeUntil = (seed: number, day: number) => until(year(seed), day, () => true);
const closedIn = (seed: number, from: number, to: number) => year(seed).filter(({ at }) => at[5] >= from && at[5] < to);
const told = (orders: readonly Order[]) => { const last = orders.map(({ at }) => at.length - 1), count = NAMES.map((_, step) => orders.filter(({ at }) => at.length > step).length), ends = NAMES.map((_, step) => last.filter((own) => own === step).length);
  return onlyOpenCases(Float64Array.from(orders, ({ at }) => at[0]), Float64Array.from(orders, ({ at }) => at[at.length - 1]), last.filter((step) => 2 * ends[step] < count[step]).length); };

const stamp = (day: number) => new Date(T0 + day * DAY).toISOString();
const tracesOf = (orders: readonly Order[]): Trace[] => orders.map(({ id, at }) => ({ case_id: id, attributes: {}, events: at.map((day, activity) => ({ activity, timestamp: stamp(day), resource: null, attributes: {} })) }) as unknown as Trace);
const german = (day: number) => stamp(day).replace(/^(\d+)-(\d+)-(\d+)T(\d+):(\d+).*$/, "$3.$2.$1 $4:$5");
const fileOf = (orders: readonly Order[]) => new File([`Order;Step;Date\n${orders.flatMap(({ id, at }) => at.map((day, step) => `${id};${NAMES[step]};${german(day)}`)).join("\n")}\n`], "orders.csv");
const activitiesOf = (orders: readonly Order[]) => NAMES.map((_, step) => ({ count: orders.filter(({ at }) => at.length > step).length, end_count: orders.filter(({ at }) => at.length === step + 1).length }));
const read = (orders: readonly Order[]) => openListIn(fileOf(orders), ";", { caseColumn: "Order", activityColumn: "Step", timestampColumn: "Date" }, T0 + 400 * DAY, activitiesOf(orders));

afterEach(() => { showStillOpen(null); resetEndMarks(); });

describe("round LM-C357: a list of the open orders", () => {
  it("is told by when its cases began and were last touched", () => { for (const seed of [1, 2, 3, 4, 5]) for (const day of [200, 300]) expect(told(openOn(seed, day))).toBe(true); });
  it("is neither a log of all orders, nor of those closed, nor of a few", () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      expect(told(wholeUntil(seed, 300))).toBe(false);
      expect(told(wholeUntil(seed, 60))).toBe(false);
      for (const from of [200, 230, 255]) expect(told(closedIn(seed, from, 260))).toBe(false);
    }
    expect(told(openOn(1, 300).slice(0, 20))).toBe(false);
  });
  it("is none where all stand at a step nobody goes on from, as in a list of those closed", () => {
    const open = openOn(1, 300), first = Float64Array.from(open, ({ at }) => at[0]), last = Float64Array.from(open, ({ at }) => at[at.length - 1]);
    expect(onlyOpenCases(first, last, open.length)).toBe(true);
    expect(onlyOpenCases(first, last, 0.1 * open.length)).toBe(false);
  });
  it("is none where more and more cases come, and those of long ago were given up or done within days", () => {
    const next = dealer(3), list = Array.from({ length: 600 }, (_, n) => { const begun = 300 * Math.cbrt(next()); return { id: `g${n}`, at: NAMES.slice(0, n % 3 ? 6 : 2).map((_, step) => begun + 2 * step) }; });
    expect(told(list)).toBe(false);
  });
  it("is found in the file, with every case of it", async () => {
    const open = openOn(1, 300), found = await read(open);
    expect(found?.listed).toBe(true);
    expect([...found!.ids].sort()).toEqual(open.map(({ id }) => id).sort());
    expect(await read(wholeUntil(1, 300))).toBeNull();
  });
});

describe("round LM-C357: what is said of it", () => {
  const open = openOn(1, 300), traces = tracesOf(open), end = Math.max(...open.map(({ at }) => at[at.length - 1])), show = () => showStillOpen({ ids: open.map(({ id }) => id), until: open.map(() => null), end: T0 + end * DAY, listed: true });
  const note = () => renderToStaticMarkup(createElement(CaseEndNotes, { endings: wholly(caseEndingSlices(traces, NAMES)), timeText: () => "1 Nov 2025", onFilter: () => undefined }));
  it("all are open, and nothing is to be left out", () => {
    show();
    const endings = wholly(caseEndingSlices(traces, NAMES));
    expect(endings.stopped).toBeNull();
    expect(endings.open?.end?.ids.length).toBe(open.length);
    const ages = open.map(({ at }) => end - at[0]).sort((a, b) => a - b), middle = ages.length >> 1;
    expect(endings.open!.end!.age! / 86_400).toBeCloseTo(ages.length % 2 ? ages[middle] : (ages[middle - 1] + ages[middle]) / 2, 2);
    expect(note()).toContain("The log seems to hold only cases that are still open");
    expect(note()).toContain(`all ${open.length}`);
    expect(note()).not.toMatch(/Leave (?:them|it) out/);
  });
  it("they stand at the step each was last seen at", () => {
    show();
    const cases = wholly(logCasesSlices(traces, NAMES)), rows = wholly(standingSlices(cases.table, cases.running, cases.end, calendarSeconds, null));
    expect(standingTotal(rows).cases).toBe(open.length);
    expect(rows.find(({ activity }) => activity === "Invoiced")?.cases.length).toBe(open.filter(({ at }) => at.length === 5).length);
    expect(standingWords(rows)).toBe("are still open");
  });
  it("and those longer at a step than others needed are told, but where nobody can go on in the list", () => {
    const lying = open.map((order, index) => index % 40 || order.at.length < 2 ? order : { id: order.id, at: [order.at[0], order.at[0] + 1] }), own = tracesOf(lying);
    showStillOpen({ ids: lying.map(({ id }) => id), until: lying.map(() => null), end: T0 + end * DAY, listed: true });
    const cases = wholly(logCasesSlices(own, NAMES)), rows = wholly(standingSlices(cases.table, cases.running, T0 + end * DAY, calendarSeconds, null));
    const approved = rows.find(({ activity }) => activity === "Approved")!;
    expect(approved.long).toBeGreaterThan(0);
    expect(Math.min(...approved.since.filter((_, at) => approved.late![at]))).toBeGreaterThan(10 * 86_400);
    expect(rows.find(({ activity }) => activity === "Invoiced")?.long).toBe(0);
  });
  it("nothing is said of what changed: of older times it has the slow ones alone", () => {
    // Every third order comes from overseas and takes three times as long, so that most of the old ones do.
    const mixed = year(2, 4400, (n) => n % 3 ? 1 : 3), list = mixed.filter(({ at }) => at[0] < 300 && at[5] >= 300);
    const own = tracesOf(until(list, 300, () => true)).map((trace, index) => ({ ...trace, attributes: { Origin: Number(list[index].id.slice(1)) % 3 ? "Near" : "Overseas" } })) as Trace[];
    const changes = () => { const cases = wholly(logCasesSlices(own, NAMES)), found = wholly(logChangeSlices(own, cases, wholly(attributeBreakdownSlices(own)), UTC_CLOCK, calendarSeconds)); return [found.parts, found.steps, found.times, found.kinds].flat().length; };
    expect(changes()).toBeGreaterThan(0);
    showStillOpen({ ids: own.map(({ case_id }) => case_id), until: own.map(() => null), end: T0 + 300 * DAY, listed: true });
    expect(changes()).toBe(0);
    expect(wholly(casePeriodSlices(wholly(logCasesSlices(own, NAMES)).table, UTC_CLOCK, calendarSeconds))).toBeNull();
  });
  it("until somebody says that some are finished, which can be taken back", () => {
    show();
    markEnd(SOME_OVER);
    expect(onlyOpen()).toBe(false);
    expect(wholly(caseEndingSlices(traces, NAMES)).open?.end?.listed).toBeUndefined();
    expect(note()).toContain("Some of these cases are finished, as you said.");
    expect(note()).not.toContain("some over");
    unmarkEnd(SOME_OVER);
    expect(onlyOpen()).toBe(true);
    expect(note()).toContain("still open");
  });
  it("is read as before where it is no such list", () => {
    expect(note()).not.toContain("only cases that are still open");
    // Round LM-C368: most of its orders are over, and the others do not count in how long they take.
    expect(note()).toContain("have no end yet and do not count in how long cases take");
  });
});

describe("round LM-C357: a list of open tickets that says so", () => {
  const rows = (status: (n: number) => string) => new File([`Ticket,Step,Time,Status\n${Array.from({ length: 24 }, (_, n) => ["Created", "Assigned"].map((step, at) => `T${n},${step},2025-03-${String(1 + n).padStart(2, "0")} 1${at}:00,${status(n)}`).join("\n")).join("\n")}\n`], "tickets.csv");
  const stated = (status: (n: number) => string) => statedOpenIn(rows(status), ",", { caseColumn: "Ticket", activityColumn: "Step", timestampColumn: "Time" }, Date.UTC(2025, 2, 24, 11));
  it("needs no more than that", async () => {
    expect(await stated((n) => n % 3 ? "Open" : "In progress")).toMatchObject({ listed: true, stated: "Status" });
    expect((await stated(() => "Open"))?.ids).toHaveLength(24);
  });
  it("is none where the cases are only in being, or one of them is over", async () => {
    expect(await stated(() => "Active")).toBeNull();
    expect(await stated((n) => n ? "Open" : "Closed")).toBeNull();
  });
});
