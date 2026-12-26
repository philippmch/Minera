// Round LM-C216: exports as they come from public sites and tools: the right columns are proposed, times with AM and PM stay as they are, and a column that says a case was late is no reason why it took long.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns, durationStandOuts } from "../src/attribute-breakdown";
import { amountKind } from "../src/case-amounts";
import { saysInTime, saysOutcome } from "../src/case-columns";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { milestoneColumns, withMilestoneSteps } from "../src/csv-milestones";
import { datedNotes } from "../src/csv-notes";
import { groupColumnCandidates } from "../src/group-work";
import type { MineraExport, Trace } from "../src/types";

const DAY = 86_400_000, HOUR = 3_600_000, START = Date.UTC(2025, 0, 6, 9);
const two = (value: number) => String(value).padStart(2, "0");
const at = (index: number, hours: number) => new Date(START + index * 7 * HOUR + hours * HOUR);
const iso = (date: Date) => date.toISOString().slice(0, 19).replace("T", " ");
const us = (date: Date) => `${two(date.getUTCMonth() + 1)}/${two(date.getUTCDate())}/${date.getUTCFullYear()}`;
const table = (size: number, row: (index: number) => (string | number)[]) => Array.from({ length: size }, (_, index) => row(index).map(String));
const steps = (names: string[], rows: string[][]) => { const found = milestoneColumns(names, rows); return found && { case: found.caseColumn, steps: found.dates.filter(({ step }) => step).map(({ name }) => name) }; };

describe("times with AM and PM", () => {
  it("are no notes that say PM", () => {
    for (const value of ["07/01/2026 01:20:00 PM", "07/01/2026 1:20 AM", "7/1/26 11:05 pm"]) expect(datedNotes(value)).toEqual([]);
    expect(datedNotes("07/01/2026 called the customer\n07/02/2026 sent the offer").map(({ text }) => text)).toEqual(["called the customer", "sent the offer"]);
  });
  it("are kept where date columns become steps", () => {
    const out = withMilestoneSteps(`id,opened,closed\n1,07/01/2026 01:20:00 PM,07/02/2026 02:10:00 AM\n`, ",", { steps: ["opened", "closed"], caseColumn: "id", stepName: "Step", timeName: "Time", dayFirst: false } as Parameters<typeof withMilestoneSteps>[2]);
    expect(out).toContain("07/01/2026 01:20:00 PM");
    expect(out).toContain("07/02/2026 02:10:00 AM");
  });
});

describe("one row for each case", () => {
  it("reads NA as no date and no number that repeats", () => {
    const names = ["Request id", "Pickup point", "Driver id", "Status", "Request timestamp", "Drop timestamp"];
    const rows = table(60, (index) => index % 3 ? [index + 1, "City", index % 20, "Trip Completed", iso(at(index, 0)), iso(at(index, 1))] : [index + 1, "Airport", "NA", "No Cars Available", iso(at(index, 0)), "NA"]);
    expect(steps(names, rows)).toEqual({ case: "Request id", steps: ["Request timestamp", "Drop timestamp"] });
  });
  it("leaves out dates that are still to come, with their beginning", () => {
    const now = Date.now(), date = (days: number) => us(new Date(now + days * DAY));
    const names = ["CASE_NUMBER", "CASE_STATUS", "RECEIVED_DATE", "DECISION_DATE", "BEGIN_DATE", "END_DATE"];
    const rows = table(40, (index) => [`I-200-${1000 + index}`, "Certified", date(-90 - index), date(-83 - index), date(-20 - index), date(1000 - index)]);
    expect(steps(names, rows)).toEqual({ case: "CASE_NUMBER", steps: ["RECEIVED_DATE", "DECISION_DATE"] });
  });
  it("takes the day an appointment was made as a step before it", () => {
    const names = ["PatientId", "AppointmentID", "Gender", "ScheduledDay", "AppointmentDay", "Age", "No-show"];
    const day = (date: Date) => `${date.toISOString().slice(0, 10)}T00:00:00Z`, zoned = (date: Date) => `${date.toISOString().slice(0, 19)}Z`;
    const rows = table(60, (index) => [29872499 + index % 40, 5642903 + index, "F", zoned(at(index, 0)), day(at(index, 48)), 20 + index % 50, index % 4 ? "No" : "Yes"]);
    expect(steps(names, rows)).toEqual({ case: "AppointmentID", steps: ["ScheduledDay", "AppointmentDay"] });
  });
  it("takes a patient's stay as the case", () => {
    const names = ["subject_id", "hadm_id", "admittime", "dischtime", "admission_type"];
    const rows = table(60, (index) => [10000 + Math.floor(index / 2), 22595853 + index * 3, iso(at(index, 0)), iso(at(index, 90)), "URGENT"]);
    expect(steps(names, rows)).toEqual({ case: "hadm_id", steps: ["admittime", "dischtime"] });
  });
});

