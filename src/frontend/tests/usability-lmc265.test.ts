// Round LM-C265: planned dates still to come of a table without a status, what a missing value leads to after a step, and four things that were
// said to stand out or to have changed and did not.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { calendarSeconds } from "../src/calendar-seconds";
import { causeSentence, combinedCauseSlices } from "../src/combined-causes";
import { fileWithMilestoneSteps, milestoneColumns, milestonePlan, milestoneText } from "../src/csv-milestones";
import { leastGap } from "../src/least-gap";
import { logChangeSlices } from "../src/log-changes";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { logCasesSlices } from "../src/over-time";
import { reportSections } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import type { MineraExport, Trace } from "../src/types";

/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR, START = Date.UTC(2025, 0, 6, 8);
type Step = readonly [activity: number, time: number, who?: string];
const made = (id: number, steps: readonly Step[], attributes: Record<string, string> = {}) => ({ case_id: `C${id}`, attributes, events: steps.map(([activity, time, resource]) => ({ activity, resource: resource ?? null, timestamp: new Date(time).toISOString(), attributes: {} })) }) as unknown as Trace;
const casesOf = (traces: readonly Trace[], names: readonly string[]) => wholly(logCasesSlices(traces, names, null));
const changesOf = (traces: readonly Trace[], names: readonly string[]) => wholly(logChangeSlices(traces, casesOf(traces, names), attributeBreakdowns(traces), UTC_CLOCK, calendarSeconds));
const causesOf = (traces: readonly Trace[], names: readonly string[]) => wholly(combinedCauseSlices(traces, casesOf(traces, names), attributeBreakdowns(traces), UTC_CLOCK, calendarSeconds)).map((item) => plainText(causeSentence(item, names, String)));

describe("round LM-C265: a table of bookings without a status", () => {
  const HEAD = ["Contract", "Station", "Booked", "Pick-up", "Return", "Invoiced"], STEPS = HEAD.slice(2);
  const two = (value: number) => String(value).padStart(2, "0"), said = (at: number) => { const date = new Date(at); return `${date.getUTCFullYear()}-${two(date.getUTCMonth() + 1)}-${two(date.getUTCDate())} ${two(date.getUTCHours())}:${two(date.getUTCMinutes())}`; };
  const MADE = START + 200 * DAY, PAST = `${said(MADE).slice(0, 10)}`;
  /** Two a day, each to be picked up 20 days later for three days, and invoiced the day after. */
  const booked = (until: number, invoiced = true) => Array.from({ length: 400 }, (_, at) => {
    const from = START + at * 12 * HOUR, pickUp = from + 20 * DAY, back = pickUp + 3 * DAY, bill = back + DAY;
    return [`R${1000 + at}`, ["North", "South"][at % 2], said(from), said(pickUp), said(back), invoiced && bill <= until ? said(bill) : ""];
  });
  const written = async (rows: readonly string[][]) => {
    const columns = milestoneColumns(HEAD, rows.slice(0, 200))!, file = new File([[HEAD, ...rows].map((row) => row.join(",")).join("\n")], "rentals.csv"), plan = milestonePlan(HEAD, columns, STEPS);
    const lines = (await (await fileWithMilestoneSteps(file, ",", plan)).text()).trim().split("\n").map((line) => line.split(",")), at = lines[0].indexOf(plan.stepName);
    return { columns, steps: lines.slice(1).map((line) => ({ id: line[0], step: line[at], time: line[lines[0].indexOf(plan.timeName)] })) };
  };

  it("has no step after the day the file was made", async () => {
    const { columns, steps } = await written(booked(MADE));
    expect(steps.reduce((last, { time }) => time > last ? time : last, "") <= `${PAST} 23:59`).toBe(true);
    expect(steps.filter(({ id }) => id === "R1399").map(({ step }) => step)).toEqual(["Booked"]);
    expect(steps.filter(({ id }) => id === "R1000").map(({ step }) => step)).toEqual(["Booked", "Pick-up", "Return", "Invoiced"]);
    expect(milestoneText(columns, STEPS)).toContain("“Pick-up”, “Return” after the last of the other dates in the file are still to come, and are no step.");
  });
  it("keeps every date of a table made when all was over", async () => {
    const { steps } = await written(booked(Infinity));
    expect(steps).toHaveLength(400 * 4);
  });
  it("takes the start and end of work for what was done", () => {
    const named = (pickUp: string, back: string) => milestoneColumns(HEAD.map((name) => name === "Pick-up" ? pickUp : name === "Return" ? back : name), booked(MADE).slice(0, 200))?.still?.dates;
    expect(named("Picking Start", "Picking End")).toBeUndefined();
    expect(named("Rental start", "Rental end")).toEqual(["Rental start", "Rental end"]);
  });
  it("leaves the days before today where nothing in the table is recorded after the planned ones", async () => {
    const { columns, steps } = await written(booked(MADE, false));
    expect(columns.still).toBeUndefined();
    expect(steps).toHaveLength(400 * 3);
  });
});

