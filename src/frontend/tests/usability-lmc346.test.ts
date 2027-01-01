// Round LM-C346: two dates of a case held against each other, how old somebody or something was when the case began, and a value or a step that comes again and again.
import { describe, expect, it } from "vitest";
import { plainText } from "../src/log-parts";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { changeSlices } from "../src/often-changed";
import { logCasesSlices } from "../src/over-time";
import { inShort, reportSections, type ReportFindings } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { datesTold, readingCases, readingSlices, readingsHeading, type Reading } from "../src/readings";
import { wholly } from "../src/slices";
import { besideSlices, besideWords, type Beside, type BesideReading } from "../src/two-numbers";
import type { Trace } from "../src/types";

const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2025, 0, 6, 8);
const draws = (seed: number) => () => { seed = seed + 0x6d2b79f5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const names = ["Opened", "Checked", "Decided", "Closed", "Refused", "Passed on"];
type Draw = () => number;
const on = (time: number, form: "iso" | "us" | "german" | "british" = "iso") => { const [y, m, d] = new Date(time).toISOString().slice(0, 10).split("-"); return form === "iso" ? `${y}-${m}-${d}` : form === "us" ? `${m}/${d}/${y}` : form === "british" ? `${d}/${m}/${y}` : `${d}.${m}.${y}`; };
/** Cases that go Opened, Checked, Decided, Closed; `cells`: what the event `at` carries; `refused`: how often "Refused" comes after "Decided"; `hours` from "Checked" to "Decided"; `passed`: how often "Passed on" comes before it. */
interface Way { cells?: (at: number, time: number) => Record<string, string>; refused: number; hours?: number; passed?: number; }
function log(way: (draw: Draw, start: number, id: number) => Way, size = 600, seed = 5, apart = 5): Trace[] {
  const draw = draws(seed);
  return Array.from({ length: size }, (_, id) => {
    const start = START + id * apart * HOUR, { cells = () => ({}), refused, hours = 20, passed = 0 } = way(draw, start, id), steps = [0, 1, ...Array<number>(passed).fill(5), 2, ...(draw() < refused ? [4] : []), 3];
    let time = start;
    return { case_id: `C${id}`, attributes: {}, events: steps.map((activity, at) => { if (at) time += (steps[at - 1] === 1 ? hours : 20) * (0.6 + 0.8 * draw()) * HOUR; return { activity, timestamp: new Date(time).toISOString(), attributes: cells(at, time) }; }) } as unknown as Trace;
  });
}
function findings(traces: readonly Trace[]): ReportFindings {
  const variants = new Map<string, number>();
  for (const { events } of traces) { const path = events.map(({ activity }) => activity).join(); variants.set(path, (variants.get(path) ?? 0) + 1); }
  const data = { dataset: "x.csv", trace_count: traces.length, event_count: traces.reduce((sum, { events }) => sum + events.length, 0), edges: [], performance: { edges: [] }, resources: { resources: [] }, traces,
    activities: names.map((name, step) => ({ name, count: traces.length, start_count: step ? 0 : traces.length, end_count: step === 3 ? traces.length : 0, rework_cases: 0 })), variants: [...variants].sort((a, b) => b[1] - a[1]).map(([path, count]) => ({ count, activities: path.split(",").map(Number) })) };
  return wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never)) as ReportFindings;
}
/** The same cases, their first event said so many more times: how many events there are then says little. */
const repeated = (traces: Trace[], most = 6, seed = 9): Trace[] => { const draw = draws(seed); return traces.map((trace) => ({ ...trace, events: [...Array.from({ length: Math.floor(most * draw()) }, () => trace.events[0]), ...trace.events] })); };
/** The same cases, "Refused" being their end. */
const ending = (traces: Trace[]): Trace[] => traces.map((trace) => ({ ...trace, events: trace.events.some(({ activity }) => activity === 4) ? trace.events.slice(0, -1) : trace.events }));
const seconds = (from: number, to: number) => (to - from) / 1000;
const dates = (traces: Trace[]) => wholly(besideSlices(traces, wholly(logCasesSlices(traces, names)), attributeBreakdowns(traces), seconds));
const changes = (traces: Trace[]) => wholly(changeSlices(traces, wholly(logCasesSlices(traces, names)), attributeBreakdowns(traces), seconds));
const short = (f: ReportFindings) => inShort(f).shown.map(({ text }) => plainText(text));
const report = (f: ReportFindings) => reportSections(f).flatMap(({ blocks }) => blocks).flatMap((block) => block.kind === "list" ? block.items.map((item) => typeof item === "string" ? item : plainText(item)) : block.kind === "text" ? [plainText(block.text)] : []);
const words = (beside: Beside) => besideWords(beside, names).join("");
/** So many days between "Damage" and "Reported", on every event. */
const reported = (days: (draw: Draw) => number, refused: (days: number) => number, form: "iso" | "us" | "german" | "british" = "iso") => (draw: Draw, start: number): Way => { const many = days(draw), cells = { Damage: on(start - many * DAY, form), Reported: on(start, form) }; return { cells: () => cells, refused: refused(many) }; };
const late = (draw: Draw) => draw() < 0.25 ? 15 + Math.floor(40 * draw()) : Math.floor(13 * draw());

