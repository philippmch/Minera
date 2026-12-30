import { describe, expect, it } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { EVERY, everyGroup, groupingSlices, logGroups, manyGroups, OTHERS, pickGroups } from "../src/case-groups";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { compareCases, comparisonSentences, type ComparisonText } from "../src/compare";
import { changeLogColumns } from "../src/csv-activity-join";
import { milestoneColumns } from "../src/csv-milestones";
import { flatCaseSlices, flatSpan, joinLogSlices, keepLog, keepWholeCases, otherLogs, wholeFlatCases, type FlatCases } from "../src/flat-cases";
import { groupOverview, OVERVIEW_GROUPS, overviewSentences, overviewTables, rowReasons } from "../src/group-overview";
import { clockFromSamples, clockText, UTC_CLOCK } from "../src/log-clock";
import { shareText } from "../src/report";
import { wholly } from "../src/slices";
import { sampleStartColumn } from "../src/step-durations";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import type { Trace } from "../src/types";

// Round LM-C67: every group of cases side by side, and two logs beside each other.

const HOUR = 3_600_000, START = Date.UTC(2025, 0, 1, 8);
const stamp = (ms: number) => new Date(ms).toISOString();
const words = (line: readonly ComparisonText[]) => line.map((run) => typeof run === "string" ? run : run.b).join("");

/** `size` orders a day apart from `from` on; the South's wait 40 to 46 hours longer for "Ship", the East's checks take 10 longer. */
const orders = (size: number, from = START, extra = 0, prefix = "O") => Array.from({ length: size }, (_, i) => {
  const at = from + i * 24 * HOUR, region = ["North", "South", "East"][i % 3];
  const check = (region === "East" ? 11 : 1) + (i % 5) / 10, ship = (region === "South" ? 44 : 4) + i % 4 + extra;
  const event = (activity: number, time: number) => ({ activity, timestamp: stamp(time), resource: i % 2 ? "ana" : "ben", attributes: {} });
  return { case_id: `${prefix}-${i}`, attributes: { Region: region }, events: [event(0, at), event(1, at + check * HOUR), event(2, at + (check + ship) * HOUR)] };
}) as unknown as Trace[];
const NAMES = ["Receive", "Check", "Ship"];
const traces = orders(90), flat = wholly(flatCaseSlices(traces, NAMES));
const groupings = wholly(groupingSlices(traces, flat, attributeBreakdowns(traces), { measure: calendarSeconds, clock: UTC_CLOCK, duration: longDuration, since: null }));
const by = (id: string) => groupings.find((grouping) => grouping.id === id)!;

