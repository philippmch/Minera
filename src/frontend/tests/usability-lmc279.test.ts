// Round LM-C279: lists whose rows each last from a start to an end, deadlines met by the step that hands the work over, dates set by a later step, and an order that only follows from a longer wait.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns, stepsNamedLike } from "../src/attribute-breakdown";
import { calendarSeconds } from "../src/calendar-seconds";
import { reasonsText } from "../src/compare";
import { goesOneWay } from "../src/csv-lasting-rows";
import { clockMilestones, dateStepColumns, milestonePlan, milestoneText, withMilestoneSteps } from "../src/csv-milestones";
import { logCasesSlices, periodOverviewSlices } from "../src/over-time";
import { logChangeSlices } from "../src/log-changes";
import { UTC_CLOCK } from "../src/log-clock";
import { casePeriodSlices, plainText } from "../src/log-parts";
import { oneWaySlices, timeGoesSentence } from "../src/one-way";
import { orderChangeSlices } from "../src/share-changes";
import { wholly } from "../src/slices";
import type { Trace } from "../src/types";

/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2025, 0, 6);
const dayOf = (time: number) => new Date(time).toISOString().slice(0, 10), clockOf = (time: number) => new Date(time).toISOString().slice(11, 16), minuteOf = (time: number) => `${dayOf(time)} ${clockOf(time)}`;
const PEOPLE = ["Ada Berg", "Ben Kurz", "Cleo Lang", "Dan Moser", "Eva Roth", "Finn Wolf"];

type Step = readonly [name: string, at: number];
function logOf(cases: readonly (readonly Step[])[], attributes: (index: number) => Record<string, string> = () => ({})) {
  const names = [...new Set(cases.flatMap((steps) => steps.map(([name]) => name)))];
  return { names, traces: cases.map((steps, index) => ({ case_id: `C${index}`, attributes: {}, events: [...steps].sort((a, b) => a[1] - b[1]).map(([name, at]) => ({ activity: names.indexOf(name), resource: null, timestamp: new Date(at).toISOString(), attributes: attributes(index) })) })) as unknown as Trace[] };
}
const days = (seconds: number) => `${(seconds / 86_400).toFixed(0)} days`;

const LEAVE = ["Employee", "Leave type", "Start date", "End date", "Status"];
/** 160 absences of six people, in the order they begin; those of `shortest` 0 may begin and end on one day. */
function absences(shortest = 0): string[][] {
  const luck = dice(5);
  return Array.from({ length: 160 }, (_, row) => { const from = START + Math.floor(row * 1.5) * DAY; return [PEOPLE[Math.floor(luck() * 6)], ["Vacation", "Sick leave", "Training"][Math.floor(luck() * 3)], dayOf(from), dayOf(from + (shortest + Math.floor(luck() * 6)) * DAY), luck() < 0.8 ? "Approved" : "Pending"]; });
}

describe("round LM-C279: lists whose rows each last from a start to an end", () => {
  it("are one case a row, though the same people come again", () => {
    const found = dateStepColumns(LEAVE, absences())!;
    expect([found.likely, found.eachRow, found.caseColumn]).toEqual([true, true, null]);
    expect(found.dates.filter(({ step }) => step).map(({ name }) => name)).toEqual(["Start date", "End date"]);
  });
  it("are so with a day and a time each for the start and the end", () => {
    const luck = dice(9), names = ["Schüler", "Klasse", "Beginndatum", "Beginnzeit", "Enddatum", "Endzeit", "Grund"];
    const rows = Array.from({ length: 160 }, (_, row) => { const who = Math.floor(luck() * 6), from = START + Math.floor(row * 1.5) * DAY + 8 * HOUR, to = from + Math.floor(luck() * 3) * DAY + 5 * HOUR; return [PEOPLE[who], `${5 + who % 3}b`, dayOf(from), clockOf(from), dayOf(to), clockOf(to), ["krank", "Arzt", "Beurlaubung"][Math.floor(luck() * 3)]]; });
    const found = clockMilestones(names, rows)!;
    expect([found.likely, found.eachRow]).toEqual([true, true]);
    expect(found.dates.map(({ name, day }) => [name, day])).toEqual([["Beginnzeit", "Beginndatum"], ["Endzeit", "Enddatum"]]);
  });
  it("are not found where the rows of an order are its way through the shop", () => {
    const luck = dice(7), names = ["Item", "Work centre", "Start", "End"], rows: string[][] = [];
    for (let item = 0; item < 50; item++) { let at = START + item * 5 * HOUR; for (const centre of ["Saw", "Drill", "Grind"]) { const to = at + (1 + luck()) * HOUR; rows.push([`I${item}`, centre, minuteOf(at), minuteOf(to)]); at = to + luck() * 3 * HOUR; } }
    expect(dateStepColumns(names, rows)?.eachRow).toBeFalsy();
    expect(dateStepColumns(["Employee", ...names.slice(1)], rows)?.eachRow).toBeFalsy();
  });
  it("nor in a time sheet", () => {
    const names = ["Employee", "Project", "Start time", "End time"], rows = absences().map((row, at) => [row[0], row[1], minuteOf(START + at * 9 * HOUR), minuteOf(START + (at * 9 + 5) * HOUR)]);
    expect(dateStepColumns(names, rows)?.eachRow).toBeFalsy();
    expect(dateStepColumns(["Employee", "Leave type", "Start time", "End time"], rows)?.eachRow).toBe(true);
  });
  it("tell a way from luck by what follows what", () => {
    const luck = dice(21), kinds = ["A", "B", "C"], counts = new Map(kinds.map((kind) => [kind, 100]));
    let wrong = 0;
    for (let turn = 0; turn < 300; turn++) if (goesOneWay(Array.from({ length: 200 }, () => [kinds[Math.floor(luck() * 3)], kinds[Math.floor(luck() * 3)]] as const), counts)) wrong++;
    expect(wrong).toBeLessThanOrEqual(1);
    expect(goesOneWay(Array.from({ length: 60 }, (_, at) => at % 2 ? ["A", "B"] : ["B", "C"]), counts)).toBe(true);
    expect(goesOneWay([["A", "B"], ["B", "A"]], counts)).toBeNull();
  });
});

