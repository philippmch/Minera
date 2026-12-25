// Round LM-C93: tables whose events belong to no case: a new case starts after a pause.
import { beforeEach, describe, expect, it, vi } from "vitest";

import { analysisBlob, analysisLog, readAnalysisFile, type Analysis } from "../src/analysis-file";
import { csvPickerOptions, guessedCsvRoles, startingCsvRoles } from "../src/components/CsvColumnPicker";
import { logColumnsText } from "../src/components/LogColumnsLine";
import { casesByPause, comingsColumn, EACH_DAY, eventNumberColumns, fileWithVisits, guessedVisits, likelyPause, newCaseText, readComings, visitsText, WHOLE_TABLE } from "../src/csv-visits";
import { readLastLog, saveLastLog } from "../src/last-log";
import { columnsChosenBefore, keepLogSetup, resetLogSetups } from "../src/log-setups";
import { activitiesAtDetail } from "../src/process-map-detail";
import { reportSections, type ReportFindings } from "../src/report";
import type { MineraExport } from "../src/types";

const file = (rows: readonly (readonly string[])[], name = "log.csv") => new File([rows.map((row) => row.join(",")).join("\n") + "\n"], name);
const iso = (at: number) => new Date(at).toISOString().slice(0, 19).replace("T", " ");
const DAY = 86_400_000, MINUTE = 60_000, START = Date.UTC(2025, 2, 3, 8);

/** Two users, each a visit a day for `days` days, the steps two minutes apart. */
const clicks = (days: number, steps = ["home", "search", "product", "cart"]) => ["ann", "bob"].flatMap((user, u) => Array.from({ length: days }, (_, day) =>
  steps.map((step, i) => [iso(START + day * DAY + u * 60_000 * 7 + i * 2 * MINUTE), user, step]))).flat().sort((a, b) => a[0].localeCompare(b[0]));

describe("round LM-C93: whose events a table without a case holds", () => {
  it("finds the user, the machine, or nobody", () => {
    const rows = clicks(8), names = ["time", "user_id", "page"];
    expect(comingsColumn(names, rows, { caseColumn: "page", activityColumn: "page", timestampColumn: "time", resourceColumn: "user_id" })).toBe("user_id");
    expect(comingsColumn(["time", "Machine", "Alarm"], rows, { caseColumn: "Machine", activityColumn: "Alarm", timestampColumn: "time" })).toBe("Machine");
    expect(comingsColumn(["time", "Activity"], rows.map((row) => [row[0], row[2]]), { activityColumn: "Activity", timestampColumn: "time" })).toBeNull();
  });

  it("leaves a table with a case alone, a change history too", () => {
    const rows = clicks(8).map(([time, user, step], i) => [time, `CL-${100 + i % 5}`, step, user]);
    expect(comingsColumn(["Time", "Claim", "Step", "Clerk"], rows, { caseColumn: "Claim", activityColumn: "Step", timestampColumn: "Time", resourceColumn: "Clerk" })).toBeUndefined();
    const history = Array.from({ length: 20 }, (_, i) => [`T-${i % 4}`, iso(START + i * MINUTE), "ann", i % 2 ? "status" : "assignee", "a", `b${i}`]);
    expect(comingsColumn(["Ticket ID", "Date", "User", "Field", "Old value", "New value"], history, { caseColumn: "Ticket ID", activityColumn: "Field", timestampColumn: "Date", resourceColumn: "User" })).toBeUndefined();
  });
});

