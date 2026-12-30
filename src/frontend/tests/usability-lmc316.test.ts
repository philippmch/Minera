// Round LM-C316: how often each step comes out well, steps that were not done, approvals by their step, quantities in several units.
import { describe, expect, it } from "vitest";
import { attributeBreakdownSlices } from "../src/attribute-breakdown";
import { amountsOfLogSlices, unitsText } from "../src/case-amounts";
import { beyondLuck } from "../src/chance";
import { shortColumnNames } from "../src/column-paths";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { currenciesNote } from "../src/cross-table";
import { plainText } from "../src/log-parts";
import { laidOutByName, namesOneOf } from "../src/named-by-value";
import { reportSections } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import { resultKind, resultsByStep, stepResultSlices, stepResultsSentence, stepResultsTable } from "../src/step-results";
import { fileWithoutStepsNotDone, keepNotDone, notDoneColumn, notDoneText } from "../src/steps-not-done";
import type { MineraExport, Trace } from "../src/types";

const BEGIN = Date.parse("2025-03-03T08:00:00Z"), when = (hours: number) => new Date(BEGIN + hours * 3_600_000).toISOString();
type Row = readonly [step: number, hours: number, who?: string | null, columns?: Record<string, string>];
const logOf = (cases: readonly (readonly Row[])[]) => cases.map((rows, id) => ({ case_id: `C${id}`, attributes: {}, events: rows.map(([activity, hours, who = null, attributes = {}]) => ({ activity, resource: who, timestamp: when(id * 2 + hours), attributes })) })) as unknown as Trace[];
/** What the report says of a log. */
function report(steps: readonly string[], traces: Trace[]) {
  const paths = new Map<string, number>(), people = new Map<string, number>(), all = traces.flatMap(({ events }) => events), count = (test: (trace: Trace) => boolean) => traces.filter(test).length;
  for (const { events } of traces) { const path = events.map(({ activity }) => activity).join(); paths.set(path, (paths.get(path) ?? 0) + 1); for (const { resource } of events) if (resource) people.set(resource, (people.get(resource) ?? 0) + 1); }
  const data = { dataset: "log.csv", trace_count: traces.length, event_count: all.length, traces, resources: { resources: [...people].map(([name, event_count]) => ({ name, event_count })) }, performance: { timed_traces: traces.length, edges: [] }, edges: [],
    activities: steps.map((name, step) => ({ name, count: all.filter(({ activity }) => activity === step).length, start_count: count(({ events }) => events[0].activity === step), end_count: count(({ events }) => events.at(-1)!.activity === step), rework_cases: 0 })),
    variants: [...paths].sort(([, a], [, b]) => b - a).map(([path, cases]) => ({ activities: path.split(",").map(Number), count: cases })) } as unknown as MineraExport;
  const sections = reportSections(wholly(reportFindingSlices({ data, traces, logSpan: null, working: { on: false, text: "" }, map: null, mapNote: null } as never)));
  const blocks = (id: string) => sections.find((section) => section.id === id)?.blocks ?? [];
  return { summary: blocks("summary").flatMap((block) => block.kind === "list" ? block.items.map(plainText) : []), steps: blocks("steps"), all: sections.flatMap(({ blocks }) => blocks.flatMap((block) => block.kind === "list" ? block.items.map(plainText) : [])) };
}

const LINE = ["Assembly", "Functional Test", "Rework", "Packing"];
/** 300 units: one in `often[fixture]` fails its test there, is reworked and tested once more. */
const units = (often: readonly number[], columns: (fail: boolean, item: number) => Record<string, string> = () => ({})) => { const tried = often.map(() => 0);
  return logOf(Array.from({ length: 300 }, (_, item) => { const at = item * 7 % often.length, fail = ++tried[at] % often[at] === 0, test = (bad: boolean) => ({ Fixture: `FX-${at + 1}`, Result: bad ? "FAIL" : "PASS", ...columns(bad, item) });
    return [[0, 0, null, { Result: "DONE" }], [1, 1, null, test(fail)], ...(fail ? [[2, 5, null, { Result: "DONE" }], [1, 6, null, test(false)]] as Row[] : []), [3, 8, null, { Result: "DONE" }]] as Row[]; })); };

