// Round LM-C113: what the staff, systems and those outside do; job histories told apart by run; Compare says a thing once; more exports.
import { describe, expect, it } from "vitest";
import { readAnalysisSetup } from "../src/analysis-file";
import { suggestCsvColumns } from "../src/app-logic";
import { amountKind } from "../src/case-amounts";
import { compareSlices, comparisonSentences } from "../src/compare";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { guessCsvRoles, resourceBeside } from "../src/csv-column-guess";
import { fileWithOldDates, oldDate } from "../src/csv-old-dates";
import { countRuns, fileWithRunNumbers, runColumn, runNumbersText } from "../src/csv-run-numbers";
import { jsonRecordsTable } from "../src/json-table";
import { UTC_CLOCK } from "../src/log-clock";
import { logCasesSlices } from "../src/over-time";
import { wholly } from "../src/slices";
import { doerOf, outsideAmong, outsideNamed, systemSentences, systemWorkSlices, systemWorkTable, withMark } from "../src/system-work";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import type { Trace } from "../src/types";

const words = (line: readonly (string | { b: string })[]) => line.map((run) => typeof run === "string" ? run : run.b).join("");
const HOUR = 3_600_000, DAY = 24 * HOUR;
const trace = (id: string, start: number, steps: readonly (readonly [number, number, string?])[]): Trace =>
  ({ case_id: id, attributes: {}, events: steps.map(([activity, after, resource]) => ({ activity, timestamp: new Date(Date.UTC(2025, 0, 1) + start + after).toISOString(), ...(resource ? { resource } : {}), attributes: {} })) }) as unknown as Trace;
const rows = (count: number, of: (index: number) => string[]) => Array.from({ length: count }, (_, index) => of(index));
const time = (index: number) => new Date(Date.UTC(2025, 8, 1, 8) + index * 420_000).toISOString().slice(0, 19).replace("T", " ");

describe("those the process is done for", () => {
  it("are known by what they are called, not the staff that serves them", () => {
    for (const name of ["Applicant", "Customer", "Customer portal", "Mieterportal", "Kunde", "Lieferant 1042", "Client (web)"]) expect(outsideNamed(name), name).toBe(true);
    for (const name of ["Customer Service", "Client Manager", "Supplier Quality", "Anna Kern", "Buyer", "Requester", "Mail portal", ""]) expect(outsideNamed(name), name).toBe(false);
  });
  it("can be marked by hand, and a saved analysis keeps it", () => {
    const marks = withMark(withMark({}, "Fa. Wulf", "outside"), "Applicant", "person");
    expect(marks).toEqual({ "fa. wulf": "outside", applicant: false });
    expect(outsideAmong(["Fa. Wulf", "Applicant", "Eva", "Kunde"], marks)).toEqual(["Fa. Wulf", "Kunde"]);
    expect([doerOf("Applicant", marks), doerOf("Mail Bot", marks), withMark(marks, "Fa. Wulf", "person")]).toEqual(["person", "system", { applicant: false }]);
    expect(readAnalysisSetup(JSON.stringify({ minera: "analysis", version: 1, log: "a.csv", systems: { "fa. wulf": "outside", eva: "somebody" } }))).toMatchObject({ systems: { "fa. wulf": "outside" } });
  });
  it("are no staff: their steps leave a case without staff, and the wait for them is told", () => {
    // Every other application is decided by a machine; the others wait six days for documents and two for Eva.
    const names = ["Applied", "Scored", "Documents sent", "Decided"];
    const traces = rows(100, () => []).map((_, index) => trace(`L${index}`, index * DAY, index % 2
      ? [[0, 0, "Applicant"], [1, HOUR, "Score Engine"], [2, HOUR + 6 * DAY, "Applicant"], [3, HOUR + 8 * DAY, "Eva"]] : [[0, 0, "Applicant"], [1, HOUR, "Score Engine"], [3, 2 * HOUR, "Score Engine"]]));
    const work = wholly(systemWorkSlices(wholly(logCasesSlices(traces, names)), ["Score Engine"], false, UTC_CLOCK, calendarSeconds, ["Applicant"]))!;
    expect([work.without, work.outside]).toEqual([50, 150]);
    expect(work.steps.find(({ step }) => step === 0)).toMatchObject({ system: 0, people: 0, outside: 100 });
    const said = systemSentences(work, ["Score Engine"], names, longDuration, ["Applicant"]).map(words);
    expect(said).toContain("50% of the cases (50 of 100) go through without staff, typically in 2 hours; the others take 8 days.");
    expect(said).toContain("Of the time cases take, 74% goes by waiting for “Applicant”, 25% for staff and 2% for systems.");
    expect(systemWorkTable(work, names).columns.map(({ header }) => header)).toContain("Done by people outside");
  });
});

