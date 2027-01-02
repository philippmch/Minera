// Round LM-C379: more files nobody had tried: toll gates, drivers' logbooks, tag readers, a ward's book, a patent office's codes, ferry sailings, a mail
// service's events, applicants' histories in a cell, a board of clocks and a race's splits.
import { describe, expect, it } from "vitest";
import { stepsNamedLike } from "../src/attribute-breakdown";
import { caseAmountSlices } from "../src/case-amounts";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { clockColumns, fileWithClockTimes } from "../src/csv-clock-times";
import { codeNameColumn, plannedColumnName } from "../src/csv-column-guess";
import { milestoneColumns } from "../src/csv-milestones";
import { fileWithRelativeTimes, relativeTimesText, splitTimes } from "../src/csv-relative-times";
import { comesBack, EACH_DAY, guessedVisits } from "../src/csv-visits";
import { jsonRecordsTable } from "../src/json-table";
import { inShort } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import { repeatedPaths } from "../src/step-runs";
import type { MineraExport, Trace } from "../src/types";

const two = (value: number) => String(value).padStart(2, "0");
const csv = (names: readonly string[], rows: readonly (readonly string[])[], name = "file.csv") => new File([[names, ...rows].map((row) => row.join(",")).join("\n") + "\n"], name, { type: "text/csv" });
const clock = (seconds: number) => `${Math.floor(seconds / 3600)}:${two(Math.floor(seconds / 60) % 60)}:${two(seconds % 60)}`;

describe("round LM-C379: who comes back", () => {
  const visits = (names: readonly string[], rows: readonly string[][], columns: { time: string }) => guessedVisits(csv(names, rows), ",", names, rows, guessedCsvRoles(names, rows), columns, guessedCsvRoles);

  it("is a car by its plate, on one trip and then on the next", () => {
    for (const name of ["Plate", "License Plate", "Licence plate", "Number plate", "Kennzeichen", "Kenteken"]) expect(comesBack(name), name).toBe(true);
    expect(comesBack("Template")).toBe(false);
  });

  it("is a driver, whose days are the cases of a logbook, whatever lorry it was", async () => {
    const names = ["Driver", "Truck", "Status", "Start"], duty = ["Off Duty", "On Duty (Not Driving)", "Driving", "Off Duty", "Driving", "Sleeper Berth"];
    const rows = Array.from({ length: 20 }, (_, day) => [0, 1, 2].flatMap((driver) => duty.map((status, at) => [`Driver ${"ABC"[driver]}`, `T${(day + driver) % 4}`, status, `2026-03-${two(day + 1)} ${two(at * 4)}:0${driver}`]))).flat();
    const found = await visits(names, rows, { time: "Start" });
    expect(found).toMatchObject({ of: "Driver", pause: EACH_DAY });
    const other = rows.map(([driver, truck, , start], at) => [driver, truck, ["Loaded", "Washed", "Parked", "Fuelled"][at % 4], start]);
    expect((await visits(names, other, { time: "Start" }))?.of).not.toBe("Driver");
  });
});