describe("round LM-C346: two dates of a case", () => {
  it("are told of from so many days between them on, however they are written", () => {
    for (const form of ["iso", "us", "german", "british"] as const) {
      const { readings, waits } = dates(log(reported(late, (days) => days > 14 ? 0.5 : 0.05, form)));
      expect(waits).toEqual([]);
      expect(readings.map(({ beside }) => words(beside))).toEqual([expect.stringMatching(/^(?:Reported 1[345] days or more after Damage|Damage 1[345] days or more before “Opened”)$/u)]);
    }
  });
  it("are told of in short and in the report, with the very cases", () => {
    const traces = log((draw, start) => { const asked = start + Math.floor(5 + 30 * draw()) * DAY, off = draw() < 0.25 ? 8 + Math.floor(15 * draw()) : Math.floor(4 * draw()), cells = { "Requested delivery": on(asked), "Confirmed delivery": on(asked + off * DAY) }; return { cells: () => cells, refused: off > 7 ? 0.45 : 0.04 }; });
    const f = findings(traces), line = short(f).find((text) => text.includes("Confirmed delivery"))!;
    expect(line).toMatch(/^4\d% of the cases with Confirmed delivery [4-8] days or more after Requested delivery go on to “Refused”, [2-6]% of the others\.$/u);
    expect(report(f)).toContain(line);
    expect(report(f)).toContain("What comes of cases by how the dates of a case lie:");
    // How far ahead one of them alone lies says the same less well.
    expect(short(f).filter((text) => text.includes("delivery") && text.includes("Refused"))).toEqual([line]);
    const over = traces.filter(({ events }) => Date.parse(events[0].attributes!["Confirmed delivery"]!) - Date.parse(events[0].attributes!["Requested delivery"]!) >= 8 * DAY);
    expect(inShort(f).shown.find(({ text }) => plainText(text) === line)!.cases?.count).toBe(over.length);
  });
  it("are told of without a number of days where the one lies after the other at all", () => {
    const { readings } = dates(log((draw, start) => { const ends = start + Math.floor(20 + 50 * draw()) * DAY, gap = draw() < 0.25 ? -1 - Math.floor(20 * draw()) : 1 + Math.floor(20 * draw()), cells = { "Works end": on(ends), "Permit until": on(ends + gap * DAY) }; return { cells: () => cells, refused: gap < 0 ? 0.6 : 0.04 }; }));
    expect(readings.map(({ beside }) => words(beside))).toEqual(["Permit until before Works end"]);
  });
  it("are left alone where a number of the log says it, or a deadline was put off by the step", () => {
    const counted = log((draw, start) => { const many = late(draw), cells = { Damage: on(start - many * DAY), "Days to report": String(many) }; return { cells: () => cells, refused: many > 14 ? 0.5 : 0.05 }; });
    expect(dates(counted).readings.filter(({ beside }) => beside.unit)).toEqual([]);
    const moved = log((draw, start) => { const more = draw() < 0.25, ordered = start - Math.floor(10 * draw()) * DAY, cells = { Ordered: on(ordered), "Due date": on(ordered + (more ? 60 : 30) * DAY + Math.floor(5 * draw()) * DAY) }; return { cells: () => cells, refused: more ? 1 : 0 }; });
    expect(dates(moved).readings).toEqual([]);
  });
  it("are left alone where the days between the two stand in a column, or one of them is another day at each step", () => {
    const counted = log((draw, start) => { const many = late(draw), seen = Math.floor(20 * draw()), cells = { Damage: on(start - (many + seen) * DAY), Reported: on(start - seen * DAY), "Days between": String(many) }; return { cells: () => cells, refused: many > 14 ? 0.5 : 0.05 }; });
    expect(dates(counted).readings.filter(({ beside }) => beside.unit && beside.other !== undefined)).toEqual([]);
    const next = log((draw, start) => { const many = late(draw), ordered = on(start - Math.floor(9 * draw()) * DAY); return { cells: (at, time) => ({ Ordered: ordered, "Next contact": on(time + (many + 3 * at) * DAY) }), refused: many > 14 ? 0.5 : 0.05 }; });
    expect(dates(next).readings).toEqual([]);
  });
  it("are told once where the cases they go with take longer as well", () => {
    // Each of their waits is somewhat longer: no single one says so as well as all of them.
    const slow = log((draw, start) => { const many = late(draw), cells = { Damage: on(start - many * DAY) }; return { cells: () => cells, refused: many > 14 ? 0.6 : 0.03, passed: many > 14 ? 8 : 6 }; }).map((trace) => { const begun = Date.parse(trace.events[0].timestamp!), times = begun - Date.parse(trace.events[0].attributes!.Damage!) > 14.5 * DAY ? 1.3 : 1; return { ...trace, events: trace.events.map((event) => ({ ...event, timestamp: new Date(begun + times * (Date.parse(event.timestamp!) - begun)).toISOString() })) }; }) as Trace[], { readings, waits } = dates(slow);
    expect(readings.length).toBeGreaterThan(0);
    expect(waits.filter(({ step }) => step === null)).toEqual([]);
  });
  it("are told in short instead of how near a deadline alone lies", () => {
    const f = findings(log((draw, start) => { const ends = start + Math.floor(20 + 50 * draw()) * DAY, gap = draw() < 0.25 ? -1 - Math.floor(20 * draw()) : 1 + Math.floor(20 * draw()), cells = { "Planned end": on(ends), "Permit valid until": on(ends + gap * DAY) }; return { cells: () => cells, refused: gap < 0 ? 0.8 : 0.02 }; }));
    expect(short(f).filter((text) => /Permit|Planned/u.test(text) && text.includes("Refused"))).toEqual([expect.stringMatching(/^(?:7|8)\d% of the cases with Permit valid until before Planned end go on to “Refused”/u)]);
  });
  it("are not told of where more came of the cases at one time of the year alone", () => {
    expect(dates(log((draw, start, id) => { const cells = { Ordered: on(start - Math.floor(9 * draw()) * DAY), Wanted: on(start + Math.floor(5 + 20 * draw()) * DAY) }; return { cells: () => cells, refused: id > 400 ? 0.4 : 0.04 }; }))).toEqual({ readings: [], waits: [] });
  });
  it("say nothing by the day a later step was done, or by one of each step's own", () => {
    const steps = log((draw) => { const long = draw() < 0.3; return { cells: () => ({}), hours: long ? 400 : 40, refused: long ? 0.5 : 0.05 }; });
    const done = steps.map((trace) => ({ ...trace, events: trace.events.map((event) => ({ ...event, attributes: { "Decision date": on(Date.parse(trace.events[2].timestamp!)), "First seen": on(Date.parse(trace.events[0].timestamp!) - DAY) } })) })) as Trace[];
    expect(dates(done).readings).toEqual([]);
  });
});