describe("the columns proposed", () => {
  it("are a stay of the patient where the rows are events", () => {
    const names = ["subject_id", "hadm_id", "eventtype", "careunit", "intime"], kinds = ["ED", "admit", "transfer", "discharge"];
    const rows = Array.from({ length: 40 }, (_, index) => kinds.map((kind, place) => [String(10000 + Math.floor(index / 2)), String(22000 + index), kind, "Ward 3", iso(at(index, place * 5))])).flat();
    expect(guessedCsvRoles(names, rows)).toMatchObject({ caseColumn: "hadm_id", activityColumn: "eventtype", timestampColumn: "intime" });
  });
});

describe("whether a case was in time", () => {
  it("is known by the column's name", () => {
    for (const name of ["made_sla", "SLA breached", "On time", "on_time", "Late_delivery_risk", "Timely response?", "isOverdue", "Termintreu"]) expect([name, saysInTime(name), saysOutcome(name)]).toEqual([name, true, true]);
    for (const name of ["SLA", "Delay reason", "Days overdue", "Late fee", "Time on site", "Plate", "Region"]) expect([name, saysInTime(name)]).toEqual([name, false]);
  });
  const traces = Array.from({ length: 200 }, (_, index) => {
    const slow = index % 2 === 0, day = (days: number) => new Date(START + index * HOUR + days * DAY).toISOString(), region = slow ? "South" : "North";
    return { case_id: `C${index}`, attributes: {}, events: [0, 1, 2, 3].map((activity) => ({ activity, timestamp: day(activity * (slow ? 3 : 1) + (index % 7) / 20), attributes: { made_sla: String(!slow), Team: region } })) } as unknown as Trace;
  });
  it("is no reason why it took long", () => {
    const found = durationStandOuts(traces, attributeBreakdowns(traces), ["New", "Active", "Resolved", "Closed"]);
    expect(found.length).toBeGreaterThan(0);
    expect(found.every(({ key }) => key === "Team")).toBe(true);
  });
});

describe("a value that is the same on every step", () => {
  it("is named on two steps, and how many more there are", () => {
    const traces = Array.from({ length: 300 }, (_, index) => {
      const slow = index % 3 === 0;
      // The last step has another value now and then, so that the column changes within the cases.
      return { case_id: `C${index}`, attributes: {}, events: [0, 1, 2, 3, 4].map((activity) => ({ activity, timestamp: new Date(START + index * HOUR + activity * (slow ? 3 : 1) * DAY + (index % 7) * HOUR).toISOString(), attributes: { Unit: activity === 4 ? `End ${index % 4}` : slow ? "Medic" : `Engine ${index % 2}` } })) } as unknown as Trace;
    });
    const medic = durationStandOuts(traces, attributeBreakdowns(traces), ["Received", "Entry", "Dispatch", "Scene", "Done"]).find(({ value, step }) => value === "Medic" && step !== null);
    expect(medic?.also).toEqual(["Unit “Medic” on “Entry” and on 2 more steps"]);
  });
});

describe("codes and yes or no", () => {
  it("are neither amounts nor teams", () => {
    for (const name of ["Station Area", "Box", "Zone"]) expect(amountKind(name)).toBeNull();
    const stat = (key: string, values: string[]) => ({ key, events: 10, distinct_values: values.length, values: values.map((value) => ({ value, count: 5 })) });
    const columns = groupColumnCandidates({ event_attributes: [stat("ALS Unit", ["true", "false"]), stat("Battalion", ["B01", "B02"]), stat("Unit", ["E1", "M2"])] } as unknown as MineraExport);
    expect(columns.map(({ key, named }) => [key, named])).toEqual([["Unit", true], ["ALS Unit", false], ["Battalion", false]]);
  });
});
