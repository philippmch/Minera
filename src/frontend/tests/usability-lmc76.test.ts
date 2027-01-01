import { beforeEach, describe, expect, it, vi } from "vitest";
import { wholePeriods } from "../src/whole-periods";
import { carriedFiltersOffer, movedTimeFrame } from "../src/carry-filters";
import { NO_CHOICE } from "../src/case-groups";
import { rememberJoinedFile, joinedFileChoice } from "../src/csv-activity-join";
import { chosenColumns, columnsChosenBefore, forgetChosenColumns, forgetLogSetup, keepLogSetup, logSetups, logsLike, pickBefore, resetLogSetups, setupLike, setupPhrases } from "../src/log-setups";
import { clockFromSamples, UTC_CLOCK } from "../src/log-clock";
import { forgetKeptLogs, keepEarlierLog, keepLog, otherLogs, type FlatCases, type KeptLog } from "../src/flat-cases";
import { forgetEarlierLog, forgetLastLog, readLogCases, readOwnCases, saveLastLog, saveLogCases, type LastLogStore } from "../src/last-log";
import { readAnalysisSetup } from "../src/analysis-file";
import type { MineOptions } from "../src/api";

const stored = new Map<string, string>();
beforeEach(() => {
  stored.clear();
  vi.stubGlobal("localStorage", { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => { stored.set(key, value); }, removeItem: (key: string) => { stored.delete(key); } });
  resetLogSetups();
});

const columns = ["Ref", "Stage", "Note", "Entered", "Left", "Team"], steps = ["Intake", "Review", "Decision", "Archive"];
const roles: MineOptions = { delimiter: ",", caseColumn: "Ref", activityColumn: "Stage", timestampColumn: "Left", resourceColumn: "Team" };
const november = { log: "stages_nov.csv", columns, steps, chosen: chosenColumns(roles, undefined), filters: { removeActivities: ["Archive"] }, compare: null };

describe("the columns chosen for one export are taken for the next (round LM-C76)", () => {
  it("finds them by the table's column names, also after a reload, in another order and with a column more", () => {
    keepLogSetup(november);
    resetLogSetups();
    const found = columnsChosenBefore([...columns].reverse())!;
    expect(found).toMatchObject({ log: "stages_nov.csv", certain: true, chosen: { roles: { caseColumn: "Ref", timestampColumn: "Left" } } });
    expect(columnsChosenBefore([...columns, "Country"])).toMatchObject({ certain: true });
    expect(columnsChosenBefore(["Ref", "Stage", "Note", "Entered", "Team", "Region"])).toBeNull();
    expect(columnsChosenBefore(["Order", "Step", "Date"])).toBeNull();
  });
  it("asks when a table whose steps were put together has other columns now", () => {
    const file = new File(["x"], "orders.csv"), made = new File(["y"], "orders.csv");
    rememberJoinedFile(made, { file, roles: { caseColumn: "Order", activityColumn: "\u0000milestones", timestampColumn: "\u0000time" }, steps: ["Ordered", "Shipped"] });
    const names = ["Order", "Customer", "City", "Ordered", "Shipped"], chosen = chosenColumns(undefined, joinedFileChoice(made));
    expect(chosen?.made).toEqual({ steps: ["Ordered", "Shipped"] });
    keepLogSetup({ log: "orders.csv", columns: names, steps: ["Ordered", "Shipped"], chosen, filters: null, compare: null });
    expect(columnsChosenBefore(names)).toMatchObject({ certain: true });
    expect(columnsChosenBefore([...names, "Paid"])).toMatchObject({ certain: false });
  });
  it("lets go of columns a table did not open with, and never takes those of a table without names", () => {
    keepLogSetup(november);
    forgetChosenColumns("stages_nov.csv");
    expect(columnsChosenBefore(columns)).toBeNull();
    expect(logSetups()[0].filters).toEqual({ removeActivities: ["Archive"] });
    keepLogSetup({ ...november, log: "plain.csv", columns: ["Column 1", "Column 2", "Column 3"] });
    expect(logSetups().map((setup) => setup.log)).toEqual(["stages_nov.csv"]);
  });
  it("keeps the columns of a log opened again from the browser's copy, and drops case ids too many to keep", () => {
    keepLogSetup(november);
    keepLogSetup({ ...november, columns: null, chosen: undefined, filters: { keepCaseIds: Array.from({ length: 9000 }, (_, i) => `case ${i}`), minLength: 2 } });
    expect(logSetups()).toHaveLength(1);
    expect(logSetups()[0]).toMatchObject({ columns, chosen: { roles: { caseColumn: "Ref" } }, filters: { minLength: 2 } });
    expect(logSetups()[0].filters).not.toHaveProperty("keepCaseIds");
  });
});

