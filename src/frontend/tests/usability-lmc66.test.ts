import { describe, expect, it } from "vitest";
import { attributeBreakdowns, dateWall, dueDateRows, wholeCases, wholeLogCounts } from "../src/attribute-breakdown";
import { columnGrouping, filterSides, groupingSlices, groupNames, groupSides, OTHERS, pickGroups, type CompareChoice } from "../src/case-groups";
import { compareCases, comparisonSentences, comparisonTables, gapWords, sharesApart, type ComparisonText } from "../src/compare";
import { nearBatches } from "../src/components/Batches";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { codeNameColumn, csvNeedsColumnChoice, guessCsvRoles } from "../src/csv-column-guess";
import { nearRange } from "../src/far-dates";
import { flatCaseSlices, keepWholeCases, wholeFlatCases } from "../src/flat-cases";
import { UTC_CLOCK } from "../src/log-clock";
import { nearSpectrum } from "../src/performance-spectrum";
import { shareText } from "../src/report";
import { ruledList, ruledListFile } from "../src/ruled-text";
import { wholly } from "../src/slices";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import type { Trace } from "../src/types";

// Round LM-C66: two groups of cases side by side.

const NAMES = ["Receive", "Check", "Ship", "Escalate"];
const HOUR = 3_600_000, START = Date.UTC(2025, 0, 1, 8);
const stamp = (ms: number) => new Date(ms).toISOString();

/** 40 orders a day apart; every fourth is Partner's: checked twice, shipped after 90 to 96 hours (the others after 3 to 5). */
const traces = Array.from({ length: 40 }, (_, i) => {
  const at = START + i * 24 * HOUR, partner = i % 4 === 0, ship = partner ? 90 + i % 7 : 2 + i % 4;
  const event = (activity: number, time: number, resource = "ana") => ({ activity, timestamp: stamp(time), resource, attributes: { Channel: partner ? "Partner" : i % 2 ? "Web" : "Phone" } });
  return { case_id: `O-${i}`, attributes: {}, events: [event(0, at), event(1, at + HOUR, "ben"), ...(partner ? [event(1, at + 2 * HOUR, "cy")] : []), event(2, at + (partner ? 2 + ship : 1 + ship) * HOUR)] };
}) as unknown as Trace[];
const flat = wholly(flatCaseSlices(traces, NAMES));
const groupings = wholly(groupingSlices(traces, flat, attributeBreakdowns(traces), { measure: calendarSeconds, clock: UTC_CLOCK, duration: longDuration, since: null }));
const compare = (choice: Partial<CompareChoice>) => {
  const { grouping, a, b } = pickGroups(groupings, { by: null, a: null, b: OTHERS, since: null, ...choice })!, { sides, both } = groupSides(traces.length, a, b);
  return { grouping, a, b, both, names: groupNames(a, b), compared: compareCases(flat, sides, calendarSeconds)! };
};
const words = (line: readonly ComparisonText[]) => line.map((run) => typeof run === "string" ? run : run.b).join("");
const say = ({ compared, names, a, grouping }: ReturnType<typeof compare>) => comparisonSentences(compared, names, { duration: longDuration, share: shareText, given: a.given, byDuration: grouping.id === "duration" }).map(words);

