// Round LM-C262: what goes wrong at each stop of a round, whose cases go on to a step some come to otherwise as well, and steps that are new.
import { describe, expect, it } from "vitest";
import { plainText } from "../src/log-parts";
import { guessCsvRoles } from "../src/csv-column-guess";
import { newStepSlices, newStepTable } from "../src/new-steps";
import { logCasesSlices } from "../src/over-time";
import { inShort, reportSections } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import type { MineraExport, Trace } from "../src/types";

/** What the report finds in cases made of these steps. */
function findingsOf(names: readonly string[], traces: readonly Trace[]) {
  const paths = new Map<string, number>(), people = new Map<string, number>(), last = new Map<number, number>();
  for (const { events } of traces) { const path = events.map(({ activity }) => activity).join(); paths.set(path, (paths.get(path) ?? 0) + 1); last.set(events.at(-1)!.activity, (last.get(events.at(-1)!.activity) ?? 0) + 1); for (const { resource } of events) if (resource) people.set(resource, (people.get(resource) ?? 0) + 1); }
  const count = (step: number) => traces.reduce((sum, { events }) => sum + events.filter(({ activity }) => activity === step).length, 0), edges = new Map<string, number>();
  for (const { events } of traces) events.forEach(({ activity }, at) => { if (at) { const key = `${events[at - 1].activity},${activity}`; edges.set(key, (edges.get(key) ?? 0) + 1); } });
  const data = { dataset: "made.csv", trace_count: traces.length, event_count: names.reduce((sum, _, step) => sum + count(step), 0), traces, resources: { resources: [...people].map(([name, event_count]) => ({ name, event_count })) },
    edges: [...edges].map(([key, count]) => { const [source, target] = key.split(",").map(Number); return { source, target, count }; }),
    activities: names.map((name, step) => ({ name, count: count(step), start_count: step ? 0 : traces.length, end_count: last.get(step) ?? 0, rework_cases: 0 })),
    variants: [...paths].sort((a, b) => b[1] - a[1]).map(([path, count]) => ({ activities: path.split(",").map(Number), count })) } as unknown as MineraExport;
  const findings = wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never));
  return { told: reportSections(findings).flatMap(({ blocks }) => blocks.flatMap((block) => block.kind === "list" ? block.items.map(plainText) : [])), lines: inShort(findings).shown.map(({ text }) => plainText(text)) };
}
const casesOfLog = (traces: readonly Trace[], names: readonly string[]) => wholly(logCasesSlices(traces, names, null));
/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2025, 0, 6, 8);
type Step = readonly [activity: number, time: number, who?: string];
/** A case of those of its steps that were done before the log ends. */
const made = (id: number, steps: readonly Step[], ends = Infinity, attributes: Record<string, string> = {}) => ({ case_id: `C${id}`, attributes, events: steps.filter(([, time]) => time < ends).map(([activity, time, resource]) => ({ activity, resource: resource ?? null, timestamp: new Date(time).toISOString(), attributes: {} })) }) as unknown as Trace;
const some = (traces: Trace[]) => traces.filter(({ events }) => events.length);
const has = (lines: readonly string[], like: RegExp) => lines.filter((line) => like.test(line));

describe("round LM-C262: a round of many stops", () => {
  const STEPS = ["Loaded", "At the stop", "Delivered", "Not at home", "Back at the depot"];
  it("says after whose stops, and at which hours, nobody is at home", () => {
    const luck = dice(51), who = ["Aydin", "Braun", "Kern", "Pohl", "Seidel"], traces = Array.from({ length: 700 }, (_, index) => {
      const driver = who[Math.floor(5 * luck())], steps: Step[] = [[0, Date.UTC(2025, 0, 6 + Math.floor(250 * luck()), 5, 30), driver]]; let time = steps[0][1] + 40 * 60_000;
      for (let stop = 0; stop < 11; stop++) {
        time += (20 + 20 * luck()) * 60_000; steps.push([1, time, driver]);
        steps.push([luck() < (driver === "Aydin" ? 0.32 : new Date(time).getUTCHours() < 8 ? 0.25 : 0.07) ? 3 : 2, time += 5 * 60_000, driver]);
      }
      return made(index, [...steps, [4, time + 30 * 60_000, driver]]);
    });
    const { told, lines } = findingsOf(STEPS, traces);
    expect(has(lines, /^After “At the stop” by Aydin \(3\d% of the times\), “Not at home” comes next more often/)).toHaveLength(1);
    expect(has(told, /^After “At the stop” between 6:00 and 8:00, “Not at home” comes next in 2\d% of the times, otherwise in 1?\d%\./).length).toBeGreaterThan(0);
    // The other side of it: they deliver less in each round.
    expect(has([...told, ...lines], /Aydin.*“Delivered”.*(less often|a case on average)/)).toEqual([]);
    // That a round ends after its last stop is news of nobody.
    expect(has(told, /“Back at the depot” comes next/)).toEqual([]);
  });
});

