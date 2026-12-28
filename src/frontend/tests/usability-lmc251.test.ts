// Round LM-C251: a step not done again when the log ends and the cases that wait for it, the cases' owners under the log's own name,
// one slowdown told once, the one other person named, and whose cases go wrong before which step takes the most work.
import { afterEach, describe, expect, it } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { calendarSeconds } from "../src/calendar-seconds";
import { RUNNING, runningCaseSlices } from "../src/case-target";
import { handsNextSentence } from "../src/hands-next";
import { slightInShort } from "../src/how-they-end";
import { UTC_CLOCK } from "../src/log-clock";
import { logChangeSlices } from "../src/log-changes";
import { plainText } from "../src/log-parts";
import { caseEndings } from "../src/open-cases";
import { logCasesSlices, periodOverviewSlices } from "../src/over-time";
import { nameOwners, OWNER_KEY } from "../src/owner-key";
import { inShort } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import { standstillCases, standstillSentence, standstillSlices, standstillTable } from "../src/standstills";
import { longDuration } from "../src/timing-overview";
import type { MineraExport, Trace } from "../src/types";

/** The same numbers on every run. */
function drawn(seed: number): () => number {
  return () => { seed = (Math.imul(seed, 1_103_515_245) + 12_345) & 0x7fffffff; return seed / 0x80000000; };
}
const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2025, 0, 6, 8);
const workday = (at: number) => { while ([0, 6].includes(new Date(at).getUTCDay())) at = Math.floor(at / DAY) * DAY + DAY + 8 * HOUR; return at; };

interface Step { step: number; at: number; who?: string | null; from?: number }
const trace = (id: string, steps: readonly Step[], attributes: Record<string, string> = {}) => ({ case_id: id, attributes: {}, events: steps.map(({ step, at, who = null, from }) => ({ activity: step, timestamp: new Date(at).toISOString(), resource: who, attributes: { ...attributes, ...(from === undefined ? {} : { start_timestamp: new Date(from).toISOString() }) } })) }) as unknown as Trace;
const casesOf = (traces: readonly Trace[], names: readonly string[]) => wholly(logCasesSlices(traces, names));
const exported = (traces: readonly Trace[], names: readonly string[]): MineraExport => {
  const variants = new Map<string, number>();
  for (const { events } of traces) { const key = events.map(({ activity }) => activity).join(); variants.set(key, (variants.get(key) ?? 0) + 1); }
  return { dataset: "log", activities: names.map((name) => ({ name, count: 1, start_count: 0, end_count: 0 })), edges: [], trace_count: traces.length, event_count: traces.reduce((sum, { events }) => sum + events.length, 0),
    variants: [...variants].sort((a, b) => b[1] - a[1]).map(([key, count]) => ({ count, activities: key.split(",").map(Number) })) } as unknown as MineraExport;
};
const shortOf = (traces: readonly Trace[], names: readonly string[]) => inShort(wholly(reportFindingSlices({ data: exported(traces, names), traces, working: { on: false, text: "" }, map: null, mapNote: null } as never))).shown.map(({ text }) => plainText(text as never));

