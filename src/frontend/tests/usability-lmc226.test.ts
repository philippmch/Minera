// Round LM-C226: lists of codes beside the tables that name them, tables with the same steps, and which rows are the cases.
import { describe, expect, it } from "vitest";
import { csvHeaderNames } from "../src/app-logic";
import { withNamesOfCodes } from "../src/code-lists";
import { combinedLogFile, combinedLogOf, combinedNotice } from "../src/combined-log";
import { guessCsvRoles } from "../src/csv-column-guess";
import { milestoneColumns } from "../src/csv-milestones";
import { isEventTable, tableNoun } from "../src/step-tables";
import { sheetsTable } from "../src/xlsx-table";

const HOUR = 3_600_000, START = Date.UTC(2026, 0, 5, 8);
const clock = (time: number) => new Date(time).toISOString().slice(0, 19).replace("T", " ");
const table = (name: string, names: string, rows: readonly (readonly unknown[])[]) => new File([`${[names, ...rows.map((row) => row.join(","))].join("\n")}\n`], name, { type: "text/csv" });
const times = <T,>(length: number, of: (index: number) => T) => Array.from({ length }, (_, index) => of(index));

/** The log of several files: its header, its rows, the steps of each case in their order, and the note. */
async function opened(...files: File[]) {
  const log = await combinedLogFile(files), [header, ...lines] = (await log.text()).trim().split("\n"), names = csvHeaderNames(header, ","), rows = lines.map((line) => csvHeaderNames(line, ","));
  const roles = guessCsvRoles(names, rows.slice(0, 200)), steps = new Map<string, string[]>(), of = names.indexOf(roles.caseColumn!), at = names.indexOf(roles.activityColumn!);
  for (const row of rows) (steps.get(row[of]) ?? steps.set(row[of], []).get(row[of])!).push(row[at] ?? "");
  return { names, rows, roles, steps, note: combinedNotice(combinedLogOf(log)!) };
}

describe("a list of statuses with an id and a name", () => {
  const statuses = table("statuses.csv", "id,name", [[1, "New"], [2, "Assigned"], [3, "Solved"]]);
  const changes = times(120, (index) => ({ id: 5000 + index, ticket: 100 + Math.floor(index / 3), from: index % 3 || "", to: index % 3 + 1, at: clock(START + index * 5 * HOUR) }));
  const history = table("ticket_history.csv", "id,ticket_id,from_status_id,to_status_id,changed_at", changes.map(({ id, ticket, from, to, at }) => [id, ticket, from, to, at]));
  it("names the steps of a history that says from which to which", async () => {
    for (const files of [[history, statuses], [statuses, history]]) {
      const { rows, names, roles, steps } = await opened(...files);
      expect(rows).toHaveLength(120);
      expect(names).toEqual(expect.arrayContaining(["from_status", "to_status"]));
      expect(roles).toMatchObject({ caseColumn: "ticket_id", activityColumn: "to_status" });
      expect([...steps.values()].every((own) => own.join(" > ") === "New > Assigned > Solved")).toBe(true);
    }
  });
  it("still says what the tickets' own status is", async () => {
    const tickets = table("tickets.csv", "id,priority,status_id", times(40, (index) => [100 + index, ["low", "high"][index % 2], 3]));
    const { rows, names, steps } = await opened(tickets, history, statuses);
    expect(steps.get("100")).toEqual(["New", "Assigned", "Solved"]);
    expect(rows[0][names.indexOf("status")]).toBe("Solved");
  });
  it("is called after the column that names it, not \"name\"", async () => {
    const log = table("status_log.csv", "id,ticket_id,status_id,changed_at", changes.map(({ id, ticket, to, at }) => [id, ticket, to, at]));
    const { names, roles } = await opened(log, statuses);
    expect(names).toEqual(["id", "ticket_id", "status_id", "changed_at", "status"]);
    expect(roles.activityColumn).toBe("status");
  });
  it("is never the log itself", async () => {
    const colours = table("colours.csv", "id,name", [[1, "Red"], [2, "Blue"], [3, "Green"]]);
    const { rows, note } = await opened(history, colours);
    expect(rows).toHaveLength(120);
    expect(note).toContain("colours.csv was left out");
  });
});

