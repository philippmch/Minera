// Round LM-C181: columns only some cases have a value in are told of by those cases, a place or machine of each step together with the time of day, and what is much more often there though in few cases.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns, waitStandOuts } from "../src/attribute-breakdown";
import { calendarSeconds } from "../src/calendar-seconds";
import { compareSlices, comparisonSentences } from "../src/compare";
import { casesOfLogSlices } from "../src/flat-cases";
import { plainText } from "../src/log-parts";
import { missingInTable } from "../src/missing-values";
import { bandLabel, bandLimits, joinedBandLabel } from "../src/number-bands";
import { inShort, reportSections } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import { stepColumnSlices } from "../src/step-columns";
import { longDuration } from "../src/timing-overview";
import type { MineraExport, Trace } from "../src/types";

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR, START = Date.UTC(2026, 2, 2);
const randomly = (seed: number) => () => { let t = seed += 0x6D2B79F5; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
type Step = readonly [step: number, minutes: number, who?: string];
/** A case of steps from `since` (ms) on, each so many minutes after the one before. */
const trace = (index: number, since: number, attributes: Record<string, string>, steps: readonly Step[], cells: Record<string, string> = {}) => {
  let time = since;
  return { case_id: `C-${index}`, attributes, events: steps.map(([activity, minutes, resource]) => ({ activity, timestamp: new Date(time += minutes * MINUTE).toISOString(), attributes: { ...cells }, ...(resource ? { resource } : {}) })) } as unknown as Trace;
};
const logOf = (traces: Trace[], names: readonly string[]) => {
  const paths = new Map<string, number>(), count = (of: (events: Trace["events"]) => number) => traces.reduce((sum, { events }) => sum + of(events), 0);
  for (const { events } of traces) { const path = events.map(({ activity }) => activity).join(); paths.set(path, (paths.get(path) ?? 0) + 1); }
  return { dataset: "x.csv", trace_count: traces.length, event_count: count((events) => events.length), edges: [], traces,
    resources: { resources: [...new Set(traces.flatMap(({ events }) => events.flatMap(({ resource }) => resource ?? [])))].map((name) => ({ name, event_count: count((events) => events.filter(({ resource }) => resource === name).length) })) },
    activities: names.map((name, step) => ({ name, count: count((events) => events.filter(({ activity }) => activity === step).length), start_count: 0, end_count: count((events) => Number(events.at(-1)!.activity === step)) })),
    variants: [...paths].sort(([, a], [, b]) => b - a).map(([path, cases]) => ({ activities: path.split(",").map(Number), count: cases })) } as unknown as MineraExport;
};
const found = (traces: Trace[], names: readonly string[]) => wholly(reportFindingSlices({ data: logOf(traces, names), traces, working: { on: false, text: "" }, map: null, mapNote: null } as never));
const short = (traces: Trace[], names: readonly string[]) => inShort(found(traces, names)).shown.map(({ text }) => plainText(text));
const section = (traces: Trace[], names: readonly string[], id: string) => (reportSections(found(traces, names)).find((one) => one.id === id)?.blocks ?? []).flatMap((block) => block.kind === "list" ? block.items.map((item) => plainText(item)) : []);


/** The same with a column of its own at each step. */
const placedAt = (one: Trace, column: string, at: readonly (string | null)[]) => ({ ...one, events: one.events.map((event, place) => ({ ...event, attributes: at[place] === null ? {} : { [column]: at[place] } })) }) as Trace;

describe("round LM-C181: columns only some cases have a value in", () => {
  const CLAIMS = ["Submitted", "Sent back", "Approved", "Paid"];
  /** `given`: the share of the cases with a value, which are sent back far more often. */
  const claims = (key: string, valueOf: (next: () => number) => string, given: number) => { const next = randomly(21); return Array.from({ length: 1400 }, (_, index) => {
    const has = next() < given, back = next() < (has ? 0.5 : 0.05);
    return trace(index, START + index * HOUR, has ? { [key]: valueOf(next) } : {}, [[0, 0], ...(back ? [[1, 300 + 300 * next()]] as Step[] : []), [2, 400 + 400 * next()], [3, 1000]]);
  }); };
  it("are told of by the few that have it", () => {
    const lines = short(claims("Receipt missing", () => "Yes", 0.2), CLAIMS);
    expect(lines.some((line) => /^(4|5)\d% of the cases with Receipt missing “Yes” go through “Sent back”, \d% of the others\.$/.test(line))).toBe(true);
    expect(lines.join("\n")).not.toContain("no Receipt missing");
  });
  it("also where the values differ from case to case", () => {
    expect(short(claims("Voucher", (next) => `V${Math.floor(next() * 1e7)}`, 0.2), CLAIMS).join("\n")).toMatch(/\d+% of the cases with Voucher filled in go through “Sent back”, \d% of the others\./);
  });
  it("and by the few that lack it where most have one", () => {
    expect(short(claims("Receipt", () => "Yes", 0.8), CLAIMS).join("\n")).toMatch(/\d% of the cases with no Receipt go through “Sent back”, (4|5)\d% of the others/);
  });
  it("where the wait of those without one is long, it is told of them, and Keep keeps them", () => {
    const next = randomly(22), traces = Array.from({ length: 1200 }, (_, index) => { const phone = next() < 0.82; return trace(index, START + index * HOUR, phone ? { Phone: "yes" } : {}, [[0, 0], [2, 60 + 60 * next() + (phone ? 0 : 900)], [3, 100 + 50 * next()]]); });
    const item = waitStandOuts(traces, attributeBreakdowns(traces), CLAIMS).find(({ key }) => key === "Phone")!, lacking = traces.filter(({ attributes }) => !attributes!.Phone).map(({ case_id }) => case_id);
    expect(item).toMatchObject({ label: "no Phone", cases: lacking.length, others: traces.length - lacking.length });
    expect(item.median).toBeGreaterThan(5 * item.othersMedian);
    expect(item.row.picked).toEqual({ ids: lacking, text: "cases with no Phone" });
    expect(short(traces, CLAIMS).join("\n")).toMatch(/Cases with no Phone typically wait 1\d hours/);
  });
});

describe("round LM-C181: a place of each step", () => {
  const BAGS = ["Checked in", "Sorted", "Loaded"];
  const bags = (slow: string | null, column = "Location") => { const next = randomly(12); return Array.from({ length: 1500 }, (_, index) => {
    const belt = `Belt ${1 + Math.floor(next() * 3)}`, since = START + Math.floor(next() * 60 * 24 * 60) * MINUTE, hour = new Date(since + 30 * MINUTE).getUTCHours();
    return placedAt(trace(index, since, {}, [[0, 0], [1, 30], [2, 25 + next() * 30 + (belt === slow && (hour >= 22 || hour < 5) ? 60 : 0)]]), column, ["Desk", belt, "Ramp"]);
  }); };
  it("is told with the hours at which the wait after it is long", () => {
    expect(short(bags("Belt 2"), BAGS).find((line) => line.includes("Belt 2"))).toMatch(/^From “Sorted” to “Loaded” it typically takes 1\.\d hours with Location “Belt 2” where “Sorted” is between 2[12]:00 and [56]:00, \d+ minutes at other times; with the others (about )?\d+ minutes either way\.$/);
    expect(short(bags(null), BAGS).some((line) => line.includes("Belt"))).toBe(false);
  });
  const ROOMS = ["Admitted", "Brought in", "Incision", "Discharged"];
  it("and with the weekday, once", () => {
    const next = randomly(23), traces = Array.from({ length: 1400 }, (_, index) => {
      const room = `Theatre ${1 + Math.floor(next() * 3)}`, since = START + Math.floor(next() * 200) * DAY + (7 + 9 * next()) * HOUR, slow = room === "Theatre 2" && new Date(since).getUTCDay() === 1;
      return placedAt(trace(index, since, {}, [[0, 0], [1, 30], [2, 10 + 15 * next() + (slow ? 60 : 0)], [3, 200 + 100 * next()]]), "Room", ["Ward", room, room, "Ward"]);
    });
    const lines = short(traces, ROOMS).filter((line) => line.includes("Theatre 2"));
    expect(lines).toEqual([expect.stringMatching(/^From “Brought in” to “Incision” it typically takes 1\.\d hours with Room “Theatre 2” where “Brought in” is on a Monday/)]);
    expect(section(traces, ROOMS, "differences").filter((line) => line.includes("Monday"))).toHaveLength(1);
  });
  it("is read at each step, but for amounts, outcomes and the people themselves", () => {
    const traces = bags("Belt 2"), [column] = wholly(stepColumnSlices(wholly(casesOfLogSlices(traces, BAGS))));
    expect(column.label).toBe("Location");
    expect(Array.from(column.of.subarray(0, 3), (value) => column.values[value])).toEqual(traces[0].events.map(({ attributes }) => attributes!.Location));
    const columnsOf = (own: Trace[]) => wholly(stepColumnSlices(wholly(casesOfLogSlices(own, BAGS)))).map(({ label }) => label);
    // Round LM-C242: what came of a step can be asked for in a table, and is marked so that nothing is found out by it.
    expect(wholly(stepColumnSlices(wholly(casesOfLogSlices(bags(null, "Status"), BAGS)))).map(({ label, outcome }) => [label, outcome])).toEqual([["Status", true]]);
    expect(columnsOf(bags(null).map((one) => ({ ...one, events: one.events.map((event) => ({ ...event, resource: event.attributes!.Location! })) }) as Trace))).toEqual([]);
    expect(columnsOf(bags(null).map((one, index) => placedAt(one, "Pieces", ["1", String(index % 9), "2"])))).toEqual([]);
  });
});

describe("round LM-C181: the first lines", () => {
  it("say what few cases come to, where some come to it many times as often", () => {
    const names = ["Admitted", "Operated", "Brought back", "Discharged"], next = randomly(24), traces = Array.from({ length: 1400 }, (_, index) => {
      const Specialty = ["ENT", "Eye", "General", "Orthopaedics"][Math.floor(next() * 4)], back = next() < (Specialty === "ENT" ? 0.12 : 0.012);
      return trace(index, START + index * HOUR, { Specialty }, [[0, 0], [1, 100 + 100 * next()], ...(back ? [[2, 300]] as Step[] : []), [3, 900 + 300 * next()]]);
    });
    expect(short(traces, names).join("\n")).toMatch(/\d+% of the cases with Specialty “ENT” go through “Brought back”, [12]% of the others/);
  });
  it("name the highest numbers as from where they start", () => {
    expect(bandLabel({ min: 200, max: 320 }, true, false, true)).toBe("200 or more");
    expect(bandLimits({ min: 200, max: 320 }, "200 or more")).toEqual({ min: 200 });
    expect(bandLabel({ min: 60, max: 160 }, true, false, false)).toBe("60 – 160");
    expect(joinedBandLabel("200 – 240", "320", undefined, true)).toBe("200 or more");
    expect(joinedBandLabel("60 – 160", "200")).toBe("60 – 200");
  });
});
describe("round LM-C181: what the filters say is no news", () => {
  it("also of the cases without a value, once those with one are kept", () => {
    const random = randomly(9), traces = Array.from({ length: 600 }, (_, index) => trace(index, START + index * 3 * HOUR, random() < 0.15 ? { fragile: "yes" } : {}, [[0, 0], [1, 60 + random() * 90], [2, 60 + random() * 90]]));
    const table = wholly(casesOfLogSlices(traces, ["Picked up", "Sorted", "Delivered"]));
    const compared = wholly(compareSlices(table, Uint8Array.from(traces, ({ attributes }) => attributes!.fragile && random() < 0.7 ? 1 : 2), calendarSeconds, [], null, null, [], null, wholly(missingInTable(table))))!;
    const said = (keptBy: string[]) => comparisonSentences(compared, [{ short: "Shown", words: "the cases shown" }, { short: "Left out", words: "the others" }], { duration: longDuration, share: (part, all) => `${Math.round(100 * part / all)}%`, keptBy }).map(plainText).join("\n");
    expect(said([])).toContain("no fragile");
    expect(said(["only the cases with fragile “yes” and facility “Hub South”"])).not.toContain("fragile");
  });
});
