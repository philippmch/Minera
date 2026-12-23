// Round LM-C101: query answers, supply chain events, project plans, times counted from a start, machine readings.
import { describe, expect, it } from "vitest";

import { amountKind } from "../src/case-amounts";
import { guessCsvRoles } from "../src/csv-column-guess";
import { dayClocksText, digitClock, fileWithDayClocks } from "../src/csv-day-clocks";
import { fileWithJsonCells } from "../src/csv-json-cells";
import { milestoneColumns } from "../src/csv-milestones";
import { fileWithRelativeTimes, relativeTimes, relativeTimesText } from "../src/csv-relative-times";
import { everyText, snapshotSlices } from "../src/csv-snapshots";
import { answerTable } from "../src/json-answers";
import { jsonTableNote, jsonTableNoteText } from "../src/json-table";
import { keepLeftOutColumns, openableLogFile } from "../src/opened-log-file";
import { wholly } from "../src/slices";
import { sampleStartColumn } from "../src/step-durations";
import type { Trace } from "../src/types";

const file = (text: string, name = "log.csv") => new File([text], name);
const opened = async (value: unknown, name = "log.json") => { const out = await openableLogFile(file(typeof value === "string" ? value : JSON.stringify(value), name)); return { lines: (await out.text()).trim().split("\n"), text: jsonTableNote(out) ? jsonTableNoteText(jsonTableNote(out)!) : "" }; };
const table = (names: string[], rows: (string | number)[][]) => [names, ...rows].map((row) => row.join(",")).join("\n") + "\n";
const cells = (rows: (string | number)[][]) => rows.map((row) => row.map(String));

describe("round LM-C101: answers of queries", () => {
  it("reads rows whose columns are named apart", () => {
    expect(answerTable({ columns: [{ name: "order", type: "keyword" }, { name: "step", type: "text" }], rows: [["1", "Pay"], ["2", "Ship"]] })).toMatchObject({ columns: ["order", "step"], rows: [["1", "Pay"], ["2", "Ship"]], path: "rows" });
    expect(answerTable({ meta: [{ name: "a", type: "String" }, { name: "b", type: "UInt8" }], data: [["x", 1]] })).toMatchObject({ columns: ["a", "b"], rows: [["x", 1]] });
    expect(answerTable({ Tables: [{ TableName: "Table_0", Columns: [{ ColumnName: "Case", DataType: "String" }, { ColumnName: "Step", DataType: "String" }], Rows: [["1", "Pay"]] }] })).toMatchObject({ columns: ["Case", "Step"], rows: [["1", "Pay"]] });
    expect(answerTable({ columns: ["a", "b"], index: [0], data: [["x", 1]] })).toBeNull();
    expect(answerTable({ name: "Order", rows: 3 })).toBeNull();
  });

  it("opens one as a table and says where its rows were", async () => {
    const { lines, text } = await opened({ columns: [{ name: "case", type: "keyword" }, { name: "step", type: "keyword" }, { name: "at", type: "datetime" }], rows: [["1", "Pay", "2025-03-04T08:00:00Z"], ["1", "Ship", "2025-03-05T08:00:00Z"], ["2", "Pay", "2025-03-06T08:00:00Z"]] });
    expect(lines.slice(0, 2)).toEqual(["case,step,at", "1,Pay,2025-03-04T08:00:00Z"]);
    expect(text).toBe("Opened the 3 rows under “rows” of log.json, the answer of a query, as the log's events.");
  });

  it("reads a text in several languages as its English one", async () => {
    const { lines } = await opened([1, 2, 3].map((id) => ({ case: id, at: `2025-03-0${id}T08:00:00Z`, verb: { display: { "de-DE": "abgeschlossen", "en-US": "completed" } } })));
    expect(lines.slice(0, 2)).toEqual(["case,at,verb.display", "1,2025-03-01T08:00:00Z,completed"]);
  });
});

