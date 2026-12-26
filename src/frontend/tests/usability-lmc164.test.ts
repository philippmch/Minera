// Round LM-C164: cases without a value where the rows are not at hand, compressed logs without a zone, and how far cases get.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { attributeBreakdowns, durationStandOutSlices } from "../src/attribute-breakdown";
import { calendarSeconds } from "../src/calendar-seconds";
import { caseGapSlices, joinGaps } from "../src/case-columns";
import { endGrouping, type Grouping } from "../src/case-groups";
import { compareSlices, comparisonSentences, NONE_GIVEN, type CaseSides, type GroupName, type Pair } from "../src/compare";
import { StoppedCasesNote } from "../src/components/OpenCasesNote";
import { casesOfLogSlices, joinLogSlices } from "../src/flat-cases";
import { guessCsvRoles } from "../src/csv-column-guess";
import { guessedVisits } from "../src/csv-visits";
import { groupOverview } from "../src/group-overview";
import { endBoardSlices } from "../src/how-they-end";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { missingInTable } from "../src/missing-values";
import { fileNamesNoZone } from "../src/no-zone";
import { caseEndings, leftOffIds, worstDropOff } from "../src/open-cases";
import { reportSections } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import { longDuration } from "../src/timing-overview";
import type { MineraExport, Trace } from "../src/types";

const DAY = 86_400_000, START = Date.UTC(2026, 0, 5);
const words = { duration: longDuration, share: (part: number, whole: number) => `${Math.round(100 * part / whole)}%` };

describe("cases without a value whose rows are not at hand", () => {
  /** `lacking` of `size` orders have no contract number; every order's phase changes with its steps, "Reason" comes at the end. */
  const log = (size: number, lacking: number, prefix = "A") => Array.from({ length: size }, (_, index) => ({ case_id: `${prefix}${index}`, attributes: {}, events: [0, 1, 2].map((activity, step) => ({
    activity, timestamp: new Date(START + (index % 90) * DAY + step * 3_600_000).toISOString(),
    attributes: { "Contract No.": index < lacking ? (index % 2 ? "n/a" : "") : `V-${index}`, Region: index % 2 ? "North" : "South", Phase: `P${step}`, ...(step === 2 && index % 3 === 0 ? { Reason: "late" } : {}) },
  })) })) as unknown as Trace[];
  const names = ["Created", "Done", "Billed"], table = (traces: Trace[]) => wholly(casesOfLogSlices(traces, names));

  it("are kept beside the cases, but for columns of the steps and those filled in on the way", () => {
    const gaps = wholly(caseGapSlices(log(200, 60)));
    expect([...gaps].sort().map(([id, lacks]) => [id, lacks?.reduce((sum, one) => sum + one, 0) ?? null])).toEqual([["event:Contract No.", 60], ["event:Region", null]]);
  });
  it("are joined where both logs have the column", () => {
    const joined = joinGaps(new Map([["event:A", null], ["event:B", Uint8Array.of(0, 1)], ["event:C", null]]), new Map([["event:A", Uint8Array.of(1)], ["event:B", null]]), 2, 1);
    expect([...joined]).toEqual([["event:A", Uint8Array.of(0, 0, 1)], ["event:B", Uint8Array.of(0, 1, 0)]]);
  });
  it("are told of two logs", () => {
    const both = wholly(joinLogSlices({ table: table(log(400, 160)), clock: UTC_CLOCK }, { table: table(log(500, 20, "B")), clock: UTC_CLOCK }));
    const compared = wholly(compareSlices(both.table, both.sides, calendarSeconds, [], null, null, [], null, wholly(missingInTable(both.table))))!;
    expect(compared.kinds[0]).toMatchObject({ label: "Contract No.", value: NONE_GIVEN, cases: [160, 20], of: [400, 500], notable: true });
    const sides: Pair<GroupName> = [{ short: "2026", words: "the cases of 2026" }, { short: "2025", words: "those of 2025" }];
    expect(comparisonSentences(compared, sides, words).map(plainText).some((text) => /^40% of them are cases with no Contract No\., 4% of /.test(text))).toBe(true);
  });
  it("are told of filtered cases, but not where the filter says so itself", () => {
    const whole = table(log(400, 160)), sides = Uint8Array.from(whole.ids, (_, index) => index < 120 ? 1 : 2) as CaseSides;
    const compared = wholly(compareSlices(whole, sides, calendarSeconds, [], null, null, [], null, wholly(missingInTable(whole))))!;
    expect(compared.kinds[0]).toMatchObject({ value: NONE_GIVEN, cases: [120, 40], of: [120, 280] });
    const said = (keptBy: string[]) => comparisonSentences(compared, [{ short: "Shown", words: "the cases shown" }, { short: "Rest", words: "the rest" }], { ...words, keptBy } as never).map(plainText).join("\n");
    expect(said([])).toContain("no Contract No.");
    expect(said(["cases with no Contract No."])).not.toContain("no Contract No.");
  });
});

