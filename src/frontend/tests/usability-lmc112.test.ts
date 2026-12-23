// Round LM-C112: what systems do and what is left to people; dates as old systems write them; logs sorted by time.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readAnalysisSetup } from "../src/analysis-file";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { splitDateTimeColumns } from "../src/csv-date-time";
import { rowsToGuessBy } from "../src/csv-guess-rows";
import { fileWithOldDates, oldDate, oldDateColumns, oldDatesText } from "../src/csv-old-dates";
import { UTC_CLOCK } from "../src/log-clock";
import { logCasesSlices } from "../src/over-time";
import { wholly } from "../src/slices";
import { carrySystemMarks, handsGrouping, NO_PERSON, onlyGroup, resetSystemMarks, setSystemMarks, systemMarksOf, systemNamed, systemsAmong, systemSentences, systemWorkSlices, systemWorkTable, withMark, withoutPersonSentence } from "../src/system-work";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import type { Trace } from "../src/types";

const words = (line: readonly (string | { b: string })[]) => line.map((run) => typeof run === "string" ? run : run.b).join("");

describe("people and systems", () => {
  beforeEach(() => {
    const stored = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => { stored.set(key, value); }, removeItem: (key: string) => { stored.delete(key); } });
    resetSystemMarks();
  });
  afterEach(() => { vi.unstubAllGlobals(); resetSystemMarks(); });
  it("knows systems by their names, not teams and people", () => {
    for (const name of ["WF-BATCH", "RPA_Bot1", "OCR-Service", "batch_01", "svc_etl", "SYSTEM", "noreply@shop.com", "Lagerroboter 2", "DDIC", "Rechnungsautomatik"]) expect(systemNamed(name), name).toBe(true);
    for (const name of ["System Administrator", "Service Desk", "User_1", "Batchelor", "Auto Claims", "Anna Kern", "IT Support", "Workflow team", ""]) expect(systemNamed(name), name).toBe(false);
  });
  const names = ["Received", "Checked", "Approved", "Paid"], DAY = 86_400_000;
  // Of 600 invoices, one a day of twenty for 30 days a month: from the sixth month on every other one is approved by a robot, in an hour instead of two days.
  const traces = Array.from({ length: 600 }, (_, index) => {
    const start = Date.UTC(2025, 0, 1) + index * DAY * 0.6, robot = index >= 300 && index % 2 === 0, asked = index % 10 === 1;
    const steps = [[0, 0, "Mail Bot"], ...(asked ? [[1, DAY, "Eva"]] : []), [2, robot ? 3_600_000 : 3 * DAY, robot ? "RPA_1" : "Tom"], [3, 5 * DAY + (robot ? 3_600_000 : 3 * DAY), "WF-BATCH"]] as [number, number, string][];
    return { case_id: `I${index}`, attributes: {}, events: steps.map(([activity, after, resource]) => ({ activity, timestamp: new Date(start + after).toISOString(), resource, attributes: {} })) } as unknown as Trace;
  });
  const log = wholly(logCasesSlices(traces, names)), systems = ["Mail Bot", "RPA_1", "WF-BATCH"], work = wholly(systemWorkSlices(log, systems, false, UTC_CLOCK, calendarSeconds))!;
  it("counts the cases no person worked on and what keeps the others from it", () => {
    expect(work.without).toBe(traces.filter((trace) => trace.events.every((event) => systems.includes(event.resource!))).length);
    expect(work.steps.find(({ step }) => step === 2)).toMatchObject({ system: 150, people: 450 });
    const said = systemSentences(work, systems, names, longDuration).map(words);
    expect(said[0]).toMatch(/of the steps are done by systems: Mail Bot, RPA_1 and WF-BATCH\.$/);
    expect(said.slice(1)).toEqual([
      "25% of the cases (150 of 600) go through without a person, typically in 5 days; the others take 8 days.",
      "Since Jul 2025 50% of the cases do, under 1% before.",
      "In another 390 cases people do only one step, “Approved”.",
      "Of the time cases take, 69% goes by waiting for systems, 31% for people.",
      "Since Jul 2025 systems do 50% of “Approved”, under 1% before.",
    ]);
    expect(words(withoutPersonSentence(work, longDuration)!)).toContain("150 of");
    expect([...systemWorkTable(work, names).rows]).toHaveLength(4);
  });
  it("sets the cases apart for Compare", () => {
    const grouping = handsGrouping(work, names)!, keys = grouping.groups.map((group) => group.id);
    expect(keys).toContain(NO_PERSON);
    expect(keys).toContain(onlyGroup("Approved"));
  });
  it("keeps what is marked by hand, for the next export and in a saved analysis", () => {
    setSystemMarks("a.csv", withMark(withMark({}, "User_7", "system"), "Mail Bot", "person"));
    expect(systemsAmong(["User_7", "Mail Bot", "RPA_1", "Tom"], systemMarksOf("a.csv"))).toEqual(["User_7", "RPA_1"]);
    carrySystemMarks("a.csv", "b.csv");
    expect(systemMarksOf("b.csv")).toEqual(systemMarksOf("a.csv"));
    // Marked back to what its name says, nothing is left to keep.
    expect(withMark(withMark({}, "Tom", "system"), "Tom", "person")).toEqual({});
    expect(readAnalysisSetup(JSON.stringify({ minera: "analysis", version: 1, log: "a.csv", systems: { user_7: true, "mail bot": false, other: "yes" } }))).toMatchObject({ systems: { user_7: true, "mail bot": false } });
  });
});

