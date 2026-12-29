// Round LM-C269: logs of aircraft turnarounds, instrument calibration, applications and a contact centre: every step held against the time planned
// on its own row, how long a wait took, a column that says a step's length again, and what is one thing told as one.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { OnPlanTimes } from "../src/components/QueueWaits";
import { compareSlices, comparisonSentences } from "../src/compare";
import { casesOfLogSlices } from "../src/flat-cases";
import { plainText } from "../src/log-parts";
import { onPlanSlices, onPlanTable, toldPlans } from "../src/on-plan";
import { reportSections } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { shareText } from "../src/share-words";
import { wholly } from "../src/slices";
import { saysStepLength } from "../src/step-lengths";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import type { MineraExport, Trace } from "../src/types";
import { weekLines, weekSentence, type WeekFinding, type WeekWindow } from "../src/week-times";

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

describe("round LM-C269: a planned time on every step's row", () => {
  const names = ["Stripped", "Repaired", "Painted", "Collected"];
  /** Cars of a body shop: "Repaired" is late in `late` of those of the insurer "Alba" and in a tenth of the others, and what is painted after it too. */
  const cars = (late: number, { days = false, others = 0.1 } = {}) => { const draw = dice(23); return Array.from({ length: 900 }, (_, id) => {
    const insurer = ["Alba", "Nordic", "Unita"][id % 3], arrived = START + id * 7 * HOUR, isLate = draw() < (insurer === "Alba" ? late : others), unit = days ? DAY : HOUR;
    return trace(id, names.map((_name, step) => {
      const planned = arrived + 3 * (step + 1) * unit, at = planned + ((step === 1 || step === 2) && isLate ? 1.2 + 0.5 * draw() : -0.4 * draw()) * unit;
      return { step, at, more: { Planned: days ? iso(planned).slice(0, 10) : iso(planned) } };
    }), { Insurer: insurer });
  }); };
  const plans = (lines: readonly string[]) => lines.filter((line) => line.includes("“Planned”"));

  it("is what that step is held against, and a step that is only late after another is told with it", () => {
    const lines = plans(report(names, cars(0.6)));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^“Repaired” is more than 15 minutes later than “Planned” in 2\d% of the cases, typically by [\d.]+ (?:minutes|hours)\. With Insurer “Alba” that is 5\d%, with the others (8|9|1[0-3])%\. Then “Painted” mostly comes late too\.$/);
  });
  it("is late after the end of its day where only days are planned", () => {
    const [line] = plans(report(names, cars(0.6, { days: true })));
    expect(line).toMatch(/^“Repaired” is done after its “Planned” in 2\d% of the cases/);
    expect(line).toContain("Then “Painted” mostly comes late too.");
  });
  it("is not told where steps come in time, but all steps stand in the table", () => {
    const traces = cars(0.01, { others: 0.01 });
    expect(plans(report(names, traces))).toEqual([]);
    const items = wholly(onPlanSlices(wholly(casesOfLogSlices(traces, names))));
    expect(toldPlans(items)).toEqual([]);
    expect([...onPlanTable(items, names).rows].map((row) => row[1]).sort()).toEqual([...names].sort());
  });
  it("shows in Timing only the steps that come late", () => {
    const shown = (late: number, others: number) => { const traces = cars(late, { others }), table = wholly(casesOfLogSlices(traces, names)); return renderToStaticMarkup(createElement(OnPlanTimes, { items: wholly(onPlanSlices(table)), cases: { table } as never, names })); };
    expect(shown(0.6, 0.1).match(/<li>/g)).toHaveLength(1);
    expect(shown(0.6, 0.1)).toContain("Each step is held against the time planned on its own row");
    expect(shown(0.01, 0.01)).toBe("");
  });
});

describe("round LM-C269: a contact centre's calls", () => {
  const names = ["Menu", "Waiting", "Talking", "Hung up"];
  /** Callers who wait for more than six minutes hang up in half of the cases, the others in one of twenty; "Duration" is how long each leg took. */
  const draw = dice(29), calls = Array.from({ length: 1500 }, (_, id) => {
    const start = START + id * 23 * MINUTE, menu = (20 + 40 * draw()) * 1000, wait = (draw() < 0.3 ? 6.5 + 6 * draw() : 0.3 + 4 * draw()) * MINUTE, gone = draw() < (wait > 6 * MINUTE ? 0.5 : 0.05);
    let time = start;
    return trace(id, [[0, menu], [1, wait], gone ? [3, 1000] : [2, (2 + 9 * draw()) * MINUTE]].map(([step, took]) => { const from = time; time += Math.round(took / 1000) * 1000; return { step, from, at: time, more: { Duration: iso(time - from).slice(11, 19), Line: ["Sales", "Service"][id % 2] } }; }));
  });
  it("says what comes of a long wait by how long it was itself", () => {
    const line = report(names, calls).find((text) => text.startsWith("When “Waiting” takes"));
    expect(line).toMatch(/^When “Waiting” takes more than [56] minutes, (4[4-9]|5[0-6])% of the cases go on to “Hung up”, otherwise [3-8]%\.$/);
  });
  it("does not take a column that says a step's length again for a kind of case", () => {
    expect(saysStepLength(calls, "Duration")).toBe(true);
    expect(saysStepLength(calls, "Line")).toBe(false);
    expect(report(names, calls).filter((line) => line.includes("Duration"))).toEqual([]);
  });
  it("keeps one that says something else", () => {
    const booked = calls.map((call, id) => ({ ...call, events: call.events.map((event) => ({ ...event, attributes: { ...event.attributes, Duration: `00:${10 + id % 40}:00` } })) })) as unknown as Trace[];
    expect(saysStepLength(booked, "Duration")).toBe(false);
  });
});