describe("round LM-C66: two groups of cases", () => {
  it("tells cases apart by what every log has and by its columns", () => {
    expect(groupings.map((grouping) => [grouping.id, grouping.column])).toEqual([["duration", false], ["start", false], ["weekday", false], ["step", false], ["resource", false], ["event:Channel", true]]);
    const ids = (id: string) => groupings.find((grouping) => grouping.id === id)!.groups.map((group) => [group.name.short, group.cases]);
    expect(ids("event:Channel")).toEqual([["Web", 20], ["Partner", 10], ["Phone", 10]]);
    expect(ids("step")).toEqual([["“Check” repeated", 10]]);
    expect(ids("resource")).toEqual([["cy", 10]]);
    expect(ids("start")).toEqual([["From 21 Jan 2025 on", 20], ["Before 21 Jan 2025", 20], ["Jan 2025", 31], ["Feb 2025", 9],
      ["Week of 30 Dec", 5], ["Week of 6 Jan", 7], ["Week of 13 Jan", 7], ["Week of 20 Jan", 7], ["Week of 27 Jan", 7], ["Week of 3 Feb", 7]]);
    expect(ids("duration").map(([name]) => name)).toEqual(["Slowest quarter", "Slowest tenth", "Fastest quarter"]);
    // Each group holds as many cases as its list says.
    for (const grouping of groupings) for (const group of grouping.groups) expect(traces.filter((_, index) => group.holds(index))).toHaveLength(group.cases!);
  });

  it("says how long each takes and where the difference comes from", () => {
    const partner = compare({ by: "event:Channel", a: "Partner" });
    expect(partner.compared.groups.map((group) => [group.cases, group.steps, group.repeating, group.paths])).toEqual([[10, 4, 10, 1], [30, 3, 0, 1]]);
    expect(say(partner)).toEqual([
      "Cases with Channel “Partner” typically take 3.9 days, the other cases 5 hours.",
      "On average they take 3.7 days longer: 3.7 days more between “Check” and “Ship”.",
      "100% of them do “Check” more than once, none of the other cases.",
    ]);
    // What an average case spends between its steps adds up to its duration.
    for (const side of [0, 1] as const) expect(partner.compared.times.reduce((sum, time) => sum + time.perCase[side], 0)).toBeCloseTo(partner.compared.groups[side].mean, 6);
    expect(say(compare({ by: "event:Channel", a: "Web", b: "Phone" }))).toHaveLength(2);
  });

  it("does not make a finding of what the groups were picked by, nor of chance", () => {
    expect(say(compare({ by: "step", a: "again:Check" })).join(" ")).not.toContain("more than once, ");
    const start = compare({ by: "start" });
    expect(start.a.id).toBe("since");
    expect(say(start).at(-1)).toBe("They go through the same steps about as often as the other cases.");
    expect(sharesApart(3, 4, 0, 100)).toBe(false);
    expect(sharesApart(52, 100, 48, 100)).toBe(false);
    expect(sharesApart(80, 100, 20, 100)).toBe(true);
  });

  it("parts the cases on the day asked for, and counts a case in both groups once", () => {
    const since = wholly(groupingSlices(traces, flat, [], { measure: calendarSeconds, clock: UTC_CLOCK, duration: longDuration, since: "2025-02-01" })).find((grouping) => grouping.id === "start")!;
    expect(since.groups.slice(0, 2).map((group) => [group.name.words, group.cases])).toEqual([["cases started from 1 Feb 2025 on", 9], ["cases started before 1 Feb 2025", 31]]);
    const split = groupSides(3, { id: "a", name: { short: "a", words: "a" }, holds: (index) => index < 2 }, { id: "b", name: { short: "b", words: "b" }, holds: (index) => index > 0 });
    expect([[...split.sides], split.both]).toEqual([[1, 1, 2], 1]);
  });

  it("compares the filtered cases with the rest of the log as opened", () => {
    keepWholeCases("log", flat);
    expect(wholeFlatCases("other")).toBeNull();
    const shown = traces.filter((_, index) => index % 4 === 0), sides = filterSides(wholeFlatCases("log")!, shown)!;
    expect(compareCases(flat, sides, calendarSeconds)!.groups.map((group) => group.cases)).toEqual([10, 30]);
    // Filters that leave out events only have no rest to compare with.
    expect(filterSides(flat, traces)).toBeNull();
  });

  it("measures work and waits apart on a log with step starts", () => {
    const timed = traces.map((trace) => ({ ...trace, events: trace.events.map((event) => ({ ...event, attributes: { ...event.attributes, "Start Time": stamp(Date.parse(event.timestamp!) - HOUR / 2) } })) })) as unknown as Trace[];
    const cases = wholly(flatCaseSlices(timed, NAMES)), sides = Uint8Array.from(traces, (_, index) => index % 4 === 0 ? 1 : 2), compared = compareCases(cases, sides, calendarSeconds)!;
    expect(compared.started).toBe(true);
    const work = compared.times.find((time) => time.from === null && time.to === 1)!;
    expect(work.median).toEqual([1800, 1800]);
    expect(work.perCase).toEqual([3600, 1800]);
    for (const side of [0, 1] as const) expect(compared.times.reduce((sum, time) => sum + time.perCase[side], 0)).toBeCloseTo(compared.groups[side].mean, 6);
  });

  it("reads no time from a date that stands for none", () => {
    const filler = [...traces.slice(0, 4), { case_id: "F", attributes: {}, events: [{ activity: 0, timestamp: stamp(START) }, { activity: 2, timestamp: "9999-12-31T00:00:00Z" }] }] as unknown as Trace[];
    const cases = wholly(flatCaseSlices(filler, NAMES, [START, START + 1000 * 24 * HOUR]));
    expect(compareCases(cases, Uint8Array.from([1, 1, 1, 1, 2]), calendarSeconds)!.groups[1]).toMatchObject({ cases: 1, steps: 2, max: 0 });
  });

  it("offers cases without a value, and hands every figure to a workbook", () => {
    const some = traces.map((trace, index) => ({ ...trace, attributes: index % 5 === 0 ? {} : { Region: index % 2 ? "N" : "S" } })) as unknown as Trace[];
    const region = attributeBreakdowns(some).find((entry) => entry.key === "Region")!;
    expect(columnGrouping(some, region)!.groups.map((group) => [group.name.short, group.cases])).toEqual([["S", 16], ["N", 16], ["No Region", 8]]);
    const { compared, names } = compare({ by: "event:Channel", a: "Partner" });
    expect(comparisonTables(compared, names).map((table) => [table.name, [...table.rows].length, table.columns.length])).toEqual([["Comparison", 8, 3], ["Where the time goes", 3, 10], ["Who does the steps", 1, 9], ["Steps taken", 3, 8], ["Common paths", 2, 5]]);
    expect([gapWords([7200, 0], longDuration), gapWords([0, 7200], longDuration), gapWords([5, 5], longDuration)]).toEqual(["2 hours more", "2 hours less", "the same"]);
  });
});