describe("round LM-C346: how old somebody or something was", () => {
  /** `years` before the case began. */
  const since = (key: string, years: (draw: Draw) => number, way: (years: number) => Omit<Way, "cells">) => (draw: Draw, start: number): Way => { const many = years(draw), cells = { [key]: on(start - many * 365.25 * DAY) }; return { cells: () => cells, ...way(many) }; };
  const ages = (draw: Draw) => draw() < 0.25 ? 75.1 + 18 * draw() : 20 + 54.5 * draw();
  it("is told as an age by a date of birth", () => {
    const f = findings(log(since("Date of Birth", ages, (age) => ({ refused: age > 75 ? 0.4 : 0.05 })))), line = short(f).find((text) => text.includes("Birth"));
    expect(line).toMatch(/^(3|4)\d% of the cases with an age of 75 or more \(Date of Birth\) go on to “Refused”, [3-7]% of the others\.$/u);
    expect(readingCases(f.readings![0], names)).toBe("cases with an age of 75 or more (Date of Birth)");
  });
  it("is told of the young where it is them", () => {
    const { readings } = dates(log(since("DOB", (draw) => draw() < 0.25 ? 2 + 15.9 * draw() : 18.1 + 70 * draw(), (age) => ({ refused: age < 18 ? 0.5 : 0.03 }))));
    expect(readings.map(({ beside, held, cases }) => [words(beside), held > 0.35 * cases])).toEqual([["an age under 18 (DOB)", true]]);
  });
  it("is told of the one wait that hangs on it, and no month of birth beside it", () => {
    const f = findings(log(since("Date of Birth", ages, (age) => ({ refused: 0.05, hours: age > 75 ? 200 : 20 })))), lines = [...short(f), ...report(f)].filter((text) => text.includes("Birth"));
    expect(short(f)).toContainEqual(expect.stringMatching(/^From “Checked” with an age of 75 or more \(Date of Birth\) to “Decided” it typically takes [78]\.?\d* days, otherwise \d+ hours\.$/u));
    expect(lines.filter((text) => /Birth (?:in|from|“)/u.test(text))).toEqual([]);
  });
  it("is not told once more by the quarter it was bought in", () => {
    const f = findings(ending(log(since("Purchase date", (draw) => (draw() < 0.2 ? 735 + 565 * draw() : 20 + 700 * draw()) / 365.25, (years) => ({ refused: years > 2 ? 0.7 : 0.05 })), 650, 7, 2))), lines = short(f).filter((text) => text.includes("Purchase date"));
    expect(lines).toEqual([expect.stringMatching(/^[67]\d% of the cases with Purchase date 2 years or more before “Opened” go on to “Refused”, \d% of the others\.$/u)]);
    // The ways the cases end tell it of the quarter, and of a column that has nothing to do with the dates.
    const ends = [{ name: "Closed", step: 3 }, { name: "Refused", step: 4 }], value = (column: string, name: string) => ({ by: column, column, id: name, name, words: `cases with ${column} “${name}”`, over: 100, cases: [60, 40], others: { over: 500, cases: [480, 20] }, apart: [-1, 1], side: 0 });
    const board = { ends, all: { over: 600, cases: [540, 60] }, running: 0, changes: [], values: [value("Purchase date", "Q3 2023"), value("Product", "Kettle")], told: [[0, 1], [1, 1]], together: [], periods: [] };
    const said = short({ ...f, overview: { label: "How they end", value: { rows: [], targets: [], board } } } as never);
    expect(said.filter((text) => text.includes("end with “Refused”") && /Q3 2023|Kettle/u.test(text))).toEqual([expect.stringContaining("Kettle")]);
  });
  it("is told in years of a thing bought, where no date of birth is meant", () => {
    const { readings } = dates(log(since("Purchase date", (draw) => draw() < 0.25 ? 2.05 + 1.5 * draw() : 1.95 * draw(), (years) => ({ refused: years > 2 ? 0.7 : 0.05 }))));
    expect(readings.map(({ beside }) => words(beside))).toEqual(["Purchase date 2 years or more before “Opened”"]);
  });
});