describe("round LM-C101: supply chain events and project plans", () => {
  it("makes an EPCIS event a step of each item in it", async () => {
    const event = (step: string, hour: number, items: string[]) => ({ type: "ObjectEvent", action: "OBSERVE", bizStep: `urn:epcglobal:cbv:bizstep:${step}`, eventTime: `2025-03-04T0${hour}:00:00Z`, epcList: items });
    const items = ["urn:epc:id:sgtin:4012345.011111.1", "urn:epc:id:sgtin:4012345.011111.2"];
    const { lines, text } = await opened({ "@context": "https://ref.gs1.org/standards/epcis/2.0.0/epcis-context.jsonld", type: "EPCISDocument", schemaVersion: "2.0", epcisBody: { eventList: [event("commissioning", 1, items), event("shipping", 2, items), event("receiving", 3, items.slice(0, 1))] } });
    expect(lines).toHaveLength(6);
    expect(lines[0]).toMatch(/^case_id,activity,timestamp/);
    expect(text).toContain("3 events became 5 steps");
  });

  const plan = (names: string[][]) => {
    let id = 0;
    const task = (name: string, level: number, summary: number) => `<Task><UID>${++id}</UID><ID>${id}</ID><Name>${name}</Name><OutlineLevel>${level}</OutlineLevel><Summary>${summary}</Summary><Start>2025-01-0${level}T08:00:00</Start><Finish>2025-01-1${id % 10}T17:00:00</Finish><PercentComplete>100</PercentComplete></Task>`;
    return `<?xml version="1.0"?><Project xmlns="http://schemas.microsoft.com/project"><Name>P</Name><Tasks>${names.map(([house, ...steps]) => task(house, 1, 1) + steps.map((step) => task(step, 2, 0)).join("")).join("")}</Tasks></Project>`;
  };
  it("reads the summary tasks of a project as cases where they hold the same work", async () => {
    const { lines, text } = await opened(plan([["House 1", "Walls", "Roof"], ["House 2", "Walls", "Roof"]]), "plan.xml");
    expect(lines).toHaveLength(5);
    expect(lines[1]).toMatch(/^House 1,Walls,2025-01-02T08:00:00,2025-01-12T17:00:00/);
    expect(text).toMatch(/^Read as a project plan \(Microsoft Project\): a case is a summary task \(2 of them/);
    expect((await opened(plan([["Design", "Sketch", "Review"], ["Build", "Walls", "Roof"]]), "plan.xml")).lines[0]).not.toMatch(/^case_id/);
  });
});

describe("round LM-C101: times counted from a start", () => {
  const visits = (step: number) => Array.from({ length: 12 }, (_, at) => [`P${at % 4}`, ["Admission", "Surgery", "Discharge"][Math.floor(at / 4)], Math.floor(at / 4) * step + at % 4 - 2]);

  it("puts days and minutes on made-up days", async () => {
    const text = table(["Patient", "Event", "Study day"], visits(3)), out = (await fileWithRelativeTimes(file(text), text, false))!;
    expect((await out.text()).split("\n").slice(0, 3)).toEqual(["Patient,Event,Study day", "P0,Admission,2000-01-03", "P1,Admission,2000-01-04"]);
    expect(relativeTimesText(out)).toBe("“Study day” holds no dates but counts days from a start. The times are put on made-up days from 3 January 2000 on (day -2): how long things took is right; dates and weekdays mean nothing.");
    expect(relativeTimesText(keepLeftOutColumns(out, file("x")))).toBe(relativeTimesText(out));
    const minutes = table(["patientunitstayid", "labname", "labresultoffset"], visits(90).map(([id, step, time]) => [id, step, time])), read = (await fileWithRelativeTimes(file(minutes), minutes, false))!;
    expect((await read.text()).split("\n")[5]).toBe("P0,Surgery,2000-01-04 01:28:00");
  });

  it("supposes minutes where the unit is not named, and says so", async () => {
    const text = table(["entity", "event", "time"], visits(5).map(([id, step, time]) => [id, step, Number(time) + 2.5])), out = (await fileWithRelativeTimes(file(text), text, false))!;
    expect((await out.text()).split("\n")[1]).toBe("P0,Admission,2000-01-03 00:00:30");
    expect(relativeTimesText(out)).toContain("in a unit the file does not name: it is read as minutes");
  });

  it("leaves years, dates, ages and numbers that do not go on alone", () => {
    const rows = visits(3);
    expect(relativeTimes(["Patient", "Event", "Date"], cells(rows.map(([id, step], at) => [id, step, 2019 + Math.floor(at / 4)])))).toBeNull();
    expect(relativeTimes(["Patient", "Event", "Day", "At"], cells(rows.map((row, at) => [...row, `2025-03-${at + 10}`])))).toBeNull();
    for (const name of ["Age", "Days open", "Duration (days)", "Waiting days", "Score"]) expect(relativeTimes(["Patient", "Event", name], cells(rows))).toBeNull();
    expect(relativeTimes(["Patient", "Event", "Day"], cells(rows.map(([id, step], at) => [id, step, [5, 1, 9, 2, 7, 3][(at * 5) % 6]])))).toBeNull();
  });
});

describe("round LM-C101: clocks and days written otherwise", () => {
  it("reads 1455 as a time of day beside a date", async () => {
    expect([digitClock("1455"), digitClock("905"), digitClock("2575")]).toEqual(["14:55", "09:05", null]);
    const text = table(["FlightDate", "Tail", "DepTime"], Array.from({ length: 12 }, (_, at) => [`2025-03-${10 + at}`, `N${at % 3}`, 805 + at * 110 - (at * 110) % 100 + at])), out = (await fileWithDayClocks(file(text), text, false))!;
    expect((await out.text()).split("\n")[1]).toBe("2025-03-10,N0,08:05");
    expect(dayClocksText(out)).toMatch(/times of day written as numbers/);
  });
});

describe("round LM-C101: readings of a machine", () => {
  const readings = (gap: (at: number) => number): Trace[] => ["M1", "M2"].map((case_id, machine) => { let time = Date.parse("2025-03-04T08:00:00Z") + machine * 7000; return { case_id, attributes: {}, events: Array.from({ length: 600 }, (_, at) => ({ activity: ["Idle", "Running"][Math.floor(at / 20) % 2], timestamp: new Date(time += gap(at)).toISOString(), resource: null, attributes: {} })) } as unknown as Trace; });
  it("tells a state read off every minute from steps that repeat", () => {
    const found = wholly(snapshotSlices(readings(() => 60_000)))!;
    expect(found).toMatchObject({ of: 1200, repeated: 1140 });
    expect(everyText(found.hours)).toBe("every minute");
    expect([1 / 12, 10 / 3600, 1 / 3600].map(everyText)).toEqual(["every 5 minutes", "every 10 seconds", "every second"]);
    expect(wholly(snapshotSlices(readings((at) => 60_000 * (1 + at % 7))))).toBeNull();
  });
});

describe("round LM-C101: columns", () => {
  it("reads a list of one record in a cell as columns", async () => {
    const text = 'case,step,at,items\n' + [1, 2, 3, 4, 5, 6].map((id) => `${id},Pay,2025-03-0${id},"[{""sku"":""A${id}"",""qty"":${id}}]"`).join("\n") + "\n";
    expect((await (await fileWithJsonCells(file(text), text, false))!.text()).split("\n").slice(0, 2)).toEqual(["case,step,at,sku,qty", "1,Pay,2025-03-01,A1,1"]);
  });

  it("takes a machine as the case of its states, and the visit's end with its hour", () => {
    const rows = cells(Array.from({ length: 60 }, (_, at) => [`2025-03-04 08:${String(at).padStart(2, "0")}:00`, `M${at % 2}`, ["Idle", "Running", "Down"][Math.floor(at / 7) % 3], (20 + at / 7).toFixed(1)]));
    expect(guessCsvRoles(["ts", "machine", "state", "temp_c"], rows)).toMatchObject({ caseColumn: "machine", activityColumn: "state", timestampColumn: "ts" });
    const names = ["person_id", "visit", "visit_start_date", "visit_start_datetime", "visit_end_date", "visit_end_datetime"];
    const visits = cells(Array.from({ length: 30 }, (_, at) => { const day = `2025-03-${String(1 + at % 28).padStart(2, "0")}`; return [Math.floor(at / 3), ["Emergency", "Inpatient", "Outpatient"][at % 3], day, `${day} 08:10:00`, day, `${day} 11:20:00`]; }));
    expect(guessCsvRoles(names, visits).timestampColumn).toBe("visit_end_datetime");
    expect(sampleStartColumn(names, visits, "visit_end_datetime", "person_id")).toBe("visit_start_datetime");
  });

  it("counts a date said twice as one step", () => {
    const day = (at: number, more: number) => `2025-03-${String(1 + at % 20 + more).padStart(2, "0")}`;
    const found = milestoneColumns(["Permit Number", "Permit Creation Date", "Filed Date", "Issued Date"], cells(Array.from({ length: 40 }, (_, at) => [1000 + at, day(at, 0), day(at, 0), day(at, 5)])))!;
    expect(found.dates.filter(({ step }) => step).map(({ name }) => name)).toEqual(["Filed Date", "Issued Date"]);
  });

  it("offers no names as amounts", () => {
    for (const name of ["License #", "UID", "parent", "Permit Type"]) expect(amountKind(name)).toBeNull();
    expect(amountKind("Jobs Total ($)")).toBe(2);
  });
});

describe("round LM-C101: files that are no log", () => {
  it("says of a calendar and of a data file what to do", async () => {
    await expect(openableLogFile(file("BEGIN:VCALENDAR\nEND:VCALENDAR\n", "plan.ics"))).rejects.toThrow(/calendar holds no appointments/);
    await expect(openableLogFile(file("ARROW1", "log.feather"))).rejects.toThrow(/CSV or Parquet/);
  });
});
