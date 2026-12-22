import { describe, expect, it } from "vitest";
import { guessCsvRoles } from "../src/csv-column-guess";
import { cellRecord, fileWithJsonCells, jsonCellsText } from "../src/csv-json-cells";
import { aboutTexts, fileWithStepTexts, stepTexts, stepTextsText } from "../src/csv-step-texts";
import { csvHeaderNames, csvRecords } from "../src/app-logic";
import { planLookups, type ParsedTable } from "../src/lookup-join";
import { fileInUsualOrder, unorderedStepsSlices } from "../src/csv-usual-order";
import { stepsReadTogether } from "../src/csv-step-marks";
import { wholly } from "../src/slices";
import { splitDateTimeColumns } from "../src/csv-date-time";
import { jsonFeed } from "../src/json-feeds";
import type { JsonObject } from "../src/json-values";

const cell = (value: string) => /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
const csv = (...rows: string[][]) => new File([rows.map((row) => row.map(cell).join(",")).join("\n") + "\n"], "log.csv", { type: "text/csv" });
const table = async (file: File) => csvRecords(await file.text(), false, Number.POSITIVE_INFINITY).map((record) => csvHeaderNames(record, ","));
const day = (n: number) => `2025-03-${String(1 + (n % 28)).padStart(2, "0")} 0${n % 9}:15`;

describe("round LM-C89: records kept as JSON in a cell", () => {
  it("reads their fields as columns, under the record's name where a column has that name already", async () => {
    const file = csv(["id", "type", "created_at", "payload"],
      ["1", "OrderPlaced", "2025-03-01T08:00:00Z", '{"orderId":4711,"type":"web","customer":{"city":"Bern"}}'],
      ["2", "OrderPaid", "2025-03-01T09:00:00Z", '{"orderId":4711,"items":[1,2]}'],
      ["3", "Ping", "2025-03-01T09:30:00Z", ""]);
    const written = await fileWithJsonCells(file, await file.text(), false);
    expect(await table(written!)).toEqual([
      ["id", "type", "created_at", "orderId", "payload.type", "customer.city", "items"],
      ["1", "OrderPlaced", "2025-03-01T08:00:00Z", "4711", "web", "Bern", ""],
      ["2", "OrderPaid", "2025-03-01T09:00:00Z", "4711", "", "", "[1, 2]"],
      ["3", "Ping", "2025-03-01T09:30:00Z", "", "", "", ""],
    ]);
    expect(jsonCellsText(written)).toContain("“payload” holds a record (JSON) on each row");
  });

  it("keeps long ids to the last digit, and leaves tables without records as they are", async () => {
    expect(cellRecord('{"id": 1234567890123456789, "note": "at: 1234567890123456789, ok"}')).toMatchObject({ note: "at: 1234567890123456789, ok" });
    expect(cellRecord('{"id": 1234567890123456789}')).toEqual({ id: "1234567890123456789" });
    expect(cellRecord("{not json}")).toBeNull();
    const plain = csv(["id", "text"], ["1", "{draft} one"], ["2", "{draft} two"]);
    expect(await fileWithJsonCells(plain, await plain.text(), false)).toBeNull();
  });
});

describe("round LM-C89: steps told in sentences", () => {
  const rows = Array.from({ length: 60 }, (_, i) => [`Retrieved invoice INV-${100 + i}`, "SAP login successful", `Posted invoice INV-${100 + i}, amount ${i * 7}.50 EUR`].map((text, at) => [`J${i}`, day(i), `BOT-0${1 + (i + at) % 3}`, text])).flat();
  it("reads them without the values that change, in a column beside the texts", async () => {
    const file = csv(["JobKey", "Time", "Hostname", "Message"], ...rows), written = await fileWithStepTexts(file, await file.text(), false);
    const [names, ...events] = await table(written!);
    expect(names).toEqual(["JobKey", "Time", "Hostname", "Message", "Message (step)", "Message (id)"]);
    expect(events[2][5]).toBe("INV-100");
    expect(events[2][3]).toBe("Posted invoice INV-100, amount 0.50 EUR");
    expect(new Set(events.map((row) => row[4])).size).toBe(3);
    expect(stepTexts(written)).toMatchObject({ name: "Message", column: "Message (step)", steps: 3 });
    expect(stepTextsText(written)).toContain("3 kinds of step");
  });

  it("leaves steps that are words, and comments people write, as they are", async () => {
    const words = csv(["id", "time", "activity"], ...rows.map((row, i) => [row[0], row[1], ["Task 1", "Task 2", "Check invoice"][i % 3]]));
    expect(await fileWithStepTexts(words, await words.text(), false)).toBeNull();
    const vocabulary = "please could we send this customer another letter about their broken order before friday because nobody answered since monday".split(" ");
    const comments = csv(["id", "time", "note"], ...rows.map((row, i) => [row[0], row[1], Array.from({ length: 7 }, (_, at) => vocabulary[(i * (at + 3) + at * at) % vocabulary.length]).join(" ")]));
    expect(await fileWithStepTexts(comments, await comments.text(), false)).toBeNull();
  });
});