describe("round LM-C66: dates that stand for none", () => {
  const FAR = Date.UTC(9999, 11, 31);
  const line = (id: number, from: number, to: number) => ({ caseId: `O-${id}`, times: [from, to], duration: (to - from) / 1000, speed: 0 as const });

  it("draws the performance spectrum without them, slow and fast among the rest", () => {
    const lines = Array.from({ length: 60 }, (_, i) => line(i, START + i * 24 * HOUR, START + (i * 24 + 1 + i % 3) * HOUR));
    expect(nearSpectrum({ activities: [0, 1], lines, minTime: 0, maxTime: 1, total: 60 } as never)).toBeNull();
    const all = [...lines, line(60, START, FAR), line(61, START, FAR)];
    const { near, left } = nearSpectrum({ activities: [0, 1], lines: all, minTime: START, maxTime: FAR, total: 62 } as never)!;
    expect(left).toBe(2);
    expect([near.minTime, near.maxTime]).toEqual([START, START + (59 * 24 + 3) * HOUR]);
    expect([0, 1, 2].map((speed) => near.lines.filter((entry) => entry.speed === speed).length)).toEqual([20, 20, 20]);
    expect(nearRange(lines.flatMap((entry) => entry.times))).toBeNull();
  });

  it("lists no batch of the events filled in with them", () => {
    const batch = (at: number, events: number) => ({ start: at / 1000, complete: at / 1000 + 60, events: Array.from({ length: events }, () => ({})) });
    const analysis = { groups: [{ activity: "Check", resource: "ana", batches: [batch(START, 3), batch(FAR, 90)], batch_count: 2, event_count: 93 }, { activity: "Ship", resource: "ana", batches: [batch(FAR, 9)], batch_count: 1, event_count: 9 }] };
    const near = nearBatches(analysis as never, [START, START + 100 * HOUR]);
    expect(near.left).toBe(2);
    expect(near.analysis.groups.map((group) => [group.activity, group.batch_count, group.event_count])).toEqual([["Check", 1, 3]]);
  });

  it("counts them on a row of their own, beside the months, and meets no deadline by them", () => {
    const dated = traces.map((trace, i) => ({ ...trace, attributes: { "Due date": i % 5 === 0 ? "9999-12-31" : i % 2 ? `2025-01-${10 + i % 20}` : `2025-03-${10 + i % 20}` } })) as unknown as Trace[];
    const entry = attributeBreakdowns(dated).find((item) => item.key === "Due date")!;
    expect(entry.datePeriod).toBe("month");
    expect(entry.values.map((row) => [row.label, row.cases])).toEqual([["January 2025", 16], ["March 2025", 16], ["No date (9999-12-31)", 8]]);
    expect(entry.values[2].period?.members).toEqual(["9999-12-31"]);
    const whole = wholeLogCounts(dated, [entry]);
    expect(entry.values.map((row) => wholeCases(whole, entry, row))).toEqual([16, 16, 8]);
    expect(dueDateRows(dated, entry)!.reduce((sum, row) => sum + row.cases, 0)).toBe(32);
    // A medical log moved into the next century has its own dates there.
    expect([dateWall("9999-12-31"), dateWall("1900-01-01"), dateWall("2100-01-01")]).toEqual([null, null, null]);
    expect(dateWall("2151-03-04")).not.toBeNull();
  });
});