describe("round LM-C251: a step not done again when the log ends", () => {
  const NAMES = ["Reported", "Inspected", "Repaired", "Citizen informed"], SITES = ["Harbour", "Hill", "West"], END = START + 300 * DAY, SINCE = END - 28 * DAY;
  /** 1,800 requests, some six a working day up to the end; `rests` says which step nobody does at a time. */
  const requests = (rests: (time: number, step: number, site: string) => boolean, end = END) => { const draw = drawn(251); return Array.from({ length: 1800 }, (_, index) => {
    const site = SITES[index % 3], steps: Step[] = [];
    let at = workday(START + index / 6 * DAY + draw() * 6 * HOUR);
    for (const step of [0, 1, 2, 3]) {
      if (step) at = workday(at + (2 + 20 * draw()) * HOUR);
      if (rests(at, step, site)) break;
      steps.push({ step, at, who: step === 1 ? `Inspector ${site}` : ["Ada", "Ben"][index % 2] });
    }
    return trace(`S${index}`, steps.filter((step) => step.at <= end), { District: site });
  }).filter(({ events }) => events.length); };
  const found = (traces: readonly Trace[]) => wholly(standstillSlices(casesOf(traces, NAMES), UTC_CLOCK, calendarSeconds));
  const said = (traces: readonly Trace[]) => found(traces).map((item) => plainText(standstillSentence(item, NAMES, UTC_CLOCK, longDuration)));
  const nobodyInformed = (time: number, step: number) => step === 3 && time >= SINCE, harbour = (time: number, step: number, site: string) => step === 1 && site === "Harbour" && time >= SINCE;

  it("is told with since when, and how many cases wait where it comes next", () => {
    const traces = requests(nobodyInformed), told = found(traces); expect(told).toHaveLength(1); expect(told[0].still).toBe(true);
    expect(said(traces)[0]).toMatch(/^“Citizen informed” has not been done since \d+ Oct 2025: \d+ cases wait where it usually comes next, typically for [\d.]+ days so far instead of [\d.]+ (?:hours|days?)\.$/);
    for (const index of told[0].ids) expect(traces[index].events.at(-1)!.activity).toBe(2);
    expect(told[0].ids.length).toBeGreaterThan(60);
    expect(standstillCases(told[0], NAMES, UTC_CLOCK)).toMatch(/^cases that wait for “Citizen informed”, not done since \d+ Oct 2025$/);
    expect(Array.from(standstillTable(told, NAMES, false).rows)[0].slice(0, 4)).toEqual(["Citizen informed", "all", { date: told[0].last }, "not done again"]);
  });
  it("is told of the one district where it is so, with whose step it is", () => {
    expect(said(requests(harbour))).toEqual([expect.stringMatching(/^With District “Harbour”, “Inspected” has not been done since \d+ Oct 2025: \d+ cases wait .+\. Only Inspector Harbour does it, and has done nothing else in the log since\.$/)]);
  });
  it("tells both where two steps rest at the same time", () => { expect(said(requests((...at) => nobodyInformed(at[0], at[1]) || harbour(...at)))).toHaveLength(2); });
  it("is not where all goes on, nor where the log holds nothing of anybody since", () => {
    expect(found(requests(() => false))).toEqual([]);
    expect(found(requests((time) => time >= SINCE))).toEqual([]);
  });
  it("is not of a step given up long ago", () => { expect(found(requests((time, step) => step === 3 && time >= START + 120 * DAY)).filter(({ still }) => still)).toEqual([]); });
  it("counts the cases that wait for it as running, not as stopped early", () => {
    for (const rests of [nobodyInformed, harbour]) {
      const traces = requests(rests), { table, running, end } = casesOf(traces, NAMES), [{ ids }] = found(traces), waiting = new Set(Array.from(ids, (index) => table.ids[index])), endings = caseEndings(traces, NAMES);
      for (const index of ids) expect(running[index]).toBe(RUNNING);
      expect(wholly(runningCaseSlices(table, end))).toEqual(running);
      expect((endings.stopped?.ids ?? []).filter((id) => waiting.has(id))).toEqual([]);
      expect(endings.open!.end!.ids.filter((id) => waiting.has(id))).toHaveLength(waiting.size);
    }
  });
  it("stands first in short", () => { expect(shortOf(requests(nobodyInformed), NAMES)[0]).toContain("“Citizen informed” has not been done since"); });
  it("does not take a wait that grew before a step for a rest of that step", () => {
    // From some day on the second step takes three weeks longer: nothing comes to the third for three weeks, and hardly anything has come and gone since.
    const draw = drawn(9), late = END - 50 * DAY, traces = Array.from({ length: 1800 }, (_, index) => {
      const at = workday(START + index / 6 * DAY + draw() * 6 * HOUR), seen = workday(at + (at < late ? 1 : 21) * DAY + draw() * 6 * HOUR);
      return trace(`W${index}`, [{ step: 0, at }, { step: 1, at: seen }, { step: 2, at: workday(seen + (4 + 10 * draw()) * HOUR) }, { step: 3, at: workday(seen + (30 + 5 * draw()) * HOUR) }].filter((step) => step.at <= END), { District: SITES[index % 3] });
    });
    expect(found(traces)).toEqual([]);
  });
});

describe("round LM-C251: the cases' owners", () => {
  afterEach(() => nameOwners(null));
  it("go by the log's own name for them, where it says who they are to the case", () => {
    const named = (column: string | null | undefined, others?: string[]) => { nameOwners(column, others); return OWNER_KEY; };
    for (const name of ["Recruiter", "Technician", "Assigned to", "sales_rep", "Sachbearbeiter", "Berater"]) expect(named(name)).toBe(name);
    for (const name of [null, undefined, "", "resource", "org:resource", "User", "user_name", "Name", "Performed By", "changed_by", "Agent ID", "AgentID", "Bearbeitet von", "Column 4", "7"]) expect(named(name), String(name)).toBe("Case owner");
    // A column of the same name that the log keeps beside it is another one.
    expect(named("Recruiter", ["Source", "Recruiter"])).toBe("Case owner");
  });
  it("are told of by it", () => {
    const people = ["Lena Vogt", "Omar Said", "Petra Lang", "Nils Falk"], draw = drawn(3), names = ["Applied", "Phone screen", "Interview", "Rejected"];
    const traces = () => Array.from({ length: 800 }, (_, index) => { const who = people[index % 4], at = START + index * 6 * HOUR; return trace(`A${index}`, (index % 4 === 0 && draw() < 0.6 ? [0, 2, 3] : [0, 1, 2, 3]).map((step, place) => ({ step, at: at + place * (20 + 9 * draw()) * HOUR, who })), { Source: ["Agency", "Referral"][index % 8 < 4 ? 0 : 1] }); });
    expect(attributeBreakdowns(traces()).map(({ key }) => key)).toContain("Case owner");
    nameOwners("Recruiter");
    const keys = attributeBreakdowns(traces()).map(({ key }) => key); expect(keys).toContain("Recruiter"); expect(keys).not.toContain("Case owner");
    const lines = shortOf(traces(), names).join("\n"); expect(lines).toContain("Recruiter “Lena Vogt”"); expect(lines).not.toContain("Case owner");
  });
});