describe("a compressed log", () => {
  it("names its zone or does not", async () => {
    const zipped = async (text: string, name: string) => new File([await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer()], name);
    const xes = (zone: string) => `<log>${`<trace><event><date key="time:timestamp" value="2026-08-07T17:45:00.000${zone}"/></event></trace>`.repeat(3000)}</log>`;
    expect(await fileNamesNoZone(await zipped(xes(""), "log.xes.gz"), {})).toBe(true);
    expect(await fileNamesNoZone(await zipped(xes("+02:00"), "log.xes.gz"), {})).toBe(false);
    const roles = { caseColumn: "Case", activityColumn: "Step", timestampColumn: "Date" };
    expect(await fileNamesNoZone(await zipped("Case,Step,Date\n1,A,2026-08-07 17:45\n", "log.csv.gz"), roles)).toBe(true);
    expect(await fileNamesNoZone(new File(["no gzip"], "log.xes.gz"), {})).toBe(false);
  });
});

describe("cases that leave off all along the way", () => {
  const names = ["Opened", "Data entered", "Mail confirmed", "Identified", "Account opened", "Called"];
  /** How many go no further than each step; the log goes on long after them. */
  const log = (stops: readonly number[], detour = false) => stops.flatMap((cases, last) => Array.from({ length: cases }, (_, index) => ({ case_id: `${last}-${index}`, attributes: {}, events: [
    ...Array.from({ length: last + 1 }, (_, step) => step), ...(detour && index % 2 ? [5, 5] : []),
  ].map((activity, at) => ({ activity, timestamp: new Date(START + (index % 60) * DAY + at * 1_800_000).toISOString() })) }))) as unknown as Trace[];

  it("are told step by step", () => {
    const { stopped } = caseEndings(log([100, 40, 110, 10, 340]), names, [START, START + 400 * DAY]);
    expect(stopped!.along!.map(({ name, came, ids }) => [name, came, ids.length])).toEqual([["Opened", 600, 100], ["Data entered", 500, 40], ["Mail confirmed", 460, 110], ["Identified", 350, 10], ["Account opened", 340, 0]]);
    expect(worstDropOff(stopped!.along!).name).toBe("Mail confirmed");
    const html = renderToStaticMarkup(createElement(StoppedCasesNote, { stopped: stopped!, onFilter: () => undefined }));
    expect(html).toContain("340 of 600 cases (57%) end with “Account opened”");
    expect(html).toContain("<strong>110 (24%)</strong>");
    expect(html).not.toContain("closed outside the log");
  });
  it("are single cases where few do, or at one step only", () => {
    for (const stops of [[5, 6, 5, 4, 580], [0, 0, 160, 0, 440]]) expect(caseEndings(log(stops), names, [START, START + 400 * DAY]).stopped?.along).toBeUndefined();
  });
});

