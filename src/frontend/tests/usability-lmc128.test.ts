import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { workingSeconds, parseBusinessHours, type WeeklySlots } from "../src/business-hours";
import { classifyMiningJson } from "../src/active-mining-source";
import { limitMoves, logChangeSlices, shareChanges } from "../src/log-changes";
import { plainText } from "../src/log-parts";
import { shareChangeSentence } from "../src/share-changes";
import { calendarSeconds, workingBuckets } from "../src/timing-overview";
import { combinedLogFile, combinedLogOf, combinedNotice } from "../src/combined-log";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { movedLimit, outcomeStandOutSlices } from "../src/outcomes";
import { logCasesSlices } from "../src/over-time";
import type { FlatCases } from "../src/flat-cases";
import { UTC_CLOCK } from "../src/log-clock";
import { openableLogFile } from "../src/opened-log-file";
import { wholly } from "../src/slices";
import { movedWords, stepLimitSlices } from "../src/step-limits";
import type { Trace } from "../src/types";
import { daysOffWords, workCalendarSlices } from "../src/work-calendar";
import { keepWorkCalendar, resetWorkingHours, setWorkingHours, showWorkCalendar, workingFilterSchedule, workingHours, workingSchedule } from "../src/working-hours";

const DAY = 86_400_000, HOUR = 3_600_000;
const slotsOf = (text: string) => (parseBusinessHours(text) as { slots: WeeklySlots }).slots;
/** The same numbers every time. */
const random = (seed: number) => () => { seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648; return seed / 2_147_483_648; };

/** An office's cases, a step a working day each; `off` are days nobody works, `online` steps come in on every day. */
function office({ from = "2024-01-01", days = 730, perDay = 12, off = [] as string[], online = false, open = (day: number) => day < 5 ? [8, 16] : null as readonly number[] | null } = {}): FlatCases {
  const next = random(128), first = Date.parse(from), closed = new Set(off.map((day) => Date.parse(day))), hours = (day: number) => closed.has(day) ? null : open((Math.floor(day / DAY) + 3) % 7);
  const later = (time: number) => { let day = Math.floor(time / DAY) * DAY + DAY; while (!hours(day)) day += DAY; const [a, b] = hours(day)!; return day + (a + next() * (b - a)) * HOUR; };
  const steps: number[] = [], ends: number[] = [], offsets = [0];
  for (let index = 0; index < days * perDay / 3; index++) {
    let time = first + next() * days * DAY;
    if (online) { steps.push(0); ends.push(time); }
    for (let step = 1; step < 4; step++) { time = later(time); steps.push(step); ends.push(time); }
    offsets.push(steps.length);
  }
  return { names: ["Received", "Checked", "Reviewed", "Sent"], ids: offsets.slice(1).map(String), offsets: Int32Array.from(offsets), steps: Int32Array.from(steps), ends: Float64Array.from(ends), starts: null } as unknown as FlatCases;
}
const calendar = (table: FlatCases) => wholly(workCalendarSlices(table, UTC_CLOCK));