describe("round LM-C251: said once, and by name", () => {
  it("tells a firm's slowdown, not that of the only cases it has as well", () => {
    const names = ["Reported", "Order given", "Repaired", "Closed"], kinds = ["Pothole", "Street light", "Graffiti", "Waste"], draw = drawn(12), since = START + 200 * DAY;
    const traces = Array.from({ length: 2400 }, (_, index) => { const kind = kinds[index % 4], at = START + index * DAY / 8, given = at + (10 + 10 * draw()) * HOUR, done = given + (kind === "Street light" ? given >= since ? 14 : 6 : 5) * DAY * (0.7 + 0.6 * draw()); return trace(`R${index}`, [{ step: 0, at, who: "desk" }, { step: 1, at: given, who: "desk" }, { step: 2, at: done, who: kind === "Street light" ? "Lumo GmbH" : `Crew ${index % 3}` }, { step: 3, at: done + 5 * HOUR, who: "desk" }], { Category: kind }); });
    const cases = casesOf(traces, names), periods = wholly(periodOverviewSlices(cases, UTC_CLOCK, calendarSeconds)), changes = wholly(logChangeSlices(traces, cases, attributeBreakdowns(traces), UTC_CLOCK, calendarSeconds, [], [], null, periods));
    expect(changes.parts).not.toEqual([]);
    expect(changes.times.filter(({ value, group }) => group && value.kind === "time" && value.from === 1 && value.to === 2)).toEqual([]);
  });
  it("names the one other person", () => {
    const item = { step: 0, then: 0, later: true as const, people: [{ name: "ct-2", times: 25, of: 100 }], others: { times: 0, of: 90, name: "ct-1" } };
    expect(plainText(handsNextSentence(item, ["CT-1", "CT-2"], ["CT scan"]))).toBe("“CT scan” is done again later more often after CT-2 (25% of the times) than after CT-1 (0%).");
    expect(plainText(handsNextSentence({ ...item, others: { times: 0, of: 90 } }, ["CT-1", "CT-2"], ["CT scan"]))).toContain("than after the others (0%).");
  });
  it("tells last that whoever gets further is turned down less often", () => {
    const board = (own: number, others: number) => ({ ends: [{ id: "a", step: 3 }], values: [{ words: "cases going through “Phone screen”", way: "through", waited: 90, cases: [own], over: 100, others: { cases: [others], over: 100 } }], told: [[0, 0]] }) as never;
    expect(slightInShort(board(69, 89))).toEqual([false, true]);
    expect(slightInShort(board(40, 10))).toEqual([false, false]);
  });
  it("tells whose cases go wrong four times as often before which step takes the most work", () => {
    const names = ["Order entered", "Customer not at home", "Meter installed", "Commissioning failed", "Billed"], people = ["Ewa Lis", "Jon Hale", "Rui Costa", "Bo Nyman"], draw = drawn(31);
    const traces = Array.from({ length: 2400 }, (_, index) => {
      const who = people[Math.floor(draw() * 4)], type = ["MX-1", "MX-2", "MX-3"][Math.floor(draw() * 3)], steps: Step[] = [];
      let at = START + index * 3 * HOUR;
      const add = (step: number, wait: number, minutes: number) => { const from = at + wait * (0.6 + 0.8 * draw()) * HOUR; at = from + minutes * (0.8 + 0.4 * draw()) * 60_000; steps.push({ step, from, at, who }); };
      add(0, 0, 5); if (draw() < (who === "Ewa Lis" ? 0.24 : 0.05)) add(1, 60, 10); add(2, 80, 55); if (draw() < (type === "MX-3" ? 0.25 : 0.03)) add(3, 40, 15); add(4, 30, 4);
      return trace(`M${index}`, steps, { "Meter type": type });
    }), lines = shortOf(traces, names), whose = lines.findIndex((line) => /Ewa Lis/.test(line) && /Customer not at home/.test(line)), most = lines.findIndex((line) => line.includes("takes the most work"));
    expect(whose).toBeGreaterThanOrEqual(0);
    if (most >= 0) expect(whose).toBeLessThan(most);
  });
});