describe("round LM-C346: what changes again and again", () => {
  const teams = ["Desk", "Network", "Database", "Security"];
  /** A team that changes at `many` of six notes. */
  const handed = (many: (draw: Draw) => number, refused: (many: number) => number) => (draw: Draw): Way => {
    const times = many(draw), at = new Set<number>();
    while (at.size < times) at.add(2 + Math.floor(6 * draw()));
    let team = 0, last = -1;
    return { passed: 6, refused: refused(times), cells: (event) => { if (event !== last) { last = event; if (at.has(event)) team = (team + 1 + Math.floor(3 * draw())) % 4; } return { Team: teams[team] }; } };
  };
  const often = (draw: Draw) => { const one = draw(); return one < 0.4 ? 0 : one < 0.65 ? 1 : one < 0.8 ? 2 : one < 0.92 ? 3 : 4; };
  it("is told of a value from so many changes on", () => {
    const traces = log(handed(often, (many) => many >= 3 ? 0.5 : 0.05), 900), f = findings(traces), line = short(f).find((text) => text.includes("Team changed"))!;
    expect(line).toMatch(/^[45]\d% of the cases with Team changed 3 times or more go on to “Refused”, [3-7]% of the others\.$/u);
    expect(report(f)).toContain(line);
    expect(changes(traces).readings[0].ids.length).toBe(traces.filter(({ events }) => events.filter((event, at) => at && event.attributes!.Team !== events[at - 1].attributes!.Team).length >= 3).length);
  });
  it("is not told of a value that is another one at each step, or where nothing hangs on it", () => {
    const byStep = log((draw) => { const many = draw() < 0.3 ? 4 : 0; return { passed: many, refused: many ? 0.5 : 0.05, cells: (event) => ({ Desk: `Desk ${event}` }) }; });
    expect(changes(byStep).readings.filter(({ beside }) => beside.done === undefined)).toEqual([]);
    expect(changes(log(handed(often, () => 0.15), 900))).toEqual({ readings: [], waits: [] });
  });
  it("is told of a step done so many times, but not of one that is done at all", () => {
    const passed = (refused: (many: number) => number) => changes(log((draw) => { const many = Math.floor(5 * draw()); return { passed: many, refused: refused(many) }; }, 900)).readings.map(({ beside, step }) => `${words(beside)} > ${names[step]}`);
    expect(passed((many) => many >= 3 ? 0.5 : 0.05)).toEqual(["“Passed on” 3 times or more > Refused"]);
    expect(passed((many) => many >= 1 ? 0.5 : 0.03)).toEqual([]);
  });
  it("is told once where the value changes at a step of its own", () => {
    // There is a note of each time it is handed on, and now and then another one: how many notes there are says nearly the same.
    const traces = log((draw) => { const many = often(draw), notes = many + (draw() < 0.35 ? 1 : 0), from = 2 + (notes > many && draw() < 0.5 ? 1 : 0); let team = 0, last = -1; return { passed: notes, refused: many >= 3 ? 0.6 : 0.04, cells: (event) => { if (event !== last) { last = event; if (event >= from && event < from + many) team = (team + 1 + Math.floor(3 * draw())) % 4; } return { Team: teams[team] }; } }; }, 1200), { readings } = changes(traces);
    expect(readings.map(({ beside }) => words(beside))).toEqual(["Team changed 3 times or more"]);
  });
  it("is not told of a value that follows from the step, is each row's own, or only says how far the case is", () => {
    const own = (traces: Trace[]) => changes(traces).readings.filter(({ beside }) => beside.done === undefined);
    const second = repeated(log((draw) => { const many = draw() < 0.3 ? 1 : 0; return { passed: many, refused: many ? 0.5 : 0.04, cells: (event) => ({ Queue: many && event === 2 ? "Second line" : "Desk" }) }; }, 900));
    expect(own(second)).toEqual([]);
    const each = log((draw) => { const many = Math.floor(6 * draw()); let last = -1, value = ""; return { passed: many, refused: many >= 4 ? 0.5 : 0.04, cells: (event) => { if (event !== last) { last = event; value = `R${Math.floor(200 * draw())}`; } return { Reference: value }; } }; }, 900);
    expect(own(each)).toEqual([]);
    // Another value at two of three rows is hardly kept from one step to the next.
    const loose = repeated(log(() => ({ refused: 0, passed: 6 }), 900)), draw = draws(21), drawn = loose.map((trace) => { let value = 0, times = 0; const events = trace.events.map((event, at) => { if (at && event.activity !== 3 && draw() < 0.66) { value = (value + 1 + Math.floor(4 * draw())) % 5; times++; } return { ...event, attributes: { Team: `T${value}` } }; }); return { ...trace, events: times >= 7 && draw() < 0.7 ? [...events.slice(0, -1), { ...events.at(-1)!, activity: 4 }, events.at(-1)!] : events }; }) as Trace[];
    expect(own(drawn)).toEqual([]);
    const status = log(handed(often, (many) => many >= 3 ? 0.5 : 0.05), 900).map((trace) => ({ ...trace, events: trace.events.map((event) => ({ ...event, attributes: { "Ticket status": event.attributes!.Team } })) })) as Trace[];
    expect(own(status)).toEqual([]);
  });
  it("is not told of where it is how many events there were", () => {
    const more = log((draw) => { const many = Math.floor(8 * draw()); let team = 0, last = -1; return { passed: many, refused: many >= 5 ? 0.6 : 0.03, cells: (event) => { if (event !== last) { last = event; if (draw() < 0.35) team = (team + 1) % 4; } return { Team: teams[team] }; } }; }, 900);
    expect(changes(more).readings.filter(({ beside }) => beside.done === undefined)).toEqual([]);
    // Neither "Opened" nor "Passed on" alone, but the two together.
    const draw = draws(3), both = Array.from({ length: 900 }, (_, id) => { const one = 1 + Math.floor(5 * draw()), two = Math.floor(5 * draw()), steps = [...Array<number>(one).fill(0), ...Array<number>(two).fill(5), 2, ...(draw() < (one + two >= 7 ? 0.7 : 0.03) ? [4] : []), 3]; return { case_id: `C${id}`, attributes: {}, events: steps.map((activity, at) => ({ activity, timestamp: new Date(START + id * HOUR + at * DAY).toISOString(), attributes: {} })) }; }) as unknown as Trace[];
    expect(changes(both).readings).toEqual([]);
  });
  it("is told of a value that goes back to one it had", () => {
    const back = log((draw) => { const one = draw(), way = one < 0.3 ? [0, 1, 0] : one < 0.65 ? [0, 1, 2] : one < 0.8 ? [0, 1, 1] : [0, 0, 0], first = Math.floor(2 * draw()); return { passed: 6, refused: one < 0.3 ? 0.5 : 0.05, cells: (event) => ({ Team: teams[way[event < 3 + first ? 0 : event < 6 ? 1 : 2]] }) }; }, 900);
    expect(changes(back).readings.map(({ beside }) => words(beside))).toEqual(["Team back to an earlier one"]);
  });
  it("gives way to the steps between which it changes, unless it says more", () => {
    const traces = log(handed(often, () => 0.1), 200), own = (beside: Partial<Beside>, beyond: number) => ({ beside: { key: "Team", above: true, limit: 0, ...beside }, step: 4, cases: 60, held: 30, others: 140, othersHeld: 5, ids: Int32Array.from({ length: 60 }, (_, at) => at), beyond }) as BesideReading;
    const told = (...items: BesideReading[]) => wholly(readingSlices(traces, wholly(logCasesSlices(traces, names)), [], items)).map(({ beside }) => beside!.by);
    expect(told(own({ by: "changed", since: 1, at: 2 }, 10), own({ by: "times", limit: 1 }, 10.5))).toEqual(["changed"]);
    expect(told(own({ by: "changed", since: 1, at: 2 }, 10), own({ by: "times", limit: 3 }, 10.5))).toEqual(["times"]);
  });
  it("is said in words", () => {
    const beside = (own: Partial<Beside>): Beside => ({ key: "Due date", by: "times", above: true, limit: 2, ...own });
    expect([beside({}), beside({ limit: 1 }), beside({ limit: 4 }), beside({ by: "back", limit: 0, key: "Risk" }), beside({ key: "Passed on", done: 5 })].map(words)).toEqual(["Due date changed twice or more", "Due date changed on the way", "Due date changed 4 times or more", "Risk back to an earlier one", "“Passed on” twice or more"]);
    expect([beside({ by: "amount", unit: "day", other: "Wanted", limit: 1 }), beside({ by: "amount", unit: "month", first: null, above: false, limit: 18, under: true })].map(words)).toEqual(["Due date 1 day or more after Wanted", "Due date less than 18 months before the case began"]);
    const item = (own: Partial<Beside> | null) => ({ key: "x", ...(own ? { beside: beside(own) } : {}) }) as unknown as Reading;
    expect([[item(null)], [item({ by: "amount", unit: "day" })], [item(null), item({}), item({ by: "side", unit: "day" })]].map(readingsHeading)).toEqual(["a number read at a step", "how the dates of a case lie", "a number read at a step, how the dates of a case lie or how often a value changes"]);
    expect([...datesTold([item(null), item({}), item({ unit: "day", other: "Wanted" })])]).toEqual(["Due date", "Wanted"]);
  });
});
