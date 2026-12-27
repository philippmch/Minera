import { describe, expect, it } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { chosenAmount, otherOptions } from "../src/case-amounts";
import { caseSpanSlices, groupingSlices } from "../src/case-groups";
import { runningCaseSlices } from "../src/case-target";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { answerSlices } from "../src/components/useTables";
import { stepFigureChoices, stepNumberChoices, stepSideSlices } from "../src/cross-steps";
import { crossSheets, figureChoices, numberChoices, tableDimensionSlices, tableNotes, tableTitle, valueDimensions, type CrossTable, type TableFacts, type TableSpec } from "../src/cross-table";
import { milestoneColumns, stepNameOf } from "../src/csv-milestones";
import { fileWithStepClocks } from "../src/csv-step-clocks";
import { casesOfLogSlices } from "../src/flat-cases";
import { UTC_CLOCK } from "../src/log-clock";
import { readTables, sameTable, tableKey } from "../src/own-tables";
import { tablesWithColumns } from "../src/renamed-columns";
import { wholly } from "../src/slices";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import type { Trace } from "../src/types";
// Round LM-C242: figures of any column in the tables of one's own, and exports of seven more programs.

const NAMES = ["Register", "Check", "Close"], HOUR = 3_600_000;
/** 60 tickets of a region, each registered, checked by one of three people and closed; minutes and a payment on each step, what came of the check on some. */
const tickets = Array.from({ length: 60 }, (_, n) => ({
  region: ["North", "South", "West"][n % 3], paid: n % 5 ? 100 + n : 0, outcome: n % 5 ? "Accepted" : "Rejected", score: 1 + n % 4,
  steps: [["Ann", 5 + n % 7], [["Ann", "Bob", "Cy"][n % 4 % 3], 20 + n % 11], ["Bob", 3 + n % 2]].map(([who, minutes], step) => ({ step, who: String(who), minutes: Number(minutes), fee: 10 + n % 6 + step, result: (n + step) % 3 ? "ok" : "failed" })),
}));
type Ticket = typeof tickets[number];
const rowsOf = (list: readonly Ticket[]) => list.map((ticket, n) => ({
  case_id: `T${n}`, attributes: { Region: ticket.region, "Paid EUR": String(ticket.paid), Outcome: ticket.outcome, Score: String(ticket.score) },
  events: ticket.steps.map(({ step, who, minutes, fee, result }) => ({ activity: step, timestamp: new Date(Date.UTC(2025, 0, 6 + n, 8 + step) + minutes * 60_000).toISOString(), resource: who, attributes: { Minutes: String(minutes), Fee: String(fee), "Check result": result } })),
})) as unknown as Trace[];
/** The same with each step's start on a row of its own, which holds the same numbers. */
const twoRows = (list: readonly Trace[]) => list.map((trace) => ({ ...trace, events: trace.events.flatMap((event) => ["start", "complete"].map((phase, at) => ({ ...event, timestamp: new Date(Date.parse(event.timestamp!) - (at ? 0 : HOUR / 2)).toISOString(), lifecycle: phase }))) })) as unknown as Trace[];

function setUp(cases: readonly Trace[]) {
  const table = wholly(casesOfLogSlices(cases, NAMES)), running = wholly(runningCaseSlices(table)), spans = wholly(caseSpanSlices(table, calendarSeconds));
  const groupings = wholly(groupingSlices(cases, table, attributeBreakdowns(cases), { measure: calendarSeconds, clock: UTC_CLOCK, duration: longDuration, since: null, targets: [], rules: [], running }));
  const facts: TableFacts = { table, spans, running, measure: calendarSeconds, working: false, targets: [], rules: [], amount: chosenAmount(table.amounts, []) };
  return { facts, dimensions: wholly(tableDimensionSlices(groupings, spans, running, UTC_CLOCK)), stepSides: wholly(stepSideSlices(table, groupings, UTC_CLOCK)), traces: cases };
}
const known = setUp(rowsOf(tickets));
const cross = (spec: TableSpec, from = known): CrossTable | null => wholly(answerSlices(from, [spec], false))![0].cross;
const sum = (list: readonly number[]) => list.reduce((all, value) => all + value, 0), middle = (list: readonly number[]) => { const own = [...list].sort((a, b) => a - b), half = own.length >> 1; return own.length % 2 ? own[half] : (own[half - 1] + own[half]) / 2; };
const rowOf = (found: CrossTable, name: string) => found.cells[found.rows.findIndex((row) => row.name === name)].map(({ value }) => value);

