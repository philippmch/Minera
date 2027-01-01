// Round LM-C347: two times of a day held against each other, a planned time against when the step was done, a time shortly before the case began, and such a time as a column.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AddedColumn } from "../src/added-columns";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { besideColumn } from "../src/beside-column";
import { AddedColumnsContext, AsColumnButton } from "../src/components/AddedColumns";
import { AddColumnForm } from "../src/components/AddColumnForm";
import { plainText } from "../src/log-parts";
import { logCasesSlices } from "../src/over-time";
import { readingsHeading, datesTold, type Reading } from "../src/readings";
import { inShort, reportSections, type ReportFindings } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import { showTimeColumns } from "../src/time-columns";
import { besideSlices, besideWords, type Beside } from "../src/two-numbers";
import type { Trace } from "../src/types";

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR, START = Date.UTC(2025, 0, 6, 8);
const draws = (seed: number) => () => { seed = seed + 0x6d2b79f5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const names = ["Opened", "Checked", "Seen", "Closed", "Refused"];
type Draw = () => number;
type Form = "iso" | "us" | "german" | "zoned";
const two = (value: number) => String(value).padStart(2, "0");
/** A moment to the minute, or its time of day alone. */
const at = (time: number, form: Form = "iso") => { const d = new Date(time), [y, m, day, hour, minute] = [d.getUTCFullYear(), two(d.getUTCMonth() + 1), two(d.getUTCDate()), d.getUTCHours(), two(d.getUTCMinutes())];
  return form === "iso" ? `${y}-${m}-${day} ${two(hour)}:${minute}` : form === "zoned" ? `${y}-${m}-${day}T${two(hour)}:${minute}:00Z` : form === "german" ? `${day}.${m}.${y} ${two(hour)}:${minute}` : `${m}/${day}/${y} ${hour % 12 || 12}:${minute} ${hour < 12 ? "AM" : "PM"}`; };
const clock = (time: number) => at(time).slice(11);
/** Cases that go Opened, Checked, Seen, Closed, some Refused before it: when each of the first three is done, and what every event carries. */
interface Way { times: readonly [number, number, number]; cells: Record<string, string> | ((step: number) => Record<string, string>); refused: number; closed?: number; }
function log(way: (draw: Draw, day: number, id: number) => Way, size = 600, seed = 5): Trace[] {
  const draw = draws(seed);
  return Array.from({ length: size }, (_, id) => {
    const day = START + id * 5 * HOUR, { times, cells, refused, closed = 20 * HOUR } = way(draw, day, id), steps = [0, 1, 2, ...(draw() < refused ? [4] : []), 3];
    let time = 0;
    return { case_id: `C${id}`, attributes: {}, events: steps.map((activity, place) => { time = place < 3 ? times[place] : time + (activity === 3 ? closed : 20 * HOUR) * (0.6 + 0.8 * draw()); return { activity, timestamp: new Date(time).toISOString(), attributes: typeof cells === "function" ? cells(activity) : cells }; }) } as unknown as Trace;
  });
}
function findings(traces: readonly Trace[]): ReportFindings {
  const variants = new Map<string, number>();
  for (const { events } of traces) { const path = events.map(({ activity }) => activity).join(); variants.set(path, (variants.get(path) ?? 0) + 1); }
  const data = { dataset: "x.csv", trace_count: traces.length, event_count: traces.reduce((sum, { events }) => sum + events.length, 0), edges: [], performance: { edges: [] }, resources: { resources: [] }, traces,
    activities: names.map((name, step) => ({ name, count: traces.length, start_count: step ? 0 : traces.length, end_count: step === 3 ? traces.length : 0, rework_cases: 0 })), variants: [...variants].sort((a, b) => b[1] - a[1]).map(([path, count]) => ({ count, activities: path.split(",").map(Number) })) };
  return wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never)) as ReportFindings;
}
const seconds = (from: number, to: number) => (to - from) / 1000;
const dates = (traces: Trace[]) => wholly(besideSlices(traces, wholly(logCasesSlices(traces, names)), attributeBreakdowns(traces), seconds));
const words = (beside: Beside) => besideWords(beside, names).join("");
const told = (traces: Trace[]) => dates(traces).readings.map(({ beside, step }) => `${words(beside)} > ${names[step]}`);
const short = (f: ReportFindings) => inShort(f).shown.map(({ text }) => plainText(text));
const report = (f: ReportFindings) => reportSections(f).flatMap(({ blocks }) => blocks).flatMap((block) => block.kind === "list" ? block.items.map((item) => typeof item === "string" ? item : plainText(item)) : block.kind === "text" ? [plainText(block.text)] : []);
/** Minutes late: a quarter of them 30 or more, the others up to 20. */
const lateness = (draw: Draw) => draw() < 0.25 ? 30 + Math.floor(50 * draw()) : Math.floor(21 * draw()) - 3;
/** A visit booked days before, for a quarter of an hour. */
const visit = (draw: Draw, day: number) => { const planned = day + Math.floor(20 * draw()) * 15 * MINUTE, late = lateness(draw), begun = planned + late * MINUTE; return { planned, late, begun, booked: planned - (4 + 9 * draw()) * DAY }; };
/** Seen some minutes after it began: "Started" says when that was. */
const clinic = (form: Form = "iso", more: (late: number) => Record<string, string> = () => ({})) => (draw: Draw, day: number): Way => { const { planned, late, begun, booked } = visit(draw, day); return { times: [booked, planned - (3 + 20 * draw()) * MINUTE, begun + (8 + 20 * draw()) * MINUTE], cells: { Appointment: at(planned, form), Started: at(begun, form), ...more(late) }, refused: late >= 30 ? 0.5 : 0.04 }; };

