// Round LM-C97: the side of an amount written with it ("1,204.00 Dr"), what was planned beside what it came to, and the
// cases behind a path or a step of the Process map.
import { describe, expect, it } from "vitest";

import { againstPlan, againstWords, amountFigures, amountHeader, amountOptions, caseAmountSlices, chosenAmount, joinAmounts, otherSide } from "../src/case-amounts";
import { tiedUpSlices } from "../src/case-worth";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { amountColumns, amountsText, fileWithPlainAmounts, readAmounts } from "../src/csv-amounts";
import { comesBack } from "../src/csv-visits";
import { casesOfLogSlices } from "../src/flat-cases";
import { casesOnMapSlices, mapCasesTable, orderedCases, worthOfCases } from "../src/map-cases";
import { wholly } from "../src/slices";
import { findStartSource } from "../src/step-durations";
import { END, START, type Trace } from "../src/types";

type Cells = Record<string, string>;
const NAMES = ["Order", "Approve", "Pay", "Note"];
const ids = Array.from({ length: 20 }, (_, at) => at + 1), SUM = 210;
const total = (values: Float64Array) => amountFigures(values).total;
const trace = (id: number, events: [number, Cells, number?][], attributes?: Cells): Trace => ({ case_id: String(id), attributes, events: events.map(([activity, own, hour], at) => ({ activity, timestamp: new Date(Date.UTC(2025, 0, 1 + id, 8) + (hour ?? at) * 3_600_000).toISOString(), attributes: own })) }) as unknown as Trace;
const amountsOf = (traces: Trace[]) => wholly(caseAmountSlices(traces, NAMES));
const opened = async (text: string, name = "ledger.csv") => { const file = await fileWithPlainAmounts(new File([text], name), text, false); return { file, lines: file ? (await file.text()).trim().split("\n") : null }; };

describe("round LM-C97: an amount's side written with it", () => {
  it("goes to a column of its own; a balance is above or below nothing", async () => {
    const { file, lines } = await opened('Loan,Date,What,Amount,Balance\nL1,2025-01-01,Disbursed,"5,00,000.00 Dr","5,00,000.00 Dr"\nL1,2025-02-01,EMI,"5,00,100.00 Cr",100.00 Cr\nL1,2025-02-02,Refund,100.00 Dr,0.00\nL2,2025-02-03,Disbursed,50.00 Dr,50.00 Dr\n');
    expect(lines).toEqual(["Loan,Date,What,Amount,Balance,Amount Dr/Cr", "L1,2025-01-01,Disbursed,500000.00,500000.00,Dr", "L1,2025-02-01,EMI,500100.00,-100.00,Cr", "L1,2025-02-02,Refund,100.00,0.00,Dr", "L2,2025-02-03,Disbursed,50.00,50.00,Dr"]);
    expect(amountsText(readAmounts(file))).toMatch(/Which side each “Amount” is on \(Dr or Cr\) stands in “Amount Dr\/Cr”\. A “Balance” with “Cr” is below nothing\.$/);
  });

  it("is read in brackets, ahead of the number, and where only one side is written", async () => {
    expect((await opened("Ref,Amount\nA,100.00(Dr)\nB,40.50 (Cr)\n")).lines).toEqual(["Ref,Amount,Amount Dr/Cr", "A,100.00,Dr", "B,40.50,Cr"]);
    expect((await opened("Ref,Amount\nA,Dr. 100\nB,Cr. 40\nC\n")).lines).toEqual(["Ref,Amount,Amount Dr/Cr", "A,100,Dr", "B,40,Cr", "C"]);
    expect((await opened('Ref,Amount\nA,"1,100.00"\nB,"1,040.50CR"\nC,0.00\nD,\n')).lines).toEqual(["Ref,Amount,Amount DR/CR", "A,1100.00,DR", "B,1040.50,CR", "C,0.00,", "D,,"]);
    expect((await opened("Beleg;Betrag\nA;1.204,00 S\nB;50,00 H\n")).lines).toEqual(["Beleg;Betrag;Betrag S/H", "A;1204.00;S", "B;50.00;H"]);
  });

  it("is not seen in crores, seats and words", () => {
    const read = (name: string, cells: string[]) => amountColumns([name], cells.map((cell) => [cell]), ",")[0];
    expect(read("Deal value", ["₹ 4.5 Cr", "₹ 0.8 Cr"])).toMatchObject({ scaled: true });
    expect(read("Deal value", ["₹ 4.5 Cr", "₹ 0.8 Cr"]).sides).toBeUndefined();
    expect(read("Seat", ["12C", "14D"])).toBeUndefined();
    expect(read("Doctor", ["Dr Miller 2", "Dr Smith"])).toBeUndefined();
    // Both sides, and amounts on neither: which they are on nobody knows.
    expect(read("Amount", ["100.00 Dr", "40.00 Cr", "20.00"])).toBeUndefined();
  });

  it("tells the money of each side apart, for its own column alone", () => {
    const traces = ids.map((id) => trace(id, [[0, { Amount: String(100 * id), "Amount Dr/Cr": "Dr", Balance: String(100.5 * id), Fee: "5" }], [2, { Amount: String(90 * id), "Amount Dr/Cr": "Cr", Balance: String(10 * id), Fee: String(id) }]]));
    const amounts = amountsOf(traces), amount = chosenAmount(amounts, [])!;
    expect([amount.label, total(amount.values), otherSide(amounts, amount)]).toEqual(["Amount (Dr)", 100 * SUM, { label: "Amount (Cr)", total: 90 * SUM, net: { label: "Dr less Cr", total: 10 * SUM } }]);
    expect(amounts.columns.find((column) => column.label === "Balance")!.sides).toBeUndefined();
    expect(amounts.columns.find((column) => column.label === "Fee")!.sides).toBeUndefined();
  });

  it("does not make a ledger's “Vorgang” its case", () => {
    const rows = ids.flatMap((id) => [[`RE-${3000 + id}`, "06.03.2025 09:00", "Rechnung gebucht", "10"], [`RE-${3000 + id}`, "09.03.2025 09:00", "Zahlung verbucht", "10"]]);
    expect(guessedCsvRoles(["Beleg", "Datum", "Vorgang", "Betrag"], rows)).toMatchObject({ caseColumn: "Beleg", activityColumn: "Vorgang", timestampColumn: "Datum" });
  });
});