describe("round LM-C67: every group side by side", () => {
  const overview = groupOverview(flat, everyGroup(by("case:Region")), calendarSeconds)!;

  it("gives each value its durations and where its time goes, the slowest first", () => {
    // Round QE: beside the spread of all cases the East is no quicker, as in the sentences below; its own checks still are marked as longer.
    expect(overview.rows.map((row) => [row.name.short, row.cases, row.apart])).toEqual([["South", 30, true], ["East", 30, false], ["North", 30, true]]);
    expect(overview.rows[1].notable[1] && overview.rows[1].gaps[1] > 0).toBe(true);
    // A row's times add up to its average, as the whole log's do.
    for (const row of overview.rows) expect(row.perCase.reduce((sum, value) => sum + value, 0)).toBeCloseTo(row.mean, 6);
    expect(overview.times.reduce((sum, time) => sum + time.perCase, 0)).toBeCloseTo(overview.all.mean, 6);
    expect(overview.times.map((time) => [time.from, time.to])).toEqual([[1, 2], [0, 1]]);
    expect(rowReasons(overview, overview.rows[0])).toEqual([0]);
  });

  it("says the same of a value as the comparison with the others does", () => {
    const { a, b } = pickGroups(groupings, { by: "case:Region", a: "South", b: OTHERS, since: null })!;
    expect(b).toBeNull();
    const compared = compareCases(flat, Uint8Array.from(traces, (_, index) => a.holds(index) ? 1 : 2), calendarSeconds)!, south = overview.rows[0];
    expect([south.median, south.mean, south.gap]).toEqual([compared.groups[0].median, compared.groups[0].mean, compared.groups[0].mean - compared.groups[1].mean]);
    const ship = compared.times.find((time) => time.from === 1 && time.to === 2)!;
    expect(south.gaps[0]).toBeCloseTo(ship.perCase[0] - ship.perCase[1], 6);
  });

  it("puts the findings in sentences", () => {
    expect(overviewSentences(overview, longDuration).map(words)[0]).toBe("South: 1.9 days on average, 1.5 days longer than the other cases: 1.7 days more between “Check” and “Ship”.");
    // One slow group makes both others shorter than the rest: only what is left without it is told next.
    const slow = orders(90).map((trace) => trace.attributes!.Region === "East" ? { ...trace, events: orders(90).find((other) => other.case_id === trace.case_id.replace(/\d+$/, (id) => String(Number(id) - 2)))!.events } : trace) as unknown as Trace[];
    expect(groupOverview(wholly(flatCaseSlices(slow, NAMES)), everyGroup(by("case:Region")), calendarSeconds)!.standOut).toEqual(["South"]);
    expect([overview.standOut, overview.overlap]).toEqual([["South", "East"], false]);
    const alike = groupOverview(flat, everyGroup(by("resource")), calendarSeconds)!;
    expect(overviewSentences(alike, longDuration).map(words)).toEqual(["No group's cases take longer or shorter than the others on average, beyond what chance would have."]);
  });

  it("offers it for more than two groups, periods in order, not for how long cases take", () => {
    expect(groupings.filter(manyGroups).map((grouping) => grouping.id)).toEqual(["start", "weekday", "case:Region"]);
    // Round LM-C149: a quarter's weeks stand side by side, its months are there to pick.
    const weeks = everyGroup(by("start")).map((group) => group.name.short);
    expect([weeks.length, weeks[0], weeks.at(-1)]).toEqual([14, "Week of 30 Dec", "Week of 31 Mar"]);
    expect(by("start").groups.filter((group) => group.whole).map((group) => group.name.short)).toEqual(["Jan 2025", "Feb 2025", "Mar 2025"]);
    expect(groupOverview(flat, everyGroup(by("start")), calendarSeconds, true)!.rows.map((row) => row.name.short)).toEqual(weeks);
    expect(pickGroups(groupings, { by: "case:Region", a: EVERY, b: OTHERS, since: null })!.every).toBe(true);
    expect(pickGroups(groupings, { by: "resource", a: EVERY, b: OTHERS, since: null })!.every).toBe(false);
  });

  it("keeps the groups with the most cases of a long list, and hands every row to a workbook", () => {
    const many = Array.from({ length: 60 }, (_, group) => ({ id: String(group), cases: group < 30 ? 2 : 1, name: { short: `G${group}`, words: `G${group}` }, holds: (index: number) => index % 60 === group }));
    const long = groupOverview(flat, many, calendarSeconds)!;
    expect([long.rows.length, long.more]).toEqual([OVERVIEW_GROUPS, 60 - OVERVIEW_GROUPS]);
    const [side, times] = overviewTables(overview, "Region");
    expect([...side.rows].map((row) => [row[0], row[1]])).toEqual([["South", 30], ["East", 30], ["North", 30], ["All cases", 90]]);
    expect(times.columns.map((column) => column.header)).toEqual(["From", "To", "All cases (hours)", "South (hours)", "East (hours)", "North (hours)"]);
  });
});