describe("round LM-C347: two times of a day", () => {
  it("are held against each other to the minute, however they are written", () => {
    for (const form of ["iso", "us", "german", "zoned"] as const) expect(told(log(clinic(form)))).toEqual(["Started 30 minutes or more after Appointment > Refused"]);
  });
  it("are told of in short and in the report, with the very cases", () => {
    const traces = log(clinic()), f = findings(traces), line = short(f).find((text) => text.includes("Appointment"))!;
    expect(line).toMatch(/^[45]\d% of the cases with Started 30 minutes or more after Appointment go on to “Refused”, [2-7]% of the others\.$/u);
    expect(report(f)).toContain(line);
    expect(report(f)).toContain("What comes of cases by how the dates and times of a case lie:");
    const over = traces.filter(({ events: [{ attributes }] }) => Date.parse(`${attributes!.Started}Z`) - Date.parse(`${attributes!.Appointment}Z`) >= 30 * MINUTE);
    expect(inShort(f).shown.find(({ text }) => plainText(text) === line)!.cases?.count).toBe(over.length);
    // Nor do the ways the cases end tell it of a column that says the time between the two.
    const ends = [{ name: "Closed", step: 3 }, { name: "Refused", step: 4 }], value = (column: string, name: string) => ({ by: column, column, id: name, name, words: `cases with ${column} “${name}”`, over: 100, cases: [60, 40], others: { over: 500, cases: [480, 20] }, apart: [-1, 1], side: 0 });
    const board = { ends, all: { over: 600, cases: [540, 60] }, running: 0, changes: [], values: [value("Delay", "30 or more"), value("Product", "Kettle")], told: [[0, 1], [1, 1]], together: [], periods: [] };
    expect(short({ ...f, also: ["Delay"], overview: { label: "How they end", value: { rows: [], targets: [], board } } } as never).filter((text) => /Delay|Kettle/u.test(text))).toEqual([expect.stringContaining("Kettle")]);
    // How long after "Checked" they are seen says the same of the same cases.
    expect(short(f).filter((text) => text.includes("“Refused”") && text.includes("go on to"))).toEqual([line]);
  });
  it("are told of without their days, also past midnight", () => {
    const night = (draw: Draw, day: number): Way => { const { planned, late, begun, booked } = visit(draw, Math.floor(day / DAY) * DAY + 19 * HOUR + Math.floor(3 * draw()) * 15 * MINUTE); return { times: [booked, planned - 9 * HOUR, begun + (30 + 300 * draw()) * MINUTE], cells: { "Time agreed": clock(planned), "Time begun": clock(begun) }, refused: late >= 30 ? 0.5 : 0.04 }; };
    const traces = log(night), { readings } = dates(traces);
    expect(readings.map(({ beside }) => words(beside))).toEqual(["Time begun 30 minutes or more after Time agreed"]);
    expect(readings[0].beside.clock).toBe(true);
    expect(traces.some(({ events: [{ attributes }] }) => attributes!["Time begun"]! < "02" && attributes!["Time agreed"]! > "22")).toBe(true);
  });
  it("are told of in hours where they lie hours apart, and in days where they have no time of day", () => {
    const hours = (written: (time: number) => string) => log((draw, day) => { const gap = draw() < 0.25 ? 12.1 + 20 * draw() : 1 + 10 * draw(), found = day - Math.floor(draw() * 6) * DAY, told = found + gap * HOUR; return { times: [told + 3 * DAY, told + 4 * DAY, told + 5 * DAY], cells: { "Seen at": written(found), "Told at": written(told) }, refused: gap > 12 ? 0.6 : 0.04 }; });
    expect(told(hours((time) => at(time)))).toEqual(["Told at 12 hours or more after Seen at > Refused"]);
    expect(told(hours((time) => at(time).slice(0, 10))).filter((text) => /hour|minute/u.test(text))).toEqual([]);
  });
  it("are left alone where a number of the log says the time between, and nothing hangs on them", () => {
    expect(told(log(clinic("iso", (late) => ({ "Minutes waited": String(late) })))).filter((text) => text.includes("Appointment"))).toEqual([]);
    for (const seed of [1, 2, 3]) expect(dates(log((draw, day) => ({ ...clinic()(draw, day), refused: 0.15 }), 600, seed))).toMatchObject({ readings: [], waits: [] });
  });
  it("are told of beside a number of which nothing is told: a delay, and a time the reader added", () => {
    const delayed = log(clinic("iso", (late) => ({ Delay: String(late) })));
    expect(told(delayed)).toEqual(["Started 30 minutes or more after Appointment > Refused"]);
    expect(dates(delayed).also).toEqual(["Delay"]);
    try {
      showTimeColumns({ times: ["Appointment to Started (minutes)"], judged: [], between: [], ways: [] });
      const added = log(clinic("iso", () => ({}))).map((trace) => ({ ...trace, attributes: { "Appointment to Started (minutes)": String((Date.parse(`${trace.events[0].attributes!.Started}Z`) - Date.parse(`${trace.events[0].attributes!.Appointment}Z`)) / MINUTE) } })) as Trace[];
      expect(told(added)).toEqual(["Started 30 minutes or more after Appointment > Refused"]);
      expect(dates(added).also).toEqual(["Appointment to Started (minutes)"]);
    } finally { showTimeColumns(undefined); }
  });
  it("say nothing of how long it takes until the later of them", () => {
    // Who is seen late waits from "Checked" on for just that long.
    expect(dates(log((draw, day) => ({ ...clinic()(draw, day), refused: 0.1 }))).waits).toEqual([]);
  });
  it("say nothing of it by their time of day alone either, nor of who was early and waits for his time", () => {
    expect(dates(log((draw, day) => { const { planned, late, begun, booked } = visit(draw, day); return { times: [booked, planned - 5 * HOUR, begun + 240 * MINUTE], cells: { "Time agreed": clock(planned), "Time begun": clock(begun + (late >= 30 ? 3 * HOUR : 0)) }, refused: 0.1 }; })).waits).toEqual([]);
    const early = log((draw, day) => { const { planned, booked } = visit(draw, day), ahead = draw() < 0.25 ? 30 + 40 * draw() : 10 * draw(), came = planned - ahead * MINUTE; return { times: [booked, came - 2 * MINUTE, came + 2 * MINUTE], cells: { Appointment: at(planned), Arrival: at(came) }, refused: 0, closed: ahead >= 30 ? 90 * HOUR : 20 * HOUR }; });
    expect(dates(early).waits).toEqual([]);
  });
  it("say nothing of how long it takes where both were planned: a longer plan takes longer", () => {
    const planned = log((draw, day) => { const from = day + 5 * DAY + Math.floor(20 * draw()) * 15 * MINUTE, long = draw() < 0.25 ? 8 : 1 + Math.floor(3 * draw()); return { times: [day, day + DAY, from - DAY], cells: { "Planned start": at(from), "Planned end": at(from + long * HOUR) }, refused: 0, closed: long === 8 ? 90 * HOUR : 20 * HOUR }; });
    expect(dates(planned)).toMatchObject({ readings: [], waits: [] });
  });
  it("are told of by what was done, not by what was planned, also where most come before it", () => {
    const before = log((draw, day) => { const { planned, booked } = visit(draw, day), off = draw() < 0.25 ? 20 + Math.floor(50 * draw()) : -5 - Math.floor(25 * draw()), came = planned + off * MINUTE; return { times: [booked, planned - 2 * HOUR, came + (5 + 9 * draw()) * MINUTE], cells: { Appointment: at(planned), Arrival: at(came) }, refused: off > 0 ? 0.5 : 0.04 }; });
    expect(told(before)).toEqual([expect.stringMatching(/^Arrival (?:\d+ minutes or more )?after Appointment > Refused$/u)]);
  });
  it("are told of by the wait that follows where one does", () => {
    const { waits } = dates(log((draw, day) => { const { planned, late, begun, booked } = visit(draw, day); return { times: [booked, planned - 10 * MINUTE, begun + 5 * MINUTE], cells: { Appointment: at(planned), Started: at(begun) }, refused: 0, closed: late >= 30 ? 90 * HOUR : 20 * HOUR }; }));
    expect(waits.map(({ beside, step, other }) => [words(beside), names[step!], names[other!]])).toEqual([["Started 30 minutes or more after Appointment", "Seen", "Closed"]]);
  });
});

