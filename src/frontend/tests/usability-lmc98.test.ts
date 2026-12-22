// Round LM-C98: the step beside what was decided at it, lists of events inside what a web service hands them over in, the
// cases of a variant, and the cases furthest from what was planned.
import { describe, expect, it } from "vitest";

import { againstPlan, amountOptions, caseAgainstPlan, caseAmountSlices, chosenAmount } from "../src/case-amounts";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { csvNeedsColumnChoice } from "../src/csv-column-guess";
import { stepBeside } from "../src/csv-step-beside";
import { jsonRecordsTable } from "../src/json-table";
import { stepPairs } from "../src/csv-step-pairs";
import { casesOfVariantSlices, orderedCases } from "../src/map-cases";
import { wholly } from "../src/slices";
import { findStartSource } from "../src/step-durations";
import type { Trace } from "../src/types";

const ids = Array.from({ length: 20 }, (_, at) => at + 1);
const day = (id: number, at: number) => `2025-03-${String(1 + (id + at) % 28).padStart(2, "0")} 09:00`;

describe("round LM-C98: the step's column", () => {
  const NAMES = ["Candidate ID", "Recruiting Step", "Moved On", "Action", "Moved By"], STEPS = ["Review", "Screen", "Interview", "Offer"];
  const rows = ids.flatMap((id) => STEPS.slice(0, 2 + id % 3).map((step, at, all) => [`C-${id}`, step, day(id, at), at === all.length - 1 && id % 2 ? "Decline" : "Move Forward", "Anna Kern"]));

  it("is the one of the steps, not what was decided at them", () => {
    expect(guessedCsvRoles(NAMES, rows)).toMatchObject({ caseColumn: "Candidate ID", activityColumn: "Recruiting Step", timestampColumn: "Moved On" });
    // Asked about even where every usual name is there.
    const usual = ["Case ID", "Step", "Timestamp", "Action", "User"];
    expect(csvNeedsColumnChoice(["Case ID", "Approval Stage", "Timestamp", "Action", "User"], rows)).toBe(true);
    expect(csvNeedsColumnChoice(usual, rows)).toBe(true);
  });

  it("stays the action where the other column is coarser, a number, or stays the same", () => {
    const actions = ["Create", "Check", "Approve", "Send"], table = (other: (id: number, at: number) => string) => ids.flatMap((id) => actions.map((action, at) => [String(id), action, other(id, at)]));
    const beside = (name: string, other: (id: number, at: number) => string) => stepBeside(["Order", "Action", name], table(other), "Action", "Order");
    expect(beside("Phase", (_, at) => at < 2 ? "Start" : "End")).toBeUndefined();
    expect(beside("Step", (_, at) => String(10 * at + id10(at)))).toBeUndefined();
    expect(beside("Step comment", (id, at) => `note ${id} ${at}`)).toBeUndefined();
    expect(beside("Stage", (id) => `S${id % 7}`)).toBeUndefined();
    expect(stepBeside(["Order", "Event", "Stage"], table((_, at) => `s${at}`), "Event", "Order")).toBeUndefined();
  });
  const id10 = (at: number) => at % 2;

  it("is not one that is empty", () => {
    const names = ["User", "Client", "Project", "Task", "Description", "Start date", "Start time", "End date", "End time"];
    const work = ids.flatMap((id) => ["Briefing", "Design", "Launch"].map((what, at) => ["Anna Kern", "Acme", `Site ${id}`, "", what, day(id, at).slice(0, 10), "09:00:00", day(id, at).slice(0, 10), "10:30:00"]));
    expect(guessedCsvRoles(names, work)).toMatchObject({ caseColumn: "Project", activityColumn: "Description" });
    expect(csvNeedsColumnChoice(["Case ID", "Activity", "Note", "Timestamp"], ids.map((id) => [String(id % 4), id % 3 ? "Check" : "Pay", `n${id % 3}`, day(id, 0)]))).toBe(false);
    expect(csvNeedsColumnChoice(["Case ID", "Task", "Note", "Timestamp"], ids.map((id) => [String(id % 4), "", `n${id % 3}`, day(id, 0)]))).toBe(true);
  });

  it("is done when it is closed, and begun when it was made", () => {
    const names = ["Claim Number", "Subject", "Create Date", "Due Date", "Close Date"], at = (id: number, hour: number) => `03/${String(1 + id).padStart(2, "0")}/2025 ${String(hour).padStart(2, "0")}:00`;
    const tasks = ids.flatMap((id) => ["Contact insured", "Verify coverage", "Issue payment"].map((what, step) => [`CLM-${id}`, what, at(id, 8 + 2 * step), "03/28/2025", at(id, 9 + 2 * step)]));
    expect(guessedCsvRoles(names, tasks)).toMatchObject({ caseColumn: "Claim Number", activityColumn: "Subject", timestampColumn: "Close Date" });
    // A case's own closing date is not when its steps were done.
    expect(guessedCsvRoles(names, tasks.map((row) => [...row.slice(0, 4), "03/30/2025 10:00"]))).toMatchObject({ timestampColumn: "Create Date" });
  });

  it("a day's shifts go by the clock's two columns", () => {
    expect(stepPairs(["In 1", "Out 1", "In 2", "Out 2"]).map((pair) => pair.name)).toEqual(["In 1 to Out 1", "In 2 to Out 2"]);
    expect(stepPairs(["Station 1 In", "Station 1 Out", "Station 2 In", "Station 2 Out"]).map((pair) => pair.name)).toEqual(["Station 1", "Station 2"]);
  });

  it("a case goes by its number before its name", () => {
    const docket = ids.flatMap((id) => ["Complaint", "Answer", "Judgment"].map((what, at) => [`23-cv-${100 + id}`, `Doe v. Roe ${id % 15}`, day(id, at), what]));
    expect(guessedCsvRoles(["Case Number", "Case Name", "Date Filed", "Docket Text"], docket)).toMatchObject({ caseColumn: "Case Number", activityColumn: "Docket Text" });
  });
});

