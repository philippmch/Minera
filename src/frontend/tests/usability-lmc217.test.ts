// Round LM-C217: lists without a column for the case, pairs of "started" and "finished" steps read as work, one cause told once, and Compare's clear differences first.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { calendarSeconds } from "../src/calendar-seconds";
import { saysWhen } from "../src/case-columns";
import { causeSentence, combinedCauseSlices } from "../src/combined-causes";
import { csvPickerOptions, guessedCsvRoles, startingCsvRoles } from "../src/components/CsvColumnPicker";
import { logColumnsText } from "../src/components/LogColumnsLine";
import { dateParts } from "../src/csv-date-parts";
import { EACH_ROW, fileWithRowNumbers, measuresOnly, rowColumnName } from "../src/csv-each-row";
import { dateStepColumns, milestoneColumns, milestonePlan, milestoneText, withMilestoneSteps } from "../src/csv-milestones";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { logCasesSlices } from "../src/over-time";
import { pairedStarts, workName } from "../src/paired-steps";
import { resourceWaitSlices, slowHandsSentences } from "../src/resource-waits";
import { wholly } from "../src/slices";
import type { Trace } from "../src/types";

const HOUR = 3_600_000, START = Date.UTC(2026, 0, 5, 8);
const at = (index: number, hours: number) => new Date(START + index * 9 * HOUR + hours * HOUR).toISOString().slice(0, 16).replace("T", " ");
const table = (size: number, row: (index: number) => (string | number)[]) => Array.from({ length: size }, (_, index) => row(index).map(String));

const repairs = ["Machine", "Fault", "Reported", "Repair begun", "Part arrived", "Done", "Technician", "Cost (EUR)"];
const repairRows = table(60, (index) => [["Press 2", "Press 3", "Forklift"][index % 3], ["Motor hot", "Belt torn"][index % 2], at(index, 0), at(index, 2), index % 3 ? "" : at(index, 30), index > 55 ? "" : at(index, 34), ["Brandt", "Seidel"][index % 2], 40 + index * 7]);

