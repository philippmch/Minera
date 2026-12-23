import { describe, expect, it } from "vitest";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { fileWithPlainDigits, plainDigits, plainDigitsText } from "../src/csv-digits";
import { cellRecord, fileWithJsonCells, jsonCellsText } from "../src/csv-json-cells";
import { fileWithTimeRanges, timeRangeColumn, timeRangesText } from "../src/csv-time-ranges";
import { openableLogFile, shownLogName } from "../src/opened-log-file";

const file = (text: string, name = "log.csv") => new File([text], name, { type: "text/csv" });
type Read = (file: File, sample: string, truncated: boolean) => Promise<File | null>;
const through = async (read: Read, text: string) => read(file(text), text, false);
const lines = async (made: File | null) => (await made!.text()).trimEnd().split("\n");
const quoted = (value: string) => `"${value.replace(/"/g, '""')}"`;

describe("from when to when, in one cell (round LM-C130)", () => {
  it.each([
    ["a day and two clocks", "Zeitraum", ["03.03.2025 08:12 - 08:45", "03.03.2025 22:30 - 01:15", "31.12.2025 23:00 - 00:30"], ["Zeitraum von", "Zeitraum bis"],
      [["03.03.2025 08:12", "03.03.2025 08:45"], ["03.03.2025 22:30", "04.03.2025 01:15"], ["31.12.2025 23:00", "01.01.2026 00:30"]]],
    ["ISO 8601", "interval", ["2025-03-03T08:12:30Z/2025-03-03T08:30:00Z", "2025-03-03T09:00:00+01:00/2025-03-03T09:20:00+01:00", "2025-03-04T09:00:00Z/2025-03-04T09:20:00Z"], ["interval start", "interval end"],
      [["2025-03-03 08:12:30Z", "2025-03-03 08:30:00Z"], ["2025-03-03 09:00:00+01:00", "2025-03-03 09:20:00+01:00"], ["2025-03-04 09:00:00Z", "2025-03-04 09:20:00Z"]]],
    ["PostgreSQL's ranges, the last one open", "sys_period", ['["2025-03-03 08:12:00+00","2025-03-04 09:00:00+00")', '["2025-03-04 09:00:00+00",)', "[2025-03-05 09:00:00+00,infinity)"], ["sys_period start", "sys_period end"],
      [["2025-03-03 08:12:00+00", "2025-03-04 09:00:00+00"], ["2025-03-04 09:00:00+00", ""], ["2025-03-05 09:00:00+00", ""]]],
    ["words", "From - to", ["Mar 3, 2025 8:12 AM to Mar 3, 2025 8:45 AM", "Mar 3, 2025 9:00 AM to Mar 4, 2025 1:45 PM", "Mar 5, 2025 9:00 AM to Mar 5, 2025 1:45 PM"], ["Start", "End"],
      [["Mar 3, 2025 8:12 AM", "Mar 3, 2025 8:45 AM"], ["Mar 3, 2025 9:00 AM", "Mar 4, 2025 1:45 PM"], ["Mar 5, 2025 9:00 AM", "Mar 5, 2025 1:45 PM"]]],
    ["days", "Dates", ["2025-03-03 – 2025-03-05", "2025-03-04 – 2025-03-04", "2025-03-06 – 2025-03-10"], ["Dates start", "Dates end"],
      [["2025-03-03", "2025-03-05"], ["2025-03-04", "2025-03-04"], ["2025-03-06", "2025-03-10"]]],
  ])("reads %s", async (_, name, values, columns, expected) => {
    const made = await through(fileWithTimeRanges, `Order;Step;${name}\n${values.map((value, at) => `O-${at};Pack;${quoted(value)}`).join("\n")}\n`);
    expect(await lines(made)).toEqual([["Order", "Step", ...columns].join(";"), ...expected.map((ends, at) => [`O-${at}`, "Pack", ...ends].join(";"))]);
    expect(timeRangesText(made)).toContain(`“${name}” holds a start and an end in one cell`);
  });

  it("reads two clocks beside a day, and the half of the day said once", async () => {
    const made = await through(fileWithTimeRanges, "Job,Date,Time\n1,03/03/2025,8:12 - 8:45 AM\n2,03/03/2025,11:30 - 1:15 PM\n3,03/13/2025,1:30–2:15 PM\n");
    expect(await lines(made)).toEqual(["Job,Date,Time start,Time end", "1,03/03/2025,8:12 AM,8:45 AM", "2,03/03/2025,11:30 AM,1:15 PM", "3,03/13/2025,1:30 PM,2:15 PM"]);
  });

  it("leaves alone what is no such range, or not when the step was", () => {
    const rows = (...columns: string[][]) => columns[0].map((_, at) => columns.map((column) => column[at]));
    const windows = ["2025-03-05 08:00 - 12:00", "2025-03-06 12:00 - 16:00", "2025-03-07 08:00 - 12:00"];
    expect(timeRangeColumn(["id", "at"], rows(["1", "2", "3"], ["2025-03-03 08:12-05:00", "2025-03-03 09:12-05:00", "2025-03-04 08:12-05:00"]))).toBeNull();
    expect(timeRangeColumn(["id", "hours"], rows(["1", "2", "3"], ["08:00 - 12:00", "09:00 - 12:00", "13:00 - 15:00"]))).toBeNull();
    expect(timeRangeColumn(["id", "range"], rows(["1", "2", "3"], ["2025-03-03", "10-20", "A to B"]))).toBeNull();
    expect(timeRangeColumn(["id", "delivery window"], rows(["1", "2", "3"], windows))?.at).toBe(1);
    expect(timeRangeColumn(["id", "delivery window", "changed"], rows(["1", "2", "3"], windows, ["2025-03-03 08:12", "2025-03-03 09:12", "2025-03-04 08:12"]))).toBeNull();
  });
});

