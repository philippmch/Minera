import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { changeLogColumns } from "../src/csv-activity-join";
import { COMBINED_TIMESTAMP, splitDateTimeColumns } from "../src/csv-date-time";
import { attributeBreakdowns, durationStandOuts, stepStandOuts } from "../src/attribute-breakdown";
import { columnGrouping, groupingSlices, pickGroups } from "../src/case-groups";
import { caseColumnSlices, joinColumns, NO_VALUE } from "../src/case-columns";
import { carryCaseTargets, caseTarget, caseTargets, countTarget, resetCaseTargets, setCaseTargets, targetByValue, targetCasesWords, targetColumns, targetHead, targetLateHead, targetShareHead, withSpanTarget, type TargetSetting } from "../src/case-target";
import { compareCases, comparisonSentences, comparisonTables, type ComparisonText } from "../src/compare";
import { casesOfLogSlices, joinLogSlices } from "../src/flat-cases";
import { changeSentence, overviewSentences, overviewTables, targetSentence } from "../src/group-overview";
import { UTC_CLOCK } from "../src/log-clock";
import { logCasesSlices, periodOverviewSlices, targetsOfLogSlices } from "../src/over-time";
import { shareText } from "../src/share-words";
import { wholly } from "../src/slices";
import { caseDurationTable } from "../src/stat-tables";
import { calendarSeconds, caseDurations, longDuration } from "../src/timing-overview";
import type { Trace } from "../src/types";

// Round LM-C69: targets as they are promised: several, from one step to another, and different by a column; since when
// cases take longer on Timing and in the report; and step codes and row numbers told apart from what describes cases.

const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2025, 0, 1, 8);
const words = (line: readonly ComparisonText[] | null) => line?.map((run) => typeof run === "string" ? run : run.b).join("") ?? null;
const NAMES = ["Open", "Reply", "Close"], CODES = ["OP", "RE", "CL"];

type Row = [step: number, hours: number];
const ticket = (id: number, at: number, rows: Row[], attributes: Record<string, string>) => ({
  case_id: `T-${id}`, attributes: {},
  events: rows.map(([activity, hours], place) => ({ activity, timestamp: new Date(at + hours * HOUR).toISOString(), resource: "ana", attributes: { ...attributes, Code: CODES[activity], Line: String(place * 10 + 10), Row: String(id * 10 + place), Raw: `raw ${id}/${place}` } })),
});
/** Two tickets a day for 200 days: critical ones are answered after 1 h (every fifth after 6 h), low ones after 10 h. */
const desk = () => Array.from({ length: 400 }, (_, i) => {
  const critical = i % 2 === 0, reply = critical ? i % 10 === 0 ? 6 : 1 : 10;
  return ticket(i, START + Math.floor(i / 2) * DAY, [[0, 0], [1, reply], [2, reply + (critical ? 5 : 90)]], { Priority: critical ? "P1" : "P10", Region: i % 3 ? "North" : "South" });
}) as unknown as Trace[];

const REPLY: TargetSetting = { amount: "", unit: "hours", span: ["Open", "Reply"], by: "event:Priority", own: { P1: { amount: "2", unit: "hours" }, P10: { amount: "1", unit: "days" } } };
const held = (traces: Trace[], settings: readonly TargetSetting[], end: number | null = null) => {
  const cases = wholly(logCasesSlices(traces, NAMES, end));
  return { cases, results: wholly(targetsOfLogSlices(cases, caseTargets(settings, null), calendarSeconds)) };
};