describe("round LM-C93: how long a pause ends a case", () => {
  const columns = { of: "user", time: "time" };
  it("is a length hardly any pause has, and splits each user's events there", async () => {
    const table = file([["time", "user", "page"], ...clicks(8)]), comings = await readComings(table, ",", columns, "page");
    expect(likelyPause(comings)).toBe(30);
    expect([30, 1440, EACH_DAY].map((pause) => casesByPause(comings, pause))).toEqual([16, 2, 16]);
    const { file: written, column } = await fileWithVisits(table, ",", columns, 30), lines = (await written.text()).trim().split("\n");
    expect(column).toBe("case");
    expect(lines[0]).toBe("time,user,page,case");
    expect(lines[1]).toBe("2025-03-03 08:00:00,ann,home,ann 2025-03-03 08:00");
    expect(new Set(lines.slice(1).map((line) => line.split(",")[3])).size).toBe(16);
  });

  it("is not taken where everyone does each step once, or pauses are of every length", async () => {
    const once = [["time", "user", "step"], ...["ann", "bob", "cid", "dee", "eve", "fay"].flatMap((user, u) => ["contract", "laptop", "badge", "training"].map((step, i) => [iso(START + u * DAY + (i > 1 ? 9 * DAY : 0) + i * MINUTE), user, step]))];
    expect(likelyPause(await readComings(file(once), ",", columns, "step"))).toBeNull();
    let at = START;
    const every = Array.from({ length: 200 }, (_, i) => { at += 2 ** (i * 7 % 17) * MINUTE; return [iso(at), "ann", `s${i % 3}`]; });
    expect(likelyPause(await readComings(file([["time", "user", "step"], ...every]), ",", columns, "step"))).toBeNull();
  });

  it("runs from a step's end to the next one's start, in rows of any order", async () => {
    const rows = [["Start", "End", "Activity"], ["2025-01-02 07:00", "2025-01-02 07:10", "Wash"], ["2025-01-01 08:00", "2025-01-01 12:00", "Work"], ["2025-01-01 07:00", "2025-01-01 07:50", "Wash"], ["2025-01-01 12:10", "2025-01-01 12:30", "Eat"]];
    const { file: written } = await fileWithVisits(file(rows), ",", { of: null, time: "End", start: "Start" }, 30);
    expect((await written.text()).trim().split("\n").map((line) => line.split(",")[3])).toEqual(["case", "2025-01-02 07:00", "2025-01-01 07:00", "2025-01-01 07:00", "2025-01-01 07:00"]);
  });

  it("counts days on the clock the times are written in, and keeps rows without a user or a time out", async () => {
    const rows = [["time", "user", "case"], ["2025-01-01T23:30:00-05:00", "ann", "x"], ["2025-01-02T00:30:00-05:00", "ann", "x"], ["", "ann", "x"], ["2025-01-02T01:00:00-05:00", "", "x"]];
    const { file: written, column } = await fileWithVisits(file(rows), ",", columns, EACH_DAY);
    expect(column).toBe("case 2");
    expect((await written.text()).trim().split("\n").map((line) => line.split(",")[3])).toEqual(["case 2", "ann 2025-01-01", "ann 2025-01-02", "", ""]);
  });

  it("reads days before months where a later row tells", async () => {
    const rows = [["time", "user"], ...Array.from({ length: 20 }, (_, i) => [`${String(i + 1).padStart(2, "0")}/03/2025 08:00`, "ann"])];
    const { file: written } = await fileWithVisits(file(rows), ",", columns, 60);
    expect((await written.text()).split("\n")[2]).toBe("02/03/2025 08:00,ann,ann 2025-03-02 08:00");
  });
});

describe("round LM-C93: what the picker starts from", () => {
  it("a shop's clicks: a visit of a user, the pages its steps", async () => {
    const names = ["timestamp", "user_id", "page", "device"], rows = clicks(8).map(([time, user, page]) => [time, user, page, user === "ann" ? "mobile" : "desktop"]);
    const visits = await guessedVisits(file([names, ...rows]), ",", names, rows, guessedCsvRoles(names, rows), { time: "timestamp" }, guessedCsvRoles);
    expect(visits).toMatchObject({ of: "user_id", pause: 30, roles: { caseColumn: "user_id", activityColumn: "page", timestampColumn: "timestamp" } });
  });

  it("a computer's events: the program and the event's number, no case column", async () => {
    const names = ["Level", "Date and Time", "Source", "Event ID", "Task Category"];
    const rows = Array.from({ length: 8 }, (_, day) => [["Kernel-General", "12"], ["EventLog", "6005"], ["Winlogon", "7001"], ["EventLog", "6006"]].map(([source, id], i) => ["Information", iso(START + day * DAY + i * 5 * MINUTE), source, id, "None"])).flat();
    const visits = await guessedVisits(file([names, ...rows]), ",", names, rows, guessedCsvRoles(names, rows), { time: "Date and Time" }, guessedCsvRoles);
    expect(visits).toMatchObject({ of: null, roles: { caseColumn: WHOLE_TABLE, activityColumn: "Source" }, second: "Event ID" });
    expect(casesByPause(visits!.comings, visits!.pause!)).toBe(8);
    expect(eventNumberColumns(["Ebene", "Datum und Uhrzeit", "Quelle", "Ereignis-ID", "Aufgabenkategorie"])).toEqual({ source: "Quelle", number: "Ereignis-ID" });
    expect(eventNumberColumns(["Id", "Source", "Status"])).toBeNull();
  });

  it("a customer's way stays one case; the pause is offered", async () => {
    const names = ["Date", "Customer", "Contact"], rows = clicks(8).map(([time, user, step]) => [time, user, step]);
    expect(await guessedVisits(file([names, ...rows]), ",", names, rows, { caseColumn: "Customer", activityColumn: "Contact", timestampColumn: "Date" }, { time: "Date" }, guessedCsvRoles)).toMatchObject({ of: "Customer", pause: undefined });
  });

  it("keeps the choice for the next export, and says how the cases were made", () => {
    const roles = { caseColumn: WHOLE_TABLE, activityColumn: "Source", timestampColumn: "Time" };
    expect(startingCsvRoles({}, roles, ["Source", "Time"])).toEqual(roles);
    expect(csvPickerOptions(roles, ",")).toEqual({ options: { delimiter: ",", ...roles } });
    expect(logColumnsText({ caseColumn: "case", activityColumn: "Source", timestampColumn: "Time" }, null, undefined, undefined, undefined, false, { roles, visits: { pause: 240 } }))
      .toBe("Read with activity from “Source” and timestamp from “Time”; each case is a run of events; a new one starts after 4 hours without an event.");
    expect(visitsText("User", EACH_DAY)).toBe("each case is a day of one “User”; a new one starts with each day");
    expect(newCaseText(7 * 1440)).toBe("after 7 days without an event");
  });
});