describe("round LM-C379: what a column says", () => {
  it("is a plan under “EDD”, “ECD” and “Date Required”", () => {
    for (const name of ["EDD", "ECD", "Date Required", "date needed"]) expect(plannedColumnName(name), name).toBe(true);
    for (const name of ["Date", "Added", "Date requested"]) expect(plannedColumnName(name), name).toBe(false);
    expect(stepsNamedLike("EDD", ["Adm", "Disch"])).toEqual([false, true]);
    expect(stepsNamedLike("ECD", ["Opened", "Completed"])).toEqual([false, true]);
  });

  it("is the text of a code, though two codes share one", () => {
    const names = ["applicationNumberText", "eventCode", "eventDescriptionText", "eventDate"], codes = [["IEXX", "Initial Exam Team nn"], ["CTNF", "Non-Final Rejection"], ["A...", "Response after Non-Final Action"], ["N/=.", "Notice of Allowance"], ["EML_NTR", "Email Notification"], ["EML_NTF", "Email Notification"]];
    const rows = Array.from({ length: 10 }, (_, id) => codes.map(([code, text], at) => [`1710${id}`, code, text, `2026-01-${two(at + 1)}`])).flat();
    expect(codeNameColumn(names, rows, "eventCode")).toBe("eventDescriptionText");
    // Half the codes with one text is a group of them.
    const grouped = rows.map(([id, code, , date]) => [id, code, code < "D" ? "Examiner's work" : "Office's work", date]);
    expect(codeNameColumn(names, grouped, "eventCode")).not.toBe("eventDescriptionText");
  });

  it("is no amount where it is written as codes are", () => {
    const of = (values: readonly string[]) => wholly(caseAmountSlices(Array.from({ length: 40 }, (_, id) => ({ case_id: `s${id}`, attributes: { Sailing: values[id % values.length] }, events: [0, 1].map((activity) => ({ activity, timestamp: `2026-03-01T0${activity + 6}:00:00Z`, resource: null, attributes: {} })) })) as unknown as Trace[], ["Boarding", "Sailed"])).columns.map(({ label }) => label);
    expect(of(["0630", "0900", "1300", "1715", "2300"])).toEqual([]);
    expect(of(["630", "95.5", "1300", "1715", "12"])).toEqual(["Sailing"]);
  });

  it("is the one thing in a list that never holds two", async () => {
    const events = (tags: (at: number) => string[]) => new File([JSON.stringify(Array.from({ length: 30 }, (_, at) => ({ id: `m${at >> 1}`, event: at % 2 ? "open" : "delivered", timestamp: 1_767_600_000 + at * 60, category: tags(at) })))], "events.json");
    expect((await (await jsonRecordsTable(events((at) => at % 7 ? [["invoice", "welcome"][at % 2]] : [])))!.text())).toMatch(/,welcome\n/);
    expect((await (await jsonRecordsTable(events((at) => at === 9 ? ["invoice", "welcome"] : ["invoice"])))!.text())).toMatch(/\[.*invoice.*\]/);
  });
});

describe("round LM-C379: steps several times in a row", () => {
  const STEPS = ["Goods In", "Conveyor", "Pick Face", "Dock Door"];
  /** 120 pallets, each seen by every reader another number of times; one in six is not seen at the conveyor. */
  const seen = Array.from({ length: 120 }, (_, id) => STEPS.flatMap((_, step) => id % 6 === 0 && step === 1 ? [] : Array<number>(1 + Math.floor(id / [1, 5, 25, 2][step]) % 5).fill(step)));
  const shown = (paths: readonly number[][]) => {
    const traces = paths.map((path, id) => ({ case_id: `p${id}`, attributes: {}, events: path.map((activity, at) => ({ activity, timestamp: new Date(Date.UTC(2026, 0, 5) + id * 7_200_000 + at * 1000 + activity * 3_600_000).toISOString(), resource: null, attributes: {} })) })) as unknown as Trace[];
    const variants = new Map<string, { activities: number[]; count: number }>();
    for (const path of paths) { const key = path.join(); variants.set(key, { activities: [...path], count: (variants.get(key)?.count ?? 0) + 1 }); }
    const data = { activities: STEPS.map((name, id) => ({ id, name, frequency: paths.flat().filter((step) => step === id).length })), edges: [], start_activities: [], end_activities: [], trace_count: paths.length, event_count: paths.flat().length, variants: [...variants.values()].sort((a, b) => b.count - a.count) } as unknown as MineraExport;
    return { variants: data.variants, lines: inShort(wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never))).shown };
  };

  it("are said beside the paths, with what counting them once leaves", () => {
    const { variants, lines } = shown(seen), line = lines.find(({ once }) => once)!, text = line.text.map((run) => typeof run === "string" ? run : run.b).join("");
    expect(repeatedPaths(variants)).toMatchObject({ paths: 2, most: 100 });
    expect(text).toMatch(/have a step several times in a row, most often “.+”\. Counted once, 2 paths are left, and 83% of the cases take the same\.$/);
  });

  it("are not where most cases have none", () => {
    expect(shown(seen.map((path, id) => id % 4 ? [...new Set(path)] : path)).lines.some(({ once }) => once)).toBe(false);
  });
});

