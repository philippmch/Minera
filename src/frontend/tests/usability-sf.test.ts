// Round SF: a change is dated by when the cases came to where it is decided; that all cases take far less is told first; what has become usual is not
// held up; days of the week are told with the wait they make; and who leaves the usual way, by what they do.
import { describe, expect, it } from "vitest";
import { calendarSeconds } from "../src/calendar-seconds";
import type { WaitStandOut } from "../src/attribute-breakdown";
import { daysGroupSlices } from "../src/days-group";
import { heldUpSlices } from "../src/held-up";
import { plainText } from "../src/log-parts";
import { logCasesSlices } from "../src/over-time";
import { inShort } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { shareChangeTold } from "../src/share-changes";
import { inFull } from "../src/compare";
import { wholly } from "../src/slices";
import type { MineraExport, ProcessTreeNode, Trace, VariantStat } from "../src/types";
import { oddLines, wayCaseSlices, type OddCases } from "../src/usual-lines";
import { UTC_CLOCK } from "../src/log-clock";
import type { WeekFinding } from "../src/week-times";

/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2024, 0, 8, 6);
type Row = readonly [step: string, at: number, who?: string | null];
const log = (cases: readonly { rows: readonly Row[]; more?: Record<string, string>; own?: Record<string, string> }[]) => {
  const names = [...new Set(cases.flatMap(({ rows }) => rows.map(([name]) => name)))];
  const traces = cases.map(({ rows, more = {}, own = {} }, id) => ({ case_id: `C${id}`, attributes: own, events: [...rows].sort((a, b) => a[1] - b[1]).map(([name, at, who]) => ({ activity: names.indexOf(name), resource: who ?? null, timestamp: new Date(at).toISOString(), attributes: { ...more } })) }) as unknown as Trace);
  return { names, traces };
};
type Log = ReturnType<typeof log>;
const dataOf = ({ names, traces }: Log) => {
  const counts = names.map(() => [0, 0, 0]), edges = new Map<string, { source: number; target: number; count: number; waits: number[] }>(), variants = new Map<string, { count: number; activities: number[] }>();
  for (const { events } of traces) {
    const steps = events.map(({ activity }) => activity as unknown as number), key = steps.join();
    steps.forEach((step, at) => {
      counts[step][0]++; if (!at) counts[step][1]++; if (at === steps.length - 1) { counts[step][2]++; return; }
      const way = `${step},${steps[at + 1]}`, edge = edges.get(way), wait = (Date.parse(events[at + 1].timestamp as string) - Date.parse(events[at].timestamp as string)) / 1000;
      if (edge) { edge.count++; edge.waits.push(wait); } else edges.set(way, { source: step, target: steps[at + 1], count: 1, waits: [wait] });
    });
    const variant = variants.get(key);
    if (variant) variant.count++; else variants.set(key, { count: 1, activities: steps });
  }
  const performance = { edges: [...edges.values()].map(({ source, target, count, waits }) => { const total = waits.reduce((sum, wait) => sum + wait, 0); return { source, target, stats: { count, total, mean: total / count, median: waits.sort((a, b) => a - b)[count >> 1] } }; }) };
  return { dataset: "log", performance, activities: names.map((name, at) => ({ name, count: counts[at][0], start_count: counts[at][1], end_count: counts[at][2] })), edges: [...edges.values()], trace_count: traces.length, event_count: traces.reduce((all, { events }) => all + events.length, 0), variants: [...variants.values()].sort((a, b) => b.count - a.count), resources: { resources: [...new Set(traces.flatMap(({ events }) => events.flatMap(({ resource }) => resource ? [resource] : [])))].map((name) => ({ name, event_count: 100 })) }, traces } as unknown as MineraExport;
};
const asking = (own: Log) => ({ data: dataOf(own), traces: own.traces, whole: undefined, working: { on: false, text: "" }, map: null, mapNote: null }) as never;
const found = (own: Log) => wholly(reportFindingSlices(asking(own)));

