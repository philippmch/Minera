// Round LM-C289: lists of a day and times of day beside a timetable, what comes of who asks late for a date, waits for a timetable, what comes of the few with "yes", and what has a line in short.
import { describe, expect, it } from "vitest";
import { calendarSeconds } from "../src/calendar-seconds";
import { FILTER_NAMES } from "../src/case-groups";
import { compareSlices } from "../src/compare";
import { milestoneColumns } from "../src/csv-milestones";
import { casesOfLogSlices } from "../src/flat-cases";
import { plainText } from "../src/log-parts";
import { besideTheRest, inShort, reportSections, type ReportSection } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import type { MineraExport, Trace } from "../src/types";
/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2025, 0, 6), END = Date.UTC(2025, 11, 14);
const iso = (time: number) => new Date(time).toISOString();

interface Step { step: number; at: number; who?: string }
const trace = (id: number, steps: readonly Step[], attributes: Record<string, string> = {}) => ({ case_id: `C${id}`, attributes: {}, events: [...steps].sort((a, b) => a.at - b.at).map(({ step, at, who }) => ({ activity: step, resource: who ?? null, timestamp: iso(at), attributes })) }) as unknown as Trace;

/** What is found out about a log. */
function foundIn(names: readonly string[], traces: readonly Trace[]) {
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
  const data = { dataset: "log", activities: names.map((name, at) => ({ name, count: counts[at][0], start_count: counts[at][1], end_count: counts[at][2] })), edges: [...edges.values()], trace_count: traces.length, event_count: traces.reduce((all, { events }) => all + events.length, 0), variants: [...variants.values()].sort((a, b) => b.count - a.count), resources: { resources: [...new Set(traces.flatMap(({ events }) => events.flatMap(({ resource }) => resource ? [resource] : [])))].map((name) => ({ name, event_count: 100 })) } } as unknown as MineraExport;
  return wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never));
}
const linesOf = (sections: readonly ReportSection[]) => [...new Set(sections.flatMap(({ blocks }) => blocks.flatMap((block) => block.kind === "list" ? block.items.map((item) => plainText(item)) : block.kind === "text" ? [plainText(block.text)] : [])))];
/** All lines the report has of a log, each once. */
const report = (names: readonly string[], traces: readonly Trace[]) => linesOf(reportSections(foundIn(names, traces)));

type Made = { steps: [string, number, string?][]; more: Record<string, string> };
const until = (names: readonly string[], cases: readonly Made[], end = END) => cases.flatMap(({ steps, more }, id) => { const own = steps.filter(([, at]) => at <= end).map(([name, at, who]) => ({ step: names.indexOf(name), at, who })); return own.length ? [trace(id, own, more)] : []; });

/** Around `middle`, now and then far longer, as waits are. */
const wait = (middle: number, luck: () => number, wide = 0.4) => middle * Math.exp(wide * Math.sqrt(-2 * Math.log(luck())) * Math.cos(2 * Math.PI * luck()));
const pick = <T,>(list: readonly T[], luck: () => number) => list[Math.floor(list.length * luck())];
const inBrief = (names: readonly string[], cases: readonly Made[]) => inShort(foundIn(names, until(names, cases))).shown.map(({ text, cases: kept }) => ({ line: plainText(text), kept }));