describe("round LM-C89: columns named for a computer", () => {
  it("are no step beside a job's name or a log's message", () => {
    const steps = ["lint", "build", "deploy"], rows = Array.from({ length: 90 }, (_, i) => [String(9000 + i), `R${Math.floor(i / 3)}`, steps[i % 3], day(i), `GitHub Actions ${1 + (i * 7) % 20}`]);
    expect(guessCsvRoles(["id", "run_id", "name", "completed_at", "runner_name"], rows)).toMatchObject({ caseColumn: "run_id", activityColumn: "name" });
    expect(guessCsvRoles(["id", "trace.id", "message", "@timestamp", "service.name"], rows)).toMatchObject({ caseColumn: "trace.id", activityColumn: "message" });
  });
  it("knows an officer for a person", () => {
    const rows = Array.from({ length: 80 }, (_, i) => [`A${Math.floor(i / 4)}`, ["Received", "Checked", "Decided", "Sent"][i % 4], day(i), ["Nina Brandt", "Tom Okafor", "Per Lund"][(i * 5 + Math.floor(i / 4)) % 3]]);
    expect(guessCsvRoles(["Application", "Step", "Date", "Officer"], rows)).toMatchObject({ activityColumn: "Step", resourceColumn: "Officer" });
  });
});

describe("round LM-C89: a table of runs beside the jobs of each run", () => {
  const jobs = Array.from({ length: 60 }, (_, i) => [String(42_000_000_000 + i), String(15_000_000_000 + Math.floor(i / 3) * 7919), ["lint", "build", "deploy"][i % 3], day(i)]);
  const runs = (from: number): ParsedTable => ({ name: "runs.csv", names: ["databaseId", "event", "headBranch"], rows: Array.from({ length: 20 }, (_, i) => [String(from + i * 7919), i % 2 ? "push" : "schedule", "main"]) });
  it("belongs to them by its long numbers though they are named otherwise, and only where the numbers are the same", () => {
    expect(planLookups(["id", "run_id", "name", "completed_at"], jobs, [runs(15_000_000_000)], "jobs.csv").steps).toMatchObject([{ column: "run_id", key: "databaseId" }]);
    expect(planLookups(["id", "run_id", "name", "completed_at"], jobs, [runs(15_000_000_001)], "jobs.csv").steps).toEqual([]);
  });
});

describe("round LM-C89: steps of one day in no order", () => {
  const steps = ["Received", "Checked", "Decided", "Sent"];
  /** 60 cases a step a day, 60 with the first two and the last two on one day each; `turned` of these backwards. */
  const rows = (turned: number) => Array.from({ length: 120 }, (_, i) => {
    const days = i < 60 ? [1, 2, 3, 4] : [1, 1, 5, 5], events = steps.map((step, at) => [`A${i}`, step, `2025-03-0${days[at]}`]);
    return i >= 60 && i < 60 + turned ? [events[1], events[0], events[3], events[2]] : events;
  }).flat();
  const traces = (all: string[][]) => Array.from({ length: all.length / 4 }, (_, i) => all.slice(i * 4, i * 4 + 4)).map((events) => ({ events: events.map(([, step, day]) => ({ activity: steps.indexOf(step), timestamp: `${day}T00:00:00.000Z` })) }));

  it("is said only where they stand against the order other cases show", () => {
    expect(wholly(unorderedStepsSlices(traces(rows(30))))).toEqual({ cases: 30, of: 120 });
    expect(wholly(unorderedStepsSlices(traces(rows(0))))).toBeNull();
    expect(wholly(unorderedStepsSlices(traces(rows(60).slice(240))))).toBeNull();
  });

  it("puts them in their usual order, and keeps rework within a day as the file has it", async () => {
    const again = [["B1", "Checked", "2025-03-01"], ["B1", "Received", "2025-03-01"], ["B1", "Checked", "2025-03-01"]];
    const file = csv(["id", "step", "day"], ...rows(30), ...again), written = await fileInUsualOrder(file, ",", { id: "id", step: "step", time: "day" }, file);
    const [, ...ordered] = await table(written);
    expect(ordered.slice(-3)).toEqual(again);
    expect(ordered.slice(0, -3)).toEqual(rows(0));
    expect(stepsReadTogether(written)?.text).toContain("30 cases changed");
  });
});