const short = (own: Log) => inShort(found(own)).shown.map((item) => plainText("text" in item ? item.text : item));

/** Referred, admitted a while later and, some of them, put off on that day: more often from `since` on, of those with the hospital. `ahead`: how long they wait to be admitted. */
const operations = (since: number, ahead: number, { from = 0.07, to = 0.35, count = 6000, seed = 7 } = {}) => {
  const luck = dice(seed);
  return log(Array.from({ length: count }, (_, at) => {
    const start = START + at * 360 * DAY / count, hospital = at % 3 ? "North" : "St Anne", admitted = start + ahead * (0.8 + 0.4 * luck()) * DAY, off = luck() < (hospital === "St Anne" && admitted >= since ? to : from);
    return { more: { hospital }, rows: ([["Referred", start], ["Admitted", admitted], ...(off ? [["Cancelled", admitted + 3 * HOUR], ["Admitted", admitted + 9 * DAY]] as Row[] : []), ["Operated", admitted + (off ? 9 : 0) * DAY + 8 * HOUR], ["Discharged", admitted + (off ? 9 : 0) * DAY + (40 + 20 * luck()) * HOUR]] as Row[]) };
  }));
};

describe("round SF: a change is since when the cases came to where it is decided", () => {
  const MAY = Date.UTC(2024, 4, 1);
  const changeOf = (own: Log) => found(own).changes!.steps.find(({ deed, group }) => deed.kind === "through" && own.names[deed.step] === "Cancelled" && group?.name.words.includes("St Anne"))!;
  const own = operations(MAY, 60), change = changeOf(own);
  it("not since those who came then were referred, two months before", () => {
    expect([change.since.short, own.names[change.reached!]]).toEqual(["May 2024", "Admitted"]);
    expect(plainText(inFull(shareChangeTold(change, own.names)))).toMatch(/^Since May 2024 3\d% of the cases with hospital “St Anne” that come to “Admitted” go through “Cancelled”, \d% before\./);
    expect(short(own).some((line) => line.startsWith("Since May 2024 "))).toBe(true);
    expect(short(own).some((line) => /^Since (?:Feb|Mar|Apr) 2024/.test(line))).toBe(false);
  });
  it("its figures are of the cases that came there, and the period it was found at by the start is kept", () => {
    expect(change.periods[change.at].name).toBe("May 2024");
    expect(change.began!.names[change.began!.at]).toMatch(/^(?:Feb|Mar) 2024$/);
    const sum = (key: "cases" | "held", side: (at: number) => boolean) => change.periods.reduce((all, period, at) => all + (period.usable && side(at) ? period[key] : 0), 0);
    expect([Math.abs(sum("held", (at) => at < change.at) - change.held[0]) <= 1, sum("held", (at) => at >= change.at) >= change.held[1]]).toEqual([true, true]);
    expect(change.behind.length).toBe(change.held[1]);
  });
  it("one that is decided within a day is dated as before", () => {
    const near = changeOf(operations(MAY, 0.1));
    expect([near.since.short, near.reached, near.began]).toEqual(["May 2024", undefined, undefined]);
  });
});

