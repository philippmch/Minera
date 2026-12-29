// Round LM-C287: which number makes cases late, waits within one kind of case, deadlines a step is due by, what comes of what is done just before them, and days still ahead.
import { describe, expect, it } from "vitest";
import { plainText } from "../src/log-parts";
import { reportSections, type ReportSection } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import { jumpOfSlices, numberLimitSlices } from "../src/step-limits";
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

describe("round LM-C287: hires with a day they are due back", () => {
  const NAMES = ["Booked", "Collected", "Returned", "Cleaned"];
  const hires = (share: (pieces: number, kind: string) => number) => {
    const luck = dice(71), cases: Made[] = [];
    for (let id = 0; id < 2400; id++) {
      const start = START + luck() * 338 * DAY, collected = start + wait(9, luck) * DAY, due = Math.floor(collected / DAY + pick([7, 14, 28], luck)) * DAY, pieces = Math.max(1, Math.round(wait(7, luck, 0.9))), kind = pick(["Film", "School", "Theatre"], luck);
      const back = luck() < share(pieces, kind) ? due + (1 + 9 * luck()) * DAY : due - luck() * 2 * DAY;
      cases.push({ steps: [["Booked", start], ["Collected", collected], ["Returned", back], ["Cleaned", back + wait(3, luck) * DAY]], more: { Costumes: String(pieces), Kind: kind, "Due back": iso(due).slice(0, 10) } });
    }
    return report(NAMES, until(NAMES, cases));
  };
  const late = (lines: readonly string[]) => lines.filter((line) => /by their “?Due back/.test(line)).join("\n");
  it("say from which number on they come back late", () => expect(late(hires((pieces) => pieces >= 20 ? 0.52 : 0.11))).toMatch(/With Costumes of (?:19|20|21) or more [45]\d% are late, with the others 1\d%\./));
  it("name the kind where that says more", () => expect(late(hires((_, kind) => kind === "School" ? 0.5 : 0.11))).toMatch(/With Kind “School” (?:4|5)\d% are late/));
  it("name neither where all are late alike", () => expect(late(hires(() => 0.2))).not.toMatch(/are late, with the others/));
  it("say of how many still out that day is ahead", () => expect(hires(() => 0.2).join("\n")).toMatch(/have got no further .*\d+ of them have their “Due back” still ahead\./));
});

describe("round LM-C287: the number from which on it is otherwise", () => {
  const of = (does: (value: number, luck: () => number) => number) => { const luck = dice(73), values = Array.from({ length: 3000 }, () => Math.ceil(60 * luck())), told = values.map((value) => does(value, luck)); return wholly(jumpOfSlices(Float64Array.from(values), (index) => told[index])); };
  it("is found of anything asked of each case", () => expect(of((value, luck) => Number(luck() < (value >= 40 ? 0.5 : 0.1)))).toEqual({ at: 40 }));
  it("and none where there is none", () => expect(of((_, luck) => Number(luck() < 0.2))).toBeNull());
  it("nor of cases it is not asked of", () => expect(of(() => NaN)).toBeNull());
});

describe("round LM-C287: a limit beside a slope", () => {
  it("is told though something else is surer of the smallest", () => {
    // Weights of a vet's patients: of the small ones more are referred (step 1), the more so the smaller, of the heavy ones, which are few, more are sedated (step 2).
    const luck = dice(79), starts = [0], steps: number[] = [], weights: string[] = [];
    for (let id = 0; id < 5800; id++) {
      const small = luck() < 0.15, kg = Math.round(10 * (small ? 1 + 2 * luck() : luck() < 0.45 ? wait(18, luck, 0.7) : wait(4.4, luck, 0.2))) / 10;
      weights.push(String(kg)); steps.push(0); if (luck() < 0.04 + Math.max(0, 0.65 * (1 - kg / 6))) steps.push(1); if (luck() < (kg >= 40 ? 0.4 : 0.07)) steps.push(2); starts.push(steps.length);
    }
    const { limits, jump } = wholly(numberLimitSlices({ starts: Int32Array.from(starts), steps: Int32Array.from(steps), width: 3, times: new Float64Array(steps.length) }, (index) => weights[index]));
    expect(limits[0]?.from ?? jump).toBeGreaterThan(38); expect(limits[0]?.from ?? jump).toBeLessThan(42);
  });
});