describe("Compare says a thing once", () => {
  // In the north six in ten applications need documents: asked for, sent and checked; in the south two in ten.
  const names = ["Applied", "Documents requested", "Documents sent", "Documents checked", "Decided"];
  const traces = rows(600, () => []).map((_, index) => trace(`A${index}`, index * HOUR, Math.floor(index / 2) % 10 < (index % 2 ? 2 : 6)
    ? [[0, 0], [1, HOUR], [2, 2 * HOUR], [3, 3 * HOUR], [4, 4 * HOUR]] : [[0, 0], [4, 4 * HOUR]]));
  const compared = wholly(compareSlices(wholly(logCasesSlices(traces, names)).table, Uint8Array.from(traces, (_, index) => 1 + index % 2), calendarSeconds))!;
  it("where the same cases go through several steps, in the order they do", () => {
    const said = comparisonSentences(compared, [{ short: "North", words: "the north's cases" }, { short: "South", words: "the others" }], { duration: longDuration, share: (part, whole) => `${Math.round(100 * part / whole)}%` }).map(words);
    expect(said.filter((line) => line.includes("Documents"))).toEqual(["60% of them go through “Documents requested”, “Documents sent” and “Documents checked”, 20% of the others."]);
  });
});

describe("histories of scheduled jobs", () => {
  it("begin a run where the steps start over, whichever row stands first", () => {
    const jobs = ["ETL", "ETL", "Mail", "ETL", "ETL", "ETL", "ETL"], steps = [1, 2, 1, 0, 1, 2, 0];
    expect([...countRuns(jobs, steps)]).toEqual([0, 0, 2, 0, 4, 4, 4]);
    expect([...countRuns([...jobs].reverse(), [...steps].reverse())]).toEqual([2, 2, 2, 6, 4, 6, 6]);
  });
  it("of SQL Server Agent open by the run, called by when it began", async () => {
    const steps = ["Extract", "Load", "(Job outcome)"], header = "instance_id,job_name,step_id,step_name,run_date,run_time,run_duration";
    const lines = rows(60, (i) => [`${900 + i}`, i % 6 < 3 ? "Nightly ETL" : "Backup", `${(i % 3 + 1) % 3}`, steps[i % 3], `202509${String(1 + Math.floor(i / 6)).padStart(2, "0")}`, `0${1 + i % 3}:00:00`, "1212"]);
    const text = [header, ...lines.map((row) => row.join(","))].join("\n"), read = (await fileWithRunNumbers(new File([text], "sysjobhistory.csv"), text, false))!;
    const out = (await read.text()).trim().split("\n").map((line) => line.split(","));
    expect([out[0].at(-1), out[1].at(-1), out[3].at(-1), out[7].at(-1)]).toEqual(["job_name + run", "Nightly ETL 2025-09-01 01:00:00", "Nightly ETL 2025-09-01 01:00:00", "Nightly ETL 2025-09-02 01:00:00"]);
    expect(runColumn(read)).toBe("job_name + run");
    expect(runNumbersText(read)).toContain("begins where its steps start over");
    expect(guessedCsvRoles(out[0], out.slice(1))).toMatchObject({ caseColumn: "job_name + run", activityColumn: "step_name" });
  });
  it("of Control-M open by the folder and its day", async () => {
    const header = "Folder,Job Name,Order Date,Start Time,End Time,Status";
    const lines = rows(40, (i) => ["FIN_EOD", ["LOAD_GL", "CALC_FX", "POST", "REPORT"][i % 4], `2025-09-${String(1 + Math.floor(i / 4)).padStart(2, "0")}`, time(i * 60), time(i * 60 + 5), "Ended OK"]);
    const text = [header, ...lines.map((row) => row.join(","))].join("\n"), out = (await (await fileWithRunNumbers(new File([text], "jobs.csv"), text, false))!.text()).trim().split("\n").map((line) => line.split(","));
    expect(guessedCsvRoles(out[0], out.slice(1))).toMatchObject({ caseColumn: "Folder + Order Date", activityColumn: "Job Name" });
  });
});