describe("round LM-C316: how each step comes out", () => {
  it("knows good and bad results in the words exports have for them", () => {
    for (const value of ["success", "PASS", "Pass w/ Conditions", "i.O.", "Approved", "genehmigt", "conforme", "Completed"]) expect([value, resultKind(value)]).toEqual([value, "good"]);
    for (const value of ["failure", "FAIL", "n.i.O.", "NIO", "Rejected", "No access", "Aborted", "non conforme", "nicht bestanden"]) expect([value, resultKind(value)]).toEqual([value, "bad"]);
    for (const value of ["skipped", "upstream_failed", "Submitted", "Not Ready", "running", ""]) expect([value, resultKind(value)]).toEqual([value, null]);
  });
  it("says how many cases go well throughout and where most of the others fail", () => {
    const traces = units([20, 20, 4]), found = wholly(stepResultSlices(traces, LINE.length, wholly(attributeBreakdownSlices(traces, {}))))!;
    expect(found).toMatchObject({ column: "Result", cases: 300 });
    expect(found.bad).toHaveLength(35);
    expect(found.steps.find(({ step }) => step === 1)).toEqual({ step: 1, times: 335, bad: 35, worst: "FAIL", worstTimes: 35, cases: 300, firstBad: 35 });
    expect(resultsByStep(found)[0].step).toBe(1);
    expect(plainText(stepResultsSentence(found, LINE))).toBe("88% of the cases go well at every step (by their “Result”); “Functional Test” goes wrong most often, in 10% of its 335 times (“FAIL”).");
    expect([...stepResultsTable(found, LINE).rows][0]).toEqual(["Functional Test", 335, 35, 35 / 335, 300, 265, 265 / 300, "FAIL"]);
    const { summary, steps } = report(LINE, traces);
    expect(summary).toContain("88% of the cases go well at every step (by their “Result”); “Functional Test” goes wrong most often, in 10% of its 335 times (“FAIL”).");
    const [, head, table] = steps;
    expect(head).toMatchObject({ kind: "subheading", text: "How each step comes out, by its Result" });
    expect(table).toMatchObject({ kind: "table", rows: expect.arrayContaining([["Functional Test", "335", "35", "10%", "88%", "FAIL"]]) });
  });
  it("says “mostly” where a step goes wrong in several ways, and names none where all do", () => {
    const results = { column: "Outcome", cases: 100, bad: Array.from({ length: 30 }, (_, at) => at) }, item = (step: number, bad: number, worstTimes = bad) => ({ step, times: 100, bad, worst: "Aborted", worstTimes, cases: 100, firstBad: bad });
    expect(plainText(stepResultsSentence({ ...results, steps: [item(0, 30, 20), item(1, 2)] }, ["Visit", "Start"]))).toBe("70% of the cases go well at every step (by their “Outcome”); “Visit” goes wrong most often, in 30% of its 100 times (mostly “Aborted”).");
    expect(plainText(stepResultsSentence({ ...results, steps: [0, 1, 2, 3].map((step) => item(step, 8)) }, ["A", "B", "C", "D"]))).toBe("70% of the cases go well at every step (by their “Outcome”).");
  });
  it("counts a unit's first go apart from its later ones, and a case that fails ten times once", () => {
    const said = (traces: Trace[]) => wholly(stepResultSlices(traces, LINE.length, wholly(attributeBreakdownSlices(traces, {})))), goes = (results: readonly string[]) => results.map((Result, at): Row => [1, at, null, { Result }]);
    expect(said(logOf(Array.from({ length: 60 }, (_, item) => goes(item % 5 ? ["PASS"] : ["FAIL", "FAIL", "PASS"]))))!.steps).toEqual([{ step: 1, times: 84, bad: 24, worst: "FAIL", worstTimes: 24, cases: 60, firstBad: 12 }]);
    expect(said(logOf(Array.from({ length: 60 }, (_, item) => goes(item ? ["PASS"] : [...Array<string>(12).fill("FAIL"), "PASS"]))))).toBeNull();
  });
  it("says nothing of a log without results, or with hardly a bad one", () => {
    const said = (traces: Trace[]) => wholly(stepResultSlices(traces, LINE.length, wholly(attributeBreakdownSlices(traces, {}))));
    expect(said(units([400]))).toBeNull();
    // Mostly states, now and then a result.
    expect(said(logOf(Array.from({ length: 200 }, (_, item) => [[0, 0, null, { Status: ["Open", "Planned", "In transit", "On hold"][item % 4] }], [3, 2, null, { Status: item % 4 ? "Open" : item % 8 ? "Failed" : "Passed" }]] as Row[])))).toBeNull();
    const { summary } = report(LINE, logOf(Array.from({ length: 60 }, (_, item) => [[0, 0, null, { Status: item % 2 ? "Open" : "Planned" }], [3, 2, null, { Status: "Open" }]] as Row[])));
    expect(summary.filter((line) => line.includes("go well at every step"))).toEqual([]);
    // Nor of the cases kept for their bad result; the table still has which step it is.
    const kept = report(LINE, tested([5, 5, 2]).filter(({ events }) => events.some(({ attributes }) => attributes?.Result === "FAIL")));
    expect(kept.summary.filter((line) => line.includes("go well at every step"))).toEqual([]);
    expect(kept.steps.some((block) => block.kind === "subheading" && block.text === "How each step comes out, by its Result")).toBe(true);
  });
  /** 500 units tested till they pass, each time on the next of three fixtures; one in `often[fixture]` fails there. */
  const tested = (often: readonly number[], columns: (fail: boolean, test: number) => Record<string, string> = () => ({})) => { let test = 0; const tried = often.map(() => 0);
    return logOf(Array.from({ length: 500 }, () => { const rows: Row[] = [[0, 0, null, { Result: "DONE" }]]; let hours = 1;
      for (;;) { const at = test++ % 3, fail = ++tried[at] % often[at] === 0; rows.push([1, hours, null, { Fixture: `FX-${at + 1}`, Result: fail ? "FAIL" : "PASS", ...columns(fail, test) }]); if (!fail) break; rows.push([2, hours + 4, null, { Result: "DONE" }]); hours += 5; }
      return [...rows, [3, hours + 2, null, { Result: "DONE" }]] as Row[]; })); };
  it("tells with which fixture units fail, not once more that they go to rework from there", () => {
    expect(report(LINE, tested([25, 25, 3])).summary.filter((line) => line.includes("“FX-3”"))).toEqual(["33% of the times “Functional Test” is done with Fixture “FX-3” its Result is “FAIL”, 4% of the other times."]);
  });
  it("does not take a score that decides the result for a reason", () => {
    // An exam's two parts, each sat till it is passed; seven in ten fail the second one at one centre, fewer than half at the others.
    let seed = 6;
    const drawn = (below: number) => { seed = (seed * 48271) % 2147483647; return seed % below; };
    const exams = logOf(Array.from({ length: 500 }, (_, item) => { const centre = item % 3, rows: Row[] = [];
      for (const step of [0, 1]) for (let attempt = 0; attempt < 4; attempt++) { const fail = drawn(100) < (step ? centre ? 45 : 70 : 25); rows.push([step, rows.length * 400 + drawn(300), null, { Centre: ["Leeds", "York", "Hull"][centre], Score: String(fail ? 20 + drawn(39) : 60 + drawn(39)), Result: fail ? "Fail" : "Pass" }]); if (!fail) break; }
      return rows; }));
    const { all } = report(["Theory", "Practical"], exams);
    expect(all.some((line) => /^\d+% of the times “Practical” is done with Centre “Leeds” its Result is/.test(line))).toBe(true);
    expect(all.filter((line) => /of the times .* with Score/.test(line))).toEqual([]);
  });
  it("weighs times that are of the same cases as whole ones", () => {
    expect(beyondLuck(30.04, 68.1, 62.5, 386.9, 3.6)).toBe(true);
    expect(beyondLuck(30, 68, 63, 387, 3.6)).toBe(true);
    expect(beyondLuck(12.4, 68.1, 62.5, 386.9, 3.6)).toBe(false);
  });
});

