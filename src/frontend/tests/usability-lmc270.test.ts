// Round LM-C270: time sheets (hours and amounts by person and month), what was decided beside a wait, since when a step comes late against its
// plan, and a chart that leaves out one line only.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { bookedSheets, bookedSlices, bookedSpec, hoursColumn } from "../src/booked-hours";
import { BookedHours } from "../src/components/BookedHours";
import { crossChart } from "../src/cross-chart";
import { ALL_LINE, type CrossTable } from "../src/cross-table";
import { casesOfLogSlices } from "../src/flat-cases";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { reportSections } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import { calendarSeconds } from "../src/timing-overview";
import type { MineraExport, Trace } from "../src/types";

/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const HOUR = 3_600_000, DAY = 24 * HOUR, MINUTE = HOUR / 60, START = Date.UTC(2025, 0, 6);
const iso = (time: number) => new Date(time).toISOString();

interface Step { step: number; at: number; from?: number; who?: string; more?: Record<string, string> }
const trace = (id: number, steps: readonly Step[], attributes: Record<string, string> = {}) => ({ case_id: `C${id}`, attributes: {}, events: steps.map(({ step, at, from, who, more }) => ({
  activity: step, resource: who ?? null, timestamp: iso(at), attributes: { ...attributes, ...more, ...(from === undefined ? {} : { start_timestamp: iso(from) }) },
})) }) as unknown as Trace;

/** All lines the report has of a log, each once. */
function report(names: readonly string[], traces: readonly Trace[]): string[] {
  const counts = names.map(() => [0, 0, 0]), edges = new Map<string, { source: number; target: number; count: number }>(), variants = new Map<string, { count: number; activities: number[] }>();
  for (const { events } of traces) {
    const steps = events.map(({ activity }) => activity as unknown as number), key = steps.join();
    steps.forEach((step, at) => {
      counts[step][0]++; if (!at) counts[step][1]++; if (at === steps.length - 1) { counts[step][2]++; return; }
      const way = `${step},${steps[at + 1]}`, edge = edges.get(way);
      if (edge) edge.count++; else edges.set(way, { source: step, target: steps[at + 1], count: 1 });
    });
    const variant = variants.get(key);
    if (variant) variant.count++; else variants.set(key, { count: 1, activities: steps });
  }
  const data = { dataset: "log", activities: names.map((name, at) => ({ name, count: counts[at][0], start_count: counts[at][1], end_count: counts[at][2] })), edges: [...edges.values()], trace_count: traces.length, event_count: traces.reduce((all, { events }) => all + events.length, 0), variants: [...variants.values()].sort((a, b) => b.count - a.count), resources: { resources: [] } } as unknown as MineraExport;
  const found = wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never));
  return [...new Set(reportSections(found).flatMap(({ blocks }) => blocks.flatMap((block) => block.kind === "list" ? block.items.map((item) => plainText(item)) : [])))];
}


describe("round LM-C270: a time sheet", () => {
  const names = ["Draft", "Call", "Review"], PEOPLE = ["Doyle", "Roth", "Kaur"];
  /** Entries of a law firm over six months, each with its day, person, hours and amount; and what they come to, added up by hand. */
  const sheet = (column = "Hours", write = (hours: number) => String(hours)) => {
    const draw = dice(31), hours = PEOPLE.map(() => new Array<number>(6).fill(0));
    const traces = Array.from({ length: 300 }, (_, id) => trace(id, Array.from({ length: 1 + id % 3 }, (_entry, at) => {
      const day = START + Math.floor(id * 0.55 + at) * DAY, who = Math.floor(3 * draw()), took = (1 + Math.floor(12 * draw())) / 4;
      hours[who][new Date(day).getUTCMonth()] += took;
      return { step: Math.floor(3 * draw()), at: day, who: PEOPLE[who], more: { [column]: write(took), Amount: String(took * 200) } };
    })));
    return { traces, hours };
  };
  const add = (traces: readonly Trace[]) => wholly(bookedSlices(wholly(casesOfLogSlices(traces, names)), UTC_CLOCK, calendarSeconds))!;

  it("adds up the hours and amounts of each person in each month", () => {
    const { traces, hours } = sheet(), booked = add(traces), [time, money] = booked.measures;
    expect(hoursColumn(traces)?.sheet).toBe(true);
    expect(booked.unit).toBe("month");
    expect(booked.periods).toHaveLength(6);
    expect(booked.measures.map(({ label }) => label)).toEqual(["Hours", "Amount"]);
    booked.people.forEach((name, who) => hours[PEOPLE.indexOf(name)].forEach((own, month) => {
      expect(time.cells[who * 6 + month] / 3600).toBeCloseTo(own, 6);
      expect(money.cells[who * 6 + month]).toBeCloseTo(own * 200, 6);
    }));
    expect(time.total / 3600).toBeCloseTo(hours.flat().reduce((all, own) => all + own, 0), 6);
    // Those with the most hours come first, and the file holds numbers to go on with.
    expect([...time.byPerson]).toEqual([...time.byPerson].sort((a, b) => b - a));
    const [first] = bookedSheets(booked);
    expect(first.columns.map(({ header }) => header).slice(0, 2)).toEqual(["Person", "Entries"]);
    expect([...first.rows].at(-1)!.at(-1)).toBeCloseTo(time.total / 3600, 6);
  });
  it("reads hours written in minutes, or as a clock would", () => {
    const total = add(sheet().traces).measures[0].total;
    expect(add(sheet("Minutes", (hours) => String(60 * hours)).traces).measures[0].total).toBeCloseTo(total, 3);
    expect(add(sheet("Duration", (hours) => `${String(Math.floor(hours)).padStart(2, "0")}:${String(60 * (hours % 1)).padStart(2, "0")}:00`).traces).measures[0].total).toBeCloseTo(total, 3);
  });
  it("is told first, and stands on Resources and first in Tables", () => {
    const { traces } = sheet(), lines = report(names, traces), told = lines.filter((line) => /hours by 3 people/.test(line));
    expect(told).toHaveLength(1);
    expect(told[0]).toMatch(/^[\d,]+ hours by 3 people: \w+ \d+%, \w+ \d+% and \w+ \d+%\. Typically [\d,.]+ a month, most in \w{3} 2025: [\d,.]+\.$/);
    const data = { dataset: "log", activities: names.map((name) => ({ name })), event_count: 600, trace_count: 300 } as unknown as MineraExport;
    const shown = (sheetOnly: boolean) => renderToStaticMarkup(createElement(BookedHours, { data, traces, sheet: sheetOnly }));
    expect(shown(true)).toContain("Hours by person and month");
    expect(shown(true)).toContain("Split it by something else in Tables");
    expect(shown(false)).toBe("");
    const booked = add(traces);
    expect(bookedSpec(booked, booked.measures[0])).toMatchObject({ count: "steps", rows: "done:month", columns: "step:who", show: "booked" });
  });
  it("is no log without hours or people", () => {
    const { traces } = sheet("Room", (hours) => `R${hours * 4}`);
    expect(hoursColumn(traces)).toBeNull();
    expect(add(traces)).toBeNull();
    expect(report(names, traces).some((line) => /hours by \d+ people/.test(line))).toBe(false);
  });
});

