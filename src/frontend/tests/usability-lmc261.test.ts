// Round LM-C261: what comes later is counted fairly while cases still run, a change says after whose work it comes, and what somebody has to look at stands first.
import { describe, expect, it } from "vitest";
import { plainText } from "../src/log-parts";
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
/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2025, 0, 6, 8);
type Step = readonly [activity: number, time: number, who?: string];
/** A case of those of its steps that were done before the log ends. */
const made = (id: number, steps: readonly Step[], ends = Infinity, attributes: Record<string, string> = {}) => ({ case_id: `C${id}`, attributes, events: steps.filter(([, time]) => time < ends).map(([activity, time, resource]) => ({ activity, resource: resource ?? null, timestamp: new Date(time).toISOString(), attributes: {} })) }) as unknown as Trace;
const some = (traces: Trace[]) => traces.filter(({ events }) => events.length);
const has = (lines: readonly string[], like: RegExp) => lines.filter((line) => like.test(line));

describe("round LM-C261: what comes later, while cases still run", () => {
  const STEPS = ["Received", "Opinion", "Approved", "Refused", "Started", "Called"];
  it("counts those approved that wait for their end as well", () => {
    // Dr. Falk refuses 40%, the others 12%. Whoever is approved starts four months later: most of these still run.
    const luck = dice(41), who = ["Falk", "Sander", "Ilic", "Voss"], ends = START + 300 * DAY, truth = { falk: 0, refused: 0 };
    const traces = some(Array.from({ length: 1600 }, (_, index) => {
      const start = START + 290 * luck() * DAY, doer = who[Math.floor(4 * luck())], refused = luck() < (doer === "Falk" ? 0.4 : 0.12), opinion = start + (1 + 2 * luck()) * DAY, decided = opinion + (1 + luck()) * DAY;
      if (doer === "Falk" && decided < ends) { truth.falk++; if (refused) truth.refused++; }
      return made(index, [[0, start, "Post"], [1, opinion, doer], ...(refused ? [...(luck() < 0.5 ? [[5, decided - 5 * HOUR, "Office"]] as Step[] : []), [3, decided, "Office"]] : [[2, decided, "Office"], [4, decided + (100 + 40 * luck()) * DAY, "Clinic"]]) as Step[]], ends);
    }));
    const told = has(findingsOf(STEPS, traces).told, /by Falk .*“Refused”/)[0], share = Number(/Falk \((\d+)% of the cases\)/.exec(told)?.[1]);
    expect(Math.abs(share - 100 * truth.refused / truth.falk)).toBeLessThanOrEqual(2);
  });
});

describe("round LM-C261: a step somebody leaves out", () => {
  const STEPS = ["Asked", "Forms sent", "Reminder sent", "Forms returned", "Done"];
  it("is told as left out, not as the next one coming more often", () => {
    const luck = dice(43), who = ["Priya", "Tom", "Farah", "Owen"], traces = Array.from({ length: 1200 }, (_, index) => {
      const start = START + 300 * luck() * DAY, doer = who[Math.floor(4 * luck())], reminded = doer !== "Priya" && luck() < 0.3;
      return made(index, [[0, start, "Portal"], [1, start + 5 * HOUR, doer], ...(reminded ? [[2, start + 60 * HOUR, doer]] : []) as Step[], [3, start + 90 * HOUR, "Member"], [4, start + 100 * HOUR, doer]]);
    });
    const { told, lines } = findingsOf(STEPS, traces);
    expect(has(told, /After “Forms sent” by Priya “Reminder sent” never comes next, after the others in \d+% of the cases\./).length).toBeGreaterThan(0);
    expect(has(lines, /“Reminder sent” never comes next/)).toHaveLength(1);
    expect(has(told, /“Forms returned” comes next more often/)).toEqual([]);
  });
});

describe("round LM-C261: a step that comes more often since some day", () => {
  const STEPS = ["Strip", "Rebuild", "Test", "Ship"], BENCHES = ["Bench 1", "Bench 2", "Bench 3"], SINCE = START + 150 * DAY;
  const repairs = (worse: (bench: string) => number) => { const luck = dice(47); return Array.from({ length: 1800 }, (_, index) => {
    const steps: Step[] = [[0, START + 300 * luck() * DAY, "Joao"]]; let time = steps[0][1], again = true;
    while (again) { const bench = BENCHES[Math.floor(3 * luck())]; steps.push([1, time += (10 + 10 * luck()) * HOUR, "Petra"], [2, time += (10 + 10 * luck()) * HOUR, bench]); again = luck() < (time > SINCE ? worse(bench) : 0.05); }
    return made(index, [...steps, [3, time + 20 * HOUR, "Stores"]]);
  }); };
  it("says after whose work, where it is one of them", () => {
    const { told, lines } = findingsOf(STEPS, repairs((bench) => bench === "Bench 2" ? 0.4 : 0.05)), after = /more than once, .+ before\. That comes after “Test” by Bench 2: (3\d|4\d)% of the times since then, \d% before; after the others \d%, (as|\d%) before\./;
    expect(has(told, after).length).toBeGreaterThan(0);
    expect(has(lines, after)).toHaveLength(1);
    // And not a second time, without its date.
    expect(has(lines, /done again later more often after Bench 2/)).toEqual([]);
  });
  it("says nothing of whom where it is so with all", () => {
    const { told } = findingsOf(STEPS, repairs(() => 0.25));
    expect(has(told, /“Rebuild” more than once/).length).toBeGreaterThan(0);
    expect(has(told, /That comes after/)).toEqual([]);
  });
});