describe("a hospital's numbers and the one list with the words for them", () => {
  const visits = { names: "visit_occurrence_id,person_id,visit_concept_id,visit_start_datetime,visit_end_datetime".split(","), rows: times(40, (index) => [`${700 + index}`, `${index % 25 + 1}`, ["9201", "9202"][index % 2], clock(START + index * 50 * HOUR), clock(START + (index * 50 + 40) * HOUR)]) };
  const done = { names: "procedure_occurrence_id,person_id,procedure_concept_id,procedure_datetime,visit_occurrence_id".split(","), rows: times(80, (index) => [`${9000 + index}`, `${(index >> 1) % 25 + 1}`, ["41", "42"][index % 2], clock(START + ((index >> 1) * 50 + 5 + index % 2 * 9) * HOUR), `${700 + (index >> 1)}`]) };
  const concept = { names: "concept_id,concept_name,domain_id,valid_start_date,valid_end_date".split(","), rows: [["9201", "Inpatient Visit"], ["9202", "Outpatient Visit"], ["41", "Chest X-ray"], ["42", "Bypass graft"]].map((row) => [...row, "x", "1970-01-01", "2099-12-31"]) };
  const file = (name: string, { names, rows }: typeof visits) => table(`${name}.csv`, names.join(","), rows);
  it("says what was done by its name", async () => {
    const { names, steps, note, rows } = await opened(file("visit_occurrence", visits), file("procedure_occurrence", done), file("concept", concept));
    expect(new Set([...steps.values()].map((own) => own.join(" > ")))).toEqual(new Set(["Visit start > Chest X-ray > Bypass graft > Visit end"]));
    expect(rows[0][names.indexOf("visit_concept")]).toBe("Inpatient Visit");
    expect(note).toContain("are read as the names in concept.csv");
  });
  it("does so in a workbook, too", () => {
    const sheet = (name: string, { names, rows }: typeof visits) => ({ name, hidden: false, rows: [names, ...rows] });
    const made = sheetsTable([sheet("visit_occurrence", visits), sheet("procedure_occurrence", done), sheet("concept", concept)], undefined, "sheet");
    expect(made.rows).toBe(160);
    expect(isEventTable(concept.names, concept.rows)).toBe(false);
  });
  it("leaves a log with numbered events alone", () => {
    const log = { name: "events.csv", names: ["event_id", "activity_name", "at"], rows: times(40, (index) => [`${index + 1}`, ["Opened", "Closed"][index % 2], clock(START + index * HOUR)]) };
    const notes = { name: "notes.csv", names: ["note", "parent_event_id"], rows: times(20, (index) => [`n${index}`, `${index + 1}`]) };
    expect(withNamesOfCodes([log, notes])).toEqual({ tables: [log, notes], named: [] });
  });
});

describe("a machine's failures beside its maintenance", () => {
  it("keeps both where the same part is replaced at the moment it failed", async () => {
    const day = (index: number) => clock(START + index * 24 * HOUR), part = (index: number) => `comp${index % 4 + 1}`;
    const maintained = table("PdM_maint.csv", "datetime,machineID,comp", times(200, (index) => [day(index), index % 20 + 1, part(index)]));
    const failed = table("PdM_failures.csv", "datetime,machineID,failure", times(50, (index) => [day(index * 3), index * 3 % 20 + 1, part(index * 3)]));
    const { rows, note } = await opened(maintained, failed);
    expect(rows).toHaveLength(250);
    expect(new Set(rows.flat().filter((cell) => cell.startsWith("comp1")))).toEqual(new Set(["comp1 (maint)", "comp1 (failures)"]));
    expect(note).toContain("name some steps alike");
  });
  it("does not split a short name", () => {
    expect(tableNoun("PdM_failures.csv")).toBe("Pdm failure");
    expect(tableNoun("WorkOrder.csv")).toBe("Work order");
  });
});