describe("figures of a column in a table of cases", () => {
  const SPEC: TableSpec = { rows: "case:Region", columns: null, show: "sum", of: "last case:Paid EUR", more: [{ show: "avg", of: "added event:Minutes" }, { show: "mid", of: "last case:Score" }, { show: "with", of: "case:Outcome", value: "Rejected" }] };
  it("adds up, averages and takes the middle of each, and tells the share with a value", () => {
    const found = cross(SPEC)!;
    for (const region of ["North", "South", "West"]) {
      const own = tickets.filter((ticket) => ticket.region === region), [paid, minutes, score, rejected] = rowOf(found, region);
      expect(paid).toBeCloseTo(sum(own.map((ticket) => ticket.paid)));
      expect(minutes).toBeCloseTo(sum(own.flatMap(({ steps }) => steps.map((step) => step.minutes))) / own.length);
      expect(score).toBe(middle(own.map((ticket) => ticket.score)));
      expect(rejected).toBeCloseTo(own.filter(({ outcome }) => outcome === "Rejected").length / own.length);
    }
    expect(tableTitle({ ...found, figures: found.figures!.slice(0, 2) })).toBe("Paid EUR, total; and Minutes, average case by Region");
    expect(tableNotes(found).join(" ")).toContain("“Minutes” is all of a case added up.");
    expect(crossSheets(found, false)[0].columns.map(({ header }) => header)).toEqual(expect.arrayContaining(["Paid EUR, total", "Share with Outcome “Rejected”"]));
  });
  it("counts a step with its start and its completion once", () => {
    const found = cross({ rows: "case:Region", columns: null, show: "sum", of: "added event:Minutes" }, setUp(twoRows(known.traces)))!;
    expect(rowOf(found, "North")[0]).toBe(sum(tickets.filter(({ region }) => region === "North").flatMap(({ steps }) => steps.map(({ minutes }) => minutes))));
    const fees = cross({ rows: "case:Region", columns: null, show: "sum", of: "added event:Fee" }, setUp(twoRows(known.traces)))!;
    expect(rowOf(fees, "North")[0]).toBe(sum(tickets.filter(({ region }) => region === "North").flatMap(({ steps }) => steps.map(({ fee }) => fee))));
  });
  it("offers what a log has: times and scores too, of which only times add up", () => {
    const choices = numberChoices(known.facts.table.amounts);
    expect(choices.filter(({ sums }) => sums).map(({ id }) => id)).toEqual(expect.arrayContaining(["last case:Paid EUR", "added event:Minutes"]));
    expect(choices.find(({ id }) => id === "last case:Score")?.sums).toBe(false);
    expect(otherOptions(known.facts.table.amounts).map(({ words }) => words)).toEqual(["Score", "Minutes: all of a case added up", "Minutes: the last one of each case"]);
    // Not to be found out unasked: no amount of the log.
    expect(known.facts.table.amounts!.columns.map(({ label }) => label).sort()).toEqual(["Fee", "Paid EUR"]);
    const heads = figureChoices(known.facts, false, known.dimensions).map(({ head }) => head);
    expect(heads).toEqual(expect.arrayContaining(["Amounts", "Values"]));
    expect(valueDimensions(known.dimensions).map(({ id }) => id)).toEqual(expect.arrayContaining(["case:Region", "case:Outcome"]));
  });
  it("leaves out a clock, a day's number and a yes or no, and one number everywhere", () => {
    const read = (attributes: (n: number) => Record<string, string>) => wholly(casesOfLogSlices(rowsOf(tickets).map((trace, n) => ({ ...trace, attributes: attributes(n) })), NAMES)).amounts?.others?.filter(({ id }) => id.startsWith("case:")).map(({ label, sums }) => `${label}${sums ? " +" : ""}`) ?? [];
    expect(read((n) => ({ "Start time": String(n), "Hour of day": String(n % 24), "Unix time": String(17e8 + n), "Is late": String(n % 2), "Zip": String(80000 + n), "Room": String(n % 9), "Wait (min)": "5" }))).toEqual([]);
    expect(read((n) => ({ "Duration (min)": String(n), "Talk Time": String(n), "time_spent_seconds": String(n * 60), "Dauer": String(n), "Discount %": String(n % 30), "Age": String(20 + n) }))).toEqual(["Duration (min) +", "Talk Time +", "time_spent_seconds +", "Dauer +", "Discount %", "Age"]);
  });
  it("is empty where the column or the value is gone", () => {
    expect(cross({ rows: "case:Region", columns: null, show: "sum", of: "last case:Gone" })).toBeNull();
    expect(cross({ rows: "case:Region", columns: null, show: "with", of: "case:Gone", value: "x" })).toBeNull();
    expect(rowOf(cross({ rows: "case:Region", columns: null, show: "with", of: "case:Outcome", value: "Withdrawn" })!, "North")[0]).toBe(0);
  });
});