describe("what was set up on a log is offered on the next of the same process (round LM-C76)", () => {
  it("tells the process by columns and steps", () => {
    keepLogSetup(november);
    keepLogSetup({ ...november, log: "plain", filters: null });
    const any = () => true, filtered = (setup: { filters: unknown }) => setup.filters !== null;
    expect(setupLike({ columns, steps: ["Intake", "Review", "Appeal"] }, any)?.log).toBe("plain");
    expect(setupLike({ columns, steps: ["Intake", "Review", "Appeal"] }, filtered)?.log).toBe("stages_nov.csv");
    // The usual column names say nothing of the process.
    expect(setupLike({ columns, steps: ["Admission", "X-ray", "Discharge"] }, any)).toBeNull();
    expect(setupLike({ columns: ["case_id", "activity", "timestamp"], steps }, any)).toBeNull();
  });
  it("keeps a comparison the next log can have, not one of two logs or from a day on", () => {
    keepLogSetup({ ...november, compare: { ...NO_CHOICE, by: "log" } });
    expect(logSetups()[0].compare).toBeNull();
    keepLogSetup({ ...november, compare: { ...NO_CHOICE, by: "start", a: "since", b: "before", since: "2025-11-10" } });
    expect(logSetups()[0].compare).toBeNull();
    keepLogSetup({ ...november, compare: { by: "case:Region", a: "North", b: "South", since: null } });
    expect(setupPhrases({ targets: [{ amount: "5", unit: "days" }], compare: logSetups()[0].compare })).toEqual(["target: within 5 days", "Region “North” compared with “South”"]);
  });
});

describe("a time frame moves on with the export (round LM-C76)", () => {
  const frame = (from: string, to: string) => ({ timeFrom: `${from}T00:00`, timeTo: `${to}T23:59:59`, timeMode: "traces_starting" as const });
  const span = (from: string, to: string) => [Date.parse(`${from}T08:00Z`), Date.parse(`${to}T17:00Z`)] as const;
  it("from one month, quarter or year to the next the log has", () => {
    expect(movedTimeFrame(frame("2025-11-01", "2025-11-30"), span("2025-12-01", "2026-01-20"))).toEqual({ timeFrom: "2025-12-01T00:00", timeTo: "2025-12-31T23:59:59", words: "in December 2025" });
    expect(movedTimeFrame(frame("2025-10-01", "2025-12-31"), span("2025-01-01", "2026-02-20"))?.words).toBe("in January to March 2026");
    expect(movedTimeFrame(frame("2024-01-01", "2024-12-31"), span("2023-01-01", "2025-11-20"))?.words).toBe("in 2025");
    // A log that starts later: its first month, February with its 29 days.
    expect(movedTimeFrame(frame("2023-11-01", "2023-11-30"), span("2024-02-01", "2024-02-28"))?.timeTo).toBe("2024-02-29T23:59:59");
  });
  it("not days, not five months, nor past the log's end", () => {
    expect(movedTimeFrame(frame("2025-11-03", "2025-11-09"), span("2025-12-01", "2025-12-30"))).toBeNull();
    expect(movedTimeFrame(frame("2025-01-01", "2025-05-31"), span("2025-01-01", "2025-12-30"))).toBeNull();
    expect(movedTimeFrame(frame("2025-11-01", "2025-11-30"), span("2025-01-01", "2025-11-30"))).toBeNull();
  });
  it("on the log's own clock, and offered first when the old one keeps no case", () => {
    const clock = clockFromSamples([[Date.parse("2025-10-01T00:00Z"), 120], [Date.parse("2025-11-01T00:00Z"), 60]]);
    const filters = { timeFrom: "2025-09-01T00:00:00+02:00", timeTo: "2025-09-30T23:59:59+02:00", timeMode: "traces_starting" as const, minLength: 2 };
    const offer = carriedFiltersOffer({ from: "sep.csv", filters }, { activities: [], resources: [], span: [Date.parse("2025-12-01T00:10+01:00"), Date.parse("2025-12-30T00:00Z")], clock });
    expect(offer).toMatchObject({ keepsNothing: true, withoutTimeFrame: { minLength: 2 }, moved: { words: "in December 2025", filters: { minLength: 2, timeFrom: "2025-12-01T00:00:00+01:00" } } });
  });
});