describe("round LM-C279: the last day of an absence", () => {
  const opened = (rows: string[][], names = LEAVE) => { const found = dateStepColumns(names, rows)!, plan = milestonePlan(names, found, ["Start date", "End date"]); return { found, plan, text: withMilestoneSteps([names, ...rows].map((row) => row.join(",")).join("\n"), ",", plan) }; };
  it("counts as a whole where some begin and end on one day", () => {
    const { found, plan, text } = opened(absences());
    expect(found.through).toEqual({ from: "Start date", to: "End date" });
    expect(plan.through).toEqual(found.through);
    expect(text.split("\n")[1]).toContain("2025-01-06 00:00:00");
    expect(text).toMatch(/ 23:59:59/);
    expect(milestoneText(found, ["Start date", "End date"])).toContain("The day in “End date” counts as a whole");
  });
  it("is a moment where none do, unless a column counts the days with it", () => {
    expect(opened(absences(1)).found.through).toBeUndefined();
    const counted = absences(1).map((row) => [...row, String((Date.parse(row[3]) - Date.parse(row[2])) / DAY + 1)]);
    expect(opened(counted, [...LEAVE, "Days"]).found.through).toEqual({ from: "Start date", to: "End date" });
    expect(opened(counted.map((row) => [...row.slice(0, 5), String(Number(row[5]) - 1)]), [...LEAVE, "Days"]).found.through).toBeUndefined();
  });
});

describe("round LM-C279: a log of two steps", () => {
  it("says how long it takes and what it comes to, where no column's values stand out", () => {
    const luck = dice(3), { traces, names } = logOf(Array.from({ length: 400 }, () => { const at = START + luck() * 300 * DAY; return [["Von", at], ["Bis", at + (2 + 10 * luck()) * DAY]] as Step[]; }));
    const way = wholly(oneWaySlices(wholly(logCasesSlices(traces, names)), calendarSeconds))!;
    expect(way.goes).toBeNull();
    expect(plainText(timeGoesSentence(way, names, days))).toMatch(/^From “Von” to “Bis” it typically takes 7 days, in nine of ten cases 11 days at most: [\d,]+ days in all\.$/);
  });
  it("does not say between which of them the time is spent", () => {
    const more = [{ from: 0, to: 1, gap: 2 * 86_400 }];
    expect(reasonsText(more, ["Von", "Bis"], days)).toBe("");
    expect(reasonsText(more, ["Von", "Bis", "Closed"], days)).toBe(" They spend 2 days more between “Von” and “Bis”.");
  });
});