describe("what SAP's users called up", () => {
  const flows = [["ME51N", "ME21N", "MIGO", "MIRO"], ["VA01", "VL01N", "VF01"], ["FB60", "F110"]], users = ["MUELLERH", "KIMJ", "LOPEZM", "ROSSIF"];
  const rows = users.flatMap((user, who) => Array.from({ length: 12 }, (_, day) => [0, 1, 2].flatMap((round) => flows[(who + day + round) % 3].map((code, at) => {
    const time = new Date(Date.UTC(2026, 4, 4 + day, 8 + 3 * round, who + 7 * at)).toISOString();
    return [user, `PC${who + 10}`, code, `SAPL${code.slice(0, 2)}`, time.slice(0, 10), time.slice(11, 19)];
  }))).flat());
  it("is a step each, of the user's runs of them", async () => {
    for (const [who, call] of [["User", "Transaction Code"], ["Benutzer", "Transaktion"], ["User name", "TCode"]]) {
      const names = [who, "Terminal", call, "Program", "Date", "Time"], roles = guessCsvRoles(names, rows);
      expect(roles).toMatchObject({ caseColumn: who, activityColumn: call });
      const found = await guessedVisits(new File([[names, ...rows].map((row) => row.join(",")).join("\n") + "\n"], "sm20.csv"), ",", names, rows, roles, { time: ["Date", "Time"] }, guessCsvRoles);
      expect(found).toMatchObject({ of: who, roles: { caseColumn: who, activityColumn: call } });
      expect(found!.pause).toBeGreaterThan(0);
    }
  });
  it("is no case of the users where a document is named", () => {
    const numbered = rows.map((row, at) => [`45000${String(Math.floor(at / 3)).padStart(5, "0")}`, ...row]);
    expect(guessCsvRoles(["Purchasing Document", "User", "Terminal", "Transaction Code", "Program", "Date", "Time"], numbered).caseColumn).toBe("Purchasing Document");
    expect(guessCsvRoles(["OBJNR", "User", "Terminal", "TCODE", "Program", "Date", "Time"], numbered).caseColumn).not.toBe("User");
  });
});

/** A log's report by its section, as text. */
function reportOf(traces: Trace[], names: readonly string[], groupings?: readonly Grouping[]) {
  const variants = new Map<string, { activities: number[]; count: number }>(), at = (step: number, place: (events: Trace["events"]) => number) => traces.filter(({ events }) => events[place(events)].activity === step).length;
  for (const { events } of traces) { const activities = events.map(({ activity }) => activity), key = activities.join(), kept = variants.get(key) ?? { activities, count: 0 }; kept.count++; variants.set(key, kept); }
  const data = { dataset: "log.csv", trace_count: traces.length, event_count: traces.reduce((sum, { events }) => sum + events.length, 0),
    activities: names.map((name, step) => ({ name, count: traces.reduce((sum, { events }) => sum + events.filter(({ activity }) => activity === step).length, 0), start_count: at(step, () => 0), end_count: at(step, (events) => events.length - 1), rework_cases: 0 })),
    edges: [], variants: [...variants.values()].sort((a, b) => b.count - a.count), resources: { resources: [] }, traces } as unknown as MineraExport;
  const table = wholly(casesOfLogSlices(traces, names)), running = new Uint8Array(traces.length), ends = endGrouping(table, running);
  const board = groupings && ends && wholly(endBoardSlices(table, running, ends, groupings, UTC_CLOCK, calendarSeconds));
  const findings = wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null }));
  const sections = reportSections(board ? { ...findings, overview: { value: { ...groupOverview(table, ends!.groups, calendarSeconds)!, board }, label: "how they end" } } : findings);
  return (id: string) => JSON.stringify(sections.find((section) => section.id === id)?.blocks ?? "");
}