describe("round LM-C67: two logs", () => {
  const table = (names: readonly string[], list = orders(30, Date.UTC(2024, 0, 1, 8), 20, "P")) => wholly(flatCaseSlices(list, names));
  const own = { table: flat, clock: UTC_CLOCK };

  it("compares a log with the one before it, step by name", () => {
    const joined = wholly(joinLogSlices(own, { table: table(["RECEIVE", "Check", "Send off"]), clock: UTC_CLOCK }));
    expect(joined.table.names).toEqual(["Receive", "Check", "Ship", "Send off"]);
    expect([joined.only, joined.shared, joined.startsLeftOut]).toEqual([[["Ship"], ["Send off"]], 0, null]);
    const compared = compareCases(joined.table, joined.sides, calendarSeconds)!;
    expect(compared.groups.map((group) => group.cases)).toEqual([90, 30]);
    expect(compared.groups[1].mean).toBeCloseTo(compared.groups[0].mean + 20 * 3600, -3);
    const names = logGroups({ name: "2025.csv", filtered: true, ...own }, [{ id: "x", name: "2024.csv", table: table(NAMES), clock: UTC_CLOCK, filtered: false }]).groups.map((group) => group.name);
    expect(names.map((name) => name.words)).toEqual(["cases of “2025.csv” the filters keep", "cases of “2024.csv”"]);
    expect(words(comparisonSentences(compared, [names[0], names[1]], { duration: longDuration, share: shareText })[0])).toBe("Cases of “2025.csv” the filters keep typically take 17 hours, cases of “2024.csv” 1.5 days.");
  });

  it("reads two names as one step where told to, whichever log comes first", () => {
    const other = { table: table(["Receive", "Check", "Send off"]), clock: UTC_CLOCK }, same = [["Ship", "Send off"]] as const;
    const joined = wholly(joinLogSlices(own, other, same)), turned = wholly(joinLogSlices(other, own, same));
    expect([joined.table.names, joined.only]).toEqual([NAMES, [[], []]]);
    expect([turned.table.names, turned.only]).toEqual([["Receive", "Check", "Send off"], [[], []]]);
  });

  it("keeps names of one log that differ in case only apart", () => {
    const joined = wholly(joinLogSlices(own, { table: table(["receive", "RECEIVE", "Ship"]), clock: UTC_CLOCK }));
    expect(joined.table.names).toEqual(["Receive", "Check", "Ship", "receive", "RECEIVE"]);
  });

  it("reads the other log's times on this one's clock, and starts only where both have them", () => {
    const berlin = clockFromSamples([[START, 60]]), other: FlatCases = table(NAMES);
    const joined = wholly(joinLogSlices({ table: flat, clock: berlin }, { table: other, clock: UTC_CLOCK }));
    expect(clockText(berlin, joined.table.ends[flat.steps.length])).toBe(clockText(UTC_CLOCK, other.ends[0]));
    const started = wholly(joinLogSlices({ table: { ...flat, starts: flat.ends }, clock: UTC_CLOCK }, { table: other, clock: UTC_CLOCK }));
    expect([started.startsLeftOut, started.table.starts]).toEqual([0, null]);
    expect(flatSpan(other)!.map(stamp)[0]).toBe("2024-01-01T08:00:00.000Z");
  });

  it("tells logs of one name by their dates, and counts cases both hold", () => {
    const again = wholly(joinLogSlices(own, own));
    expect([again.shared, again.only]).toEqual([90, [[], []]]);
    const groups = logGroups({ name: "export.csv", filtered: false, ...own }, [{ id: "x", name: "export.csv", table: table(NAMES), clock: UTC_CLOCK, filtered: false }]).groups;
    expect(manyGroups({ id: "log", label: "", column: false, groups: [...groups, ...groups] })).toBe(true);
    expect(groups.map((group) => group.name.short)).toEqual(["export.csv, 1 Jan 2025 to 1 Apr 2025", "export.csv, 1 Jan 2024 to 1 Feb 2024"]);
  });

  it("keeps the logs opened before, each file once", () => {
    const id = (sha: string, options = "") => `${sha}\u0000log.csv\u0000${options}`;
    keepWholeCases(id("a"), flat); keepWholeCases(id("b"), flat);
    expect(otherLogs(id("b")).map((log) => log.id)).toEqual([id("a")]);
    // The same file read by other columns is the same log.
    keepWholeCases(id("b", "resource"), flat);
    expect(otherLogs(id("a")).map((log) => log.id)).toEqual([id("b", "resource")]);
    expect(wholeFlatCases(id("b"))).toBeNull();
    // The cases shown when another log was asked for stand beside the whole of it.
    keepLog({ id: id("a"), name: "log.csv", table: flat, clock: UTC_CLOCK, filtered: true });
    expect(wholeFlatCases(id("a"))).toBe(flat);
    expect(otherLogs(id("b")).map((log) => log.filtered)).toEqual([true, false]);
    for (const sha of ["c", "d", "e", "f", "g"]) keepWholeCases(id(sha), flat);
    expect(otherLogs(id("g"))).toHaveLength(4);
  });
});