describe("round LM-C262: subscriptions", () => {
  const STEPS = ["Subscribed", "Renewed", "Payment failed", "Payment recovered", "New price", "Cancelled"], SINCE = START + 200 * DAY;
  const traces = (() => { const luck = dice(53); return some(Array.from({ length: 2400 }, (_, index) => {
    const pay = ["card", "debit", "wallet"][Math.floor(3 * luck())], plan = ["Basic", "Student", "Family"][Math.floor(3 * luck())], steps: Step[] = [[0, START + 330 * luck() * DAY]]; let time = steps[0][1], told = false;
    while (time < START + 345 * DAY) {
      time += 30 * DAY;
      if (time > SINCE + 9 * DAY && !told && luck() < 0.5) { told = true; steps.push([4, time - 8 * DAY]); if (luck() < (plan === "Student" ? 0.4 : 0.06)) { steps.push([5, time - 4 * DAY]); break; } }
      if (luck() < 0.07) { steps.push([2, time]); if (luck() < (pay === "card" ? 0.6 : 0.1)) { steps.push([5, time + 6 * DAY]); break; } steps.push([3, time + 3 * DAY]); } else steps.push([1, time]);
      if (luck() < 0.04) { steps.push([5, time + 10 * DAY]); break; }
    }
    return made(index, steps, START + 345 * DAY, { payment: pay, plan });
  })); })();
  const { told, lines } = findingsOf(STEPS, traces);
  it("says whose failed payments, and whose new prices, end with a cancellation", () => {
    // Round LM-C278: made with 40% and 90% that recover; subscriptions that still go on are counted since, so it is told by those (it was 69% and 42% cancelled).
    expect(has(told, /payment “card”: 4\d% of the \d+ cases that come to “Payment failed” go on to “Payment recovered”, 8\d% of the [\d,]+ others/)).toHaveLength(1);
    expect(has(told, /plan “Student”: \d+% of the \d+ cases that come to “New price” go on to “Cancelled”, \d+% of the [\d,]+ others/)).toHaveLength(1);
    expect(has(lines, /“card” that come to “Payment failed” go on to “Payment recovered”/)).toHaveLength(1);
  });
  it("says of a step that came in on one day that it is new, not that it changed places", () => {
    expect(has(lines, /^“New price” is new since \d+ (Jul|Aug) 2025: [\d,]+ of the [\d,]+ cases/)).toHaveLength(1);
    expect(has([...told, ...lines], /“New price” comes before/)).toEqual([]);
  });
  it("has them in Excel", () => {
    const cases = casesOfLog(traces, STEPS), items = wholly(newStepSlices(cases));
    expect(items.map(({ step }) => STEPS[step])).toEqual(["New price"]);
    expect([...newStepTable(items, STEPS).rows][0][0]).toBe("New price");
  });
  it("calls no step new that every log sees later, or that is rare", () => {
    const luck = dice(59), late = some(Array.from({ length: 900 }, (_, index) => { const start = START + 300 * luck() * DAY; return made(index, [[0, start], [1, start + (60 + 20 * luck()) * DAY], ...(luck() < 0.03 ? [[2, start + 90 * DAY]] : []) as Step[]], START + 300 * DAY); }));
    expect(wholly(newStepSlices(casesOfLog(late, STEPS)))).toEqual([]);
  });
});

describe("round LM-C262: who called the ambulance", () => {
  const names = ["Incident", "Step", "Time", "Called by"], guessed = (called: readonly string[]) => guessCsvRoles(names, Array.from({ length: 60 }, (_, at) => [`E${100 + Math.floor(at / 3)}`, ["Call received", "On scene", "Clear"][at % 3], `2025-06-01 ${10 + Math.floor(at / 6)}:${10 + at % 50}:00`, called[Math.floor(at / 3) % called.length]])).resourceColumn;
  it("is no one who does its steps, where it says by which way", () => expect(guessed(["Phone", "Alarm button", "Police"])).toBeUndefined());
  it("is someone where people are named", () => expect(guessed(["Ana Ruiz", "Tom Hale", "Ida Voss"])).toBe("Called by"));
});