describe("round SF: that all cases take far less or more comes first", () => {
  /** Closed after 7 days, since July after 3; three values that each do something more often; and in the last twelve days nobody sees to those by phone. */
  const own = (() => {
    const luck = dice(11), end = START + 360 * DAY;
    return log(Array.from({ length: 5000 }, (_, at) => {
      const start = START + at * 360 * DAY / 5000, kind = ["Printer", "Mail", "Laptop", "Access", "Phone"][Math.floor(luck() * 5)], then = (step: string, odds: number): Row[] => luck() < odds ? [[step, start + (5 + luck()) * HOUR]] : [], solved = start + 20 * HOUR * (0.5 + luck());
      return { more: { kind }, rows: [["Opened", start], ...then("Reassigned", kind === "Printer" ? 0.6 : 0.1), ...then("Waiting", kind === "Mail" ? 0.5 : 0.08), ...then("Parts", kind === "Laptop" ? 0.5 : 0.08), ["Solved", solved], ["Closed", solved + (start < Date.UTC(2024, 6, 1) ? 7 : 3) * DAY + luck() * HOUR]].filter(([step, when]) => when as number < end && (kind !== "Phone" || start < end - 12 * DAY || step === "Opened")) as unknown as Row[] };
    }));
  })();
  it("and is on the Event log however much else there is", () => {
    const lines = short(own);
    expect(lines[0]).toMatch(/^Since Jul 2024 cases take (?:4|3\.9) days less: /);
    expect(lines.some((line) => line.includes("With kind “Phone”, “Solved” has not been done since"))).toBe(true);
    expect(lines.filter((line) => /kind “(?:Printer|Mail|Laptop)”/.test(line)).length).toBeGreaterThanOrEqual(3);
  });
});

describe("round SF: cases that wait as long as has become usual are not held up", () => {
  /** Those of the ledger wait 4 hours, from day 200 on `slow` hours; the last of them are there still, `open` of them since up to `slow` hours before the end. */
  const held = (slow: number, from: number, goes = true) => {
    const luck = dice(5), end = START + 300 * DAY;
    const own = log(Array.from({ length: 15_000 }, (_, at) => {
      const start = START + at * 300 * DAY / 15_000, kind = at % 5 ? "Other" : "Ledger", late = kind === "Ledger" && start >= START + from * DAY, wait = (late ? slow : 4) * (0.8 + 0.4 * luck()) * HOUR, next = start + 2 * HOUR + wait;
      return { more: { kind }, rows: [["Opened", start], ["Assigned", start + 2 * HOUR], ...(next < end && (goes || !late) ? [["Worked on", next], ["Closed", next + HOUR]] : [])].filter(([, at]) => (at as number) < end) as unknown as Row[] };
    }));
    return wholly(heldUpSlices(wholly(logCasesSlices(own.traces, own.names)), calendarSeconds));
  };
  it("where they began to wait longer weeks ago and still go on", () => expect(held(52, 260)).toEqual([]));
  it("but are where none of them goes on any more", () => expect(held(52, 270, false).map(({ value }) => value)).toEqual(["Ledger"]));
});

describe("round SF: the days a place does a step on are told with the wait they make", () => {
  const wait = { key: "site", label: "site “Manila” or “Pune”", value: "Manila", row: { values: ["Manila", "Pune"] }, direction: "before", step: 2, neighbour: 1, median: 9, othersMedian: 3, cases: 50 } as unknown as WaitStandOut;
  const days = (value: string, day = 1, step = 2) => ({ kind: "days", window: { unit: "day", from: day, length: 1 }, step, days: [day], where: { label: "site", value } }) as unknown as WeekFinding & { kind: "days" };
  const groups = (...week: WeekFinding[]) => wholly(daysGroupSlices({ ids: [], offsets: new Uint32Array(1), steps: new Int32Array(0), columns: new Map() } as never, week, [wait])).map(({ label, step, all }) => [label, step, all?.length]);
  it("where each of them has the same ones", () => expect(groups(days("Manila"), days("Pune"))).toEqual([["site “Manila” or “Pune”", 2, 2]]));
  it("and not where one has others, has none, or has them for another step", () => {
    expect(groups(days("Manila"), days("Pune", 3))).toEqual([]);
    expect(groups(days("Manila"))).toEqual([]);
    expect(groups(days("Manila", 1, 4), days("Pune", 1, 4))).toEqual([]);
  });
});