describe("round LM-C261: a step that about half of the cases take", () => {
  it("is told where far more of the others go on to what nobody wants", () => {
    const luck = dice(53), traces = Array.from({ length: 1500 }, (_, index) => {
      const start = START + 300 * luck() * DAY, refused = luck() < 0.3, called = luck() < 0.5, objects = luck() < (called ? 0.2 : 0.6);
      return made(index, [[0, start], [1, start + DAY], ...(refused ? [...(called ? [[2, start + 1.5 * DAY]] as Step[] : []), [3, start + 2 * DAY], ...(objects ? [[4, start + 12 * DAY]] as Step[] : [])] : [[5, start + 3 * DAY]]) as Step[]]);
    });
    const { told, lines } = findingsOf(["Received", "Opinion", "Call", "Refused", "Objection", "Approved"], traces), like = /Without “Call” before “Refused”, (5\d|6\d)% of the cases go on to “Objection”, with it (1\d|2\d)%\./;
    expect(has(told, like).length).toBeGreaterThan(0); expect(has(lines, like)).toHaveLength(1);
  });
});

describe("round LM-C261: a step that is no longer done", () => {
  it("does not make the cases with it slow because the late ones that are over were quick", () => {
    // One of three teams works without the check in the last quarter; how long a case takes has nothing to do with it.
    const luck = dice(59), ends = START + 360 * DAY, traces = some(Array.from({ length: 2400 }, (_, index) => {
      const start = START + 355 * luck() * DAY, team = ["North", "South", "West"][Math.floor(3 * luck())], checked = team !== "North" || start < START + 270 * DAY;
      return made(index, [[0, start], ...(checked ? [[1, start + 2 * HOUR]] : []) as Step[], [2, start + DAY], [3, start + (5 + 80 * luck()) * DAY]], ends, { Team: team });
    }));
    const { told } = findingsOf(["Received", "Check", "Opinion", "Done"], traces);
    expect(has(told, /(none|\d%) of the cases with Team “North” go through “Check”, all before/).length).toBeGreaterThan(0);
    expect(has(told, /through “Check”.* days/)).toEqual([]);
  });
});

describe("round LM-C261: two shifts", () => {
  it("are told by the one with fewer cases", () => {
    const luck = dice(61), traces = Array.from({ length: 1600 }, (_, index) => {
      const day = START + Math.floor(300 * luck()) * DAY, late = luck() < 0.25, paint = day + DAY + (late ? 10 + 3.9 * luck() : -2 + 11.9 * luck()) * HOUR, again = luck() < (late ? 0.3 : 0.04);
      return made(index, [[0, day], [1, paint], ...(again ? [[1, paint + DAY]] : []) as Step[], [2, paint + 3 * DAY]]);
    });
    const { told } = findingsOf(["Rebuild", "Paint", "Ship"], traces);
    expect(has(told, /^(2|3)\d% of the cases with “Paint” between 18:00 and 22:00 do it more than once, \d% of the others\.$/).length).toBeGreaterThan(0);
    expect(has(told, /between 6:00 and 18:00 do it more than once/)).toEqual([]);
  });
});

describe("round LM-C261: a trouble of two things together", () => {
  it("stands before how many cases do a step again", () => {
    const luck = dice(67), traces = Array.from({ length: 3000 }, (_, index) => {
      const start = START + 300 * luck() * DAY, district = ["North", "South", "Centre", "East"][Math.floor(4 * luck())], firm = ["Aguasur", "Hidrotec", "Obras"][Math.floor(3 * luck())], old = luck() < 0.4, back = luck() < (district === "North" && firm === "Aguasur" ? 0.33 : old ? 0.15 : 0.04);
      return made(index, [[0, start, "Desk"], [1, start + 5 * HOUR, "Lucia"], [2, start + 30 * HOUR, firm], ...(back ? [[3, start + 120 * HOUR, "Desk"], [2, start + 150 * HOUR, firm]] : []) as Step[], [4, start + 200 * HOUR, "Desk"]], Infinity, { District: district, Firm: firm, Pipe: old ? "old" : "new" });
    });
    const { lines } = findingsOf(["Reported", "Inspected", "Repaired", "Reported again", "Closed"], traces), at = lines.findIndex((line) => /^3\d% of the cases with Firm “Aguasur” and District “North” go through “Reported again”/.test(line));
    expect(at).toBeGreaterThanOrEqual(0);
    // Round LM-C333: these are the very cases reported again, so the second line is not said any more.
    expect(lines.findIndex((line) => /do a step more than once/.test(line))).toBe(-1);
  });
});