describe("the hours a log is worked in and its days off (round LM-C128)", () => {
  const HOLIDAYS = ["2024-03-29", "2024-04-01", "2024-05-01", "2024-12-25", "2024-12-26", "2025-01-01", "2025-04-18", "2025-04-21", "2025-05-01", "2025-12-25", "2025-12-26"];

  it("finds the holidays, also where an online portal takes applications on them", () => {
    expect(calendar(office({ off: HOLIDAYS }))).toEqual({ hours: "Mon-Fri 08:00-16:00", always: false, daysOff: HOLIDAYS.slice(0, 9).concat(HOLIDAYS.slice(9)) });
    expect(calendar(office({ off: HOLIDAYS, online: true })).daysOff).toEqual(HOLIDAYS);
  });

  it("finds none where there are none, or where too little is done to tell", () => {
    expect(calendar(office()).daysOff).toEqual([]);
    expect(calendar(office({ perDay: 1.5, days: 365 })).daysOff).toEqual([]);
    expect(calendar(office({ days: 20 }))).toMatchObject({ hours: null, daysOff: [] });
  });

  it("reads a shorter Saturday, and a place that never closes", () => {
    expect(calendar(office({ open: (day) => day < 5 ? [8, 18] : day === 5 ? [9, 13] : null })).hours).toBe("Mon-Fri 08:00-18:00, Sat 09:00-13:00");
    expect(calendar(office({ open: () => [0, 24] }))).toEqual({ hours: null, always: true, daysOff: [] });
  });

  it("names days off as stretches", () => {
    expect(daysOffWords(["2024-12-24", "2024-12-25", "2024-12-26", "2024-12-27", "2024-12-30", "2025-01-01", "2025-04-18", "2025-04-21", "2025-05-01"])).toBe("24–30 Dec 2024, 1 Jan, 18–21 Apr, 1 May 2025");
    expect(daysOffWords(["2024-12-31", "2025-01-01"])).toBe("31 Dec 2024 – 1 Jan 2025");
    expect(daysOffWords([])).toBe("");
  });

  it("does not count them as working time", () => {
    const slots = slotsOf("Mon-Fri 09:00-17:00"), off = ["2025-12-25", "2025-12-26"], measure = workingSeconds(slots, undefined, off), plain = workingSeconds(slots), at = (text: string) => Date.parse(`${text}Z`);
    expect(plain(at("2025-12-24T16:00"), at("2025-12-29T10:00"))).toBe(18 * 3600);
    expect(measure(at("2025-12-24T16:00"), at("2025-12-29T10:00"))).toBe(2 * 3600);
    expect(measure(at("2025-12-25T10:00"), at("2025-12-29T10:00"))).toBe(3600);
    expect(measure(at("2025-12-24T16:00"), at("2025-12-25T12:00"))).toBe(3600);
    expect(measure(at("2025-12-25T10:00"), at("2025-12-25T12:00"))).toBe(0);
    expect(measure(at("2025-12-01T00:00"), at("2026-01-05T00:00"))).toBe(23 * 8 * 3600);
    // Any two moments: what the schedule has between them, less what it has on each day off.
    const next = random(7), days = off.map((day) => at(`${day}T00:00`));
    for (let index = 0; index < 500; index++) {
      const a = at("2025-12-20T00:00") + next() * 12 * DAY, b = a + next() * 12 * DAY;
      expect(measure(a, b)).toBeCloseTo(plain(a, b) - days.reduce((sum, day) => sum + plain(Math.max(a, day), Math.min(b, day + DAY)), 0), 3);
    }
  });
});

describe("the days off of the log shown", () => {
  beforeEach(() => {
    const kept = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value); }, removeItem: (key: string) => { kept.delete(key); } });
    resetWorkingHours();
  });
  afterEach(() => { vi.unstubAllGlobals(); resetWorkingHours(); });
  const CHRISTMAS = { hours: "Mon-Fri 08:00-16:00", always: false, daysOff: ["2025-12-25", "2025-12-26"] };

  it("reach every view and the filters, and stay out of the kept setting", () => {
    setWorkingHours({ on: true, text: "Mon-Fri 09:00-17:00" });
    expect(workingFilterSchedule(workingHours())).toMatchObject({ wire: "32400-61200,118800-147600,205200-234000,291600-320400,378000-406800" });
    showWorkCalendar("log", CHRISTMAS);
    expect(workingHours().daysOff).toEqual(CHRISTMAS.daysOff);
    expect(workingFilterSchedule(workingHours())).toMatchObject({ wire: "32400-61200,118800-147600,205200-234000,291600-320400,378000-406800 except 2025-12-25,2025-12-26" });
    const spent = () => workingSchedule(workingHours(), UTC_CLOCK)!.measure(Date.parse("2025-12-24T16:00Z"), Date.parse("2025-12-29T10:00Z"));
    expect(spent()).toBe(2 * 3600);
    setWorkingHours({ ...workingHours(), everyDay: true });
    expect(spent()).toBe(18 * 3600);
    setWorkingHours({ ...workingHours(), everyDay: false });
    expect(spent()).toBe(2 * 3600);
  });

  it("are those of that log, and known again after a reload", () => {
    showWorkCalendar("log", CHRISTMAS);
    showWorkCalendar("another");
    expect(workingHours().daysOff).toBeUndefined();
    showWorkCalendar("log");
    expect(workingHours().daysOff).toEqual(CHRISTMAS.daysOff);
    resetWorkingHours();
    keepWorkCalendar({ id: "saved", ...CHRISTMAS, daysOff: ["2024-05-01"] });
    showWorkCalendar("saved");
    expect(workingHours().daysOff).toEqual(["2024-05-01"]);
  });
});

