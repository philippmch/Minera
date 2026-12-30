// Round LM-C317: steps named as programs name them, requests for leave, decisions told as such, times in two heaps, ends that are an error.
import { describe, expect, it } from "vitest";
import { suggestCsvColumns } from "../src/app-logic";
import { compareMedians } from "../src/attribute-breakdown";
import { caseDateSlices } from "../src/case-dates";
import { codeWords, codeWordsText, fileWithCodeWords } from "../src/code-words";
import { shortColumnNames } from "../src/column-paths";
import { UTC_CLOCK } from "../src/log-clock";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { dateStepColumns, milestoneText } from "../src/csv-milestones";
import { plainText } from "../src/log-parts";
import { inShort, reportSections } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { resultsBySlices, resultsSentence, stepsAreResults } from "../src/results-by";
import { sharedBeginnings, withoutBeginning } from "../src/shared-beginnings";
import { wholly } from "../src/slices";
import { stepStartNamed } from "../src/step-durations";
import { badResultCases, stepResultsSentence, stepResultsTable } from "../src/step-results";
import type { MineraExport, Trace } from "../src/types";

const BEGIN = Date.parse("2025-03-03T08:00:00Z"), when = (hours: number) => new Date(BEGIN + hours * 3_600_000).toISOString();
type Row = readonly [step: number, hours: number, who?: string | null, columns?: Record<string, string>];
const logOf = (cases: readonly (readonly Row[])[]) => cases.map((rows, id) => ({ case_id: `C${id}`, attributes: {}, events: rows.map(([activity, hours, who = null, attributes = {}]) => ({ activity, resource: who, timestamp: when(id * 2 + hours), attributes })) })) as unknown as Trace[];
/** What the report says of a log. */
function report(steps: readonly string[], traces: Trace[]) {
  const paths = new Map<string, number>(), all = traces.flatMap(({ events }) => events), count = (test: (trace: Trace) => boolean) => traces.filter(test).length;
  for (const { events } of traces) { const path = events.map(({ activity }) => activity).join(); paths.set(path, (paths.get(path) ?? 0) + 1); }
  const data = { dataset: "log.csv", trace_count: traces.length, event_count: all.length, traces, resources: { resources: [] }, performance: { timed_traces: traces.length, edges: [] }, edges: [],
    activities: steps.map((name, step) => ({ name, count: all.filter(({ activity }) => activity === step).length, start_count: count(({ events }) => events[0].activity === step), end_count: count(({ events }) => events.at(-1)!.activity === step), rework_cases: 0 })),
    variants: [...paths].sort(([, a], [, b]) => b - a).map(([path, cases]) => ({ activities: path.split(",").map(Number), count: cases })) } as unknown as MineraExport;
  const found = wholly(reportFindingSlices({ data, traces, logSpan: null, working: { on: false, text: "" }, map: null, mapNote: null } as never)), sections = reportSections(found);
  const blocks = (id: string) => sections.find((section) => section.id === id)?.blocks ?? [];
  return { first: inShort(found).shown.map(({ text }) => plainText(text)), summary: blocks("summary").flatMap((block) => block.kind === "list" ? block.items.map(plainText) : []), steps: blocks("steps"), all: sections.flatMap(({ blocks }) => blocks.flatMap((block) => block.kind === "list" ? block.items.map(plainText) : [])) };
}
const read = (values: readonly string[]) => { const found = sharedBeginnings(values); return found && values.map((value) => withoutBeginning(value, found)); };