describe("round LM-C347: a planned time and when it was done", () => {
  const promised = (key: string, cells: (planned: number) => string, way: Partial<Way> = {}) => (draw: Draw, day: number): Way => { const { planned, late, booked } = visit(draw, day); return { times: [booked, planned - (60 + 30 * draw()) * MINUTE, planned + late * MINUTE], cells: { [key]: cells(planned) }, refused: late >= 30 ? 0.5 : 0.04, ...way }; };
  it("is told of by the step that came too late", () => {
    const traces = log(promised("promisedAt", at)), f = findings(traces);
    expect(told(traces)).toEqual(["“Seen” 30 minutes or more after promisedAt > Refused"]);
    expect(short(f)).toContainEqual(expect.stringMatching(/^[45]\d% of the cases with “Seen” 30 minutes or more after promisedAt go on to “Refused”, [2-7]% of the others\.$/u));
  });
  it("is told of where it is a time of day alone", () => {
    expect(told(log(promised("Planned start", clock)))).toEqual(["“Seen” 30 minutes or more after Planned start > Refused"]);
  });
  it("is told of by a time of day at which something else was done days before", () => {
    const booked = (draw: Draw, day: number): Way => { const way = promised("Planned start", clock)(draw, day), late = lateness(draw), planned = way.times[2] - late * MINUTE, hour = Math.round(planned / (15 * MINUTE)) * 15 * MINUTE; return { ...way, times: [hour - 6 * DAY, hour - HOUR, hour + late * MINUTE], cells: { "Planned start": clock(hour) }, refused: late >= 30 ? 0.5 : 0.04 }; };
    expect(told(log(booked))).toEqual(["“Seen” 30 minutes or more after Planned start > Refused"]);
  });
  it("is told of on the log's own clock where the column is written on another", () => {
    const local = log(promised("promisedAt", (time) => at(time, "zoned"))).map((trace) => ({ ...trace, events: trace.events.map((event) => ({ ...event, timestamp: `${new Date(Date.parse(event.timestamp!) + 2 * HOUR).toISOString().slice(0, 19)}+02:00` })) })) as Trace[];
    expect(told(local)).toEqual(["“Seen” 30 minutes or more after promisedAt > Refused"]);
  });
  it("is left alone where a column says how late it was", () => {
    const traces = log((draw, day) => { const { planned, late, booked } = visit(draw, day); return { times: [booked, planned - 60 * MINUTE, planned + late * MINUTE], cells: { promisedAt: at(planned), "Minutes after": String(late) }, refused: late >= 30 ? 0.5 : 0.04 }; });
    expect(told(traces).filter((text) => text.includes("promisedAt"))).toEqual([]);
  });
  it("is not told of where the step merely came early, by days", () => {
    const early = log((draw, day) => { const ahead = draw() < 0.25 ? 12 + Math.floor(9 * draw()) : Math.floor(8 * draw()), due = day + 30 * DAY; return { times: [day, day + DAY, due - ahead * DAY], cells: { "Due date": at(due).slice(0, 10) }, refused: ahead >= 12 ? 0.5 : 0.04 }; });
    expect(dates(early).readings.filter(({ beside }) => beside.when !== undefined)).toEqual([]);
  });
});