describe("round LM-C69: the columns that tell cases apart", () => {
  it("reads each case's value in the columns of few values that stay the same through a case", () => {
    const columns = wholly(caseColumnSlices(desk()));
    expect([...columns].filter(([, column]) => column.tells).map(([id]) => id)).toEqual(["event:Priority", "event:Region"]);
    const priority = columns.get("event:Priority")!;
    expect([priority.label, priority.values, [...priority.of.slice(0, 4)]]).toEqual(["Priority", ["P1", "P10"], [0, 1, 0, 1]]);
  });

  it("takes the last row's value, and a case without one apart", () => {
    const traces = Array.from({ length: 40 }, (_, i) => ticket(i, START, [[0, 0], [1, 1]], { Priority: i === 3 ? "" : i % 2 ? "High" : "Low" })) as unknown as Trace[];
    traces[0].events[0].attributes!.Priority = "High";
    const { of, values } = wholly(caseColumnSlices(traces)).get("event:Priority")!;
    expect([values[of[0]], values[of[1]], of[3]]).toEqual(["Low", "High", NO_VALUE]);
  });

  it("joins those of two logs by their values", () => {
    const a = new Map([["event:P", { label: "P", values: ["x", "y"], of: Uint8Array.of(1, NO_VALUE), tells: true }], ["event:Q", { label: "Q", values: ["1", "2"], of: Uint8Array.of(0, 1), tells: true }]]);
    const joined = joinColumns(a, new Map([["event:P", { label: "P", values: ["w", "y"], of: Uint8Array.of(0, 1), tells: true }]]));
    expect([...joined]).toEqual([["event:P", { label: "P", values: ["x", "y", "w"], of: Uint8Array.of(1, NO_VALUE, 2, 1), tells: true }]]);
  });
});

