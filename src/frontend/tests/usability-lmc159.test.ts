// Round LM-C159: hours, weekdays and days of its own that only one depot, company or team has, and comparisons with cases that mostly still run.
import { describe, expect, it } from "vitest";
import { calendarSeconds } from "../src/calendar-seconds";
import { compareSlices, comparisonSentences, comparisonTables, durationFigures, mostlyOpen, timesEach, type GroupName, type Pair } from "../src/compare";
import { runningCaseSlices } from "../src/case-target";
import { casesOfLogSlices } from "../src/flat-cases";
import { logClock, offsetText, severalZones, UTC_CLOCK } from "../src/log-clock";
import { logSheet } from "../src/log-csv";
import { caseEndings } from "../src/open-cases";
import { plainText } from "../src/log-parts";
import { logCasesSlices } from "../src/over-time";
import { wholly } from "../src/slices";
import { longDuration } from "../src/timing-overview";
import type { Trace } from "../src/types";
import { weekCasesWords, weekSentence, weekTable, weekTimeSlices } from "../src/week-times";

const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2026, 2, 2), NAMES = ["Arrived", "Cleared", "Delivered"], DEPOTS = ["Leipzig", "Memphis", "Osaka", "Madrid"];
/** The same numbers in every run, dealt as by chance. */
const dealer = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
interface Parcel { depot: string; arrived: number; hours: number }
interface Kind { seed?: number; size?: number; days?: number; /** When a parcel is cleared. */ cleared?: (parcel: Parcel) => number; who?: (parcel: Parcel) => string; /** The log's last time. */ until?: number }
/** Parcels cleared round the clock at four depots; nobody is named unless `who` says so. */
function log({ seed = 1, size = 1600, days = 180, cleared = ({ arrived, hours }) => arrived + hours * HOUR, who = () => "", until = Infinity }: Kind = {}) {
  const chance = dealer(seed), exp = (hours: number) => -Math.log(1 - chance()) * hours;
  const traces = Array.from({ length: size }, (_, index) => {
    const parcel: Parcel = { depot: DEPOTS[Math.floor(chance() * 4)], arrived: START + chance() * days * DAY, hours: exp(5) }, through = cleared(parcel);
    const times = [parcel.arrived, through, through + exp(6) * HOUR];
    return { case_id: `P-${index}`, attributes: { depot: parcel.depot, service: chance() < 0.5 ? "Express" : "Economy" }, events: times.flatMap((time, activity) => time <= until ? [{ activity, resource: activity === 1 ? who(parcel) : "", timestamp: new Date(time).toISOString(), attributes: {} }] : []) };
  }).filter(({ events }) => events.length) as unknown as Trace[];
  return { traces, cases: wholly(logCasesSlices(traces, NAMES)) };
}
const findings = (kind: Kind) => wholly(weekTimeSlices(log(kind).cases, UTC_CLOCK, calendarSeconds));
const said = (kind: Kind) => findings(kind).map((item) => plainText(weekSentence(item, NAMES, longDuration)));
const weekday = (time: number) => new Date(time).getUTCDay();
/** The next one of these days (0: Sunday) at 14:00. */
const nextOn = (time: number, ...days: number[]) => { let at = Math.floor(time / DAY) * DAY + 14 * HOUR; while (at <= time || !days.includes(weekday(at))) at += DAY; return at; };

describe("hours and weekdays of one value of a column", () => {
  const rests: Kind = { cleared: ({ depot, arrived, hours }) => depot === "Memphis" && [0, 6].includes(weekday(arrived)) ? nextOn(arrived, 1) + hours * HOUR : arrived + hours * HOUR };
  it("names the depot whose customs rest at weekends, beside the others", () => {
    const [item, ...more] = findings(rests);
    expect(more).toEqual([]);
    // Round SG: the reason, in place of "From “Arrived” to “Cleared” it typically takes ... with depot “Memphis” where “Arrived” is at the weekend ...; with the others 3 hours then and 3.5 hours otherwise".
    expect(said(rests)[0]).toMatch(/^With depot “Memphis”, “Cleared” is hardly ever done at weekends, with the others it is: cases with “Arrived” at the weekend typically wait 1\.\d days for it, 3\.\d hours on other days\.$/);
    expect(weekCasesWords(item, NAMES)).toBe("cases with “Arrived” at the weekend, then “Cleared” with depot “Memphis”");
    const { traces } = log(rests), kept = Array.from(item.ids, (index) => traces[index]);
    expect(kept.length).toBe(item.cases[0]);
    expect(kept.every(({ attributes, events }) => attributes!.depot === "Memphis" && [0, 6].includes(weekday(Date.parse(events[0].timestamp!))))).toBe(true);
  });
  it("tells it of everybody where all depots rest, and nothing where none does", () => {
    const all = findings({ cleared: ({ arrived, hours }) => [0, 6].includes(weekday(arrived)) && hours > 2 ? nextOn(arrived, 1) + hours * HOUR : arrived + hours * HOUR });
    expect(all.length).toBeGreaterThan(0);
    expect(all.some((item) => "where" in item)).toBe(false);
    for (let seed = 1; seed < 6; seed++) expect(findings({ seed })).toEqual([]);
  });
  it("tells one finding where the depot has an officer of its own", () => {
    expect(findings({ ...rests, who: ({ depot }) => `Officer ${depot}` })).toHaveLength(1);
  });
});