describe("a whole month, quarter or year as the time frame (round LM-C76)", () => {
  it("lists those the log reaches into, the latest first", () => {
    const found = wholePeriods("2025-08-14T08:00", "2026-01-11T16:26")!;
    expect(found.months.map(({ label }) => label)).toEqual(["Jan 2026", "Dec 2025", "Nov 2025", "Oct 2025", "Sep 2025", "Aug 2025"]);
    expect(found.quarters.map(({ label }) => label)).toEqual(["Q1 2026", "Q4 2025", "Q3 2025"]);
    expect(found.years).toEqual([{ label: "2026", from: "2026-01-01T00:00", to: "2026-12-31T23:59:59" }, { label: "2025", from: "2025-01-01T00:00", to: "2025-12-31T23:59:59" }]);
    expect(found.months[2]).toEqual({ label: "Nov 2025", from: "2025-11-01T00:00", to: "2025-11-30T23:59:59" });
  });
  it("offers none for a log of one month, and the last ones for a log of centuries", () => {
    expect(wholePeriods("2025-11-02T08:00", "2025-11-30T23:00")).toBeNull();
    expect(wholePeriods(undefined, undefined)).toBeNull();
    const long = wholePeriods("1900-01-01T00:00", "2025-11-30T23:00")!;
    expect([long.months.length, long.quarters.length, long.years.length, long.months[0].label]).toEqual([60, 24, 20, "Nov 2025"]);
  });
});