describe("round LM-C69: targets between steps and by a column", () => {
  const stored = new Map<string, string>();
  beforeEach(() => {
    stored.clear(); resetCaseTargets();
    vi.stubGlobal("localStorage", { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => void stored.set(key, value), removeItem: (key: string) => void stored.delete(key) });
  });
  afterEach(() => { vi.unstubAllGlobals(); resetCaseTargets(); });

  it("says each in words", () => {
    const whole = caseTarget({ amount: "5", unit: "days" }, null)!, span = caseTarget({ amount: "4", unit: "hours", span: ["Open", "Reply"] }, null)!, by = caseTarget(REPLY, null)!;
    expect([whole, span, by].map(targetHead)).toEqual(["Within 5 days", "“Open” to “Reply” within 4 hours", "“Open” to “Reply” in time by Priority"]);
    expect([whole, span].map(targetLateHead)).toEqual(["Over 5 days", "Late: “Open” to “Reply” within 4 hours"]);
    expect(targetShareHead(whole)).toBe("Share within 5 days");
    expect(targetCasesWords(span, false)).toBe("cases that take over 4 hours from “Open” to “Reply”");
    expect(targetCasesWords(by, false)).toBe("cases that miss the target from “Open” to “Reply” for their Priority");
    expect(by.words).toBe("2 hours to 1 day");
    // No steps picked yet, or no time: none in effect.
    expect([caseTarget({ amount: "4", unit: "hours", span: ["Open", ""] }, null), caseTarget({ ...REPLY, own: {} }, null)]).toEqual([null, null]);
  });

  it("holds each case to the time of its value", () => {
    const { cases, results: [result] } = held(desk(), [REPLY]);
    expect(countTarget(result)).toEqual({ met: 360, missed: 40 });
    expect(words(targetSentence(countTarget(result), result.target))).toBe("90% of the cases get from “Open” to “Reply” within the target for their Priority (2 hours to 1 day); 40 take longer.");
    expect(targetByValue(result, cases.table.columns)).toEqual([
      { value: "P1", words: "2 hours", kept: { met: 160, missed: 40 }, median: 3600 }, { value: "P10", words: "1 day", kept: { met: 200, missed: 0 }, median: 36000 }]);
  });

  it("holds a value without a time of its own to the general one, or to none", () => {
    const own = { P1: { amount: "2", unit: "hours" as const } };
    expect(countTarget(held(desk(), [{ ...REPLY, own }]).results[0])).toEqual({ met: 160, missed: 40 });
    expect(countTarget(held(desk(), [{ ...REPLY, amount: "9", own }]).results[0])).toEqual({ met: 160, missed: 240 });
    // Filtered to one priority, its cases keep their own time.
    expect(countTarget(held(desk().filter((_, index) => index % 2 === 0), [{ ...REPLY, amount: "9", own }]).results[0])).toEqual({ met: 160, missed: 40 });
  });

  it("counts a case that still waits past its time as late, and one that ended without the step not at all", () => {
    const traces = desk().slice(0, 40), last = START + 30 * DAY;
    // Opened nine hours before the log ends, an hour before it, and weeks ago; and one closed without a reply.
    const open = (id: number, at: number, rows: Row[] = [[0, 0]]) => ticket(id, at, rows, { Priority: "P1" }) as unknown as Trace;
    const { results: [result] } = held([...traces, open(100, last - 9 * HOUR), open(101, last - HOUR), open(102, START), open(103, START, [[0, 0], [2, 1]])], [{ amount: "3", unit: "hours", span: ["Open", "Reply"] }], last);
    expect([...result.met.slice(40)]).toEqual([0, -1, 0, -2]);
    expect(result.took[40]).toBe(9 * 3600);
    expect(targetColumns(["a", "b", "c", "d"], [{ ...result, met: result.met.slice(40) }])[0]).toEqual({ header: "“Open” to “Reply” within 3 hours", of: new Map([["a", "no"], ["b", "still running"], ["c", "no"], ["d", ""]]) });
  });

  it("keeps several of a log, reads the one LM-C68 stored, and carries them", () => {
    stored.set("minera.caseTarget", JSON.stringify({ log: "a.csv", amount: "2", unit: "days" }));
    carryCaseTargets("a.csv", "b.csv");
    expect(JSON.parse(stored.get("minera.caseTarget")!)).toMatchObject({ log: "b.csv", targets: [{ amount: "2", unit: "days" }] });
    const targets = withSpanTarget([{ amount: "", unit: "days" }], "Open", "Reply");
    expect(targets[1]).toEqual({ amount: "", unit: "hours", span: ["Open", "Reply"] });
    expect(withSpanTarget(targets, "Open", "Reply")).toBe(targets);
    setCaseTargets("b.csv", [targets[0], REPLY]); resetCaseTargets();
    carryCaseTargets("b.csv", "c.csv");
    expect(JSON.parse(stored.get("minera.caseTarget")!)).toMatchObject({ log: "c.csv", targets: [{ amount: "", unit: "days" }, REPLY] });
  });

  it("offers the late cases of each as a group, and tells both targets of two groups", () => {
    const traces = desk(), { cases, results } = held(traces, [{ amount: "2", unit: "days" }, REPLY]);
    const groupings = wholly(groupingSlices(traces, cases.table, attributeBreakdowns(traces), { measure: calendarSeconds, clock: UTC_CLOCK, duration: longDuration, since: null, targets: results }));
    expect(groupings.find((grouping) => grouping.id === "duration")!.groups.slice(0, 4).map((group) => [group.id, group.name.short, group.cases])).toEqual([
      ["over", "Over 2 days", 200], ["within", "Within 2 days", 200], ["over1", "“Open” to “Reply” late by Priority", 40], ["within1", "“Open” to “Reply” in time by Priority", 360]]);
    const { a } = pickGroups(groupings, { by: "event:Priority", a: "P1", b: "others", since: null })!, sides = Uint8Array.from(traces, (_, index) => a.holds(index) ? 1 : 2);
    const compared = compareCases(cases.table, sides, calendarSeconds, results)!, names = [a.name, { short: "The others", words: "the other cases" }] as const;
    const lines = comparisonSentences(compared, names, { duration: longDuration, share: shareText }).map(words);
    expect(lines).toContain("100% of them finish within the target of 2 days, none of the other cases.");
    expect(lines).toContain("80% of them get from “Open” to “Reply” within the target for their Priority (2 hours to 1 day), 100% of the other cases.");
    expect(JSON.stringify(comparisonTables(compared, names)[0])).toContain("“Open” to “Reply” late by Priority");
  });

  it("holds two logs side by side to them", () => {
    const table = (traces: Trace[], names: string[]) => ({ table: wholly(casesOfLogSlices(traces, names)), clock: UTC_CLOCK });
    const { table: joined } = wholly(joinLogSlices(table(desk(), NAMES), table(desk().slice(0, 100), ["OPEN", "reply", "Close"])));
    const [result] = wholly(targetsOfLogSlices({ table: joined, running: new Uint8Array(500), end: START }, caseTargets([REPLY], null), calendarSeconds));
    expect([countTarget(result, (index) => index < 400), countTarget(result, (index) => index >= 400)]).toEqual([{ met: 360, missed: 40 }, { met: 90, missed: 10 }]);
  });

  it("lists it for every case in a workbook", () => {
    const traces = desk().slice(0, 4), { cases, results } = held(traces, [{ amount: "2", unit: "days" }]);
    const sheet = caseDurationTable(traces, caseDurations(traces), null, undefined, null, targetColumns(cases.table.ids, results));
    expect(sheet.columns.at(-1)).toEqual({ header: "Within 2 days" });
    expect([...sheet.rows].map((row) => [row[0], row.at(-1)])).toEqual([["T-1", "no"], ["T-3", "no"], ["T-0", "yes"], ["T-2", "yes"]]);
  });
});