describe("a list without a column for the case", () => {
  it("has a case on each row where the rows have dates that follow one another", () => {
    expect(milestoneColumns(repairs, repairRows)).toBeNull();
    const found = dateStepColumns(repairs, repairRows);
    expect(found).toMatchObject({ caseColumn: null, likely: true, eachRow: true });
    expect(found!.dates.filter(({ step }) => step).map(({ name }) => name)).toEqual(["Reported", "Repair begun", "Part arrived", "Done"]);
    expect(milestoneText(found!, ["Reported", "Done"], {}, undefined, false, undefined, true)).toContain("no column names a step or a case. Each row is a case of its own");
  });
  it("is not one where a column names the case, its codes come again, or a column says the step", () => {
    const withColumn = (name: string, value: (index: number) => string) => dateStepColumns([name, ...repairs], repairRows.map((row, index) => [value(index), ...row]));
    expect(withColumn("Order no", (index) => String(700 + (index >> 1)))?.eachRow).toBeUndefined();
    expect(withColumn("Asset", (index) => `PO-${1000 + (index >> 1)}`)?.eachRow).toBeUndefined();
    expect(withColumn("Activity", (index) => index % 2 ? "Check" : "Mend")?.eachRow).toBeUndefined();
  });
  it("is not grouped by how long a call took or by the week a guest came", () => {
    const names = ["Agent", "Topic", "Talk time (sec)", "Outcome", "Ended at"], rows = table(80, (index) => [["Mila", "Ken"][index % 2], ["Billing", "Returns", "Delivery"][index % 3], 100 + index * 37 % 60, ["Resolved", "Call back"][index % 2], at(index, 0)]);
    expect(measuresOnly(names, rows, "Talk time (sec)")).toBe(true);
    for (const name of ["Agent", "Topic", undefined]) expect(measuresOnly(names, rows, name)).toBe(false);
    for (const name of ["arrival_date_week_number", "Duration", "Kosten", "Wait (sec)", "nights"]) expect(measuresOnly([name], [["3"], ["4"]], name)).toBe(true);
    for (const name of ["Order", "Ticket number", "Customer", "Week plan id"]) expect(measuresOnly([name], [["3"], ["4"]], name)).toBe(false);
    expect(measuresOnly(["Total"], [["A-3"], ["B-4"]], "Total")).toBe(false);
  });
  it("gets a number for each row, also for rows cut short, and keeps empty lines empty", async () => {
    const { file, column } = await fileWithRowNumbers(new File(["a,b,Note\n1,2,\"x, y\"\n3\n,,\n5,6,z\n"], "list.csv"), ",");
    expect(column).toBe("Row");
    expect((await file.text()).trimEnd().split("\n")).toEqual(["a,b,Note,Row", "1,2,\"x, y\",Row 1", "3,,,Row 2", ",,", "5,6,z,Row 3"]);
    expect(rowColumnName(["row", "x"])).toBe("Row number");
  });
  it("opens with its dates as the steps of each row", () => {
    const names = [...repairs, "Row"], found = dateStepColumns(repairs, repairRows)!, plan = milestonePlan(names, found, ["Reported", "Repair begun", "Part arrived", "Done"], "Row", {}, "Technician");
    const text = withMilestoneSteps([names, ...repairRows.slice(0, 2).map((row, index) => [...row, `Row ${index + 1}`])].map((row) => row.join(",")).join("\n"), ",", plan);
    expect(text.trim().split("\n").length).toBe(1 + 4 + 3);
    expect(text).toContain("Row 2,Repair begun");
  });
  it("is said in words and stays chosen when the columns are looked at again", () => {
    expect(csvPickerOptions({ caseColumn: EACH_ROW, activityColumn: "Outcome", timestampColumn: "Ended at" }, ",")).toHaveProperty("options");
    expect(startingCsvRoles({}, { caseColumn: EACH_ROW, activityColumn: "Outcome" }, ["Outcome"])).toEqual({ caseColumn: EACH_ROW, activityColumn: "Outcome" });
    const said = logColumnsText({ caseColumn: "Row", activityColumn: "Outcome", timestampColumn: "Ended at" }, null, undefined, undefined, undefined, false, { roles: { caseColumn: EACH_ROW } });
    expect(said).toBe("Read with activity from “Outcome” and timestamp from “Ended at”; each row of the table is a case.");
    expect(logColumnsText({ caseColumn: "Row" }, null, ["Reported", "Done"], undefined, undefined, false, { roles: { caseColumn: EACH_ROW } })).toMatch(/^The steps are the dates in “Reported” and “Done”; each row of the table is a case\.$/);
  });
  it("leaves tables with a case as they were", () => {
    const names = ["Ticket", "Status", "Changed at", "Cost"], rows = table(60, (index) => [`T-${index >> 2}`, ["New", "Open", "Solved", "Closed"][index % 4], at(index, 0), index % 9]);
    expect(guessedCsvRoles(names, rows)).toMatchObject({ caseColumn: "Ticket", activityColumn: "Status", timestampColumn: "Changed at" });
  });
});

describe("columns that say when", () => {
  it("are known by their names", () => {
    for (const name of ["arrival_date_week_number", "Month", "event:Order year", "Kalenderwoche", "Quartal"]) expect(saysWhen(name)).toBe(true);
    for (const name of ["Weekday", "Years employed", "Monthly fee", "Region", "Yearly value"]) expect(saysWhen(name)).toBe(false);
  });
  it("are joined under a plain name", () => {
    const rows = table(20, (index) => [2026, 1 + index % 12, 1 + index, "x"]);
    expect(dateParts(["arrival_date_year", "arrival_date_month", "arrival_date_day_of_month", "hotel"], rows)?.[0].name).toBe("arrival date");
    expect(dateParts(["arrival_year", "arrival_month", "arrival_day", "hotel"], rows)?.[0].name).toBe("arrival date");
  });
});
/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const caseOf = (index: number, steps: readonly (readonly [activity: number, hours: number, resource?: string])[], attributes: Record<string, string> = {}) => {
  let time = START + index * HOUR;
  return { case_id: `C${index}`, attributes, events: steps.map(([activity, hours, resource]) => ({ activity, resource, timestamp: new Date(time += hours * HOUR).toISOString(), attributes: {} })) } as unknown as Trace;
};