describe("round LM-C98: events inside what a web service hands them over in", () => {
  const read = async (value: unknown) => { const file = await jsonRecordsTable(new File([JSON.stringify(value)], "answer.json")); return (await file!.text()).trim().split("\n"); };

  it("are the rows, each with its record's fields and its own time", async () => {
    const parts = (id: number) => ({ type: "list", conversation_parts: ["open", "close"].map((part_type, at) => ({ part_type, created_at: 1740742200 + 3600 * at + id })), total_count: 2 });
    const lines = await read({ type: "conversation.list", conversations: ids.map((id) => ({ id: `K${id}`, created_at: 1740742200 + id, conversation_parts: parts(id) })) });
    expect(lines).toHaveLength(41);
    expect(lines.slice(0, 3)).toEqual(["id,case:created_at,part_type,created_at", "K1,1740742201,open,1740742201", "K1,1740742201,close,1740745801"]);
    expect(guessedCsvRoles(lines[0].split(","), lines.slice(1).map((line) => line.split(",")))).toMatchObject({ caseColumn: "id", activityColumn: "part_type", timestampColumn: "created_at" });
  });

  it("are found in GraphQL's edges and nodes, however deep the list stands", async () => {
    const event = (action: string, at: number) => ({ cursor: "c", node: { action, createdAt: `2025-03-0${at + 1}T08:00:00Z` } });
    const orders = ids.map((id) => ({ node: { name: `#${id}`, events: { edges: ["placed", "paid"].map(event), pageInfo: { hasNextPage: false } } } }));
    expect((await read({ data: { orders: { edges: orders } } })).slice(0, 2)).toEqual(["name,action,createdAt", "#1,placed,2025-03-01T08:00:00Z"]);
    const issues = ids.map((number) => ({ number, timelineItems: { totalCount: 2, nodes: ["Labeled", "Closed"].map((kind, at) => event(kind, at).node) } }));
    expect((await read({ data: { repository: { issues: { nodes: issues } } } })).slice(0, 2)).toEqual(["number,action,createdAt", "1,Labeled,2025-03-01T08:00:00Z"]);
  });

  it("leave other objects as they are", async () => {
    const lines = await read(ids.map((id) => ({ id, at: `2025-03-01T08:00:${10 + id}Z`, cart: { items: [{ sku: "A", qty: 1 }, { sku: "B", qty: 2 }] }, shop: { name: "x", visits: [{ date: "2025-03-01" }, { date: "2025-03-02" }] } })));
    expect(lines[0]).toBe("id,at,cart.items,shop.name,shop.visits");
    expect(lines).toHaveLength(21);
  });
});

