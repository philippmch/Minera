// Round LM-C365: how tickets, tasks and orders were closed, where a list has the day in one column and the rest in its "Status" or beside it.
import { describe, expect, it } from "vitest";
import { milestoneColumns, milestonePlan, withMilestoneSteps } from "../src/csv-milestones";
import { closesCase } from "../src/csv-closed-as";
import { reportSlides } from "../src/report-pptx";
import type { Report, ReportBlock } from "../src/report";
import { joinLogSlices, type FlatCases } from "../src/flat-cases";
import { UTC_CLOCK } from "../src/log-clock";
import { sinceExportSlices, sinceRows } from "../src/since-export";
import { wholly } from "../src/slices";
import { namingStep } from "../src/step-naming";
import { cameToNothing, endedOtherwise, notToBeDone, saysItIsOpen, saysItIsOver } from "../src/verdict-words";

const day = (n: number) => `2026-${String(3 + Math.floor(n / 28)).padStart(2, "0")}-${String(1 + n % 28).padStart(2, "0")} 09:00:00`;
/** 60 tickets: 12 open, of the others every sixth closed otherwise. `cells`: what stands beside the two dates, and when they were closed. */
function tickets(head: readonly string[], cells: (at: number, over: boolean, other: boolean) => readonly string[]): { names: string[]; rows: string[][] } {
  return { names: ["Key", ...head], rows: Array.from({ length: 60 }, (_, at) => { const over = at % 5 !== 0, other = over && at % 6 === 1; return [`T-${100 + at}`, ...cells(at, over, other)]; }) };
}
const OPEN = ["To Do", "In Progress", "Blocked"];
function read({ names, rows }: { names: string[]; rows: string[][] }) {
  const columns = milestoneColumns(names, rows)!, steps = columns.dates.filter(({ step }) => step).map(({ name }) => name), plan = milestonePlan(names, columns, steps);
  const quoted = (cells: readonly string[]) => cells.join(","), lines = withMilestoneSteps([quoted(names), ...rows.map(quoted)].join("\n"), ",", plan).split("\n").filter(Boolean);
  const at = lines[0].split(",").indexOf(plan.stepName), counts: Record<string, number> = {};
  for (const line of lines.slice(1)) { const step = line.split(",")[at]; counts[step] = (counts[step] ?? 0) + 1; }
  return { columns, counts };
}

describe("round LM-C365: how a case was closed", () => {
  it("calls the step by a status that knows more than one end", () => {
    const { columns, counts } = read(tickets(["Status", "Created", "Resolved"], (at, over, other) => [other ? "Won't Do" : over ? "Done" : OPEN[at % 3], day(at), over ? day(at + 4) : ""]));
    expect(columns.dates.find(({ name }) => name === "Resolved")).toMatchObject({ status: "Status", closes: true });
    expect(counts).toEqual({ Created: 60, Done: 40, "Won't Do": 8 });
  });
  it("keeps the date's name for one closed without a status, and makes no step for one opened again", () => {
    const list = tickets(["Status", "Created", "Resolved"], (at, over, other) => [other ? "Won't Do" : over ? "Done" : OPEN[at % 3], day(at), over ? day(at + 4) : ""]);
    list.rows[2][1] = "";
    list.rows[3][1] = "In Progress";
    expect(read(list).counts).toEqual({ Created: 60, Done: 38, "Won't Do": 8, Resolved: 1 });
  });
  it("leaves lists alone that say closed and resolved only", () => {
    const { columns, counts } = read(tickets(["Status", "Created", "Closed"], (at, over) => [over ? at % 2 ? "Closed" : "Resolved" : OPEN[at % 3], day(at), over ? day(at + 4) : ""]));
    expect(columns.dates.find(({ name }) => name === "Closed")?.status).toBeUndefined();
    expect(counts).toEqual({ Created: 60, Closed: 48 });
  });
  it("prefers the column that says how, though most are fixed", () => {
    const { counts } = read(tickets(["Status", "Resolution", "Created", "Resolved"], (at, over, other) => [over ? at % 2 ? "Closed" : "Resolved" : OPEN[at % 3], other ? "Duplicate" : over ? "Fixed" : "Unresolved", day(at), over ? day(at + 4) : ""]));
    expect(counts).toEqual({ Created: 60, "Resolved: Fixed": 40, "Resolved: Duplicate": 8 });
  });
  it("names the last of two dates by it", () => {
    const { columns } = read(tickets(["State", "Close code", "Opened", "Resolved", "Closed"], (at, over, other) => [over ? "Closed" : OPEN[at % 3], other ? "Not solved" : over ? at % 2 ? "Solved" : "Workaround" : "", day(at), over ? day(at + 4) : "", over ? day(at + 8) : ""]));
    expect(columns.dates.map(({ name, outcome }) => [name, outcome])).toEqual([["Opened", undefined], ["Resolved", undefined], ["Closed", "Close code"]]);
  });
  it("reads a list with only the day of the last change by its states", () => {
    const { counts } = read(tickets(["Status", "Created", "Updated"], (at, over, other) => [other ? "Won't Do" : over ? "Done" : OPEN[at % 3], day(at), day(at + 4)]));
    expect(counts.Done).toBe(40);
    expect(counts["Won't Do"]).toBe(8);
  });
  it("knows the words", () => {
    for (const word of ["Won't Do", "Won’t Fix", "Duplicate", "Not planned", "Not Solved (Not Reproducible)", "As Designed", "Cannot Reproduce", "Wird nicht umgesetzt"]) { expect(notToBeDone(word), word).toBe(true); expect(saysItIsOver(word), word).toBe(true); expect(saysItIsOpen(word), word).toBe(false); }
    for (const word of ["Resolved: Won't Do", "Abgelehnt", "Cancelled", "Expired"]) expect(endedOtherwise(word), word).toBe(true);
    for (const word of ["Done", "Closed", "Resolved", "Erledigt", "Released", "Duplicate check"]) expect(endedOtherwise(word), word).toBe(false);
    expect(cameToNothing("Duplicate check")).toBe(false);
    for (const name of ["Resolved", "Closed time", "Completion Date", "Completed On", "closed_at", "Erledigt am", "Date closed"]) expect(closesCase(name), name).toBe(true);
    for (const name of ["Created", "Close reason", "Closing balance", "Enclosed"]) expect(closesCase(name), name).toBe(false);
  });
  it("takes a state for the step all those closed have", () => {
    const names = namingStep(["Created", "Resolved: Fixed", "Resolved: Duplicate"]);
    expect(["Resolved", "Fixed", "Open"].map(names)).toEqual([true, true, false]);
  });
});