describe("round LM-C317: steps that all begin alike", () => {
  it("are called by what tells them apart", () => {
    expect(read(["com.example.order.placed", "com.example.order.paid", "com.example.order.shipped"])).toEqual(["Placed", "Paid", "Shipped"]);
    expect(read(["com.acme.sales.order.placed.v1", "com.acme.sales.order.paid.v2", "com.acme.billing.payment.declined.v1"])).toEqual(["Order placed", "Order paid", "Payment declined"]);
    expect(read(["ORDER_STATUS_IN_TRANSIT", "ORDER_STATUS_DELIVERED", "ORDER_STATUS_NEW"])).toEqual(["In transit", "Delivered", "New"]);
    expect(read(["com.acme.events.OrderPlacedEvent", "com.acme.events.OrderShippedEvent", "com.acme.events.SKUCreatedEvent"])).toEqual(["Order placed", "Order shipped", "SKU created"]);
  });
  it("keep their names where these do not begin alike, are few, or would be the same", () => {
    expect(read(["order.placed", "payment.received", "parcel.sent"])).toBeNull();
    expect(read(["com.acme.order.placed", "com.acme.order.paid"])).toBeNull();
    expect(read(["Order placed", "Order paid", "Order sent"])).toBeNull();
    expect(read(["order.placed", "order.paid", "order.sent"])).toBeNull();
    expect(read(["ORDER_NEW", "ORDER_PAID", "ORDER_SENT"])).toBeNull();
    expect(read(["APPROVED_BY_A", "REJECTED_BY_A", "SENT_TO_B"])).toBeNull();
    // Without the service both would be "Order created": it stays.
    expect(read(["com.acme.shop.order.created", "com.acme.stock.order.created", "com.acme.shop.order.sent"])).toEqual(["Shop order created", "Stock order created", "Shop order sent"]);
    // Another form of the same step is the same step.
    expect(read(["com.acme.order.placed.v1", "com.acme.order.placed.v2", "com.acme.order.paid.v1"])).toEqual(["Placed", "Placed", "Paid"]);
    expect(withoutBeginning("manual entry", sharedBeginnings(["com.example.order.placed", "com.example.order.paid", "com.example.order.shipped"])!)).toBe("manual entry");
    expect(withoutBeginning("org.partner.invoice.sent", sharedBeginnings(["com.example.order.placed", "com.example.order.paid", "com.example.order.shipped"])!)).toBe("org.partner.invoice.sent");
  });
  const KINDS = ["com.acme.sales.order.placed.v1", "com.acme.billing.payment.captured.v1", "com.acme.logistics.shipment.dispatched.v1"];
  const events = (kinds: readonly string[]) => Array.from({ length: 40 }, (_, order) => kinds.map((kind, step) => [`e-${order}-${step}`, kind, when(order * 5 + step * 7), `ORD-${1000 + order}`])).flat();
  const table = (rows: readonly (readonly string[])[]) => [["event_id", "event_type", "event_time", "order_id"], ...rows].map((row) => row.join(",")).join("\n");
  it("are taken as the steps of a file, and the note says how to have the whole names", async () => {
    const text = table(events(KINDS)), opened = await fileWithCodeWords(new File([text], "kafka.csv"), text, false), [names, ...cells] = (await opened!.text()).trim().split("\n").map((line) => line.split(","));
    expect(names.at(-1)).toBe("event_type (in words)");
    expect(cells.slice(0, 3).map((row) => row.at(-1))).toEqual(["Order placed", "Payment captured", "Shipment dispatched"]);
    expect(guessedCsvRoles(names, cells)).toMatchObject({ caseColumn: "order_id", activityColumn: "event_type (in words)", timestampColumn: "event_time" });
    expect(codeWordsText(opened)).toBe("The steps in “event_type” are written as programs name them (“com.acme.sales.order.placed.v1”). They are called by what tells them apart, as “event_type (in words)” (“Order placed”, “Payment captured”, “Shipment dispatched”). To see the whole names instead, choose “event_type” as the activity.");
    expect(codeWords(names, cells)).toBeNull();
  });
  it("are the steps again where the log was saved as CSV and is opened again", () => {
    expect(suggestCsvColumns(["key", "event_type (in words)", "timestamp", "partition", "event_type"])).toMatchObject({ activityColumn: "event_type (in words)" });
    expect(suggestCsvColumns(["key", "notes (in words)", "timestamp", "event"]).activityColumn).toBe("event");
    const saved = events(KINDS).map(([id, kind, time, order], at) => [order, ["Order placed", "Payment captured", "Shipment dispatched"][at % 3], time, id, kind]);
    expect(guessedCsvRoles(["order_id", "event_type (in words)", "timestamp", "event_id", "event_type"], saved)).toMatchObject({ caseColumn: "order_id", activityColumn: "event_type (in words)", timestampColumn: "timestamp" });
  });
  it("are left as they are where a name further down the file begins otherwise", async () => {
    const rows = events(KINDS), text = table(rows), whole = `${text}\n${table([["e-x", "Manual correction", when(900), "ORD-1"]]).split("\n")[1]}`;
    expect(await fileWithCodeWords(new File([whole], "kafka.csv"), text, true)).toBeNull();
  });
});