describe("round LM-C89: an audit log and a carrier's list", () => {
  it("takes the document for the case where only its address comes back", () => {
    const names = ["RecordId", "CreationDate", "Operation", "UserId", "ObjectId"], steps = ["FileUploaded", "FileModified", "FileDownloaded"];
    const rows = Array.from({ length: 60 }, (_, i) => [`r-${i}`, day(i), steps[i % 3], `user${(i * 7) % 5}@corp.com`, `https://corp.sharepoint.com/Contract_${Math.floor(i / 3)}.docx`]);
    expect(guessCsvRoles(names, rows)).toMatchObject({ caseColumn: "ObjectId", activityColumn: "Operation", resourceColumn: "UserId" });
  });
  it("joins a date with its month by name and the time beside it", () => {
    const rows = Array.from({ length: 12 }, (_, i) => [`T${i % 4}`, `${10 + i}-May-25`, `0${i % 9}:42`]);
    expect(splitDateTimeColumns(["Tracking Number", "Event Date", "Event Time"], rows)).toMatchObject({ date: "Event Date", time: "Event Time" });
  });
  it("does not read twice what a column beside the record says", async () => {
    const file = csv(["UserId", "Operation", "AuditData"], ["ann", "Read", '{"UserId":"ann","Operation":"Read","ObjectId":"D1"}'], ["bob", "Edit", '{"UserId":"bob","Operation":"FileEdit","ObjectId":"D1"}']);
    expect((await table((await fileWithJsonCells(file, await file.text(), false))!))[0]).toEqual(["UserId", "Operation", "AuditData.Operation", "ObjectId"]);
  });
});

describe("round LM-C89: Freshdesk's activities and FHIR", () => {
  it("reads a ticket's coming in, statuses, notes and who it was given to", () => {
    const at = (day: number, activity: JsonObject): JsonObject => ({ performed_at: `0${day}-05-2025 08:00:00 +0000`, ticket_id: 7, performer_id: 1, activity });
    const feed = jsonFeed({ activities_data: [at(1, { new_ticket: true, status: "Open" }), at(2, { agent: "Nina" }), at(3, { note: { id: 1 } }), at(4, { status: "Closed" }), at(5, { add_tags: ["x"] })] })!;
    expect(feed.records.map((record) => [record.case_id, record.activity, record.timestamp])).toEqual([["7", "Created", "2025-05-01T08:00:00+00:00"], ["7", "Assigned", "2025-05-02T08:00:00+00:00"], ["7", "Note or reply", "2025-05-03T08:00:00+00:00"], ["7", "Closed", "2025-05-04T08:00:00+00:00"]]);
    expect(feed.text).toContain("1 other change");
  });
  it("reads a bundle by stay, with admission and discharge, and leaves measurements out", () => {
    const resources: JsonObject[] = [
      { resourceType: "Patient", id: "p1", gender: "female" },
      { resourceType: "Encounter", id: "e1", class: { code: "IMP" }, subject: { reference: "Patient/p1" }, period: { start: "2025-03-01T08:00:00Z", end: "2025-03-04T08:00:00Z" } },
      { resourceType: "Procedure", id: "x1", code: { text: "Appendectomy" }, encounter: { reference: "Encounter/e1" }, performedPeriod: { start: "2025-03-02T08:00:00Z", end: "2025-03-02T10:00:00Z" } },
      { resourceType: "MedicationRequest", id: "m1", medicationCodeableConcept: { coding: [{ display: "Ibuprofen" }] }, encounter: { reference: "Encounter/e1" }, authoredOn: "2025-03-03T08:00:00Z" },
      { resourceType: "Observation", id: "o1", category: [{ coding: [{ code: "vital-signs" }] }], code: { text: "Pulse" }, encounter: { reference: "Encounter/e1" }, effectiveDateTime: "2025-03-03T08:00:00Z" },
    ];
    const feed = jsonFeed({ resourceType: "Bundle", entry: resources.map((resource) => ({ resource })) })!;
    expect(feed.records.map((record) => record.activity)).toEqual(["Admitted", "Appendectomy", "Prescribed: Ibuprofen", "Discharged"]);
    expect(feed.records[1]).toMatchObject({ case_id: "e1", patient: "p1", gender: "female", start_timestamp: "2025-03-02T08:00:00Z", timestamp: "2025-03-02T10:00:00Z" });
    expect(feed.text).toContain("1 resource that says no step");
  });
});

describe("round LM-C89: what the texts of a list are about", () => {
  it("is the number most of them name, if it comes back", () => {
    const about = aboutTexts(Array.from({ length: 30 }, (_, i) => i % 3 ? `SHOP-${100 + (i >> 2)}: fix ${i}` : `Merge pull request #${500 + i} from shop/SHOP-${100 + (i >> 2)}-cart`))!;
    expect(about("Merge pull request #624 from shop/SHOP-224-cart")).toBe("SHOP-224");
    expect(about("update docs")).toBe("");
    expect(aboutTexts(Array.from({ length: 30 }, (_, i) => [`Order ${1000 + (i >> 1)} received`, `Payment of ${300 + i * 3} EUR for order ${1000 + (i >> 1)}`][i % 2]))!("Payment of 390 EUR for order 1007")).toBe("1007");
    expect(aboutTexts(Array.from({ length: 30 }, (_, i) => `Posted invoice ${1000 + i}`))).toBeNull();
  });
});