describe("a step done on days of its own", () => {
  const truck: Kind = { cleared: ({ depot, arrived, hours }) => depot === "Osaka" ? nextOn(arrived, 2) : arrived + hours * HOUR };
  it("is told of the depot whose truck leaves on Tuesdays", () => {
    const { traces } = log(truck), [item, ...more] = findings(truck);
    expect(more).toEqual([]);
    expect(said(truck)[0]).toMatch(/^With depot “Osaka”, “Cleared” is done on Tuesdays only: those cases typically wait 3(\.\d)? days for it, 9\d% of all their time between steps\.$/);
    expect(item.ids).toHaveLength(traces.filter(({ attributes }) => attributes!.depot === "Osaka").length);
    expect(weekCasesWords(item, NAMES)).toBe("cases with “Cleared” and depot “Osaka”");
    const table = weekTable([item], NAMES, longDuration);
    expect([...table.rows][0]).toHaveLength(table.columns.length);
  });
  it("is told of the team that does it then, where the log names one", () => {
    const teams: Kind = { ...truck, cleared: ({ arrived, hours }) => hours > 5 ? nextOn(arrived, 4) : arrived + hours * HOUR, who: ({ hours }) => hours > 5 ? "Late team" : "Day team" };
    expect(said(teams)[0]).toMatch(/^Late team does “Cleared” on Thursdays only: those cases typically wait /);
    expect(weekCasesWords(findings(teams)[0], NAMES)).toBe("cases with “Cleared” by Late team");
  });
  it("is told of the step where every depot has the same days", () => {
    const [item] = findings({ cleared: ({ arrived }) => nextOn(arrived, 2, 5) });
    expect(item.kind === "days" && item.days).toEqual([1, 4]);
    expect("where" in item || "by" in item).toBe(false);
  });
});

describe("cases that mostly still run", () => {
  const NAMED: Pair<GroupName> = [{ short: "Osaka", words: "the cases of Osaka" }, { short: "The others", words: "the others" }];
  const compared = (kind: Kind) => {
    const { cases } = log(kind), depot = [...cases.table.columns!.values()].find(({ label }) => label === "depot")!, osaka = depot.values.indexOf("Osaka");
    return wholly(compareSlices(cases.table, Uint8Array.from(depot.of, (value) => value === osaka ? 1 : 2), calendarSeconds, [], null, null, [], Uint8Array.from(cases.table.ids, (_, index) => Number(cases.table.offsets[index + 1] - cases.table.offsets[index] < NAMES.length))))!;
  };
  /** Osaka has most of its parcels wait for 30 days, and the log ends after 40. */
  const stuck: Kind = { days: 40, until: START + 40 * DAY, cleared: ({ depot, arrived, hours }) => arrived + (depot === "Osaka" ? hours > 1 ? 30 * 24 : 40 : hours) * HOUR };
  it("are not said to finish, nor to spend less", () => {
    const found = compared(stuck);
    expect(mostlyOpen(found)).toBe(true);
    expect(durationFigures(found, longDuration).map(([label]) => label)).toEqual(["Typically taken so far"]);
    const sentences = comparisonSentences(found, NAMED, { duration: longDuration, share: (part, whole) => `${Math.round(100 * part / whole)}%` }).map(plainText);
    expect(sentences[0]).toMatch(/probably still run, .* does not compare\.$/);
    // The waits that are over, each as long as it was, longer at Osaka than elsewhere.
    const [first] = timesEach(found);
    expect([first.from, first.to]).toEqual([0, 1]);
    expect(first.median[0] / 3600).toBeGreaterThanOrEqual(39.9);
    expect(first.median[1] / 3600).toBeLessThan(5);
    const [figures, times] = comparisonTables(found, NAMED);
    expect([...figures.rows].map(([label]) => label)).toContain("Probably still running");
    expect([...figures.rows].map(([label]) => String(label)).join()).not.toContain("finish within");
    expect(times.columns.map(({ header }) => header).join()).not.toContain("Average case");
    for (const row of times.rows) expect(row).toHaveLength(times.columns.length);
  });
  it("change nothing where both sides are through", () => {
    const found = compared({});
    expect(mostlyOpen(found)).toBe(false);
    expect(durationFigures(found, longDuration).map(([label]) => label)).toEqual(["Half finish within", "Nine in ten finish within", "Average duration"]);
    const [, times] = comparisonTables(found, NAMED);
    expect(times.columns.map(({ header }) => header).join()).toContain("Average case, Osaka");
    for (const row of times.rows) expect(row).toHaveLength(times.columns.length);
  });
});