describe("round LM-C69: since when cases take longer", () => {
  it("is told from the log alone, with what became of every target", () => {
    const slower = desk().map((trace) => ({ ...trace, events: trace.events.map((event, place) => place < 2 || Date.parse(event.timestamp!) < Date.UTC(2025, 3, 1) ? event : { ...event, timestamp: new Date(Date.parse(event.timestamp!) + 40 * HOUR).toISOString() }) })) as unknown as Trace[];
    const { cases, results } = held(slower, [{ amount: "2", unit: "days" }, REPLY]), overview = wholly(periodOverviewSlices(cases, UTC_CLOCK, calendarSeconds, results))!;
    expect(words(changeSentence(overview, longDuration))).toMatch(/^Since Apr 2025 cases take .* longer: .* more between “Reply” and “Close”\.$/);
    const lines = overviewSentences(overview, longDuration).map(words);
    expect(lines.filter((line) => line!.startsWith("Since Apr 2025"))).toHaveLength(3);
    expect(overviewTables(overview, "Started in")[0].columns.slice(-6).map((column) => column.header)).toEqual(["Within 2 days", "Over 2 days", "Share within 2 days",
      "“Open” to “Reply” in time by Priority", "“Open” to “Reply” late by Priority", "Share “Open” to “Reply” in time by Priority"]);
    expect(changeSentence(wholly(periodOverviewSlices(held(desk(), []).cases, UTC_CLOCK, calendarSeconds))!, longDuration)).toBeNull();
  });
});

describe("round LM-C69: columns that say again which step it is", () => {
  it("come last in Cases by attribute, and no finding is told of them", () => {
    const traces = desk(), breakdowns = attributeBreakdowns(traces);
    expect(breakdowns.map((entry) => entry.key)).toEqual(["Priority", "Region", "Code", "Line", "Raw", "Row"]);
    expect(breakdowns.filter((entry) => entry.restates).map((entry) => entry.key)).toEqual(["Code", "Line", "Row"]);
    expect(breakdowns.slice(4).every((entry) => entry.values.length === 0)).toBe(true);
    expect(durationStandOuts(traces, breakdowns, NAMES).map((item) => item.key)).toEqual(["Priority"]);
    expect(stepStandOuts(traces, NAMES)).toEqual([]);
  });

  it("keeps a team that several steps share, and a price that only rises now and then", () => {
    const traces = Array.from({ length: 60 }, (_, i) => ({ case_id: `C-${i}`, attributes: {}, events: [0, 1, 2].map((activity) => ({ activity, timestamp: new Date(START + (i * 24 + activity) * HOUR).toISOString(), attributes: { Team: activity ? "Back office" : "Front desk", Price: String([5, 9, i % 2 ? 12 : 3][activity]) } })) })) as unknown as Trace[];
    const breakdowns = attributeBreakdowns(traces);
    expect(breakdowns.some((entry) => entry.restates)).toBe(false);
    expect(columnGrouping(traces, breakdowns[0])).toBeNull();
  });
});