describe("round LM-C316: steps that were not done", () => {
  const JOBS = ["lint", "build", "deploy"], names = ["run_id", "name", "conclusion", "completed_at"];
  const rows = Array.from({ length: 30 }, (_, run) => JOBS.map((job, step) => [`${1000 + run}`, job, run % 5 ? "success" : step === 1 ? "failure" : step ? "skipped" : "success", when(run + step / 10)])).flat();
  const csv = (rows: readonly (readonly string[])[]) => [names, ...rows].map((row) => row.join(",")).join("\n") + "\n", file = (text: string) => new File([text], "jobs.csv", { type: "text/csv" });
  it("leaves out the jobs a build server skipped, and says so", async () => {
    const text = csv(rows), opened = await fileWithoutStepsNotDone(file(text), text, false), written = await opened!.text();
    expect(written).toBe(csv(rows.filter((row) => row[2] !== "skipped")));
    expect(notDoneText(opened)).toBe("Rows whose “conclusion” is “skipped” are left out: those steps were not done.");
    const kept = file(written); keepNotDone(opened!, kept);
    expect(notDoneText(kept)).toBe(notDoneText(opened));
    expect(await fileWithoutStepsNotDone(opened!, written, false)).toBeNull();
  });
  it("leaves a log alone whose steps are the results, or where hardly anything was done", () => {
    expect(notDoneColumn(names, rows)).toBe(2);
    expect(notDoneColumn(["run_id", "conclusion", "completed_at"], rows.map(([run, , result, at]) => [run, result, at]))).toBe(-1);
    expect(notDoneColumn(names, rows.map((row, at) => [...row.slice(0, 2), at % 3 ? "skipped" : "success", row[3]]))).toBe(-1);
    expect(notDoneColumn(names, rows.map((row) => row.map((cell) => cell === "skipped" ? "failure" : cell)))).toBe(-1);
    expect(notDoneColumn(names, rows.map((row) => row.map((cell) => cell === "success" ? "in transit" : cell)))).toBe(-1);
  });
});