describe("round LM-C365: slides", () => {
  it("leave no heading alone at the foot, whatever the lines of the text below it", () => {
    const table = (rows: number): ReportBlock => ({ kind: "table", columns: [{ header: "Due" }, { header: "Cases", right: true }], rows: Array.from({ length: rows }, (_, at) => [`Row ${at}`, String(at)]) });
    for (let rows = 1; rows < 14; rows++) {
      const report = { title: "R", notes: "", about: [], sections: [{ id: "compare", title: "Compared", blocks: [table(rows), { kind: "subheading", text: "What became of it" }, { kind: "text", text: ["Of the thirty cases that were due in the week, eighteen are closed by now. ".repeat(3)] }, table(4)] }] } as unknown as Report;
      // Nowhere does a slide hold the heading without the text below it.
      for (const slide of reportSlides(report).slides) if (slide.includes("What became of it")) expect(slide.includes("Of the thirty cases"), `${rows} rows`).toBe(true);
    }
  });
});

describe("round LM-C365: two lists, of which only the later has a ticket closed otherwise", () => {
  const DAY = 86_400_000, THEN = Date.UTC(2026, 6, 6, 9), NOW = THEN + 7 * DAY;
  /** 30 tickets; `over`: the days before the 6th on which each was closed (negative: after), `ends`: what the step is called. */
  const listOf = (end: number, called: (at: number) => number, names: string[]): FlatCases => {
    const offsets = [0], steps: number[] = [], ends: number[] = [], status: number[] = [];
    for (let at = 0; at < 30; at++) {
      const closed = at < 15 ? THEN - (at + 1) * DAY : at < 20 ? THEN + (at - 14) * DAY / 2 : Infinity;
      steps.push(0); ends.push(at === 29 ? end : THEN - (40 + at) * DAY);
      if (closed <= end) { steps.push(called(at)); ends.push(closed); }
      status.push(closed <= end ? 2 : (at + (end === NOW ? 1 : 0)) % 2);
      offsets.push(steps.length);
    }
    return { names, ids: offsets.slice(1).map((_, at) => `T-${at}`), offsets: Int32Array.from(offsets), steps: Int32Array.from(steps), starts: null, ends: Float64Array.from(ends), dates: new Map(),
      columns: new Map([["case:Status", { label: "Status", values: ["To Do", "Blocked", "Done"], of: Uint8Array.from(status), tells: true }]]) } as unknown as FlatCases;
  };
  it("says nothing of those closed before, whose end is called otherwise now", () => {
    const log = (table: FlatCases) => ({ table, clock: UTC_CLOCK }), both = wholly(joinLogSlices(log(listOf(THEN, () => 1, ["Created", "Resolved"])), log(listOf(NOW, (at) => at === 16 ? 2 : 1, ["Created", "Done", "Won't Do"]))));
    const open = Uint8Array.from(both.table.ids, (_, at) => both.table.offsets[at + 1] - both.table.offsets[at] === 1 ? 1 : 0), since = wholly(sinceExportSlices(both, open, (from, to) => (to - from) / 1000, [false, false], UTC_CLOCK))!;
    expect(since.stands?.label).toBe("Status");
    const rows = sinceRows(since, since.names, { day: "6 Jul 2026", duration: (seconds) => `${seconds} s`, filtered: [false, false] });
    expect(rows.map(({ what, cases }) => [what, cases.length])).toEqual([["Open then, over now", 5], ["Open then, stand elsewhere now", 10]]);
    expect(rows[0].more).toContain("4 at “Done”, 1 at “Won't Do”");
  });
});