describe("an export can be compared with the one before it in a later session (round LM-C76)", () => {
  const memory = (): LastLogStore & { map: Map<string, unknown> } => {
    const map = new Map<string, unknown>();
    return { map, get: async (key) => map.get(key), put: async (key, value) => { map.set(key, value); }, delete: async (key) => { map.delete(key); } };
  };
  const cases = (name: string, events = 2): KeptLog => ({ id: `${name}\u0000${name}\u0000{}`, name, clock: UTC_CLOCK, filtered: false,
    table: { names: ["Open"], ids: ["1"], offsets: Int32Array.of(0, events), steps: new Int32Array(events), ends: new Float64Array(events), starts: null } satisfies FlatCases });
  const open = async (store: LastLogStore, name: string, at: number) => { const id = (await saveLastLog(store, { file: new File([name], name) }, at))!; await saveLogCases(store, id, cases(name)); return id; };

  it("keeps the cases beside the file, gives back those of the same process, and drops them with the log", async () => {
    const store = memory(), nov = await open(store, "nov.csv", 1), other = await open(store, "other.csv", 2), dec = await open(store, "dec.csv", 3);
    const wanted = (name: string) => name !== "other.csv";
    expect((await readLogCases(store, dec, wanted)).map(({ name }) => name)).toEqual(["nov.csv"]);
    await forgetEarlierLog(store, nov);
    expect(await readLogCases(store, dec, wanted)).toEqual([]);
    expect([...store.map.keys()].filter((key) => key.startsWith("cases:"))).toEqual([`cases:${other}`, `cases:${dec}`]);
    await forgetLastLog(store);
    expect(store.map.has(`cases:${dec}`)).toBe(false);
  });
  it("gives a log its own cases back, where there are any (round SN)", async () => {
    const store = memory(), nov = await open(store, "nov.csv", 1), dec = (await saveLastLog(store, { file: new File(["d"], "dec.csv") }, 2))!;
    expect((await readOwnCases(store, nov))?.name).toBe("nov.csv");
    expect(await readOwnCases(store, dec)).toBeNull();
    store.map.set(`cases:${dec}`, { name: "dec.csv", table: { steps: new Int32Array(1) } });
    expect(await readOwnCases(store, dec)).toBeNull();
    expect(await readOwnCases({ ...store, get: async () => { throw new Error("gone"); } }, nov)).toBeNull();
  });
  it("keeps neither filtered cases, nor those of a very large log or of one no longer kept", async () => {
    const store = memory(), id = (await saveLastLog(store, { file: new File(["a"], "a.csv") }, 1))!;
    await saveLogCases(store, id, { ...cases("a.csv"), filtered: true });
    await saveLogCases(store, id, cases("a.csv", 4_000_001));
    await saveLogCases(store, "gone", cases("a.csv"));
    expect([...store.map.keys()].some((key) => key.startsWith("cases:"))).toBe(false);
  });
  it("puts them behind the logs of this session, each once", () => {
    forgetKeptLogs();
    keepLog(cases("dec.csv"));
    expect([keepEarlierLog(cases("nov.csv")), keepEarlierLog(cases("nov.csv")), keepEarlierLog(cases("dec.csv"))]).toEqual([true, false, false]);
    expect(otherLogs(cases("dec.csv").id).map(({ name }) => name)).toEqual(["nov.csv"]);
    forgetKeptLogs();
  });
  it("knows the exports of a process, and forgets a log's setup with its file", () => {
    keepLogSetup(november);
    keepLogSetup({ ...november, log: "stages_dec.csv" });
    keepLogSetup({ ...november, log: "tickets.csv", columns: ["Ticket", "Status", "Changed"], steps: ["New", "Closed"] });
    expect(logsLike({ columns, steps }, "stages_dec.csv")).toEqual(["stages_nov.csv"]);
    forgetLogSetup("stages_nov.csv");
    resetLogSetups();
    expect(logSetups().map(({ log }) => log)).toEqual(["tickets.csv", "stages_dec.csv"]);
  });
  it("takes the sheet chosen in a file named alike but for its date", () => {
    const pick = { sheet: "Calls" };
    keepLogSetup({ ...november, log: "desk 2025-11.xlsx", pick });
    for (const name of ["desk 2025-12.xlsx", "Desk_2026-01 (2).xlsx", "desk December 2025.xlsx"]) expect(pickBefore(name)).toEqual(pick);
    expect(pickBefore("desk 2025-12.csv")).toBeUndefined();
    expect(pickBefore("stock 2025-12.xlsx")).toBeUndefined();
  });  it("saves the columns chosen with an analysis", () => {
    const saved = { minera: "analysis", version: 1, log: "stages_nov.csv" };
    expect(readAnalysisSetup(JSON.stringify({ ...saved, columns, chosen: november.chosen }))).toMatchObject({ columns, chosen: { roles: { caseColumn: "Ref", activityColumn: "Stage" } } });
    expect(readAnalysisSetup(JSON.stringify({ ...saved, columns: "Ref", chosen: november.chosen }))).not.toHaveProperty("chosen");
  });
});