describe("round LM-C98: the cases of a variant", () => {
  const trace = (id: number, steps: number[]): Trace => ({ case_id: String(id), events: steps.map((activity, at) => ({ activity, timestamp: new Date(Date.UTC(2025, 0, id, 8 + at * id)).toISOString(), attributes: { "Start time": new Date(Date.UTC(2025, 0, id, 7 + at * id)).toISOString() } })) });
  const traces = ids.map((id) => trace(id, id % 4 === 0 ? [0, 2, 1] : id % 4 === 1 ? [0, 1] : [0, 1, 2]));

  it("go exactly its way, the longest first", () => {
    const list = wholly(casesOfVariantSlices(traces, [0, 1, 2]));
    expect(list.cases.map((at) => at + 1)).toEqual(ids.filter((id) => id % 4 > 1));
    expect([list.kind, list.times[0] / 3600]).toEqual(["case", 4]);
    expect(orderedCases(list, null).slice(0, 2).map((at) => list.cases[at] + 1)).toEqual([19, 18]);
    expect(wholly(casesOfVariantSlices(traces, [2])).cases).toEqual([]);
  });

  it("from their first step's start, and in working time", () => {
    const starts = findStartSource(traces);
    expect(starts?.kind).toBe("column");
    expect(wholly(casesOfVariantSlices(traces, [0, 1, 2], { starts })).times[0] / 3600).toBe(5);
    expect(wholly(casesOfVariantSlices(traces, [0, 1, 2], { measure: () => 7 })).times[0]).toBe(7);
  });
});

describe("round LM-C98: the cases furthest from their plan", () => {
  const amountsOf = (spent: (id: number) => number) => wholly(caseAmountSlices(ids.map((id): Trace => ({ case_id: `P${id}`, attributes: { Budget: String(1000 * id), "Actual cost": String(spent(id)) }, events: [{ activity: 0, timestamp: day(id, 0) }] })), ["Plan"]));

  it("are told by their share of it, a small one before a large one", () => {
    // The first is 80% over, the twentieth 12%, the fifth exactly a tenth, the others 5%.
    const amounts = amountsOf((id) => id === 1 ? 1800 : id === 20 ? 22_400 : id === 5 ? 5500 : 1050 * id), plan = againstPlan(amounts, chosenAmount(amounts, [])!)!;
    expect(plan.far).toEqual({ past: true, cases: [0, 19, 4] });
    expect(caseAgainstPlan(amounts, plan, 0)).toEqual({ planned: 1000, actual: 1800 });
  });

  it("are not looked for in codes and moments", () => {
    const amounts = wholly(caseAmountSlices(ids.map((id): Trace => ({ case_id: String(id), events: [0, 1, 2].map((activity) => ({ activity, timestamp: day(id, activity), attributes: { Operation: `00${activity + 1}0`, ROOM: String(100 + id + activity), updated_at: String(1740742200 + id * activity), Scrap: String(id % (activity + 2)) } })) })), ["Saw", "Turn", "Test"]));
    expect([...new Set(amountOptions(amounts).map((option) => option.column.label))]).toEqual(["Scrap"]);
  });

  it("fall short where all together came to less", () => {
    const amounts = amountsOf((id) => id === 3 ? 600 : id === 4 ? 6000 : 950 * id), plan = againstPlan(amounts, chosenAmount(amounts, [])!)!;
    expect(plan.far).toEqual({ past: false, cases: [2] });
  });
});