describe("round LM-C317: columns", () => {
  it("are not called “$browser”", () => {
    expect(shortColumnNames(["event", "properties.$browser", "properties.$city", "properties.plan"], true)).toEqual(["event", "browser", "city", "plan"]);
  });
  it("say when somebody was asked for a yes", () => {
    for (const name of ["Date-Time Sent for Approval", "Submitted for review", "assigned_to_approver"]) expect([name, stepStartNamed(name)]).toEqual([name, true]);
    for (const name of ["Sent", "Approval date", "Last Date-Time Modified", "Sent for free"]) expect([name, stepStartNamed(name)]).toEqual([name, false]);
  });
});

describe("round LM-C317: requests for leave", () => {
  const day = (at: number) => when(at * 24).slice(0, 10).split("-").reverse().join("."), names = ["Personalnummer", "Abwesenheitsart", "Von", "Bis", "Tage", "Beantragt am", "Entschieden am", "Status"];
  /** Each asks `ahead` days before. */
  const rows = (ahead: number, kinds = ["Urlaub", "Sonderurlaub", "Bildungsurlaub"]) => Array.from({ length: 60 }, (_, at) => [String(4000 + at % 23), kinds[at % 3], day(40 + at * 3), day(44 + at * 3 + at % 4), String(3 + at % 4), day(40 + at * 3 - ahead - at % 9), day(42 + at * 3 - ahead - at % 9 + at % 5), at % 6 ? "Genehmigt" : "Abgelehnt"]);
  it("are cases of their own, from when they are made to when they are answered", () => {
    const found = dateStepColumns(names, rows(20))!;
    expect(found).toMatchObject({ caseColumn: null, likely: true, eachRow: true });
    expect(found.dates.filter(({ step }) => step).map(({ name }) => name)).toEqual(["Beantragt am", "Entschieden am"]);
    expect(milestoneText(found, ["Beantragt am", "Entschieden am"], {}, undefined, false, undefined, true)).toContain("“Von”, “Bis” (the days asked for, no step)");
  });
  it("are none where the table is of something else, or is made afterwards", () => {
    const asked = (table: readonly string[][], header = names) => dateStepColumns(header, table)?.dates.some((date) => date.asked) ?? false;
    expect(asked(rows(20))).toBe(true);
    expect(asked(rows(20, ["Kran", "Bagger", "Walze"]), names.map((name) => name === "Abwesenheitsart" ? "Geraet" : name))).toBe(false);
    expect(asked(rows(-12))).toBe(false);
  });
});