describe("cases that wait long, as those of their kind do", () => {
  /** Madrid's customs take five weeks, the others' a day; the log ends while some of Madrid's parcels, one in 25 of all, wait. */
  const slow: Kind = { days: 200, until: START + 200 * DAY, size: 4000, cleared: ({ depot, arrived, hours }) => arrived + (depot === "Madrid" ? 30 * 24 + 10 * hours : 4 * hours) * HOUR };
  it("are not said to have stopped early", () => {
    const traces = log(slow).traces.filter(({ attributes }, index) => attributes!.depot !== "Madrid" || index % 8 === 0), { open, stopped } = caseEndings(traces, NAMES), depotOf = new Map(traces.map((trace) => [trace.case_id, trace.attributes!.depot]));
    const waiting = traces.filter(({ attributes, events }) => attributes!.depot === "Madrid" && events.length === 1);
    expect(waiting.length).toBeGreaterThan(10);
    expect(open!.end!.ids.filter((id) => depotOf.get(id) === "Madrid").length).toBeGreaterThan(0.9 * waiting.length);
    expect((stopped?.ids ?? []).filter((id) => depotOf.get(id) === "Madrid").length).toBeLessThan(0.1 * waiting.length);
    const running = wholly(runningCaseSlices(wholly(casesOfLogSlices(traces, NAMES))));
    expect(traces.filter((trace, index) => waiting.includes(trace) && running[index] === 1).length).toBeGreaterThan(0.9 * waiting.length);
  });
  it("are where the others of their kind go on as quickly as any", () => {
    const { traces } = log({ days: 200, cleared: ({ arrived, hours }) => arrived + hours * HOUR });
    const left = traces.map((trace, index) => index % 40 === 0 && Date.parse(trace.events[0].timestamp!) < START + 150 * DAY ? { ...trace, events: trace.events.slice(0, 1) } : trace);
    expect(caseEndings(left, NAMES).stopped!.ids.length).toBe(left.filter(({ events }) => events.length === 1).length);
  });
});

describe("a log of several time zones", () => {
  const at = (time: number, offset: number) => new Date(time + offset * 60_000).toISOString().slice(0, 19) + offsetText(offset);
  const flights = (from: number, to: number, count = 6) => Array.from({ length: count }, (_, index) => { const left = START + index * DAY + 9 * HOUR; return {
    case_id: `P-${index}`, attributes: { booked: at(left - DAY, from) }, events: [{ activity: 0, timestamp: at(left, from), attributes: {} }, { activity: 1, timestamp: at(left + 19 * HOUR, to), attributes: {} }] }; }) as unknown as Trace[];
  it("keeps each time's offset in its Excel sheet", () => {
    const traces = flights(120, -300), rows = [...logSheet(traces, ["Departed", "Arrived"]).rows];
    expect(severalZones(logClock(traces))).toBe(true);
    expect(rows[0].slice(2)).toEqual(["2026-03-02T11:00:00+02:00", "2026-03-01T11:00:00+02:00"]);
    expect(Date.parse(String(rows[1][2])) - Date.parse(String(rows[0][2]))).toBe(19 * HOUR);
    // Places an hour apart, day after day, are not one that changes its clock.
    expect(severalZones(logClock(flights(60, 120)))).toBe(true);
  });
  it("is not one of summer and winter time, whose times stay dates", () => {
    const summer = (time: number) => { const month = new Date(time).getUTCMonth(); return month > 2 && month < 10 ? 120 : 60; };
    const traces = Array.from({ length: 1000 }, (_, index) => ({ case_id: `P-${index}`, attributes: {}, events: [0, 1].map((activity) => { const time = START + index * 2 * DAY + activity * HOUR; return { activity, timestamp: at(time, summer(time)), attributes: {} }; }) })) as unknown as Trace[];
    expect(severalZones(logClock(traces))).toBe(false);
    expect([...logSheet(traces, ["Departed", "Arrived"]).rows][0][2]).toEqual({ date: START + HOUR });
    expect(severalZones(UTC_CLOCK)).toBe(false);
  });
});

describe("what a comparison says of cases a filter kept", () => {
  it("is not the value they were kept by", () => {
    const { cases } = log({ cleared: ({ depot, arrived, hours }) => arrived + (depot === "Osaka" ? 9 : 1) * hours * HOUR }), depot = [...cases.table.columns!.values()].find(({ label }) => label === "depot")!, osaka = depot.values.indexOf("Osaka");
    // Half of Osaka's parcels, so some of the others are Osaka's too.
    const found = wholly(compareSlices(cases.table, Uint8Array.from(depot.of, (value, index) => value === osaka && index % 2 ? 1 : 2), calendarSeconds, [], null, null, []))!;
    const names: Pair<GroupName> = [{ short: "Shown", words: "the cases shown" }, { short: "Left out", words: "the others" }], told = (keptBy: string[]) => comparisonSentences(found, names, { duration: longDuration, share: (part, whole) => `${Math.round(100 * part / whole)}%`, keptBy }).map(plainText).join("\n");
    expect(told([])).toContain("100% of them are cases with depot “Osaka”");
    expect(told(["cases with “Cleared” and depot “Osaka”"])).not.toContain("are cases with depot");
  });
});