describe("round LM-C93: the table a log was made of, after a reload and in a saved analysis", () => {
  const table = { file: file([["time", "user", "page"]], "clicks.csv"), chosen: { roles: { caseColumn: "user", activityColumn: "page", timestampColumn: "time" }, made: { visits: { pause: 30 } } } };
  it("is kept with the choices", async () => {
    const held = new Map<string, unknown>(), store = { get: async (key: string) => held.get(key), put: async (key: string, value: unknown) => { held.set(key, value); }, delete: async (key: string) => { held.delete(key); } };
    await saveLastLog(store as unknown as Parameters<typeof saveLastLog>[0], { file: file([["time", "user", "page", "case"]]), table });
    expect((await readLastLog(store as unknown as Parameters<typeof readLastLog>[0]))?.table).toEqual(table);
    const analysis: Analysis = { file: file([["time", "user", "page", "case"]], "clicks.csv"), filters: null, route: null, dataset: "clicks.csv", targets: [], workingHours: null, compare: null, report: null, table };
    const read = analysisLog((await readAnalysisFile(new File([await analysisBlob(analysis)], "clicks - analysis.zip")))!, "x");
    expect(read.table?.chosen).toEqual(table.chosen);
    expect(await read.table!.file.text()).toBe("time,user,page\n");
    expect(await read.file.text()).toBe("time,user,page,case\n");
  });

  const stored = new Map<string, string>();
  beforeEach(() => {
    stored.clear();
    vi.stubGlobal("localStorage", { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => { stored.set(key, value); }, removeItem: (key: string) => { stored.delete(key); } });
    resetLogSetups();
  });
  it("reads the next export alike, and not a download that has its cases", () => {
    const columns = ["time", "user", "page", "device", "country"];
    keepLogSetup({ log: "may.csv", columns, steps: ["home"], chosen: table.chosen, filters: null, compare: null });
    expect(columnsChosenBefore(columns)).toMatchObject({ chosen: { made: { visits: { pause: 30 } } }, certain: true });
    expect(columnsChosenBefore(["case", ...columns])).toBeNull();
  });
});

describe("round LM-C93: the report", () => {
  const data = { dataset: "log.csv", trace_count: 10, event_count: 60, edges: [], resources: undefined,
    activities: [{ name: "Start", count: 10, start_count: 10, end_count: 0 }, { name: "Retry", count: 40, start_count: 0, end_count: 0 }, { name: "Stop", count: 10, start_count: 0, end_count: 10 }],
    variants: [{ activities: [0, ...Array.from({ length: 10 }, () => 1), 2], count: 4 }, { activities: [0, 2], count: 6 }] } as unknown as MineraExport;
  it("shows on its map the steps most cases have, before one done over and over in a few", () => {
    expect([...activitiesAtDetail(data, 67, "cases").hidden]).toEqual([1]);
    expect([...activitiesAtDetail(data, 67).hidden]).toEqual([2]);
  });

  it("says how much of a step's time it was on hold", () => {
    const hours = (seconds: number) => `${seconds / 3600} hours`;
    const step = (activity: string, held?: number) => ({ activity, count: 10, median: 7200, mean: 7200, total: 72_000, share: 0.5, ...(held === undefined ? {} : { held }) });
    const findings = (stepDurations: ReturnType<typeof step>[]) => ({ data, clock: {}, dateOnly: false, duration: hours, workingHours: null, fromStarts: true, span: null, filters: [], allCases: null, summary: null, buckets: [], repeats: null, stepDurations, stays: null, waits: [], endings: null, longer: [], byStep: [], waitingLonger: [], work: null, resourceWork: null, map: null, mapNote: null, bucketsPicture: null, workPictures: [], workNote: null }) as unknown as ReportFindings;
    const said = JSON.stringify(reportSections(findings([step("Review", 54_000), step("Stop")])));
    expect(said).toContain("On hold");
    expect(said).toContain('"50%","75%"]');
    expect(said).toContain('"50%","–"]');
    expect(said).toContain("is open longest: typically 2 hours each time, 50% of the time all steps take, but on hold for 75% of it.");
    const without = JSON.stringify(reportSections(findings([step("Review")])));
    expect(without).not.toContain("On hold");
    expect(without).toContain("Cases spend most time in");
  });
});
