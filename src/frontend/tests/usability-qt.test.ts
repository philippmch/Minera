// Round QT: which newer cases take far longer than the open log's and why, and the second reason of a slow case beside the first.
import { describe, expect, it } from "vitest";
import { calendarSeconds } from "../src/calendar-seconds";
import { caseSpanSlices } from "../src/case-groups";
import { clearlyAbove } from "../src/far-longer";
import { UTC_CLOCK } from "../src/log-clock";
import { newerCaseSlices } from "../src/newer-case";
import type { NewerCase } from "../src/newer-events";
import { columnsToKeep } from "../src/newer-kept";
import { newerReasonWords, newerSlowSlices, oftenerFar, slowCaseWords, slowNowTables, type NewerSlow } from "../src/newer-slow";
import { logCasesSlices } from "../src/over-time";
import { wholly } from "../src/slices";
import { inAll, slowCaseSlices, slowCaseTable } from "../src/slow-where";
import type { MineraExport, Trace } from "../src/types";

const DAY = 86_400_000, START = Date.UTC(2025, 2, 3, 8), STEPS = ["Received", "Checked", "Offer sent", "Papers asked for", "Signed"];
type Path = readonly (readonly [step: number, days: number, who?: string])[];
const trace = (id: string, path: Path, day: number): Trace => { let at = START + day * DAY; return { case_id: id, events: path.map(([activity, days, who = "Ann"]) => ({ activity, timestamp: new Date(at += days * DAY).toISOString(), resource: who, attributes: {} })) }; };
const words = (seconds: number) => `${Math.round(seconds / 8640) / 10} days`;
const data = { activities: STEPS.map((name) => ({ name })) } as unknown as MineraExport;
/** Cases of 8 to 11 days: checked after a day, an offer the day after, signed within a week or so. */
const usual = (at: number): Path => [[0, 0], [1, 1], [2, 1 + at % 4 / 4], [4, 6 + at % 7 / 3]];
const old = [...Array.from({ length: 200 }, (_, at) => trace(`O${at}`, usual(at), at / 4)), trace("BEGUN", [[0, 0], [1, 1], [2, 1]], 55), trace("LONG", [[0, 0], [1, 1], [2, 1]], 10)];
const newer = (id: string, path: Path, day: number): NewerCase => { const { events } = trace(id, path, day); return { id, steps: events.map(({ activity }) => STEPS[activity]), at: events.map(({ timestamp }) => Date.parse(timestamp!)), more: events.map(({ resource }) => [resource!]) }; };
const columns = columnsToKeep([], [], old), held = (cases: readonly NewerCase[]) => wholly(newerSlowSlices(cases, columns, data, old, calendarSeconds, UTC_CLOCK));
const said = (found: NewerSlow) => found.reasons.map((reason) => `${reason.cases.length} ${newerReasonWords(reason, found.names, "old.csv", words)}`);

describe("newer cases that take far longer", () => {
  it("are found by the open log's times, over or not, with what made them slow", () => {
    const found = held([...Array.from({ length: 60 }, (_, at) => newer(`N${at}`, usual(at), 60 + at / 4)),
      ...Array.from({ length: 5 }, (_, at) => newer(`WAITS${at}`, [[0, 0], [1, 1], [2, 1], [4, 25 + at, "Zoe"]], 61)),
      ...Array.from({ length: 3 }, (_, at) => newer(`STILL${at}`, [[0, 0], [1, 1], [2, 1]], 60 + at))])!;
    expect(found.median).toBeGreaterThan(8 * 86_400);
    expect(found.cases.map(({ id }) => id).sort()).toEqual(["STILL0", "STILL1", "STILL2", "WAITS0", "WAITS1", "WAITS2", "WAITS3", "WAITS4"]);
    expect(found).toMatchObject({ open: 3, already: 0, now: { far: 5, over: 65 }, before: { far: 1, over: 201 } });
    expect(said(found)).toEqual([expect.stringMatching(/^5 waited for “Signed” after “Offer sent”: typically 27 days, in old\.csv [67](\.\d)? days\. 100% of them waited for Zoe, in old\.csv none$/), expect.stringMatching(/^3 have been at “Offer sent” for typically 2\d(\.\d)? days by now; the cases of old\.csv usually go on after [67](\.\d)? days$/)]);
    const first = found.cases.find(({ id }) => id === "WAITS4")!;
    expect(first).toMatchObject({ known: false, open: false });
    expect(slowCaseWords(first, found, words)).toMatch(/^“Signed” by Zoe came 29 days after “Offer sent”, usually [67](\.\d)? days$/);
    const [sheet] = slowNowTables(found, "old.csv", words, false), rows = [...sheet.rows as Iterable<unknown[]>];
    expect(rows).toHaveLength(8);
    expect(rows.find(([id]) => id === "STILL0")).toMatchObject({ 2: "no", 4: "Offer sent", 5: "no" });
  });
  it("go on where the open log left them, and those that were that slow there already are counted apart", () => {
    // LONG had its offer for five weeks when the open log ended; BEGUN is signed 40 days after it began.
    const found = held([newer("BEGUN", [[4, 0]], 95), newer("LONG", [[4, 0]], 86), newer("O1", usual(1), 1 / 4)])!;
    expect(found.cases).toMatchObject([{ id: "BEGUN", known: true, open: false, seconds: 40 * 86_400 }]);
    expect(found.already).toBe(1);
    // O1 was over there and has nothing new.
    expect(found.now.over).toBe(1);
  });
  it("are none that wait as many of the open log's did when it ended", () => {
    // One in ten offers is never answered.
    const unanswered = [...old, ...Array.from({ length: 22 }, (_, at) => trace(`U${at}`, [[0, 0], [1, 1], [2, 1]], at / 4))];
    const found = wholly(newerSlowSlices(Array.from({ length: 5 }, (_, at) => newer(`STILL${at}`, [[0, 0], [1, 1], [2, 1]], 60 + at)).concat(newer("N", usual(1), 90)), columns, data, unanswered, calendarSeconds, UTC_CLOCK))!;
    expect(found.limit).toBeGreaterThan(50 * 86_400);
    expect(found.cases).toEqual([]);
  });
  it("names a step hardly any case of the open log takes, and how much more often cases are that slow", () => {
    const found = held([...Array.from({ length: 30 }, (_, at) => newer(`N${at}`, usual(at), 60 + at / 4)), ...Array.from({ length: 12 }, (_, at) => newer(`P${at}`, [[0, 0], [1, 1], [3, 1], [2, 20 + at], [4, 6]], 61))])!;
    expect(said(found)).toEqual(["12 went through “Papers asked for”, as none of the cases of old.csv do"]);
    expect(slowCaseWords(found.cases[0], found, words)).toBe("went through “Papers asked for”; “Offer sent” by Ann came 31 days after “Papers asked for”");
    expect(oftenerFar(found)).toBe(true);
  });
  it("are none where all take as long as before, and nothing is said beside a log of few cases", () => {
    expect(held(Array.from({ length: 30 }, (_, at) => newer(`N${at}`, usual(at), 60 + at / 4)))).toMatchObject({ cases: [], reasons: [], already: 0 });
    expect(wholly(newerSlowSlices([newer("N", usual(1), 60)], columns, data, old.slice(0, 20), calendarSeconds, UTC_CLOCK))).toBeNull();
    expect(clearlyAbove([0, 0, 0, 5])).toBeNull();
  });
});