describe("figures of a column in a table of steps", () => {
  const steps = tickets.flatMap((ticket) => ticket.steps);
  const SPEC: TableSpec = { rows: "step:who", columns: null, count: "steps", show: "sum", of: "added event:Minutes", more: [{ show: "avg", of: "added event:Fee" }, { show: "with", of: "step:Check result", value: "failed" }] };
  it("tells what each did", () => {
    for (const from of [known, setUp(twoRows(known.traces))]) {
      const found = cross(SPEC, from)!;
      for (const who of ["Ann", "Bob", "Cy"]) {
        const own = steps.filter((step) => step.who === who), [minutes, fee, failed] = rowOf(found, who);
        expect(minutes).toBe(sum(own.map((step) => step.minutes)));
        expect(fee).toBeCloseTo(sum(own.map((step) => step.fee)) / own.length);
        expect(failed).toBeCloseTo(own.filter(({ result }) => result === "failed").length / own.length);
      }
    }
  });
  it("offers only the numbers steps have of their own", () => {
    expect(stepNumberChoices(known.facts.table).map(({ label }) => label).sort()).toEqual(["Fee", "Minutes"]);
    expect(stepFigureChoices(known.facts, false, known.stepSides.dimensions).flatMap(({ items }) => items.map(({ id }) => id))).toEqual(expect.arrayContaining(["sum", "avg", "mid", "with"]));
  });
});

describe("a table with figures of columns that is kept", () => {
  const kept: TableSpec = { rows: "case:Region", columns: null, show: "sum", of: "last case:Paid EUR", more: [{ show: "with", of: "case:Region", value: "North" }] };
  it("is read again with them, and told from another", () => {
    expect(readTables(JSON.parse(JSON.stringify([kept])))).toEqual([kept]);
    expect(sameTable(kept, { ...kept, of: "added event:Minutes" })).toBe(false);
    // Those kept before keep their key.
    expect(tableKey({ rows: "a", columns: null, show: "cases" })).toBe(tableKey(readTables([{ rows: "a", columns: null, show: "cases" }])[0]));
  });
  it("follows a column that is renamed", () => {
    const [found] = tablesWithColumns([kept], new Map([["Region", "Area"], ["Paid EUR", "Paid"]]) as never);
    expect(found).toEqual({ rows: "case:Area", columns: null, show: "sum", of: "last case:Paid", more: [{ show: "with", of: "case:Area", value: "North" }] });
  });
});