describe("round LM-C289: a date and a time of day per step, beside a timetable", () => {
  const clock = (minutes: number) => { const at = ((Math.round(minutes) % 1440) + 1440) % 1440; return `${String(Math.floor(at / 60)).padStart(2, "0")}:${String(at % 60).padStart(2, "0")}`; };
  const day = (luck: () => number) => iso(START + Math.floor(300 * luck()) * DAY).slice(0, 10), between = (from: number, to: number, luck: () => number) => from + Math.floor((to - from + 1) * luck());
  const read = (names: readonly string[], row: (id: number, luck: () => number) => string[], rows = 400) => { const luck = dice(211), found = milestoneColumns(names, Array.from({ length: rows }, (_, id) => row(id, luck))); return found && { ...found, steps: found.dates.filter(({ step }) => step).map(({ name }) => name), kept: found.dates.filter(({ step }) => !step).map(({ name, why }) => `${name}: ${why}`) }; };

  it("a ferry's sailing is kept as a column, its steps are read, also those few have and the one with its own day", () => {
    const found = read(["Ticket", "Route", "Departure", "Booked at", "Sailing date", "Checked in", "Loaded", "Sailed", "Unloaded", "Left behind"], (id, luck) => {
      const sails = pick([390, 660, 975, 1410], luck), sailing = START + (20 + Math.floor(280 * luck())) * DAY, checked = sails - between(20, 70, luck), behind = id % 50 === 7;
      return [`V${id}`, pick(["Nes", "Vik"], luck), clock(sails), iso(sailing - between(1, 15, luck) * DAY + between(400, 1200, luck) * 60_000).slice(0, 16).replace("T", " "), iso(sailing).slice(0, 10), clock(checked), behind ? "" : clock(sails - 8), behind ? "" : clock(sails + 2), behind ? "" : clock(sails + 60 + between(0, 9, luck)), behind ? clock(sails) : ""];
    });
    expect(found).toMatchObject({ caseColumn: "Ticket", steps: ["Booked at", "Checked in", "Loaded", "Sailed", "Unloaded", "Left behind"], kept: ["Departure: plan"] });
  });
  const visit = (odd: number) => (id: number, luck: () => number) => { const due = 480 + 15 * between(0, 30, luck) + (odd ? between(0, odd, luck) : 0), came = due - between(1, 20, luck), called = due + between(0, 40, luck); return [`P${id}`, day(luck), clock(due), clock(came), clock(called), clock(called + between(5, 30, luck))]; };
  const VISIT = ["Visit ID", "Date", "Appointment", "Arrived", "Called in", "Left"];
  it("appointments on the quarter of an hour are no step", () => expect(read(VISIT, visit(0))).toMatchObject({ steps: ["Arrived", "Called in", "Left"], kept: ["Appointment: plan"] }));
  it("nor in a short list, where nearly each has another time", () => expect(read(VISIT, visit(0), 70)).toMatchObject({ steps: ["Arrived", "Called in", "Left"], kept: ["Appointment: plan"] }));
  it("but a time at any minute that goes back is none, as before", () => expect(read(VISIT, visit(14))?.kept ?? []).not.toContain("Appointment: plan"));
  it("a window of two times is kept as two columns", () => {
    const found = read(["Delivery No", "Delivery date", "Window from", "Window to", "Left depot", "Arrived", "Signed"], (id, luck) => { const from = 60 * between(7, 16, luck), came = from + between(0, 110, luck); return [`D${id}`, day(luck), clock(from), clock(from + 120), clock(from - between(20, 60, luck)), clock(came), clock(came + 5)]; });
    expect(found).toMatchObject({ steps: ["Left depot", "Arrived", "Signed"], kept: ["Window from: plan", "Window to: plan"] });
  });
  it("and what follows along the row stays a step, though it is at a few times", () => {
    const found = read(["Batch No", "Date", "Shift start", "Mixed", "Baked", "Packed"], (id, luck) => { const start = pick([360, 840], luck), mixed = start + between(5, 60, luck); return [`B${id}`, day(luck), clock(start), clock(mixed), clock(mixed + 40), clock(mixed + 90)]; });
    expect(found?.kept ?? []).toEqual([]);
  });
});

describe("round LM-C289: hearings put off where little time is left", () => {
  const NAMES = ["Requested", "Interpreter assigned", "Hearing postponed", "Hearing held", "Billed"];
  /** `gate`: the days left count from the assignment on, which comes at any time after the request. */
  const hearings = (gate: boolean, short: number) => {
    const luck = dice(223), cases: Made[] = [];
    for (let id = 0; id < 3000; id++) {
      const start = START + luck() * 280 * DAY, ahead = gate ? 30 + 20 * luck() : 1 + 24 * luck(), hearing = Math.floor(start / DAY + ahead) * DAY + 10 * HOUR, left = gate ? 2 + 23 * luck() : ahead / 2, assigned = hearing - left * DAY, off = luck() < ((gate ? left : ahead) < 5 ? short : 0.05), held = off ? hearing + (10 + 20 * luck()) * DAY : hearing;
      cases.push({ steps: [["Requested", start], ["Interpreter assigned", Math.max(assigned, start + HOUR)], ...(off ? [["Hearing postponed", hearing - left / 2 * DAY] as [string, number]] : []), ["Hearing held", held], ["Billed", held + wait(3, luck) * DAY]], more: { Language: pick(["French", "Romanian", "Nepali"], luck), "Hearing date": iso(hearing) } });
    }
    return report(NAMES, until(NAMES, cases)).filter((line) => /“Hearing postponed”/.test(line) && /“?Hearing date/.test(line)).join("\n");
  };
  it("are told of who asks late", () => expect(hearings(false, 0.35)).toMatch(/3\d% of the cases whose “Hearing date” is less than 5 days after “Requested”/));
  it("and of who gets an interpreter late", () => expect(hearings(true, 0.35)).toMatch(/3\d%/));
  it("not where they are put off alike", () => { expect(hearings(false, 0.05)).toBe(""); expect(hearings(true, 0.05)).toBe(""); });
});