describe("round LM-C269: what is one thing", () => {
  it("is several values of a column that go the same way beside another thing", () => {
    // Parcels to three of eight countries need papers where the sender named no value.
    const names = ["Handed in", "Papers asked for", "Sent"], lands = ["Norway", "Serbia", "Turkey", "France", "Spain", "Italy", "Poland", "Austria"], draw = dice(37);
    const traces = Array.from({ length: 2400 }, (_, id) => {
      const land = lands[Math.floor(8 * draw())], value = draw() < 0.6 ? "stated" : "", asked = draw() < (!value && lands.indexOf(land) < 3 ? 0.7 : 0.06), start = START + id * 2 * HOUR;
      return trace(id, [{ step: 0, at: start }, ...(asked ? [{ step: 1, at: start + (3 + draw()) * HOUR }] : []), { step: 2, at: start + (8 + 5 * draw()) * HOUR }], { Country: land, ...(value ? { "Customs value": value } : {}) });
    });
    const lines = report(names, traces).filter((line) => line.includes("“Papers asked for”") && line.includes("only"));
    expect(lines).toHaveLength(1);
    for (const land of lands.slice(0, 3)) expect(lines[0]).toContain(`“${land}”`);
    for (const land of lands.slice(3)) expect(lines[0]).not.toContain(`“${land}”`);
    expect(lines[0]).toMatch(/^(6[5-9]|7[0-5])% of the cases with /);
  });
  it("is the weekend, whichever steps wait for it to be over", () => {
    const names = ["Cut", "Welded", "Ground", "Checked"], weekend: WeekWindow = { unit: "day", from: 5, length: 2 };
    const wait = (from: number, long: number, short: number, window = weekend, more = {}) => ({ kind: "wait", window, from, to: from + 1, median: [long * 3600, short * 3600], cases: [40, 100], ids: new Int32Array(), ...more }) as unknown as WeekFinding;
    const lines = (items: readonly WeekFinding[]) => weekLines(items, names, longDuration).map(plainText), night: WeekWindow = { unit: "hour", from: 20, length: 4 };
    expect(lines([wait(0, 44, 12), wait(1, 20, 6, night), wait(2, 42, 10), wait(1, 40, 9)])).toEqual([
      "What is done at the weekend waits longer for the step after it: from “Cut” to “Welded” typically 1.8 days instead of 12 hours, from “Ground” to “Checked” 1.8 days instead of 10 hours and from “Welded” to “Ground” 1.7 days instead of 9 hours.",
      plainText(weekSentence(wait(1, 20, 6, night), names, longDuration)),
    ]);
    // One that is another's own way of working, or quicker then, stays its own.
    const [slow, quick] = [wait(0, 44, 12, weekend, { by: { name: "Ola", others: [40_000, 40_000] } }), wait(2, 4, 12)];
    expect(lines([slow, wait(1, 40, 9), quick])).toEqual([slow, wait(1, 40, 9), quick].map((item) => plainText(weekSentence(item, names, longDuration))));
  });
});

describe("round LM-C269: cases a filter keeps for several values", () => {
  const names = ["Ordered", "Shipped"], lands = ["Chile", "Peru", "Cuba", "Japan"], draw = dice(47);
  const traces = Array.from({ length: 1600 }, (_, id) => trace(id, [{ step: 0, at: START + id * HOUR }, { step: 1, at: START + id * HOUR + DAY * (1 + draw()) }], { Country: lands[id % 4], Size: id % 4 < 2 && draw() < 0.7 ? "Large" : "Small" }));
  // Kept: most of Chile's and Peru's, a few of Chile's are left out.
  const table = wholly(casesOfLogSlices(traces, names)), sides = Uint8Array.from(traces, (_, id) => id % 4 < 2 && draw() < 0.8 ? 1 : 2);
  const lines = (keptBy?: readonly string[]) => comparisonSentences(wholly(compareSlices(table, sides, calendarSeconds, [], null, null))!, [{ short: "The cases shown", words: "the cases shown" }, { short: "Left out", words: "the cases the filters leave out" }], { duration: longDuration, share: shareText, ...(keptBy ? { keptBy } : {}) } as never).map(plainText);
  it("are not told how many have each of them, but what else they have", () => {
    expect(lines().some((line) => line.includes("Country “"))).toBe(true);
    const kept = lines(["only cases with Country “Chile” or “Peru” and nothing back (640)"]);
    expect(kept.some((line) => line.includes("Country “"))).toBe(false);
    expect(kept.some((line) => line.includes("Size “"))).toBe(true);
  });
});