describe("a step whose start and end are two steps of the log", () => {
  const names = ["Received", "Review started", "Review finished", "Closed"], people = ["Portal", "Priya", "Lena", "Tom"];
  /** Reviews after a wait of days, by three people; Priya takes `slower` times as long. */
  const reviews = (slower: number) => {
    const roll = dice(217);
    return Array.from({ length: 1200 }, (_, index) => { const who = people[1 + index % 3]; return caseOf(index, [[0, 0, "Portal"], [1, 20 + 40 * roll(), who], [2, (0.5 + 0.4 * roll()) * (who === "Priya" ? slower : 1), who], [3, 5 + 5 * roll(), "Portal"]]); });
  };
  const hours = (seconds: number) => `${Math.round(seconds / 360) / 10} hours`;
  const told = (slower: number) => slowHandsSentences(wholly(resourceWaitSlices(wholly(logCasesSlices(reviews(slower), names, null)), calendarSeconds))!.slow, people, names, hours).map(plainText);
  it("tells who takes longer for the work, by the name of the work", () => {
    expect(told(2)).toEqual([expect.stringMatching(/^“Review” takes longer with Priya \(typically 1\.4 hours\) than with the others who do it \(0\.7 hours\)\.$/)]);
    expect(told(1)).toEqual([]);
  });
  it("goes from the first start to the first end in each case", () => {
    const steps = Int32Array.from([0, 1, 2, 1, 2, 3, 0, 2, 3]), ends = Float64Array.from([0, 10, 15, 30, 38, 40, 0, 7, 9]);
    expect([...pairedStarts({ names, offsets: Uint32Array.from([0, 6, 9]) as never, steps: steps as never, ends: ends as never })!]).toEqual([NaN, NaN, 10, NaN, 30, NaN, NaN, NaN, NaN]);
    expect(pairedStarts({ names: ["A", "B"], offsets: Uint32Array.from([0, 2]) as never, steps: Int32Array.from([0, 1]) as never, ends: Float64Array.from([0, 1]) as never })).toBeNull();
    expect([workName(names, 2), workName(names, 3), workName(["Order finished"], 0)]).toEqual(["Review", "Closed", "Order finished"]);
  });
});

describe("a column only some cases have a value in", () => {
  const names = ["Received", "Enhanced check", "Closed"];
  /** A third of the cases have a flag; those with "PEP" go through the check, or all with a flag do. */
  const found = (all: boolean) => {
    const roll = dice(31), traces = Array.from({ length: 1500 }, (_, index) => {
      const flag = roll() < 0.65 ? "" : ["PEP", "Address", "Age"][Math.floor(3 * roll())];
      return caseOf(index, [[0, 0], ...(roll() < ((all ? flag !== "" : flag === "PEP") ? 0.55 : 0.04) ? [[1, 1]] as const : []), [2, 1 + roll()]], flag ? { "Risk flag": flag } : {});
    });
    return wholly(combinedCauseSlices(traces, wholly(logCasesSlices(traces, names, null)), attributeBreakdowns(traces), UTC_CLOCK, calendarSeconds)).map((cause) => plainText(causeSentence(cause, names, hoursOf)));
  };
  const hoursOf = (seconds: number) => `${Math.round(seconds / 3600)} hours`;
  it("is told where having one matters, and not where one value does it all", () => {
    expect(found(true).some((line) => line.includes("Risk flag filled in"))).toBe(true);
    expect(found(false).some((line) => line.includes("Risk flag filled in"))).toBe(false);
  });
});