describe("a newer case step by step", () => {
  const until = START + 100 * DAY, read = (one: NewerCase) => wholly(newerCaseSlices(one, columns, data, old, calendarSeconds, until));
  it("goes on from what the open log has of it, with how long each step usually takes there", () => {
    const found = read(newer("BEGUN", [[4, 0, "Zoe"]], 95));
    expect(found).toMatchObject({ before: 3, longest: 3, stays: null });
    expect(found.steps.map(({ step, who }) => `${step} ${who}`)).toEqual(["Received Ann", "Checked Ann", "Offer sent Ann", "Signed Zoe"]);
    expect(found.steps[3].after).toBe(38 * 86_400);
    expect(found.steps[3].usual / 86_400).toBeCloseTo(7, 0);
    expect(found.steps[0].after).toBeNaN();
  });
  it("tells how long it has been where it is, unless cases stay there for good", () => {
    const waiting = read(newer("NEW", [[0, 0], [3, 1], [2, 1]], 60));
    expect(waiting).toMatchObject({ before: 0, longest: 1, stays: { seconds: 38 * 86_400 } });
    // Papers are asked for in no case of the open log.
    expect(waiting.steps.map(({ usual }) => Number.isNaN(usual))).toEqual([true, true, true]);
    expect(read(newer("DONE", usual(1), 60)).stays).toBeNull();
    expect(read(newer("ODD", [[3, 0]], 60))).toMatchObject({ longest: -1, stays: null });
  });
});

describe("the second reason of a slow case", () => {
  it("is told beside the first, in the table and for each case", () => {
    // Slow cases are asked for papers; in half of them the signature takes long as well.
    const log = Array.from({ length: 1000 }, (_, at) => trace(`C${at}`, at % 10 ? usual(at) : at % 20 ? [[0, 0], [1, 1], [3, 1], [2, 14], [4, 7]] : [[0, 0], [1, 1], [3, 1], [2, 2], [4, 40]], at / 10));
    const cases = wholly(logCasesSlices(log, STEPS)), { seconds } = wholly(caseSpanSlices(cases.table, calendarSeconds)), found = wholly(slowCaseSlices(cases, seconds, calendarSeconds))!;
    const wait = found.reasons.find(({ kind }) => kind === "wait")!, through = found.reasons.find(({ kind }) => kind === "through")!;
    expect([wait.cases.length, inAll(wait)]).toEqual([50, null]);
    expect([through.cases.length, inAll(through)]).toEqual([50, 100]);
    const sheet = slowCaseTable(found, cases.table, seconds, false), rows = [...sheet.rows as Iterable<unknown[]>], [, , , why, also] = sheet.columns;
    expect([why.header, also.header]).toEqual(["What made it slow", "Also"]);
    expect(rows.filter((row) => row[3] === "The wait for “Signed”" && row[4] === "Going through “Papers asked for”")).toHaveLength(50);
    expect(rows.every((row) => row.length === sheet.columns.length)).toBe(true);
  });
});