describe("round LM-C347: a time before the case began", () => {
  it("is told of in hours", () => {
    const traces = log((draw, day) => { const before = draw() < 0.25 ? 6.2 + 12 * draw() : 0.5 + 5 * draw(); return { times: [day, day + DAY, day + 2 * DAY], cells: { "Collected at": at(day - before * HOUR) }, refused: before > 6 ? 0.5 : 0.04 }; });
    expect(told(traces)).toEqual(["Collected at 6 hours or more before “Opened” > Refused"]);
  });
  it("is told of beside a delay as well, and of those born before 1970", () => {
    const traces = log((draw, day) => { const before = draw() < 0.25 ? 6.2 + 12 * draw() : 0.5 + 5 * draw(); return { times: [day, day + DAY, day + 2 * DAY], cells: { "Collected at": at(day - before * HOUR), Delay: before.toFixed(2) }, refused: before > 6 ? 0.5 : 0.04 }; });
    expect(told(traces)).toEqual(["Collected at 6 hours or more before “Opened” > Refused"]);
    const old = log((draw, day) => { const age = draw() < 0.25 ? 85.1 + 10 * draw() : 60 + 24.5 * draw(); return { times: [day, day + DAY, day + 2 * DAY], cells: { "Date of Birth": at(day - age * 365.25 * DAY).slice(0, 10) }, refused: age > 85 ? 0.5 : 0.04 }; });
    expect(told(old)).toEqual(["an age of 85 or more (Date of Birth) > Refused"]);
  });
  it("is an age, of which the year of birth says nothing more where a column holds it", () => {
    const born = (more: (age: number) => Record<string, string>) => log((draw, day) => { const age = draw() < 0.25 ? 75.1 + 18 * draw() : 20 + 54 * draw(); return { times: [day, day + DAY, day + 2 * DAY], cells: { "Date of Birth": at(day - age * 365.25 * DAY).slice(0, 10), ...more(age) }, refused: age > 75 ? 0.5 : 0.04 }; });
    expect(told(born(() => ({})))).toEqual(["an age of 75 or more (Date of Birth) > Refused"]);
    const aged = dates(born((age) => ({ Age: String(Math.floor(age)) })));
    expect(aged.readings).toEqual([]);
    expect(aged.also).toEqual(["Date of Birth"]);
    expect([...datesTold([], aged.also)]).toEqual(["Date of Birth"]);
  });
});