describe("round SF: who leaves the usual way is told by what they do", () => {
  const odd: OddCases = { kind: "way", cases: [0, 1, 2], of: 50, often: { label: "priority", value: "P1", broken: 3, of: 3, others: { broken: 2, of: 47 } }, over: null };
  const line = (item: OddCases) => oddLines([item], []).map(({ text, cases }) => [plainText(text), cases?.count]);
  it("where all with a value go through a step of their own", () => {
    expect(line({ ...odd, does: { step: "Major incident call", held: 3, of: 3, othersHeld: 0, others: 47, cases: [0, 1, 2] } })).toEqual([["All cases with priority “P1” go through “Major incident call”, none of the others.", 3]]);
    expect(line(odd)[0][0]).toContain("do not go the usual way");
  });
  /** One in ten is urgent: those go through the call, and `others` of the rest do as well. */
  const way = (others: number) => {
    const luck = dice(3), own = log(Array.from({ length: 1200 }, (_, at) => {
      const start = START + at * 0.3 * DAY, urgent = at % 10 === 3, call = urgent || luck() < others;
      return { more: { priority: urgent ? "P1" : "P3" }, rows: [["Opened", start], ["Solved", start + 3 * HOUR], ["Closed", start + 9 * HOUR], ...(call ? [["Call", start + HOUR]] as Row[] : [])] as Row[] };
    })), steps = ["Opened", "Solved", "Closed"].map((name) => ({ operator: "activity", activity: own.names.indexOf(name) }));
    return wholly(wayCaseSlices({ operator: "sequence", children: steps } as unknown as ProcessTreeNode, dataOf(own).variants as unknown as VariantStat[], own.traces, wholly(logCasesSlices(own.traces, own.names)), UTC_CLOCK));
  };
  it("the step is the one they all do and hardly any other case", () => {
    const does = way(0.01)!.does!;
    expect([does.step, does.held, does.of, does.cases.length, does.othersHeld > 0]).toEqual(["Call", 120, 120, 120, true]);
  });
  it("and there is none where one in ten of the others does it too", () => expect(way(0.1)!.does).toBeUndefined());
});

describe("round SF: what takes a little of all the time is told where there is room", () => {
  /** Two months until the operation; those of 80 or more, one in seven, stay far longer after it; one surgeon of ten takes longer; with a blood thinner more are put off; since July more are called at one of two sites; and one unit has half of them scanned. */
  const luck = dice(23), own = log(Array.from({ length: 6000 }, (_, at) => {
    const start = START + at * 360 * DAY / 6000, old = at % 7 === 0, surgeon = `S${Math.floor(luck() * 10)}`, thinner = luck() < 0.15, off = luck() < (thinner ? 0.17 : 0.07) ? 9 * DAY : 0, began = start + (50 + 20 * luck()) * DAY + off, ended = began + (surgeon === "S4" ? 2.4 : 1) * (0.8 + 0.4 * luck()) * HOUR, home = ended + (old ? 5.6 : 2) * (0.8 + 0.4 * luck()) * DAY;
    return { more: { site: at % 3 ? "North" : "South", "age group": old ? "80 or more" : "under 80", surgeon, unit: at % 5 === 2 ? "Heart" : "Other", thinner: thinner ? "Yes" : "No" }, rows: [["Referred", start], ...(luck() < (at % 5 === 2 ? 0.5 : 0.05) ? [["Scanned", start + 2 * DAY]] as Row[] : []), ...(off ? [["Put off", began - off]] as Row[] : []), ...(luck() < (at % 3 || start < Date.UTC(2024, 6, 1) ? 0.1 : 0.45) ? [["Called", start + DAY]] as Row[] : []), ["Started", began], ["Ended", ended], ["Went home", home], ...(luck() < 0.8 ? [["Seen again", home + 30 * DAY]] as Row[] : [])] as Row[] };
  }));
  const lines = short(own), one = (words: string) => lines.filter((line) => line.includes(words)).length;
  it("the longer wait of one in seven, and beside it that of one in ten", () => expect([one("age group “80 or more” typically wait 5."), one("surgeon “S4” typically wait 2.")]).toEqual([1, 1]));
  it("and who does a step twice as often", () => expect(one("with thinner “Yes” go through “Put off”")).toBe(1));
});