describe("dates as long-lived systems write them", () => {
  it.each([
    ["century", "1250928", "2025-09-28"], ["century", "991231", "991231"], ["century", "0991231", "1999-12-31"], ["century", "0", ""], ["julian", "125271", "2025-09-28"], ["julian", "124366", "2024-12-31"], ["julian", "125366", "125366"],
    ["filetime", "134030437529043632", "2025-09-22 19:42:32.904Z"], ["ticks", "638924130000000000", "2025-09-02 12:30:00"],
    ["no-colon", "9/28/2025 0815", "9/28/2025 08:15"], ["no-colon", "9/28/2025 2475", "9/28/2025 2475"],
    ["buddhist", "20/09/2568 20:52", "2025-09-20 20:52"], ["buddhist", "2568-09-20", "2025-09-20"], ["buddhist", "20/09/2025", "20/09/2025"],
    ["clock", "80512", "08:05:12"], ["clock", "0", "00:00:00"], ["clock", "250000", "250000"],
  ] as const)("%s %s", (kind, value, read) => expect(oldDate(value, kind)).toBe(read));
  const rows = (of: (index: number) => string[]) => Array.from({ length: 40 }, (_, index) => of(index));
  it("goes by the column's name where the digits could be anything", () => {
    const days = rows((i) => [`${1250901 + i % 28}`, `${1250901 + i % 28}`]);
    expect(oldDateColumns(["CHGDAT", "ITEMNO"], days)).toEqual([{ at: 0, kind: "century" }]);
    expect(oldDateColumns(["ORDNO", "AMOUNT"], days)).toEqual([]);
    // An id of eighteen digits beside a time of as many.
    expect(oldDateColumns(["message_id", "event_time"], rows((i) => [`1340304375290436${10 + i}`, `1340304375290436${10 + i}`]))).toEqual([{ at: 1, kind: "filetime" }]);
    // Six digits that are all a year, a month and a day are no days of the year.
    expect(oldDateColumns(["Order Date"], rows((i) => [`1212${10 + i % 20}`]))).toEqual([]);
  });
  it("reads a clock without its zeros beside a day", () => {
    expect(oldDateColumns(["run_date", "run_time", "run_duration"], rows((i) => ["20250901", `${10000 + i}`.replace(/[6-9]\d$/, "10"), `${10000 + i % 60}`]))).toEqual([{ at: 1, kind: "clock" }, { at: 2, kind: "clock" }]);
    // How long something ran is a clock only as SQL Server Agent writes it.
    expect(oldDateColumns(["run_date", "run_time", "elapsed"], rows((i) => ["20250901", `${10000 + i}`.replace(/[6-9]\d$/, "10"), `${10000 + i % 60}`]))).toEqual([{ at: 1, kind: "clock" }]);
  });
  it("writes JD Edwards' ledger as any table, joined and said", async () => {
    const text = ["Order Number,Status,Date Updated,Time Updated,User ID", ...rows((i) => [`${40100 + i % 10}`, ["Enter Order", "Ship, Confirm"][i % 2], `${125240 + i}`, `${80000 + i}`, "KLEE"]).map(([a, b, ...rest]) => [a, `"${b}"`, ...rest].join(","))].join("\n");
    const file = new File([text], "f42199.csv"), read = await fileWithOldDates(file, text, false);
    const lines = (await read!.text()).trim().split("\n");
    expect(lines[1]).toBe("40100,Enter Order,2025-08-28,08:00:00,KLEE");
    expect(lines[2]).toBe('40101,"Ship, Confirm",2025-08-29,08:00:01,KLEE');
    expect(oldDatesText(read)).toBe("“Date Updated” holds dates by the day of the year, as JD Edwards writes them: “125240” is read as 2025-08-28.");
    expect(splitDateTimeColumns(lines[0].split(","), [["40100", "x", "2025-08-28", "08:00:00", "KLEE"]])).toMatchObject({ date: "Date Updated", time: "Time Updated" });
    expect(await fileWithOldDates(read!, await read!.text(), false)).toBeNull();
  });
});