describe("round LM-C317: decisions", () => {
  const STEPS = ["Request", "Manager approval", "Budget approval", "Order"];
  /** 240 requests: `who` of three turns one in three down at the budget, the others one in twenty; it is asked for again then. */
  const requests = (action: (bad: boolean) => string) => logOf(Array.from({ length: 240 }, (_, at) => { const who = ["MKELLER", "JDOE", "ASMITH"][at % 3], bad = who === "MKELLER" ? at % 9 === 0 : at % 60 === 1;
    return [[0, 0, "WEB"], [1, 4, "BOSS", { Action: "Approved" }], [2, 9, who, { Action: action(bad) }], ...(bad ? [[2, 40, who, { Action: action(false) }]] as Row[] : []), [3, 50, "WEB"]] as Row[]; }));
  const said = (bad: string) => report(STEPS, requests((no) => no ? bad : "Approved"));
  it("are turned down, and do not go wrong", () => {
    const { summary, steps } = said("Rejected"), line = summary.find((item) => item.includes("(by their “Action”)"))!;
    expect(line).toMatch(/^\d+% of the cases are never turned down \(by their “Action”\); “Budget approval” is turned down most often, in \d+% of its \d+ times \(“Rejected”\)\.$/);
    expect(JSON.stringify(steps)).toContain('"Turned down"');
    const failed = said("Failed");
    expect(failed.summary.find((item) => item.includes("(by their “Action”)"))).toContain("go well at every step");
    expect(JSON.stringify(failed.steps)).not.toContain('"Turned down"');
  });
  it("have a table and a name for their cases that say so", () => {
    const steps = [{ step: 0, times: 100, bad: 12, worst: "Rejected", worstTimes: 12, cases: 90, firstBad: 10 }, { step: 1, times: 80, bad: 0, worst: null, worstTimes: 0, cases: 80, firstBad: 0 }], found = { column: "Action", steps, cases: 90, bad: Array.from({ length: 10 }, (_, at) => at) };
    expect(badResultCases(found)).toBe("cases turned down at least once");
    expect(stepResultsTable(found, STEPS).columns.map(({ header }) => header)).toContain("Turned down");
    // One that failed among them, and nothing is said of a no.
    const mixed = { ...found, steps: [{ ...steps[0], worstTimes: 9 }, steps[1]] };
    expect(badResultCases(mixed)).toBe("cases with a bad Action");
    expect(plainText(stepResultsSentence(mixed, STEPS))).toContain("goes wrong most often");
  });
  it("are no result of a step where they are how the whole case ended", () => {
    const traces = logOf(Array.from({ length: 200 }, (_, at) => { const Status = at % 5 ? "Approved" : "Rejected"; return [[0, 0, null, { Status }], [1, 10 + at % 7, null, { Status }]] as Row[]; }));
    expect(report(["Requested", "Decided"], traces).summary.filter((item) => /at every step|never turned down/.test(item))).toEqual([]);
  });
  it("are told by who makes them where they are the steps", () => {
    const names = ["Created", "Approved", "Rejected"];
    expect(stepsAreResults(names)).toBe(true);
    expect(stepsAreResults(["Erstellt", "Genehmigt", "Abgelehnt"])).toBe(true);
    const traces = logOf(Array.from({ length: 300 }, (_, at) => [[0, 0, "WEB", { Approver: ["A", "B", "C"][at % 3] }], [at % 3 === 0 ? at % 2 ? 2 : 1 : at % 25 === 1 ? 2 : 1, 5, null, { Approver: ["A", "B", "C"][at % 3] }]] as Row[]));
    const [first] = wholly(resultsBySlices(traces, names));
    expect(plainText(resultsSentence(first))).toMatch(/^50% of the 100 decisions with Approver “A” are “Rejected”, \d+% of the 200 others\.$/);
  });
});

describe("round LM-C317: a result that also makes cases longer", () => {
  /** 600 units: 25% of the functional tests with one fixture fail, 7% of the others; what fails is reworked hours later. Few fail elsewhere. */
  const STEPS = ["ICT", "Functional Test", "Visual Inspection", "Packing", "Rework"], tried = [0, 0, 0, 0, 0];
  const units = logOf(Array.from({ length: 600 }, (_, item) => {
    const rows: Row[] = [], fixture = item * 7 % 4; let at = 0;
    const test = (step: number, bad: boolean, columns: Record<string, string> = {}) => { rows.push([step, at += 0.4 + item % 5 * 0.08, null, { Result: bad ? "FAIL" : "PASS", ...columns }]); if (bad) { rows.push([4, at += 3.5 + item % 7 * 0.2]); rows.push([step, at += 0.6, null, { Result: "PASS", ...columns }]); } };
    test(0, item % 37 === 0); test(1, ++tried[fixture] % (fixture === 2 ? 4 : 14) === 0, { Fixture: `FX-${fixture + 1}` }); test(2, item % 41 === 0); rows.push([3, at + 0.5 + item % 3 * 0.1]);
    return rows; }));
  const { summary, first } = report(STEPS, units);
  it("is told once, not also by the wait after it", () => {
    expect(summary.filter((item) => item.includes("“FAIL” take longer"))).toHaveLength(1);
    expect(summary.filter((item) => item.includes("“FAIL”") && item.includes("typically wait"))).toEqual([]);
  });
  it("has what it goes with among the first lines", () => {
    const at = (words: string) => first.findIndex((item) => item.includes(words));
    expect(at("“FX-3”")).toBeGreaterThanOrEqual(0);
    expect(at("“FX-3”")).toBeLessThan(at("“FAIL” take longer"));
  });
});