describe("which rows are the cases", () => {
  const jobs = table("jobs.csv", "id,title,opened_at", times(4, (index) => [50 + index, `Job ${index}`, clock(START - (index + 1) * 90 * HOUR)]));
  const applications = (count: number) => table("applications.csv", "id,job_id,applied_at,rejected_at", times(count, (index) => [9000 + index, 50 + index % 4, clock(START + index * HOUR), clock(START + (index + 30) * HOUR)]));
  it("takes many applications for few jobs one by one", async () => {
    const { steps, names } = await opened(applications(200), jobs);
    expect(steps.size).toBe(200);
    expect(names).toContain("opened_at");
  });
  it("takes an order with a few lines as one", async () => {
    const orders = table("orders.csv", "order_id,order_date", times(60, (index) => [index + 1, clock(START + index * HOUR)]));
    const lines = table("order_lines.csv", "line_id,order_id,ship_date,receipt_date", times(150, (index) => [index + 1, index % 60 + 1, clock(START + (index + 90) * HOUR), clock(START + (index + 190) * HOUR)]));
    expect((await opened(orders, lines)).steps.size).toBe(60);
  });
  it("rents a film before it is paid for at the same moment", async () => {
    const rentals = table("rental.csv", "rental_id,rental_date,return_date", times(60, (index) => [index + 1, clock(START + index * HOUR), clock(START + (index + 80) * HOUR)]));
    const payments = table("payment.csv", "payment_id,rental_id,amount,payment_date", times(60, (index) => [index + 1, index + 1, "2.99", clock(START + index * HOUR)]));
    expect(new Set([...(await opened(payments, rentals)).steps.values()].map((own) => own.join(" > ")))).toEqual(new Set(["Rental > Payment > Return"]));
  });
  it("reads an order's dates once, whoever ordered several", () => {
    const names = ["Customer Id", "order date", "Order Id", "Product", "shipping date"];
    const rows = times(40, (order) => times(3, (line) => [`${Math.floor(order / 4)}`, clock(START + order * 30 * HOUR), `${20000 + order}`, `P${line}`, clock(START + (order * 30 + 70) * HOUR)])).flat();
    expect(milestoneColumns(names, rows)).toMatchObject({ caseColumn: "Order Id", lines: true });
  });
  it("follows who calls again in a call centre's log", () => {
    const names = "CALL ID,TIMESTAMP,CAMPAIGN,AGENT NAME,DISPOSITION,ANI,DNIS".split(",");
    const rows = times(90, (index) => [`${300000 + index}`, clock(START + index * HOUR), ["Billing", "Support"][index % 2], ["Li Wu", "Jo Doe"][index % 2], ["Resolved", "Callback", "Transferred"][index % 3], `+1415555${1200 + index % 30}`, "8005550100"]);
    expect(guessCsvRoles(names, rows)).toMatchObject({ caseColumn: "ANI", activityColumn: "DISPOSITION", timestampColumn: "TIMESTAMP" });
  });
  it("makes no step of the day a shift began on", () => {
    const names = ["Call Number", "Watch Date", "Received", "Dispatched", "On Scene", "Available"];
    const rows = times(60, (index) => { const at = Date.UTC(2026, 2, 1 + Math.floor(index / 4), index * 7 % 24, 5), shift = new Date(at - 8 * HOUR); return [`${2500 + index}`, shift.toISOString().slice(0, 10), ...[0, 4, 12, 50].map((minutes) => clock(at + minutes * 60_000))]; });
    expect(milestoneColumns(names, rows)!.dates.filter(({ step }) => step).map(({ name }) => name)).toEqual(["Received", "Dispatched", "On Scene", "Available"]);
  });
});

describe("the assessments of a course", () => {
  it("are found by \"id_assessment\"", async () => {
    const taken = table("studentAssessment.csv", "id_assessment,id_student,date_submitted,score", times(120, (index) => [1700 + index % 6, 11000 + Math.floor(index / 6), 18 + index, 60 + index % 40]));
    const held = table("assessments.csv", "id_assessment,assessment_type,weight", times(6, (index) => [1700 + index, ["TMA", "CMA"][index % 2], 10]));
    expect((await opened(taken, held)).names).toEqual(expect.arrayContaining(["assessment_type", "weight"]));
  });
});