describe("round LM-C347: in words", () => {
  const beside = (own: Partial<Beside>): Beside => ({ key: "Arrival", by: "amount", above: true, limit: 15, unit: "minute", ...own });
  it("says minutes, hours and the step", () => {
    expect([beside({ other: "Window" }), beside({ other: "Window", limit: 120 }), beside({ other: "Window", limit: 1, unit: "hour", above: false, under: true }), beside({ when: 2, above: false }), beside({ when: 2, by: "side", above: false }), beside({ when: 2, by: "side" })].map(words))
      .toEqual(["Arrival 15 minutes or more after Window", "Arrival 2 hours or more after Window", "Arrival less than 1 hour before Window", "“Seen” 15 minutes or more before Arrival", "“Seen” before Arrival", "“Seen” after Arrival"]);
    expect(besideWords(beside({ when: 2 }), names, true, 2).join("")).toBe("Arrival 15 minutes or more before it");
  });
  it("heads the list by what it is about", () => {
    const item = (own: Partial<Beside>) => ({ key: "x", beside: beside(own) }) as unknown as Reading;
    expect([[item({})], [item({ unit: "day" })], [item({ unit: "day", when: 1 })]].map(readingsHeading)).toEqual(["how the dates and times of a case lie", "how the dates of a case lie", "how the dates and times of a case lie"]);
  });
});