describe("exports of more programs", () => {
  const rows = (count: number, row: (n: number) => string[]) => Array.from({ length: count }, (_, n) => row(n)), two = (n: number) => String(n).padStart(2, "0");
  it("OpenTable: the times of a visit are its steps", async () => {
    const names = ["Visit Date", "Visit Time", "Guest Name", "Party Size", "Status", "Table", "Server", "Created Date", "Created Time", "Seated Time", "Done Time"];
    const list = rows(40, (n) => [`4/${1 + n % 28}/2025`, `${5 + n % 4}:00 PM`, `Guest ${n % 31}`, String(2 + n % 5), "Done", String(n % 12), ["Carla", "Dev"][n % 2], `3/${1 + n % 28}/2025`, `${1 + n % 11}:${two(n)} AM`, `${5 + n % 4}:${two(n % 20)} PM`, `${7 + n % 4}:${two(n)} PM`]);
    const found = milestoneColumns(names, list);
    expect(found?.dates.filter(({ step }) => step)).toHaveLength(4);
    const text = [names, ...list].map((row) => row.join(",")).join("\n");
    expect(await fileWithStepClocks(new File([text], "opentable.csv"), text, false)).toBeNull();
    expect(stepNameOf("Done Time")).toBe("Done");
  });
  it("Sentinel: an incident is timed by its last change, not by when it was closed", () => {
    const names = ["TimeGenerated [UTC]", "IncidentNumber", "Title", "Status", "Owner", "CreatedTime [UTC]", "LastModifiedTime [UTC]", "ClosedTime [UTC]", "ModifiedBy"];
    const list = rows(90, (n) => { const at = n % 3, day = two(1 + Math.floor(n / 3) % 28); return [`01/${day}/2025 0${1 + at}:10 AM`, String(4000 + Math.floor(n / 3)), "Malware", ["New", "Active", "Closed"][at], "Dev Rao", `01/${day}/2025 01:00 AM`, `01/${day}/2025 0${1 + at}:09 AM`, at === 2 ? `01/${day}/2025 03:09 AM` : "", ["Sentinel", "Ann", "Bob"][at]]; });
    expect(guessedCsvRoles(names, list)).toMatchObject({ caseColumn: "IncidentNumber", activityColumn: "Status", timestampColumn: "LastModifiedTime [UTC]" });
  });
  it("Jamf: the policies a computer ran are its steps, not how each went", () => {
    const list = rows(60, (n) => [`MAC-${two(Math.floor(n / 5))}`, ["zoe", "mia"][n % 2], ["OS Update 14.5", "Update Inventory", "Install Chrome", "FileVault", "Restart"][n % 5], `05/${two(1 + n % 28)}/2025 11:30 PM`, n % 7 ? "Completed" : "Failed"]);
    expect(guessedCsvRoles(["Computer Name", "Username", "Policy Name", "Date Completed", "Status"], list)).toMatchObject({ caseColumn: "Computer Name", activityColumn: "Policy Name" });
  });
  it("Basecamp: the to-do is the case, not its project", () => {
    const list = rows(80, (n) => { const item = Math.floor(n / 4); return [`2025-0${1 + n % 4}-${two(1 + item)} 10:${two(n % 60)}`, ["Ben Holt", "Dev Rao"][n % 2], ["added a to-do", "assigned a to-do", "commented on a to-do", "completed a to-do"][n % 4], `Call client ${item}`, `House ${item % 6}`, `https://3.basecamp.com/999/buckets/1/todos/${77000 + item}`]; });
    expect(guessedCsvRoles(["Created at", "Creator", "Action", "Title", "Project", "URL"], list)).toMatchObject({ caseColumn: "Title", activityColumn: "Action", timestampColumn: "Created at", resourceColumn: "Creator" });
  });
  it("Onfleet, Acuity and PandaDoc: windows are planned, booked and viewed are steps", () => {
    const steps = (names: string[], list: string[][]) => milestoneColumns(names, list)?.dates.filter(({ step }) => step).map(({ name }) => name);
    const at = (n: number, hour: number) => `2025-03-${two(1 + n % 28)} ${two(hour)}:${two(n % 60)}`;
    expect(steps(["shortId", "workerName", "creationTime", "completeAfterTime", "completeBeforeTime", "startTime", "arrivalTime", "completionTime"], rows(40, (n) => [`a${1000 + n}`, "Ann", at(n, 6), at(n, 8), at(n, 15), at(n, 9), at(n, 10), at(n, 11)])))
      .toEqual(["creationTime", "startTime", "arrivalTime", "completionTime"]);
    expect(steps(["Document ID", "Owner", "Date created", "Date sent", "Date viewed", "Date completed"], rows(40, (n) => [`d${1000 + n}`, "Eva", at(n, 6), at(n, 8), at(n, 9), at(n, 11)]))).toContain("Date viewed");
    expect(steps(["Start Time", "End Time", "Email", "Type", "Date Scheduled", "Scheduled By", "Appointment ID"], rows(40, (n) => [`2025-04-${two(1 + n % 28)} 09:${two(n % 60)}`, `2025-04-${two(1 + n % 28)} 10:${two(n % 60)}`, `u${n}@mail.com`, "Massage", `2025-03-${two(1 + n % 28)}`, "client", String(7000000 + n)]))).toContain("Date Scheduled");
  });
});