describe("cases that take less time as they leave off", () => {
  const names = ["Opened", "Data entered", "Mail confirmed", "Identified", "Account opened"], MINUTE = 60_000;
  /** Sign-ups on a phone mostly leave off before the first wait of a day; those that go on take as long as the others. */
  const traces = Array.from({ length: 1200 }, (_, index) => {
    const phone = index % 2 === 0, turn = (index * 7919 % 1200) / 1200, last = turn < (phone ? 0.25 : 0.08) ? 1 : turn < (phone ? 0.6 : 0.2) ? 2 : turn < (phone ? 0.63 : 0.25) ? 3 : 4;
    const times = [0, 5, 12, 12 + 1440 * (0.8 + 0.4 * (index * 31 % 97) / 97), 0]; times[4] = times[3] + 300;
    return { case_id: `S${index}`, attributes: { Device: phone ? "Phone" : "Desktop" }, events: Array.from({ length: last + 1 }, (_, step) => ({ activity: step, timestamp: new Date(START + (index % 90) * DAY + times[step] * MINUTE).toISOString(), attributes: {} })) };
  }) as unknown as Trace[];
  const endings = caseEndings(traces, names);

  it("does not make the other values take longer", () => {
    const breakdowns = attributeBreakdowns(traces), told = (left?: ReadonlySet<string> | null) => wholly(durationStandOutSlices(traces, breakdowns, names, 5, calendarSeconds, undefined, left ? function* () { return left; } : undefined)).map(({ label }) => label);
    expect(told()).toContain("Device “Desktop”");
    expect(told(leftOffIds(endings))).toEqual([]);
  });
  it("is told by the steps they never come to, not by waits there", () => {
    const { ids } = endings.stopped!.along!.find(({ name }) => name === "Mail confirmed")!, kept = new Set(ids), flat = wholly(casesOfLogSlices(traces, names));
    const sides = Uint8Array.from(traces, ({ case_id }) => kept.has(case_id) ? 1 : 2);
    const lines = comparisonSentences(wholly(compareSlices(flat, sides, calendarSeconds))!, [{ short: "Shown", words: "the cases shown" }, { short: "Left out", words: "the others" }], words).map(plainText);
    expect(lines[0]).toMatch(/^The cases shown typically take 12 minutes, as none of them comes to “Identified” or “Account opened”; the others typically take 1\.\d days, and \d+% of them come to “Identified”\.$/);
    expect(lines.join(" ")).not.toMatch(/On average|between “Identified”/);
  });
  it("are told in the report with how far they get", () => {
    const report = reportOf(traces, names), finished = traces.filter(({ events }) => events.length === 5).length;
    expect(report("summary")).toContain(`${finished} of 1,200 cases`);
    expect(report("summary")).toContain("leave off on the way, most often at “Mail confirmed”");
    expect(report("ends")).toContain("How far the cases get");
  });
});

it("the report says once that one site takes two steps the other way round", () => {
  const names = ["Reported", "Classified", "Checked", "Closed"], SITES = ["Cork", "Ulm", "Lyon"];
  const traces = Array.from({ length: 600 }, (_, index) => {
    const site = SITES[index % 3], order = site === "Cork" && index % 7 < 3 ? [0, 1, 3, 2] : [0, 1, 2, 3];
    return { case_id: `D${index}`, attributes: { Site: site }, events: order.map((activity, at) => ({ activity, timestamp: new Date(START + (index % 120) * DAY + at * (2 + index % 5) * DAY).toISOString(), attributes: {} })) };
  }) as unknown as Trace[];
  const sites: Grouping = { id: "case:Site", label: "Site", column: true, groups: SITES.map((value, place) => ({ id: value, cases: 200, holds: (at: number) => at % 3 === place, name: { short: value, words: `cases with Site “${value}”` } })) };
  const report = reportOf(traces, names, [sites])("summary");
  expect(report).toContain("do “Closed” before “Checked”");
  // Round LM-C209: closed and checked are one end, whichever comes last, and not told as two.
  expect(report).not.toContain("end with “Closed”");
  expect(report.match(/Cork/g)).toHaveLength(1);
});