describe("round LM-C316: columns by the right names", () => {
  it("takes an approval's step where as many different things were decided", () => {
    const names = ["Requisition", "Approval Step", "Approver", "Action", "Action Date"], way = [["Submit", "Osei", "Submitted"], ["Manager approval", "Weber", "Approved"], ["Budget approval", "Keller", "Rejected"], ["Submit", "Osei", "Resubmitted"], ["Budget approval", "Brandt", "Approved"], ["CFO approval", "Haas", "Approved"], ["Purchase order", "Buyer", "Created"]];
    const rows = Array.from({ length: 20 }, (_, pr) => way.map(([step, who, action], at) => [`PR-${pr}`, step, who, action, when(pr * 9 + at)])).flat();
    expect(guessedCsvRoles(names, rows)).toMatchObject({ caseColumn: "Requisition", activityColumn: "Approval Step", timestampColumn: "Action Date", resourceColumn: "Approver" });
    // Where each decision belongs to one step, it says all the step does.
    expect(guessedCsvRoles(names, rows.map((row) => [...row.slice(0, 3), `${row[3]} ${row[1]}`, row[4]])).activityColumn).toBe("Action");
  });
  it("takes the runner for who did a build's jobs, not whoever pushed the change", () => {
    const names = ["run_id", "name", "conclusion", "completed_at", "runner_name", "actor"], jobs = ["lint", "build", "tests", "deploy"];
    const rows = Array.from({ length: 30 }, (_, run) => jobs.map((job, step) => [`${1000 + run}`, job, run % 7 ? "success" : "failure", when(run + step / 10), `ubuntu-0${(run + step * 3) % 4}`, ["ines", "tom"][run % 2]])).flat();
    expect(guessedCsvRoles(names, rows).resourceColumn).toBe("runner_name");
    expect(guessedCsvRoles(names, rows.map((row, at) => [...row.slice(0, 5), ["ines", "tom", "kwame"][at % 3]])).resourceColumn).toBe("actor");
  });
  it("shortens what a robot's queue keeps in a bag", () => {
    expect(shortColumnNames(["Reference", "DynamicProperties.InvoiceAmount", "SpecificContent.Vendor"])).toEqual(["Reference", "InvoiceAmount", "Vendor"]);
    expect(shortColumnNames(["Order.Date", "Order.Id"])).toEqual(["Order.Date", "Order.Id"]);
  });
});