describe("round LM-C270: a chart that leaves out one line", () => {
  it("names it", () => {
    const people = ["Ana", "Ben", "Cem", "Dora", "Eli", "Finn", "Gus"], months = ["Jan 2025", "Feb 2025", "Mar 2025"], cell = (value: number) => ({ value, cases: value, of: value }), sums = people.map((_, at) => 10 + at);
    const row = (times: number) => [...sums.map((own) => cell(times * own)), cell(times * sums.reduce((all, own) => all + own, 0))];
    const cross = { figure: { how: "cases" }, rows: [...months, "All"].map((name) => ({ id: name === "All" ? ALL_LINE : name, name })), columns: [...people, "All"].map((name) => ({ id: name === "All" ? ALL_LINE : name, name })), inOrder: [true, false], overlap: [false, false], cells: [1, 1, 1, 3].map(row) } as unknown as CrossTable;
    expect(crossChart(cross)!.series.map(({ name }) => name).sort()).toEqual(people);
  });
});

describe("round LM-C270: a step that was decided on beside the wait", () => {
  const names = ["Returned", "Checked", "Cleaned", "Damage noted", "Survey made", "Closed"];
  /** Rental cars: damage is noted soon after the check, whenever the car is cleaned, and always brings a survey: where the car waited long for its cleaning, it was noted before that. */
  const draw = dice(37), cars = Array.from({ length: 2000 }, (_, id) => {
    const start = START + id * 3 * HOUR, damaged = draw() < 0.25, cleaned = (draw() < 0.5 ? 0.1 + 0.4 * draw() : 2 + 3 * draw()) * HOUR, noted = (0.2 + 0.7 * draw()) * HOUR;
    return trace(id, [{ step: 0, at: start - HOUR }, { step: 1, at: start }, { step: 2, at: start + cleaned }, ...(damaged ? [{ step: 3, at: start + noted }, { step: 4, at: start + 30 * HOUR }] : []), { step: 5, at: start + 40 * HOUR }].sort((a, b) => a.at - b.at));
  });
  it("is no outcome of it", () => {
    expect(report(names, cars).filter((line) => line.startsWith("When “Cleaned”") && line.includes("Survey made"))).toEqual([]);
  });
});

describe("round LM-C270: since when a step comes late", () => {
  const names = ["Landed", "Boarding", "Left"];
  /** Turnarounds of a year: Norda's boarding is late in `since` of its flights from October on, in 8% before; the others' in 8% (`others` from October on). */
  const flights = (seed: number, since: number, others = 0.08) => { const draw = dice(seed); return Array.from({ length: 3000 }, (_, id) => {
    const planned = START + id * 2.8 * HOUR, airline = ["Norda", "Condair", "Bluejet"][id % 3], october = planned >= Date.UTC(2025, 9, 1), late = draw() < (!october ? 0.08 : airline === "Norda" ? since : others);
    return trace(id, names.map((_name, step) => { const due = planned + step * 0.5 * HOUR; return { step, at: due + (step === 1 && late ? 20 + 9 * draw() : 4 * draw()) * MINUTE, more: { Scheduled: iso(due) } }; }), { Airline: airline });
  }); };
  const line = (traces: readonly Trace[]) => report(names, traces).filter((text) => text.startsWith("“Boarding” is more than"));

  it("is told of the ones it changed for", () => {
    expect(line(flights(41, 0.4))).toEqual([expect.stringMatching(/With Airline “Norda” that is 1\d%, with the others \d%\. Since Oct 2025 it is (3[5-9]|4[0-5])% there, ([6-9]|1[01])% before\./)]);
  });
  it("is told of all cases where it changed for all", () => {
    expect(line(flights(43, 0.4, 0.4))).toEqual([expect.stringMatching(/ Since Oct 2025 it is (3[5-9]|4[0-5])%(?: in all cases)?, ([6-9]|1[01])% before\./)]);
  });
  it("is not told by luck", () => {
    const told = Array.from({ length: 12 }, (_, at) => line(flights(101 + 2 * at, 0.08))).flat();
    expect(told.length).toBeGreaterThan(8);
    expect(told.filter((text) => text.includes("Since"))).toEqual([]);
  });
});