describe("round LM-C317: times in two heaps", () => {
  const sorted = (values: number[]) => Float64Array.from(values).sort();
  /** `opened` of 100 take an hour and more, the others seconds. */
  const mails = (count: number, opened: number, times = 1) => Array.from({ length: count }, (_, at) => at % 100 < opened ? 3600 * times + at * 7 % 1900 : 3 + at * 13 % 40 / 10);
  it("are not told as quicker for a middle one on the other side of the gap", () => {
    const own = mails(2000, 46), others = mails(6000, 54);
    expect(compareMedians(sorted([...own, ...others]), sorted(own), 1)).toBeNull();
  });
  it("are where both are the wait for the same step, over the night or not", () => {
    const waits = (count: number, late: number) => mails(count, late).map((time) => time >= 3600 ? 15 * 3600 + time : 2 * 3600 + time * 300);
    const own = waits(2000, 54), others = waits(6000, 46);
    expect(compareMedians(sorted([...own, ...others]), sorted(own), 1)).toMatchObject({ cases: 2000 });
  });
  it("are where the values lie apart", () => {
    const own = mails(2000, 20), others = mails(6000, 80);
    expect(compareMedians(sorted([...own, ...others]), sorted(own), 1)).toMatchObject({ cases: 2000 });
  });
});

describe("round LM-C317: a due date of each row", () => {
  /** Approvals, each due a week after it was asked for: who is turned down asks again, and that one is due later. `moves`: the due date of the case alone. */
  const approvals = (own: boolean) => logOf(Array.from({ length: 300 }, (_, at) => { const wait = 5 + at % 20, due = (asked: number) => ({ "Due Date": when(at * 2 + (own ? asked : 0) + 168).slice(0, 10) });
    return at % 5 ? [[0, wait, null, due(0)]] as Row[] : [[1, wait, null, due(0)], [0, wait + 60, null, due(wait + 48)]] as Row[]; }));
  const table = (traces: Trace[]) => wholly(caseDateSlices(traces, UTC_CLOCK, Float64Array.from(traces, ({ events }) => Date.parse(events[0].timestamp!))));
  it("is known as such, and is not how far ahead a case began", () => {
    expect([...table(approvals(true)).values()].map(({ label, each }) => [label, each])).toEqual([["Due Date", true]]);
    expect([...table(approvals(false)).values()].map(({ label, each }) => [label, each])).toEqual([["Due Date", undefined]]);
    expect(report(["Approved", "Rejected"], approvals(true)).all.filter((item) => item.includes("whose “Due Date” is"))).toEqual([]);
  });
});

describe("round LM-C317: how far cases get", () => {
  const SIGN_UP = ["Page viewed", "Signed up", "Mail confirmed", "Payment entered", "Project created", "Checkout Error"];
  it("does not count those an error stopped among them", () => {
    // Of 1,000, all leave off along the way; 60 of those that pay are stopped by an error.
    const traces = logOf(Array.from({ length: 1000 }, (_, at) => { const place = at * 617 % 1000, far = place < 300 ? 0 : place < 500 ? 1 : place < 660 ? 2 : 3, own: Row[] = Array.from({ length: far + 1 }, (_, step) => [step, step * 0.2] as Row); if (far === 3) own.push([place < 720 ? 5 : 4, 1]); return own; }));
    const line = report(SIGN_UP, traces).summary.find((item) => item.includes("leave off on the way"))!;
    expect(line).toMatch(/^280 of 1,000 cases \(28%\) get to “Project created”, 60 end with “Checkout Error”; the others leave off on the way/);
  });
});