describe("round LM-C97: a loan's account", () => {
  it("is a case, where a user's is not", () => {
    expect([comesBack("Loan Account No"), comesBack("Darlehenskonto"), comesBack("User account"), comesBack("Konto")]).toEqual([false, false, true, true]);
  });
});

describe("round LM-C97: planned beside actual", () => {
  // Budgets of 100 x id, spent in two parts: 110 x id for the even ones, 80 x id for the others; one has spent nothing yet.
  const spent = (id: number, part: 1 | 2) => (id % 2 ? [30, 50] : [50, 60])[part - 1] * id;
  const projects = ids.map((id) => trace(id, [[0, {}], ...(id === 20 ? [] : [[1, { Cost: String(spent(id, 1)) }], [2, { Cost: String(spent(id, 2)) }]] as [number, Cells][])], { Budget: String(100 * id) }));
  const actual = ids.filter((id) => id !== 20).reduce((sum, id) => sum + spent(id, 1) + spent(id, 2), 0);

  it("is a difference to add up, over the cases that have both", () => {
    const amounts = amountsOf(projects), budget = chosenAmount(amounts, [])!;
    expect(budget.label).toBe("Budget");
    expect(amountOptions(amounts).map((option) => option.words)).toEqual(["Budget", "Cost: the last one of each case", "Cost: all of a case added up", "Cost less Budget"]);
    const plan = againstPlan(amounts, budget)!;
    expect(plan).toMatchObject({ cases: 19, planned: 100 * (SUM - 20), actual, more: 9, less: 10, names: { planned: "Budget", actual: "Cost", difference: "Cost less Budget" } });
    const less = chosenAmount(amounts, [{ ids: [plan.id], how: "last" }])!;
    expect([less.label, less.difference, total(less.values), amountHeader(amounts, less)]).toEqual(["Cost less Budget", true, actual - 100 * (SUM - 20), "Cost less Budget"]);
    expect(againstPlan(amounts, less)).toEqual(plan);
    // It waits nowhere.
    expect(wholly(tiedUpSlices(wholly(casesOfLogSlices(projects, NAMES)), less))).toBeNull();
    expect(againstPlan(joinAmounts(amounts, amounts), budget)).toMatchObject({ cases: 38, actual: 2 * actual });
  });

  it("goes by what the names say of the same thing", () => {
    const pairs = (...names: string[]) => amountOptions(amountsOf(ids.map((id) => trace(id, [[0, {}], [1, {}]], Object.fromEntries(names.map((name, at) => [name, String(100 * id + at * 7 * id + at)])))))).map((option) => option.words).filter((words) => words.includes(" less "));
    expect(pairs("Order value (EUR)", "Invoiced amount (EUR)")).toEqual(["Invoiced amount (EUR) less Order value (EUR)"]);
    expect(pairs("Bestellwert", "Rechnungsbetrag")).toEqual(["Rechnungsbetrag less Bestellwert"]);
    expect(pairs("Plankosten", "Istkosten")).toEqual(["Istkosten less Plankosten"]);
    expect(pairs("Claimed amount", "Approved amount", "Paid amount")).toEqual(["Approved amount less Claimed amount", "Paid amount less Approved amount"]);
    expect(pairs("Planned labour cost", "Actual labour cost", "Actual travel cost")).toEqual(["Actual labour cost less Planned labour cost"]);
    expect(pairs("Estimated hours", "Actual hours")).toEqual(["Actual hours less Estimated hours"]);
    expect(pairs("Budget", "Revenue")).toEqual([]);
    expect(pairs("Amount", "Fee")).toEqual([]);
    expect(pairs("Planned cost", "Actual hours")).toEqual([]);
  });

  it("says how far apart they are", () => {
    expect([[100, 112], [100, 99.5], [100, 100], [10, 250], [0, 50], [200, 100]].map(([planned, actual]) => againstWords({ planned, actual }))).toEqual(["12% more", "under 1% less", "as much", "25 times as much", "50 more", "50% less"]);
  });
});