describe("round LM-C265: a missing value and what comes after a step", () => {
  const NAMES = ["Call logged", "Visit", "Part fitted", "Closed", "Called again"];
  /** A third of the repairs need a part; `again`: how many come back, by whether they had one, whether the number is missing and the machine. */
  const repairs = (again: (fitted: boolean, lacks: boolean, kind: string) => number, lacking: (kind: string) => number) => { const draw = dice(17); return Array.from({ length: 3000 }, (_, id) => {
    let time = START + 300 * DAY * draw();
    const kind = ["Coffee", "Grill", "Fridge"][Math.floor(3 * draw())], lacks = draw() < lacking(kind), fitted = draw() < 0.3, back = draw() < again(fitted, lacks, kind);
    const steps: Step[] = [[0, time], [1, time += (5 + 20 * draw()) * HOUR], ...(fitted ? [[2, time += (30 + 60 * draw()) * HOUR] as const] : []), [3, time += (1 + 4 * draw()) * HOUR], ...(back ? [[4, time + (24 + 100 * draw()) * HOUR] as const] : [])];
    return made(id, steps, { Machine: kind, ...(lacks ? {} : { "Serial No": `SN${100_000 + id}` }) });
  }); };
  const after = /with no Serial No that come to “Part fitted” go on to “Called again”/;

  it("is told of the cases that come to that step", () => {
    expect(causesOf(repairs((fitted, lacks) => fitted && lacks ? 0.3 : 0.1, () => 0.25), NAMES).filter((line) => after.test(line))).toHaveLength(1);
  });
  it("is not told where the number is only missing on machines that come back anyway", () => {
    const told = causesOf(repairs((fitted, _, kind) => fitted && kind === "Coffee" ? 0.35 : 0.08, (kind) => kind === "Coffee" ? 0.6 : 0.08), NAMES);
    expect(told.filter((line) => /with no Serial No/.test(line) && /Called again/.test(line))).toEqual([]);
  });
});

describe("round LM-C265: times in whole minutes", () => {
  const log = (step: number, seconds = 0) => Array.from({ length: 60 }, (_, id) => made(id, [[0, START + id * HOUR], [1, START + id * HOUR + step * MINUTE + seconds * 1000]]));
  it("do not tell one minute from two", () => {
    expect(leastGap(log(8))).toBe(90);
    expect(leastGap(log(8, 20))).toBeLessThan(60);
  });
});