describe("digits of other scripts (round LM-C130)", () => {
  it("writes times and numbers with 0 to 9, and leaves names as they are", async () => {
    const made = await through(fileWithPlainDigits, "id,step,time,cost\n1,مرحلة ٢,٠٣/٠٣/٢٠٢٥ ٠٨:٣٣,٢٥٠٫٥\n2,مرحلة ٣,١٣/٠٣/٢٠٢٥ ٠٩:٣٠,٤٠\n");
    expect(await lines(made)).toEqual(["id,step,time,cost", "1,مرحلة ٢,03/03/2025 08:33,250.5", "2,مرحلة ٣,13/03/2025 09:30,40"]);
    expect(plainDigitsText(made)).toBe("The digits in “time” and “cost” are read as 0 to 9: “٠٣/٠٣/٢٠٢٥ ٠٨:٣٣” is 03/03/2025 08:33.");
    expect([plainDigits("２０２５/０３/０３ ０８：３３"), plainDigits("۲۰۲۵-۰۳-۰۳")]).toEqual(["2025/03/03 08:33", "2025-03-03"]);
    expect(await through(fileWithPlainDigits, "id,step\n1,a\n2,b\n")).toBeNull();
  });
});

describe("rows kept by an audit trigger (round LM-C130)", () => {
  const hstore = (fields: Record<string, string | null>) => Object.entries(fields).map(([name, value]) => `"${name}"=>${value === null ? "NULL" : `"${value}"`}`).join(", ");
  it("reads PostgreSQL's key/value text", () => {
    expect(cellRecord('"id"=>"7", "note"=>"say \\"no\\", twice", "paid"=>NULL')).toEqual({ id: "7", note: 'say "no", twice', paid: null });
    expect(cellRecord('"new"=>"assigned" and more')).toBeNull();
  });

  it("takes the row as it was after each change, and its status for the step", async () => {
    const rows = Array.from({ length: 6 }, (_, at) => [["I", { id: `${70 + at}`, status: "draft" }, null], ["U", { id: `${70 + at}`, status: "draft" }, { status: "submitted" }], ["U", { id: `${70 + at}`, status: "submitted" }, { status: "paid" }]] as const).flat();
    const made = await through(fileWithJsonCells, `event_id,action_tstamp_tx,action,row_data,changed_fields\n${rows.map(([action, row, changed], at) => [at + 1, `2025-03-${String(at + 3).padStart(2, "0")} 08:00:00+01`, action, quoted(hstore(row)), changed ? quoted(hstore(changed)) : ""].join(",")).join("\n")}\n`);
    const [header, ...read] = (await lines(made)).map((line) => line.split(","));
    expect(header).toEqual(["event_id", "action_tstamp_tx", "action", "id", "status", "changed_fields"]);
    expect(read.slice(0, 3).map((row) => row.slice(3))).toEqual([["70", "draft", ""], ["70", "submitted", "status"], ["70", "paid", "status"]]);
    expect(jsonCellsText(made)).toContain("They are read as they were after the changes in “changed_fields”.");
    expect(guessedCsvRoles(header, read)).toMatchObject({ caseColumn: "id", activityColumn: "status", timestampColumn: "action_tstamp_tx" });
  });
});

it("opens the table of a Markdown page (round LM-C130)", async () => {
  const opened = await openableLogFile(file("# Orders of March\n\n| Order | Step | When |\n|---|:---|---:|\n| 1 | Received | 2025-03-03 08:23 |\n| 1 | Packed | 2025-03-03 09:40 |\n| 2 | Received | 2025-03-04 08:10 |\n", "orders.md"));
  expect(await lines(opened)).toEqual(["Order,Step,When", "1,Received,2025-03-03 08:23", "1,Packed,2025-03-03 09:40", "2,Received,2025-03-04 08:10"]);
  expect(shownLogName(opened.name)).toBe("orders.md");
});