describe("round LM-C67: exports by the tools' own column names", () => {
  /** Rows of 8 cases of 4 events: `cell` gives a row's values from its case, event and time. */
  const rows = (cell: (c: number, i: number, time: Date) => (string | number)[]) => Array.from({ length: 32 }, (_, at) => {
    const c = Math.floor(at / 4), i = at % 4;
    return cell(c, i, new Date(START + c * 30 * HOUR + i * 5 * HOUR + c * i * 60_000)).map(String);
  });
  const text = (time: Date) => time.toISOString().slice(0, 19).replace("T", " ");
  const us = (time: Date) => `${time.getUTCMonth() + 1}/${time.getUTCDate()}/${time.getUTCFullYear()} ${time.getUTCHours() % 12 || 12}:${String(time.getUTCMinutes()).padStart(2, "0")} ${time.getUTCHours() < 12 ? "AM" : "PM"}`;
  const state = ["New", "Active", "Resolved", "Closed"], people = ["Ana Ruiz", "Ben Cole", "Cy Park"];

  it("reads Azure DevOps' revisions by their state and who changed it", () => {
    const names = ["Work Item Id", "Rev", "Title", "State", "Reason", "Assigned To", "Changed By", "Changed Date"];
    expect(guessedCsvRoles(names, rows((c, i, t) => [4100 + c, i + 1, `Export page ${c}`, state[i], `Moved to state ${state[i]}`, people[c % 3], people[i % 3], us(t)])))
      .toEqual({ caseColumn: "Work Item Id", activityColumn: "State", timestampColumn: "Changed Date", resourceColumn: "Changed By" });
  });

  it("reads Camunda's activity instances by their process instance", () => {
    const names = ["ID_", "PARENT_ACT_INST_ID_", "PROC_INST_ID_", "ACT_ID_", "ACT_NAME_", "ASSIGNEE_", "START_TIME_", "END_TIME_"];
    const table = rows((c, i, t) => [`x:${c}${i}`, `b7${c}`, `9f1c-${c}`, `Task_${i}`, `${state[i]} order`, people[i % 3], text(t), text(new Date(+t + HOUR))]);
    expect(guessedCsvRoles(names, table)).toEqual({ caseColumn: "PROC_INST_ID_", activityColumn: "ACT_NAME_", timestampColumn: "END_TIME_", resourceColumn: "ASSIGNEE_" });
  });

  it("takes Google Analytics' moment, not its day", () => {
    const names = ["event_date", "event_timestamp", "event_name", "ga_session_id"];
    for (const day of [(t: Date) => t.toISOString().slice(0, 10), (t: Date) => t.toISOString().slice(0, 10).replaceAll("-", "")]) {
      expect(guessedCsvRoles(names, rows((c, i, t) => [day(t), +t * 1000, ["session_start", "page_view", "view_item", "purchase"][i], 1738500000 + c]))).toMatchObject({ caseColumn: "ga_session_id", activityColumn: "event_name", timestampColumn: "event_timestamp" });
    }
  });

  it("recognizes the change histories of Salesforce, Dynamics and Odoo", () => {
    const history = (names: string[], field: string) => changeLogColumns(names, rows((c, i, t) => [c + 1026, i % 2 ? "Owner" : field, i ? state[i - 1] : "", state[i], people[i % 3], us(t)]));
    expect(history(["Case Number", "Field/Event", "Old Value", "New Value", "Edited By", "Edit Date"], "Status")).toMatchObject({ field: "Field/Event", value: "New Value", old: "Old Value", preferred: "Status" });
    expect(history(["Primary Key Field 1 Value", "Field Caption", "Old Value", "New Value", "User ID", "Date and Time"], "Case Status")).toMatchObject({ field: "Field Caption", preferred: "Case Status" });
    expect(history(["Related Document ID", "Field", "Old Value Char", "New Value Char", "Author", "Date"], "Stage")).toMatchObject({ value: "New Value Char", old: "Old Value Char", preferred: "Stage" });
  });

  it("reads a task list with titles by its dates, an event log's task names as steps", () => {
    const names = ["Task ID", "Task Name", "Bucket Name", "Created Date", "Due date", "Completed Date"];
    const tasks = rows((c, i, t) => [`Tk${c}${i}xQ`, `Prepare room ${c}${i}`, state[i], text(t).slice(0, 10), text(new Date(+t + 90 * HOUR)).slice(0, 10), text(new Date(+t + 70 * HOUR)).slice(0, 10)]);
    expect(milestoneColumns(names, tasks)).toMatchObject({ caseColumn: "Task ID", dates: [{ name: "Created Date", step: true }, { name: "Due date", step: false }, { name: "Completed Date", step: true }] });
    expect(milestoneColumns(names, tasks.map((row, index) => [row[0], state[index % 4], ...row.slice(2)]))).toBeNull();
  });

  it("reads when a ward was entered and left as one stay", () => {
    const names = ["Encounter ID", "Ward", "Time In", "Time Out", "Attending"];
    const stays = rows((c, i, t) => [`E${c}`, state[i], text(t), text(new Date(+t + 3 * HOUR)), people[(c + i) % 3]]), roles = guessedCsvRoles(names, stays);
    expect(roles).toMatchObject({ caseColumn: "Encounter ID", activityColumn: "Ward", timestampColumn: "Time Out", resourceColumn: "Attending" });
    expect(sampleStartColumn(names, stays, roles.timestampColumn, roles.caseColumn)).toBe("Time In");
  });
});