describe("round LM-C379: a row for each case", () => {
  it("whose history a cell tells is whoever the first column names", () => {
    const names = ["Candidate", "Job", "Stage History", "Current Stage"], stages = ["Applied", "Phone Screen", "Onsite", "Hired"];
    const rows = Array.from({ length: 30 }, (_, id) => { const far = 2 + id % 3; return [`Cand ${id + 1}`, ["Engineer", "Analyst"][id % 2], stages.slice(0, far).map((stage, at) => `${stage} (${two(1 + id % 20 + at * 2)} Mar 2026)`).join(" > "), stages[far - 1]]; });
    expect(milestoneColumns(names, rows)).toMatchObject({ caseColumn: "Candidate", dates: [{ name: "Stage History", step: true }] });
    // Nobody is named: no column says another thing on each row.
    expect(milestoneColumns(names.slice(1), rows.map((row) => row.slice(1)))).toBeNull();
  });

  const names = ["Patient", "Acuity", "Arrived", "Triage", "Doctor", "Discharge", "Nurse"];
  const board = Array.from({ length: 40 }, (_, id) => { const from = 7 * 60 + id * 25; return [`P${two(id)}`, String(1 + id % 5), ...[0, 10, 45, 130].map((after) => `${two(Math.floor((from + after) / 60) % 24)}:${two((from + after) % 60)}`), ["Kim", "Lee"][id % 2]]; });

  it("has all its clocks as steps where they go on along the row, whatever they are called", async () => {
    expect(clockColumns(names, board)).toEqual({ columns: ["Arrived", "Triage", "Doctor", "Discharge"], eachRow: true });
    const file = csv(names, board), lines = (await (await fileWithClockTimes(file, await file.text(), false))!.text()).split("\n");
    expect(lines[1]).toBe("P00,1,2000-01-03 07:00:00,2000-01-03 07:10:00,2000-01-03 07:45:00,2000-01-03 09:10:00,Kim");
    // The last one came at 23:15 and went after midnight.
    expect(lines[40]).toBe("P39,5,2000-01-03 23:15:00,2000-01-03 23:25:00,2000-01-04 00:00:00,2000-01-04 01:25:00,Lee");
    const mixed = board.map(([id, acuity, ...rest], at) => [id, acuity, ...(at % 2 ? [rest[0], rest[2], rest[1], rest[3], rest[4]] : [rest[2], rest[0], rest[3], rest[1], rest[4]])]);
    expect(clockColumns(names, mixed)?.eachRow).toBeUndefined();
  });

  const race = ["Bib", "Name", "Wave", "5K", "10K", "Half", "Finish"];
  const runners = Array.from({ length: 30 }, (_, id) => { const pace = 280 + id * 4; return [String(1001 + id), `Runner ${id}`, "AB"[id % 2], ...[5, 10, 21.1, 42.2].map((far) => clock(Math.round(far * pace)))]; });

  it("has the start its splits count from", async () => {
    expect(splitTimes(race, runners)).toEqual([3, 4, 5, 6]);
    const file = csv(race, runners), read = (await fileWithRelativeTimes(file, await file.text(), false))!, lines = (await read.text()).split("\n");
    expect(lines.slice(0, 2)).toEqual(["Bib,Name,Wave,Start,5K,10K,Half,Finish", "1001,Runner 0,A,2000-01-03 00:00:00,2000-01-03 00:23:20,2000-01-03 00:46:40,2000-01-03 01:38:28,2000-01-03 03:16:56"]);
    expect(relativeTimesText(read)).toContain("“5K” to “Finish” say how long after the start it was.");
    const rows = lines.slice(1, -1).map((line) => line.split(","));
    expect(milestoneColumns(lines[0].split(","), rows)!.dates.filter(({ step }) => step).map(({ name }) => name)).toEqual(["Start", "5K", "10K", "Half", "Finish"]);
    expect(clockColumns(race, runners)).toBeNull();
  });

  it("within the hour may be written without one, and a morning's clocks are none", () => {
    const short = runners.map((row) => row.map((value) => value.replace(/^0:/, "")));
    expect(splitTimes(race, short)).toEqual([3, 4, 5, 6]);
    expect(splitTimes(names, board)).toBeNull();
    expect(splitTimes(["Bib", "Lap 1", "Lap 2", "Lap 3"], runners.map(([bib], id) => [bib, clock(300 + id), clock(310 - id), clock(290 + id % 9)]))).toBeNull();
  });
});