describe("columns of a log sorted by time", () => {
  it("looks at the cases that come back, not at the first steps of many", async () => {
    const names = ["Retourennummer", "Vorgang", "Zeitpunkt", "Bearbeiter", "Warengruppe"], events: [number, string[]][] = [];
    for (let i = 0; i < 900; i++) ["Retoure angemeldet", "Paket eingegangen", "Ware geprüft", "Geld erstattet"].forEach((step, at) => events.push([i + at * 300, [`R-${20_000 + (i * 7919) % 900}`, step, "", `Halle ${i % 3}`, ["Kleidung", "Schuhe"][i % 2]]]));
    const rows = events.sort((a, b) => a[0] - b[0]).map(([at, row]) => [row[0], row[1], new Date(Date.UTC(2025, 2, 3) + at * 3_600_000).toISOString().slice(0, 16).replace("T", " "), row[3], row[4]]);
    const file = new File([[names, ...rows].map((row) => row.join(";")).join("\n")], "returns.csv"), first = rows.slice(0, 200);
    expect(new Set(first.map((row) => row[0])).size).toBe(200);
    const looked = await rowsToGuessBy(file, names, first, ";");
    expect(looked.length).toBeGreaterThan(200);
    expect(guessedCsvRoles(names, looked)).toMatchObject({ caseColumn: "Retourennummer", activityColumn: "Vorgang", timestampColumn: "Zeitpunkt", resourceColumn: "Bearbeiter" });
    // One row for each case stays as it is.
    const once = rows.slice(0, 600).map((row, i) => [`R-${i}`, ...row.slice(1)]);
    expect(await rowsToGuessBy(new File([[names, ...once].map((row) => row.join(";")).join("\n")], "x.csv"), names, once.slice(0, 200), ";")).toEqual(once.slice(0, 200));
  });
  it("takes an invoice for the case, not the type of its order", () => {
    const steps = ["Invoice received", "Data extracted", "Approved", "Paid"], rows = Array.from({ length: 200 }, (_, i) => [`5100${1000 + Math.floor(i / 8) * 2 + i % 2}`, steps[Math.floor(i % 8 / 2)], `2025-01-${String(1 + Math.floor(i / 8)).padStart(2, "0")} 1${i % 8}:00:00`, ["Tom", "Eva"][i % 2], i % 5 ? "PO" : "Non-PO"]);
    expect(guessedCsvRoles(["Invoice", "Activity", "Timestamp", "User", "Order type"], rows).caseColumn).toBe("Invoice");
  });
  it("takes the type of a message's event for the step, not the inbox it lies in", () => {
    const rows = Array.from({ length: 40 }, (_, i) => [`cnv_${10 + Math.floor(i / 4)}`, ["inbound", "assign", "outbound", "archive"][i % 4], `2025-09-${String(1 + Math.floor(i / 4)).padStart(2, "0")}T1${i % 4}:00:00Z`, ["Support", "Customer billing"][i * 7 % 3 % 2]]);
    expect(guessedCsvRoles(["conversation.id", "type", "emitted_at", "inbox"], rows)).toMatchObject({ caseColumn: "conversation.id", activityColumn: "type" });
  });
  it("takes what an on-call report calls a transition for the step, and the first document of SAP's flow for the case", () => {
    const calls = Array.from({ length: 40 }, (_, i) => [`${4400 + Math.floor(i / 4)}`, ["http-5xx", "disk-full"][i % 2], ["TRIGGERED", "PAGED", "ACKED", "RESOLVED"][i % 4], `2025-09-${String(1 + Math.floor(i / 4)).padStart(2, "0")}T1${i % 4}:00:00Z`]);
    expect(guessedCsvRoles(["INCIDENT_NUMBER", "ENTITY_ID", "TRANSITION", "TRANSITION_AT"], calls)).toEqual({ caseColumn: "INCIDENT_NUMBER", activityColumn: "TRANSITION", timestampColumn: "TRANSITION_AT" });
    const flow = Array.from({ length: 40 }, (_, i) => [`00045001${10 + Math.floor(i / 4)}`, `008${2853323 + i * 77}`, ["J", "Q", "R", "M"][i % 4], `2025090${1 + i % 4}`, `08271${i % 4}`]);
    expect(guessedCsvRoles(["VBELV", "VBELN", "VBTYP_N", "ERDAT", "ERZET"], flow)).toMatchObject({ caseColumn: "VBELV", activityColumn: "VBTYP_N" });
  });
});