describe("round LM-C347: as a column", () => {
  afterEach(() => vi.unstubAllGlobals());
  const beside = (own: Partial<Beside>): Beside => ({ key: "Started", other: "Appointment", by: "amount", above: true, limit: 30, unit: "minute", ...own }), key = (name: string) => name === "Born" ? "case:Born" : name;
  const time = (from: object, to: object, unit: number, unitName: string) => ({ sign: "+", kind: "time", from, to, unit, unitName }), column = (name: string) => ({ kind: "column", name }), step = (name: string) => ({ kind: "step", name });
  it("is the time from the earlier to the later", () => {
    expect(besideColumn(beside({}), names, key)).toEqual({ name: "Appointment to Started (minutes)", kind: "number", terms: [time(column("Appointment"), column("Started"), 60, "minutes")] });
    expect(besideColumn(beside({ above: false, limit: 180 }), names, key)).toEqual({ name: "Started to Appointment (hours)", kind: "number", terms: [time(column("Started"), column("Appointment"), 3600, "hours")] });
    expect(besideColumn(beside({ other: undefined, when: 2, above: true }), names, key)).toMatchObject({ name: "Started to Seen (minutes)", terms: [{ from: column("Started"), to: step("Seen") }] });
    expect(besideColumn(beside({ other: undefined, first: 0, above: false, unit: "day", limit: 3 }), names, key)).toMatchObject({ name: "Started to Opened (days)", terms: [{ from: column("Started"), to: { kind: "start" }, unit: 86400 }] });
  });
  it("is an age, or one number less another", () => {
    expect(besideColumn(beside({ key: "Born", other: undefined, first: null, above: false, unit: "year", limit: 75 }), names, key)).toEqual({ name: "Age", kind: "number", terms: [time(column("case:Born"), { kind: "start" }, 86400, "days"), { sign: "/", kind: "constant", number: 365.25 }] });
    expect(besideColumn(beside({ key: "Born", other: undefined, first: null, above: false, unit: "month", limit: 18 }), names, key)?.name).toBe("Age in months");
    expect(besideColumn(beside({ key: "Bought", other: undefined, first: null, above: false, unit: "year", limit: 2 }), names, key)?.name).toBe("Years from Bought to the start");
    expect(besideColumn(beside({ key: "Invoiced", other: "Ordered", unit: undefined, limit: 0, by: "side" }), names, key)).toEqual({ name: "Invoiced less Ordered", kind: "number", terms: [{ sign: "+", kind: "value", key: "Invoiced" }, { sign: "-", kind: "value", key: "Ordered" }] });
    expect(besideColumn(beside({ key: "Invoiced", other: "Ordered", unit: undefined, limit: 5, above: false }), names, key)?.name).toBe("Ordered less Invoiced");
  });
  it("is not offered of what no column can say", () => {
    for (const own of [{ by: "times" }, { by: "back" }, { by: "changed", unit: undefined, since: 1, at: 2 }, { clock: true }, { unit: undefined, other: undefined, since: 0, at: 2 }] as Partial<Beside>[]) expect(besideColumn(beside(own), names, key)).toBeNull();
  });
  it("is a click beside the finding, until the column is there", () => {
    const own = besideColumn(beside({}), names, key)!, show = (columns: AddedColumn[] | null, of: AddedColumn | null = own) => renderToStaticMarkup(createElement(AddedColumnsContext.Provider, { value: columns && { columns, busy: false, onForm: vi.fn(), onRemove: vi.fn() } }, createElement(AsColumnButton, { column: of })));
    expect(show([])).toContain("As a column…");
    expect(show([{ ...own, name: "Late by" }])).toBe("");
    expect(show([{ ...own, terms: [] } as AddedColumn])).toContain("As a column…");
    expect([show(null), show([], null)]).toEqual(["", ""]);
  });
  it("opens the form filled in, for a new column", () => {
    const markup = renderToStaticMarkup(createElement(AddColumnForm, { suggested: besideColumn(beside({}), names, key)!, filters: {}, activities: names, attributes: [], caseAttributes: [], resources: [], stats: [], withStarts: async (filters: never) => filters, onDone: vi.fn(), onCancel: vi.fn() } as never));
    expect(markup).toContain("Appointment to Started (minutes)");
    expect(markup).not.toContain("Change the column");
  });
});