describe("round LM-C316: steps called by a value", () => {
  it("knows a step named after one of the column's values", () => {
    const chambers = ["House", "Senate"];
    expect(namesOneOf("Received in Senate", chambers)).toBe(true);
    expect(namesOneOf("Warehouse scan", chambers)).toBe(false);
    expect(namesOneOf("Rated 5", ["5", "4"])).toBe(false);
    expect(laidOutByName("Received in Senate", chambers, 0.74, 0)).toBe(true);
    // That some of the others come there as well is a finding.
    expect(laidOutByName("Received in Senate", chambers, 0.74, 0.2)).toBe(false);
    expect(laidOutByName("Vetoed", chambers, 0.3, 0)).toBe(false);
  });
  it("does not tell that what begins in one house goes on to the other", () => {
    const steps = ["Introduced", "Received in Senate", "Received in House", "Signed", "Vetoed"];
    const bills = (veto: number) => report(steps, logOf(Array.from({ length: 200 }, (_, bill) => { const own = bill % 2, columns = { Chamber: own ? "House" : "Senate" }; return [[0, 0, null, columns], ...(bill % 8 < 6 ? [[own ? 1 : 2, 30, null, columns], [own && bill % veto === 1 ? 4 : 3, 60, null, columns]] as Row[] : [])] as Row[]; }))).all;
    expect(bills(1000).filter((line) => line.includes("go through “Received"))).toEqual([]);
    expect(bills(4).some((line) => line.includes("Chamber “Senate”") && line.includes("none end with “Vetoed”, 50% of the others"))).toBe(true);
  });
});

describe("round LM-C316: quantities in several units", () => {
  const moved = (unit: (item: number) => string) => logOf(Array.from({ length: 60 }, (_, item) => [[0, 0, null, { Quantity: String(10 + item % 7), EUn: unit(item) }], [1, 3, null, { Quantity: String(20 + item % 5), EUn: unit(item + 1) }]] as Row[]));
  it("says which units a quantity that is asked for is in", () => {
    const amounts = wholly(amountsOfLogSlices(moved((item) => item % 3 ? "PC" : "KG"), ["Issue", "Receipt"]))!, column = amounts.columns.find(({ label }) => label === "Quantity")!;
    expect(column).toMatchObject({ units: ["PC", "KG"], likely: null });
    expect(currenciesNote(amounts, column)).toBe("“Quantity” is in PC and KG; the numbers are taken as written, whatever their unit is.");
    const one = wholly(amountsOfLogSlices(moved(() => "PC"), ["Issue", "Receipt"]))!;
    expect(currenciesNote(one, one.columns[0])).toBe("");
    expect(unitsText(["PC", "KG", "L", "M", "ST", "BOX"])).toBe("PC, KG, L, M and 2 more units");
  });
});