describe("round LM-C265: what changed since a month, and what did not", () => {
  const NAMES = ["Asked", "Checked", "Done"];
  /** 300 days of cases; `none`: how many of a day's have a value of their own kind. */
  const cases = (none: (day: number) => number, values: readonly string[]) => { const draw = dice(5); return Array.from({ length: 4000 }, (_, id) => {
    const day = Math.floor(300 * draw()), time = START + day * DAY, own = draw() < none(day) ? values[0] : values[1 + Math.floor((values.length - 1) * draw())];
    return made(id, [[0, time], [1, time + (4 + 20 * draw()) * HOUR], [2, time + (30 + 40 * draw()) * HOUR]], { Before: own });
  }); };
  it("does not call a number that moves a little every month a change", () => {
    expect(changesOf(cases((day) => 0.8 - 0.5 * day / 300, ["0", "1", "2", "3"]), NAMES).kinds).toEqual([]);
  });
  it("tells one that jumps, and a kind that wins slowly", () => {
    expect(changesOf(cases((day) => day < 150 ? 0.75 : 0.4, ["0", "1", "2", "3"]), NAMES).kinds).not.toEqual([]);
    expect(changesOf(cases((day) => 0.8 - 0.5 * day / 300, ["Shop", "App", "Phone"]), NAMES).kinds).not.toEqual([]);
  });

  const RETURNS = ["Announced", "Checked", "Disposed of", "Refunded"];
  /** The refund and the disposal follow on the check beside each other. */
  const returns = (refund: (day: number, draw: () => number) => number, disposal: (day: number, draw: () => number) => number) => { const draw = dice(29); return Array.from({ length: 3000 }, (_, id) => {
    const day = Math.floor(300 * draw()), time = START + day * DAY, checked = time + (20 + 10 * draw()) * HOUR;
    return made(id, ([[0, time], [1, checked], [3, checked + refund(day, draw) * DAY], ...(id % 3 === 0 ? [[2, checked + disposal(day, draw) * DAY] as const] : [])] as Step[]).sort((a, b) => a[1] - b[1]));
  }); };
  it("says once that a refund takes longer, not also that it comes after the disposal", () => {
    const { order = [], times } = changesOf(returns((day, draw) => (day < 200 ? 1 : 6) + 2 * draw(), (_, draw) => 0.5 + 4 * draw()), RETURNS);
    expect(times.length).toBeGreaterThan(0); expect(order).toEqual([]);
  });
  it("tells an order that was another before, where those without a disposal are refunded as soon as ever", () => {
    // Round LM-C279: where all refunds take five days longer, the order only follows from that.
    const wait = (late: (id: number) => boolean) => { const draw = dice(29); return Array.from({ length: 3000 }, (_, id) => {
      const day = Math.floor(300 * draw()), time = START + day * DAY, checked = time + (20 + 10 * draw()) * HOUR, refunded = checked + ((day >= 200 && late(id) ? 6 : 1) + 0.5 * draw()) * DAY;
      return made(id, ([[0, time], [1, checked], [3, refunded], ...(id % 3 === 0 ? [[2, checked + (3 + draw()) * DAY] as const] : [])] as Step[]).sort((a, b) => a[1] - b[1]));
    }); };
    expect(changesOf(wait((id) => id % 3 === 0), RETURNS).order).toHaveLength(1);
    const all = changesOf(wait(() => true), RETURNS);
    expect(all.order ?? []).toEqual([]); expect(all.times.length).toBeGreaterThan(0);
  });
});

describe("round LM-C265: who sends a case where", () => {
  const NAMES = ["Arrived", "Checked", "Put back", "Damaged", "Refunded", "Second rate"], CHECKERS = ["Ahrens", "Krueger", "Lange", "Voss"];
  /** The hall puts back what is fine; what is damaged or second rate each checker puts aside themselves. */
  const told = (share: (who: string) => number) => {
    const draw = dice(11), traces = Array.from({ length: 4000 }, (_, id) => {
      const time = START + 300 * DAY * draw(), who = CHECKERS[Math.floor(4 * draw())], luck = draw(), then = luck < share(who) ? 3 : luck < 0.2 ? 5 : 2, next = then !== 2 ? who : `Hall ${1 + id % 3}`;
      return made(id, [[0, time, "Gate"], [1, time + (2 + 9 * draw()) * HOUR, who], [then, time + (14 + 9 * draw()) * HOUR, next], [4, time + (30 + 20 * draw()) * HOUR, "Office"]]);
    });
    const count = (step: number) => traces.filter(({ events }) => events.some(({ activity }) => activity === step)).length, people = new Map<string, number>(), edges = [[0, 1], [1, 2], [1, 3], [1, 5], [2, 4], [3, 4], [5, 4]];
    for (const { events } of traces) for (const { resource } of events) people.set(resource!, (people.get(resource!) ?? 0) + 1);
    const data = { dataset: "returns.csv", trace_count: traces.length, event_count: 4 * traces.length, traces, resources: { resources: [...people].map(([name, event_count]) => ({ name, event_count })) },
      edges: edges.map(([source, target]) => ({ source, target, count: Math.min(count(source), count(target)) })), activities: NAMES.map((name, step) => ({ name, count: count(step), start_count: step ? 0 : traces.length, end_count: step === 4 ? traces.length : 0, rework_cases: 0 })),
      variants: [{ activities: [0, 1, 2, 4], count: count(2) }, { activities: [0, 1, 3, 4], count: count(3) }, { activities: [0, 1, 5, 4], count: count(5) }] } as unknown as MineraExport;
    return reportSections(wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never))).flatMap(({ blocks }) => blocks.flatMap((block) => block.kind === "list" ? block.items.map(plainText) : []));
  };
  it("does not count only what a checker keeps", () => {
    expect(told((who) => who === "Krueger" ? 0.09 : 0.04).filter((line) => /After “Checked”.*does “Damaged”/.test(line))).toEqual([]);
  });
});