describe("round LM-C66: exports whose steps are codes, and lists with two lines a record", () => {
  const table = (names: string, row: (i: number) => string) => ({ names: names.split(";"), rows: Array.from({ length: 40 }, (_, i) => row(i).split(";")) });
  const day = (i: number) => `2024-01-${10 + i % 18} 10:00:00`, STEPS = ["Open", "Released", "Shipped", "Closed"];

  it("takes the names of the steps, not their codes", () => {
    const { names, rows } = table("Case ID;Step;Step description;Timestamp", (i) => `O${100 + (i >> 2)};${10 * (1 + i % 4)};${STEPS[i % 4]};${day(i)}`);
    expect(csvNeedsColumnChoice(names, rows)).toBe(true);
    expect(guessedCsvRoles(names, rows).activityColumn).toBe("Step description");
    // Words stay as they are, and so do codes no column names one to one.
    const said = table("Case ID;Activity;Description;Timestamp", (i) => `O${100 + (i >> 2)};${STEPS[i % 4]};${STEPS[i % 4]} it;${day(i)}`);
    expect(csvNeedsColumnChoice(said.names, said.rows)).toBe(false);
    const loose = table("Case ID;Activity;Description;Timestamp", (i) => `O${100 + (i >> 2)};A${i % 4};Order ${i >> 2};${day(i)}`);
    expect(codeNameColumn(loose.names, loose.rows, "Activity")).toBeUndefined();
    const people = table("Case ID;Activity;User name;Timestamp", (i) => `O${100 + (i >> 2)};A${i % 4};${["Ana", "Ben", "Cy", "Di"][i % 4]};${day(i)}`);
    expect(codeNameColumn(people.names, people.rows, "Activity")).toBeUndefined();
  });

  it("reads a purchase order's history by its category, not by the material's text", () => {
    const { names, rows } = table("Purchasing Document;Item;Short Text;PO history category;Posting Date", (i) => `45000000${10 + (i >> 2)};10;Office chair, black, model ${i >> 2};${"EQ"[i % 2]};${day(i)}`);
    expect(guessCsvRoles(names, rows)).toMatchObject({ caseColumn: "Purchasing Document", activityColumn: "PO history category", timestampColumn: "Posting Date" });
  });

  const RULE = "-".repeat(37);
  const head = ["| PO         | Item | Vendor       |", "|    Cat | Date       | User         |"];
  const pair = (i: number) => [`| 450000000${i} | 10   | ACME, Inc.   |`, `|    ${"EQ"[i % 2]}   | 03.03.2025 | MUELLER      |`];

  it("joins the two lines of each record, page after page", async () => {
    const page = (from: number) => ["Purchasing history", RULE, ...head, RULE, ...[0, 1, 2].flatMap((i) => pair(from + i)), RULE];
    const file = await ruledListFile(new File([[...page(0), "", ...page(3)].join("\r\n")], "list.txt"));
    const lines = (await file!.text()).trim().split("\n");
    expect(lines[0]).toBe("PO,Item,Vendor,Cat,Date,User");
    expect(lines).toHaveLength(7);
    expect(lines[4]).toBe('4500000003,10,"ACME, Inc.",Q,03.03.2025,MUELLER');
  });

  it("keeps a record whose second line is missing, and names broken over two lines as one line", async () => {
    const many = Array.from({ length: 9 }, (_, i) => pair(i)).flat();
    const file = await ruledListFile(new File([[RULE, ...head, RULE, ...many, pair(9)[0], RULE].join("\n")], "list.txt"));
    const lines = (await file!.text()).trim().split("\n");
    expect(lines).toHaveLength(11);
    expect(lines[10]).toBe('4500000009,10,"ACME, Inc.",,,');
    expect(ruledList([RULE, "| Purch. | Item |", "| Doc.   |      |", RULE, "| 450001 | 10   |", "| 450002 | 20   |", RULE].join("\n"))?.below).toBeUndefined();
  });
});