describe("round LM-C287: what makes one kind of case wait", () => {
  const NAMES = ["Reported", "Sent", "On site", "Closed"];
  const faults = (hours: (urgent: boolean, region: string, day: number) => number, more: (luck: () => number, urgent: boolean) => Record<string, string> = () => ({}), urgentIn: (how: string) => number = () => 0.3) => {
    const luck = dice(83), cases: Made[] = [];
    for (let id = 0; id < 4000; id++) {
      const start = START + luck() * 338 * DAY, how = pick(["Phone", "App"], luck), urgent = luck() < urgentIn(how), region = pick(["Nord", "Ost", "West"], luck), sent = start + wait(0.1, luck) * HOUR, there = sent + wait(hours(urgent, region, new Date(start).getUTCDay()), luck, 0.35) * HOUR;
      cases.push({ steps: [["Reported", start], ["Sent", sent], ["On site", there], ["Closed", there + wait(2, luck) * HOUR]], more: { Priority: urgent ? "High" : pick(["Mid", "Low"], luck), Region: region, How: how, ...more(luck, urgent) } });
    }
    return report(NAMES, until(NAMES, cases)).filter((line) => /; the others with /.test(line)).join("\n");
  };
  it("is told though the others wait longer still", () => expect(faults((urgent, region) => urgent ? region === "Ost" ? 5 : 1.2 : 7)).toMatch(/Cases with Priority “High” and Region “Ost” typically wait (?:4\.\d|5(?:\.\d)?) hours from “Sent” to “On site”; the others with Priority “High” (?:1\.\d hours|7\d minutes)\./));
  it("at the weekend, not on a Saturday alone", () => expect(faults((urgent, _, day) => urgent ? day % 6 ? 1.2 : 5 : 7)).toMatch(/Cases with Priority “High” that start at the weekend typically wait .* from “Sent” to “On site”; the others with Priority “High” /));
  it("and not where the kind waits alike everywhere", () => expect(faults((urgent) => urgent ? 1.2 : 7)).toBe(""));
  it("nor of a column that only goes with it", () => {
    // Those of level 3 wait however they come, and those by ambulance are seldom of level 4.
    const luck = dice(89), cases: Made[] = [];
    for (let id = 0; id < 4000; id++) {
      const start = START + luck() * 338 * DAY, ambulance = luck() < 0.4, level = pick(ambulance ? [1, 2, 2, 2, 3] : [2, 2, 3, 4, 4], luck), sent = start + wait(0.1, luck) * HOUR, there = sent + wait([0, 0.4, 0.4, 1.2, 3][level], luck, 0.35) * HOUR;
      cases.push({ steps: [["Reported", start], ["Sent", sent], ["On site", there], ["Closed", there + wait(2, luck) * HOUR]], more: { Level: String.fromCharCode(64 + level), Arrival: ambulance ? "Ambulance" : "Walk-in" } });
    }
    expect(report(NAMES, until(NAMES, cases)).filter((line) => /; the others with /.test(line)).join("\n")).toBe("");
  });
});

describe("round LM-C287: a deadline something is to be handed in by", () => {
  const NAMES = ["Registered", "Handed in", "Defended", "Filed"];
  const theses = (bad: (left: number) => number) => {
    const luck = dice(97), cases: Made[] = [];
    for (let id = 0; id < 2600; id++) {
      const start = START - 200 * DAY + luck() * 530 * DAY, due = Math.floor(start / DAY + 180) * DAY, left = luck() < 0.35 ? 3 * luck() : 3 + wait(12, luck), handed = due - left * DAY + 0.4 * DAY, defended = handed + wait(25, luck) * DAY;
      cases.push({ steps: [["Registered", start], ["Handed in", handed], ["Defended", defended], ["Filed", defended + wait(5, luck) * DAY]], more: { "Submit by": iso(due).slice(0, 10), Faculty: pick(["Law", "Arts"], luck), Result: defended <= END ? luck() < bad(left) ? "Failed" : pick(["Good", "Passed"], luck) : "" } });
    }
    return report(NAMES, until(NAMES, cases));
  };
  it("is not held against the last step, which comes weeks later", () => { const lines = theses(() => 0.06).join("\n"); expect(lines).not.toMatch(/finish by their “?Submit by/); expect(lines).not.toMatch(/overdue as the log ends/); });
  it("says how what is handed in just before it turns out, by a column", () => expect(theses((left) => left < 3 ? 0.3 : 0.06).join("\n")).toMatch(/[23]\d% of the cases with “Handed in” less than \d+ days? before their “Submit by” have Result “Failed”, \d% of those where it comes earlier\./));
  it("and nothing where it makes no difference", () => expect(theses(() => 0.12).join("\n")).not.toMatch(/before their “Submit by” have Result/));
});