describe("round LM-C97: the cases behind a path or a step", () => {
  // Order, a note (hidden on the map), Approve id hours later; every fourth is approved twice, every fifth is never paid.
  const traces = ids.map((id) => trace(id, [[0, { Amount: String(1000 - 10 * id) }, 0], [3, {}, 1], [1, {}, 1 + id], ...(id % 4 ? [] : [[0, {}, 40], [1, {}, 90]] as [number, Cells, number][]), ...(id % 5 ? [[2, {}, 100]] as [number, Cells, number][] : [])]));
  const amount = chosenAmount(amountsOf(traces), []);
  const list = (source: number | null, target: number, options = {}) => wholly(casesOnMapSlices(traces, source, target, options));

  it("are found through the steps the map hides, with their longest wait", () => {
    expect(list(0, 1).cases.map((at) => at + 1)).toEqual([4, 8, 12, 16, 20]);
    const through = list(0, 1, { hidden: new Set([3]) });
    expect([through.cases.length, through.kind]).toEqual([20, "wait"]);
    expect([through.times[0] / 3600, through.times[3] / 3600]).toEqual([2, 50]);
    expect(orderedCases(through, null).slice(0, 3).map((at) => at + 1)).toEqual([4, 8, 12]);
    expect(orderedCases(through, amount).slice(0, 2).map((at) => at + 1)).toEqual([1, 2]);
    expect(worthOfCases(list(1, END), amount)).toMatchObject({ cases: 4, total: 4000 - 10 * 50 });
  });

  it("at a step stay until the next one, and to the end or from the start take the whole case", () => {
    const pay = list(null, 2);
    expect([pay.cases.length, pay.kind, pay.times.every((time) => Number.isNaN(time))]).toEqual([16, "stay", true]);
    expect(list(null, 1).times[0] / 3600).toBe(98);
    expect([list(START, 0).cases.length, list(1, END).cases.map((at) => at + 1), list(2, END).times[0] / 3600]).toEqual([20, [5, 10, 15, 20], 100]);
    expect(list(START, 0).kind).toBe("case");
  });

  it("are measured in working hours, and to the next step's start, as the card is", () => {
    expect(list(0, 1, { hidden: new Set([3]), measure: () => 7 }).times[0]).toBe(7);
    const started = ids.map((id) => ({ case_id: String(id), events: [[0, 0, 1], [1, 3, 3 + id]].map(([activity, from, to]) => ({ activity, timestamp: new Date(Date.UTC(2025, 0, id, to)).toISOString(), attributes: { "Start time": new Date(Date.UTC(2025, 0, id, from)).toISOString() } })) }) as unknown as Trace);
    const starts = findStartSource(started);
    expect(starts).not.toBeNull();
    expect(wholly(casesOnMapSlices(started, 0, 1, { starts })).times[4] / 3600).toBe(2);
    const step = wholly(casesOnMapSlices(started, null, 1, { starts }));
    expect([step.kind, step.times[4] / 3600]).toEqual(["takes", 5]);
  });

  it("go to a sheet in the order shown", () => {
    const through = list(0, 1, { hidden: new Set([3]) }), table = mapCasesTable(through, traces, orderedCases(through, amount), amount, "Cases", false);
    expect(table.columns.map((column) => column.header)).toEqual(["Case", "Wait (hours)", "Amount"]);
    expect([...table.rows][0]).toEqual(["1", 2, 990]);
    expect([...table.rows]).toHaveLength(20);
  });
});