describe("a limit that moved twice", () => {
  it("is told with each number and month", () => {
    const next = random(3), start = Date.parse("2024-01-01"), moves = [["2024-01-01", 5000], ["2024-09-01", 10_000], ["2025-05-01", 15_000]] as const;
    const traces = Array.from({ length: 3000 }, (_, index) => {
      const time = start + next() * 700 * DAY, amount = Math.round(1000 + next() * 24_000), limit = [...moves].reverse().find(([day]) => time >= Date.parse(day))![1];
      return { case_id: String(index), attributes: { amount: String(amount) }, events: [0, ...(amount >= limit ? [1] : []), 2].map((activity, at) => ({ activity, timestamp: new Date(time + at * HOUR).toISOString() })) };
    }) as unknown as Trace[];
    const [limit, ...others] = wholly(stepLimitSlices(traces, { key: "amount", level: "case" })).limits;
    expect(others).toEqual([]);
    expect(limit).toMatchObject({ step: 1, above: true, from: 15_000, was: 10_000, first: { was: 5000 } });
    expect([limit.since!, limit.first!.since].map(movedWords)).toEqual(["May 2025", "September 2024"]);
    // It is one of the log's changes, and what follows from it for the cases it spares is none of its own.
    const names = ["Asked", "Second approval", "Paid"], changes = wholly(logChangeSlices(traces, wholly(logCasesSlices(traces, names)), attributeBreakdowns(traces), UTC_CLOCK, calendarSeconds));
    expect(changes.steps).toHaveLength(1);
    expect(limitMoves(changes)).toEqual(changes.steps);
    expect(shareChanges(changes).filter(({ deed }) => deed.kind === "through")).toEqual([]);
    expect(plainText(shareChangeSentence(changes.steps[0], names))).toMatch(/^Since May 2025 “Second approval” is for cases with amount of 15,000 or more\. Before, it was for those of 10,000 or more from September 2024 on, and of 5,000 or more until then\. 4\d% of all cases go through it since then, 7\d% before\.$/);
  });
});

describe("a step that came with its limit", () => {
  it("is told from when on it is taken", () => {
    const next = random(5), start = Date.parse("2025-01-01"), traces = Array.from({ length: 2500 }, (_, index) => {
      const time = start + next() * 360 * DAY, amount = Math.round(100 + next() * 6000);
      return { case_id: String(index), attributes: { amount: String(amount) }, events: [0, ...(amount >= 4000 && time >= Date.parse("2025-06-01") ? [1] : []), 2].map((activity, at) => ({ activity, timestamp: new Date(time + at * HOUR).toISOString() })) };
    }) as unknown as Trace[];
    const found = wholly(stepLimitSlices(traces, { key: "amount", level: "case" })).limits;
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ step: 1, above: true, from: 4000 });
    expect(found[0].was).toBeUndefined();
    expect(movedWords(found[0].since!)).toBe("June 2025");
    const [first] = wholly(outcomeStandOutSlices(traces, wholly(logCasesSlices(traces, ["Asked", "Second approval", "Paid"])), attributeBreakdowns(traces)));
    expect(movedLimit(first)).toEqual(["since June 2025 ", "; before that no case did"]);
  });
});

describe("working time in bands", () => {
  it("is told in working days where a case takes days", () => {
    const labels = (hours: readonly number[], day?: number) => workingBuckets(hours.map((own, at) => ({ caseId: String(at), seconds: own * 3600, events: 2 })), day).map(({ label }) => label);
    expect(labels([3, 300]).slice(0, 2)).toEqual(["0 – 5 working days", "5 – 10 working days"]);
    expect(labels([3, 80], 7.5).slice(0, 2)).toEqual(["0 – 1 working day", "1 – 2 working days"]);
    expect(labels([3, 30])[0]).toBe("0 h – 4 h of work");
  });
});

describe("files with nothing in them", () => {
  it("say so as JSON too, in words", () => {
    for (const none of ["[]", "{}", '{"total":0,"issues":[]}']) expect(() => classifyMiningJson(none)).toThrow("this file holds no records");
    expect(() => classifyMiningJson('{"name":"demo","files":["dist"]}')).toThrow("this JSON holds no list of events");
  });
  const file = (text: string, name: string) => new File([text], name, { type: "text/csv" });
  it("are refused in words", async () => {
    for (const empty of [file("", "log.csv"), file("\uFEFF\r\n \r\n", "log.csv"), file("", "log.xes"), file("", "log.xlsx")]) await expect(openableLogFile(empty)).rejects.toThrow("this file is empty");
  });
  it("do not keep the others from opening", async () => {
    const month = (name: string, day: string) => file(`case,step,time\nA${day},Open,2025-${day}-01 08:00\nA${day},Close,2025-${day}-02 08:00\n`, name), log = await combinedLogFile([month("log-01.csv", "01"), file("", "log-02.csv"), month("log-03.csv", "03")]);
    expect((await log.text()).trim().split("\n")).toHaveLength(5);
    expect(combinedNotice(combinedLogOf(log)!)).toMatch(/log-01\.csv \(2 rows\), log-03\.csv \(2 rows\)\. log-02\.csv is empty\.$/);
    const only = month("log-01.csv", "01");
    expect(await combinedLogFile([only, file("\n", "log-02.csv")])).toBe(only);
  });
});