describe("round LM-C289: a step done by the timetable", () => {
  const NAMES = ["Booked", "Checked in", "Loaded", "Sailed", "Unloaded"];
  /** Cars are loaded for one of four sailings, for the last one earlier, and it sails when it is time, or `soon` after they are loaded. */
  const ferry = (soon: boolean) => {
    const luck = dice(227), cases: Made[] = [];
    for (let id = 0; id < 4000; id++) {
      const hour = pick([6.5, 11, 16.25, 23.5], luck), sails = START + Math.floor(luck() * 330) * DAY + (hour + (soon ? 4 * luck() - 3.5 : 0)) * HOUR, loaded = sails - (hour > 20 ? 45 + 25 * luck() : 5 + 15 * luck()) * 60_000, sailed = sails + 3 * 60_000 * luck(), at = loaded - wait(25, luck) * 60_000;
      cases.push({ steps: [["Booked", at - wait(12, luck) * DAY], ["Checked in", at], ["Loaded", loaded], ["Sailed", sailed], ["Unloaded", sailed + (60 + 10 * luck()) * 60_000]], more: { Deck: pick(["A", "B"], luck) } });
    }
    return report(NAMES, until(NAMES, cases)).filter((line) => /(?:between|from|before|after) .*\d:00/.test(line) && /“Sailed”/.test(line)).join("\n");
  };
  it("is not held up by the hour of the step before it", () => expect(ferry(false)).toBe(""));
  it("while one that is done when its turn comes is", () => expect(ferry(true)).toMatch(/“Loaded”/));
});

describe("round LM-C289: what comes of the few with “yes”", () => {
  const vehicles = () => {
    const luck = dice(229), names = ["Checked in", "Loaded", "Sailed", "Unloaded", "Left behind", "Refused"], cases: Made[] = [];
    for (let id = 0; id < 5000; id++) {
      const start = START + luck() * 330 * DAY, hazardous = luck() < 0.08, sailed = start + wait(50, luck) * 60_000, refused = hazardous && luck() < 0.3;
      cases.push({ steps: [["Checked in", start], ...(refused || luck() < 0.02 ? [[refused ? "Refused" : "Left behind", sailed]] : [["Loaded", sailed - 9 * 60_000], ["Sailed", sailed], ["Unloaded", sailed + 80 * 60_000]]) as [string, number][]], more: { Hazardous: hazardous ? "Y" : "N", Deck: pick(["A", "B"], luck) } });
    }
    return report(names, until(names, cases)).filter((line) => /Hazardous/.test(line)).join("\n");
  };
  it("is told as what never comes of the others", () => { const lines = vehicles(); expect(lines).toMatch(/(?:2|3)\d%.*Hazardous “Y” end with “Refused”, none of the/); expect(lines).not.toMatch(/go through “Loaded”/); });
});