describe("round LM-C279: the step that meets a deadline", () => {
  const metBy = (key: string, steps: readonly string[]) => { const met = stepsNamedLike(key, steps); return met && steps.filter((_, at) => met[at]); };
  it("is the return for what is due back", () => {
    expect(metBy("Due back", ["Shipped", "Background check", "Returned", "Closed"])).toEqual(["Returned"]);
    expect(metBy("Rückgabe bis", ["Ausgeliehen", "Zurückgegeben", "Geprüft"])).toEqual(["Zurückgegeben"]);
  });
  it("is the delivery where only an invoice comes after it", () => {
    expect(metBy("Deadline", ["Assigned", "Delivered", "Invoiced"])).toEqual(["Delivered"]);
    expect(metBy("Fällig am", ["Beauftragt", "Geliefert", "Rechnung gestellt"])).toEqual(["Geliefert"]);
    expect(metBy("Deadline", ["Assigned", "Delivered", "Signed off"])).toBeNull();
  });
  it("is left open where a payment may be what is due", () => {
    const steps = ["Assigned", "Delivered", "Invoiced", "Paid"];
    expect(metBy("Due date", steps)).toBeNull();
    expect(metBy("Deadline", steps)).toEqual(["Delivered"]);
  });
});

describe("round LM-C279: a date set by a later step", () => {
  /** 1,500 loans; the longer one waits for the approval, the more need an indemnity. Due back a fixed time after the approval, or after any day at all. */
  const loans = (fixed: boolean) => {
    const luck = dice(13), due: string[] = [];
    const { traces, names } = logOf(Array.from({ length: 1500 }, () => {
      const at = START + luck() * 300 * DAY, wait = luck() * 100, approved = at + wait * DAY;
      due.push(dayOf(fixed ? approved + [60, 90][Math.floor(luck() * 2)] * DAY : at + (60 + wait + 30 * luck()) * DAY));
      return [["Requested", at], ...(luck() < (wait > 60 ? 0.6 : 0.1) ? [["Indemnity granted", at + 0.5 * wait * DAY] as Step] : []), ["Approved", approved], ["Shipped", approved + (2 + 9 * luck()) * DAY]] as Step[];
    }), (index) => ({ "Due back": due[index] }));
    const cases = wholly(logCasesSlices(traces, names)), entries = attributeBreakdowns(traces);
    return { cases, entries, traces, names };
  };
  it("says nothing by how far it lies from the start", async () => {
    const { reportFindingSlices } = await import("../src/report-findings");
    const found = (fixed: boolean) => {
      const { traces, names } = loans(fixed), data = { dataset: "log", activities: names.map((name, at) => ({ name, count: traces.filter(({ events }) => events.some(({ activity }) => (activity as unknown as number) === at)).length, start_count: at ? 0 : traces.length, end_count: 0 })), edges: [], trace_count: traces.length, event_count: traces.reduce((all, { events }) => all + events.length, 0), variants: [] };
      return wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never)).farAhead;
    };
    expect(found(false)!.length).toBeGreaterThan(0);
    expect(found(true)).toEqual([]);
  });
});

describe("round LM-C279: an order that follows from a longer wait", () => {
  /** 2,400 call-outs of a year; a fifth complain and have it settled in about nine days. Invoiced after two days, since July after `wait`; `first`: since then once it is settled. */
  const callOuts = (wait: number, first = false) => {
    const luck = dice(17);
    return logOf(Array.from({ length: 2400 }, () => {
      const at = START + luck() * 360 * DAY, late = at > START + 180 * DAY, fixed = at + (1 + luck()) * DAY, settled = luck() < 0.2 ? fixed + (5 + 8 * luck()) * DAY : NaN;
      const invoiced = late && first && settled ? settled + DAY : fixed + (late ? wait : 2) * (0.8 + 0.4 * luck()) * DAY;
      return [["Logged", at], ["Fixed", fixed], ...(settled ? [["Settled", settled] as Step] : []), ["Invoiced", invoiced]] as Step[];
    }));
  };
  const changes = ({ traces, names }: ReturnType<typeof logOf>) => {
    const cases = wholly(logCasesSlices(traces, names)), when = wholly(casePeriodSlices(cases.table, UTC_CLOCK, calendarSeconds, cases.later))!;
    return { turned: wholly(orderChangeSlices(cases, when)), found: wholly(logChangeSlices(traces, cases, attributeBreakdowns(traces), UTC_CLOCK, calendarSeconds, [], [], null, wholly(periodOverviewSlices(cases, UTC_CLOCK, calendarSeconds)))) };
  };
  it("is not told beside the wait, nor that fewer end with the step it passed", () => {
    const { turned, found } = changes(callOuts(20));
    expect(turned).toHaveLength(1);
    expect(found.order).toBeUndefined();
    expect(found.ends).toBeUndefined();
  });
  it("is told where the cases without the other step wait no longer", () => {
    expect(changes(callOuts(2, true)).found.order).toHaveLength(1);
  });
});