describe("round LM-C69: exports whose columns were guessed wrong", () => {
  const PEOPLE = ["Ana Ruiz", "Ben Cole", "Dora Lind"];
  /** Rows of `cases` cases with four steps each, written by `row`. */
  const table = (row: (id: number, step: number, who: string) => string[], cases = 8): string[][] => Array.from({ length: cases * 4 }, (_, i) => row(Math.floor(i / 4), i % 4, PEOPLE[(i * 7 + Math.floor(i / 4)) % 3]));
  const guess = (names: string[], rows: string[][]) => { const roles = guessedCsvRoles(names, rows); return [roles.caseColumn, roles.activityColumn, roles.timestampColumn, roles.resourceColumn]; };
  const day = (id: number, step: number) => `2025-04-${String(1 + id + step * 3).padStart(2, "0")} 1${step}:05`;

  it("does not take the person for the step in Czech, Turkish, Hungarian, Japanese, Chinese or Russian", () => {
    for (const names of [["Číslo případu", "Činnost", "Datum a čas", "Zpracoval", "Oddělení"], ["Dosya No", "İşlem", "Tarih", "Kullanıcı", "Birim"], ["Ügyszám", "Tevékenység", "Időpont", "Ügyintéző", "Osztály"],
      ["案件番号", "作業", "日時", "担当者", "部署"], ["订单号", "活动", "时间", "操作人", "部门"], ["Номер дела", "Действие", "Дата", "Исполнитель", "Отдел"], ["접수번호", "작업", "일시", "담당자", "부서"]]) {
      expect(guess(names, table((id, step, who) => [`A${1000 + id}`, ["受付", "審査", "差戻し", "承認"][step], day(id, step), who, "営業"]))).toEqual(names.slice(0, 4));
    }
  });

  it("reads the state a ticket went to, not the one it came from", () => {
    const states = ["Backlog", "Todo", "In Progress", "Done"];
    expect(guess(["Issue ID", "Title", "From State", "To State", "Actor", "Created At"], table((id, step, who) => [`ENG-${id}`, `Fix thing ${id}`, states[step - 1] ?? "", states[step], who, day(id, step)])))
      .toEqual(["Issue ID", "To State", "Created At", "Actor"]);
  });

  it("reads monday.com's activity log as a change history", () => {
    const names = ["Date", "Board", "Item ID", "Item Name", "Event", "Column", "Previous value", "Value", "User"];
    const rows = table((id, step, who) => [day(id, step), "Orders", String(5500 + id), `Order ${id}`, "update_column_value", step === 1 ? "Priority" : "Status", "", ["New", "High", "Working", "Done"][step], who]);
    expect(changeLogColumns(names, rows)).toMatchObject({ field: "Column", value: "Value", old: "Previous value", preferred: "Status" });
    expect(guess(names, rows)).toEqual(["Item ID", "Column", "Date", "User"]);
    // A table with a plain "Column" and "Value" is none.
    expect(changeLogColumns(["Id", "Column", "Value"], rows.map((row) => [row[2], row[5], row[7]]))).toBeNull();
  });

  it("takes the status, not the name of the task that has it, for the step", () => {
    const names = ["Task ID", "Task Name", "Status", "Status Start", "Status End", "Assignee"];
    expect(guess(names, table((id, step, who) => [`86a${id}`, `Task ${id}`, ["Backlog", "Todo", "Doing", "Done"][step], day(id, step), day(id, step + 1), who]))).toEqual(["Task ID", "Status", "Status End", "Assignee"]);
    // A task's name that changes within the cases stays the step.
    expect(guess(["Order", "Task ID", "Task Name", "Status", "Time"], table((id, step) => [`O-${id}`, `T${step}`, ["Pick", "Pack", "Ship", "Bill"][step], "Done", day(id, step)])).slice(0, 3)).toEqual(["Order", "Task Name", "Time"]);
  });

  it("joins the dates and times of SAP's confirmations, and reads a movement type as the step", () => {
    const names = ["AUFNR", "VORNR", "LTXA1", "ISDD", "ISDZ", "IEDD", "IEDZ", "ERNAM"];
    const rows = table((id, step, who) => [`00000100${id}`, `00${step + 1}0`, ["Saegen", "Bohren", "Montage", "Pruefen"][step], `2025040${step + 1}`, `0${step + 6}1500`, `2025040${step + 1}`, `1${step}4500`, who]);
    expect(splitDateTimeColumns(names, rows)).toMatchObject({ date: "IEDD", time: "IEDZ", start: { date: "ISDD", time: "ISDZ" } });
    expect(guess(names, rows)).toEqual(["AUFNR", "LTXA1", COMBINED_TIMESTAMP, "ERNAM"]);
    const moves = table((id, step) => [`50000000${id * 4 + step}`, `45000000${id}`, ["101", "122", "261", "601"][step], `2025040${step + 1}`, "101500", PEOPLE[step % 3]]);
    expect(guess(["MBLNR", "EBELN", "BWART", "CPUDT", "CPUTM", "USNAM"], moves).slice(0, 2)).toEqual(["EBELN", "BWART"]);
  });
});