describe("round LM-C289: in short", () => {
  // A seed bank: more to tell than there is room for, one fridge of five where things mould, and labels for which volunteers' samples go back and come in twice.
  const NAMES = ["Received", "Sent back", "Cleaned", "Dried", "Stored", "Test passed", "Test failed", "Not enough seed", "Mould found"];
  const samples = (moulds: number) => {
    const luck = dice(233), cases: Made[] = [];
    for (let id = 0; id < 3000; id++) {
      const start = START + luck() * 330 * DAY, group = pick(["Grass", "Grass", "Legume", "Shrub", "Orchid"], luck), by = pick(["Staff", "Volunteer", "Partner"], luck), fridge = pick(["A1", "A2", "B1", "B2", "C1"], luck), region = pick(["Coast", "Moor", "Fens"], luck), grams = Math.max(1, Math.round(wait(22, luck, 0.9)));
      let at = start; const steps: Made["steps"] = [["Received", start]], then = (step: string, days: number) => { at += wait(days, luck, 0.25) * DAY; steps.push([step, at]); };
      if (luck() < (by === "Volunteer" ? 0.31 : 0.03)) { then("Sent back", 1); then("Received", 8); }
      then("Cleaned", 4);
      if (luck() < (grams < 6 ? 0.45 : 0.02)) then("Not enough seed", 1);
      else { then("Dried", start > Date.UTC(2025, 6, 1) ? 30 : 14); then("Stored", 3); then(luck() < (group === "Orchid" ? 0.45 : 0.08) ? "Test failed" : "Test passed", 25); if (luck() < (fridge === "B2" ? moulds : 0.005)) then("Mould found", 20); }
      cases.push({ steps, more: { Group: group, "Collected by": by, Fridge: fridge, Region: region, "Weight (g)": String(grams) } });
    }
    return inBrief(NAMES, cases).map(({ line }) => line);
  };
  const lines = samples(0.13);
  it("one fridge where things mould more than ten times as often has a line", () => expect(lines.join("\n")).toMatch(/1\d% of the cases with Fridge “B2” (?:end with|go through) “Mould found”/));
  it("below what parts more of them", () => { const at = (what: string) => lines.findIndex((line) => line.includes(what)); expect(at("“Volunteer” go")).toBeGreaterThan(-1); expect(at("“Volunteer” go")).toBeLessThan(at("“Mould found”")); });
  it("what is done twice since samples go back is told by that first, and of itself last if there is room", () => { expect(lines.join("\n")).toMatch(/Collected by “Volunteer”.*“Sent back”/); const again = lines.findIndex((line) => /more than once/.test(line)); expect(again === -1 || again === lines.length - 1).toBe(true); });
});

describe("round LM-C289: what is told first with a filter on", () => {
  const NAMES = ["Received", "Cleaned", "Sent back", "Stored"];
  /** What is said of the volunteers' samples beside the rest: how many are sent back, and how much longer they take. */
  const volunteers = (back: number, longer: number) => {
    const luck = dice(239), cases: Made[] = [];
    for (let id = 0; id < 1200; id++) {
      const start = START + luck() * 300 * DAY, own = id % 3 === 0, cleaned = start + wait(4, luck) * DAY, off = luck() < (own ? back : 0.03);
      cases.push({ steps: [["Received", start], ["Cleaned", cleaned], ...(off ? [["Sent back", cleaned + 1000] as [string, number]] : []), ["Stored", cleaned + wait(own ? 20 + longer : 20, luck, 0.2) * DAY]], more: { By: own ? "Volunteer" : "Staff" } });
    }
    const traces = until(NAMES, cases), compared = wholly(compareSlices(wholly(casesOfLogSlices(traces, NAMES)), Uint8Array.from(cases, ({ more }) => more.By === "Volunteer" ? 1 : 2), calendarSeconds)), findings = foundIn(NAMES, traces);
    return besideTheRest({ ...findings, filters: [], comparison: { compared, names: FILTER_NAMES, given: null, byDuration: false } } as never).map(({ text }) => plainText(text));
  };
  it("is what sets the cases apart, where they take as long as the rest", () => {
    const lines = volunteers(0.4, 0);
    expect(lines[0]).toMatch(/^(?:3|4)\d% of the cases shown go through “Sent back”, \d% of the cases the filters leave out\.$/); expect(lines.slice(1).join("\n")).toMatch(/^They (?:take about as long as|and) the cases the filters leave out/m);
  });
  it("and how long they take, where that is another", () => expect(volunteers(0.4, 15)[0]).toMatch(/^The cases shown typically take \d\d(?:\.\d)? days, the cases the filters leave out/));
  it("nothing where nothing is", () => expect(volunteers(0.03, 0)).toEqual([]));
});