describe("exports no round had tried", () => {
  it.each([["05SEP25 0900", "2025-09-05 09:00"], ["20250905 1405", "2025-09-05 14:05"], ["20250905 140512Z", "2025-09-05 14:05:12Z"], ["05XXX25 0900", "05XXX25 0900"]])("reads %s", (value, read) => expect(oldDate(value, "no-colon")).toBe(read));
  it("reads a bag's messages as an airline writes them", async () => {
    const lines = rows(40, (i) => [`0220${100000 + Math.floor(i / 4)}`, ["BSM", "BPM", "BTM", "BUM"][i % 4], `0${1 + i % 9}SEP25 0${i % 4 + 5}15`]), text = [["Bag Tag", "Message", "Time"], ...lines].map((row) => row.join(",")).join("\n");
    const out = (await (await fileWithOldDates(new File([text], "bags.csv"), text, false))!.text()).split("\n").map((line) => line.split(","));
    expect(out[1][2]).toBe("2025-09-01 05:15");
    expect(guessedCsvRoles(out[0], out.slice(1, 41))).toMatchObject({ caseColumn: "Bag Tag", activityColumn: "Message" });
  });
  it("takes the ticket for the case of ServiceNow's SLA table", () => {
    const lines = rows(60, (i) => [`INC00${10010 + Math.floor(i / 3)}`, ["P2 response", "P2 resolution", "Vendor reply"][i % 3], ["Completed", "Breached"][i * 7 % 3 % 2], time(i)]);
    expect(guessedCsvRoles(["task", "sla", "stage", "start_time"], lines)).toMatchObject({ caseColumn: "task", activityColumn: "sla" });
  });
  it("takes “Ausgeführt von” for who did the step, also where the other columns' names are known", () => {
    const names = ["Meldungsnr.", "Vorgang", "Datum/Uhrzeit", "Ausgeführt von", "Gewerk"], lines = rows(60, (i) => [`RM-${100 + Math.floor(i / 4)}`, ["Gemeldet", "Geprüft", "Beauftragt", "Bezahlt"][i % 4], time(i), ["Frau Albers", "Herr Dietz"][i % 2], "Sanitär"]);
    expect(guessCsvRoles(names, lines).resourceColumn).toBe("Ausgeführt von");
    const suggested = suggestCsvColumns(names);
    expect(suggested).toMatchObject({ caseColumn: "Meldungsnr.", activityColumn: "Vorgang", timestampColumn: "Datum/Uhrzeit" });
    expect(resourceBeside(names, lines, suggested)).toBe("Ausgeführt von");
    expect(resourceBeside(["Case ID", "Activity", "Timestamp", "Case Owner"], lines.map((row) => row.slice(0, 4)), suggestCsvColumns(["Case ID", "Activity", "Timestamp"]))).toBeNull();
    // Nothing is made up where no column says who.
    expect(resourceBeside(["case_id", "activity", "timestamp", "Gewerk"], lines.map((row) => [row[0], row[1], row[2], row[4]]), {})).toBeNull();
    expect(resourceBeside(["case_id", "activity", "timestamp", "resource", "Erstellt von"], lines.map((row) => [...row.slice(0, 4), "Eva"]), {})).toBeNull();
  });
  it("adds up no company codes and plants", () => {
    expect(["BUKRS", "WERKS", "GJAHR", "Lifnr"].map(amountKind)).toEqual([null, null, null, null]);
    expect(amountKind("DMBTR")).toBe(0);
  });
  it("finds the events inside a list of one record, and those timed by “startTs”", async () => {
    const scans = (i: number) => ["Picked up", "In transit", "Delivered"].map((eventDescription, at) => ({ date: `2025-09-0${1 + at}T0${i % 9}:00:00-05:00`, eventDescription }));
    const fedex = { output: { completeTrackResults: rows(12, () => []).map((_, i) => ({ trackingNumber: `79464${i}`, trackResults: [{ serviceDetail: { type: "GROUND" }, scanEvents: scans(i) }] })) } };
    const tracked = (await (await jsonRecordsTable(new File([JSON.stringify(fedex)], "track.json")))!.text()).trim().split("\n");
    expect(tracked).toHaveLength(37);
    expect(tracked[0]).toBe("serviceDetail.type,trackingNumber,date,eventDescription");
    const harness = { data: { content: rows(12, () => []).map((_, i) => ({ planExecutionId: `p${i}`, stages: ["Build", "Deploy", "Approve"].map((name, at) => ({ name, startTs: 1758511687930 + at * 60_000, endTs: 1758511697930 + at * 60_000 })) })) } };
    expect((await (await jsonRecordsTable(new File([JSON.stringify(harness)], "executions.json")))!.text()).trim().split("\n").slice(0, 2)).toEqual(["planExecutionId,name,startTs,endTs", "p0,Build,1758511687930,1758511697930"]);
  });
});
