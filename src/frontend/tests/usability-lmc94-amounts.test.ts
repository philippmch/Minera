// Round LM-C94: what a log's cases are worth, added up by value, by group and in the report.
import { describe, expect, it } from "vitest";

import { attributeBreakdowns, breakdownTable } from "../src/attribute-breakdown";
import { amountFigures, amountKind, amountText, caseAmountSlices, chosenAmount, joinAmounts, pickAmount } from "../src/case-amounts";
import { compareCases, comparisonSentences, comparisonTables } from "../src/compare";
import { casesOfLogSlices } from "../src/flat-cases";
import { groupOverview, overviewTables } from "../src/group-overview";
import { wholly } from "../src/slices";
import type { Trace } from "../src/types";

const at = (day: number, hour = 8) => new Date(Date.UTC(2025, 0, 1 + day, hour)).toISOString();
type Cells = Record<string, string>;
const trace = (id: string, day: number, events: [number, Cells][], attributes?: Cells): Trace => ({ case_id: id, ...(attributes ? { attributes } : {}), events: events.map(([activity, attributes], hour) => ({ activity, timestamp: at(day, 8 + hour), attributes })) }) as unknown as Trace;
const amountsOf = (traces: Trace[]) => wholly(caseAmountSlices(traces));
const calendar = (from: number, to: number) => (to - from) / 1000;

/** 40 orders of two regions; an order's amount stands on each of its rows. */
const orders = Array.from({ length: 40 }, (_, index) => { const cells = { Region: index % 4 ? "North" : "South", "Order value": String(index % 4 ? 100 + index : 1000.5), "Order no": String(7000 + index), Priority: String(1 + index % 3) }; return trace(`o${index}`, index, [[0, cells], [1, cells]]); });
const SOUTH = 10 * 1000.5, NORTH = Array.from({ length: 40 }, (_, index) => index % 4 ? 100 + index : 0).reduce((sum, value) => sum + value, 0);

describe("round LM-C94: which column is the amount", () => {
  it("is told by its name, in several languages, not where adding up says nothing", () => {
    for (const name of ["Amount", "case:AMOUNT_REQ", "Betrag (EUR)", "Rechnungsbetrag", "NetValue", "Order value", "Line total", "totalPaymentAmount", "Montant", "Cost"]) expect([name, amountKind(name)]).toEqual([name, 2]);
    for (const name of ["Quantity", "Bestellmenge", "Qty"]) expect([name, amountKind(name)]).toEqual([name, 1]);
    for (const name of ["Unit price", "Einzelpreis", "Discount %", "Cost code", "Invoice number", "Average cost", "MonthlyCost", "Postal code", "Priority"]) expect([name, amountKind(name)]).toEqual([name, null]);
    expect(amountKind("rejects")).toBe(0);
  });

  it("counts an amount written on every row once a case", () => {
    const amounts = amountsOf(orders);
    expect(amounts.columns.map(({ id, likely, added }) => [id, likely, added])).toEqual([["event:Order value", "last", null]]);
    expect(amountFigures(chosenAmount(amounts, [])!.values)).toMatchObject({ cases: 40, total: SOUTH + NORTH });
  });

  it("adds up costs of steps and several payments, and takes the last of an amount that is changed", () => {
    const costs = [1, 2, 3].map((id) => trace(`c${id}`, id, [[0, { Cost: "50" }], [1, { Cost: String(100 * id) }], [2, { Cost: "10" }]]));
    expect(chosenAmount(amountsOf(costs), [])).toMatchObject({ how: "added", values: Float64Array.from([160, 260, 360]) });
    const fines = [1, 2, 3].map((id) => trace(`f${id}`, id, [[0, { amount: "35" }], [1, {}], [2, { amount: "71.5" }], [3, { Payment: "20" }], [3, { Payment: String(id) }]]));
    const fees = [1, 2, 3].map((id) => trace(`r${id}`, id, [[0, {}], ...Array.from({ length: id }, (): [number, Cells] => [1, { "Reminder fee": "5.00" }]), [2, {}]]));
    expect(chosenAmount(amountsOf(fees), [])).toMatchObject({ how: "added", values: Float64Array.from([5, 10, 15]) });
    const amounts = amountsOf(fines), of = (id: string) => amounts.columns.find((column) => column.id === id);
    expect(of("event:amount")).toMatchObject({ likely: "last", last: Float64Array.from([71.5, 71.5, 71.5]) });
    expect(of("event:Payment")).toMatchObject({ likely: "added", added: Float64Array.from([21, 22, 23]) });
  });

  it("adds nothing up across currencies unless asked to", () => {
    const mixed = orders.map((item, index) => ({ ...item, attributes: { Currency: index % 2 ? "EUR" : "USD" } }) as unknown as Trace), amounts = amountsOf(mixed);
    expect(amounts.currencies).toEqual(["EUR", "USD"]);
    expect(chosenAmount(amounts, [])).toBeNull();
    expect(chosenAmount(amounts, [{ ids: ["event:Order value"], how: "last" }])).not.toBeNull();
    expect(chosenAmount(amountsOf(mixed.filter((_, index) => index % 2)), [])).not.toBeNull();
  });

  it("keeps what was picked, and none when none was", () => {
    const amounts = amountsOf(orders);
    pickAmount({ ids: amounts.columns.map((column) => column.id), how: null });
    expect(chosenAmount(amounts)).toBeNull();
    pickAmount({ ids: ["event:Order value"], how: "last" });
    expect(chosenAmount(amounts)?.label).toBe("Order value");
  });

  it("joins two logs' amounts, and writes them short", () => {
    const amounts = amountsOf(orders), both = joinAmounts(amounts, amounts);
    expect(amountFigures(both.columns[0].last)).toMatchObject({ cases: 80, total: 2 * (SOUTH + NORTH) });
    expect(joinAmounts(amounts, undefined).columns).toEqual([]);
    expect([4078009.58, 261.3, 35, 0.123, NaN].map(amountText)).toEqual(["4,078,010", "261.30", "35", "0.12", "–"]);
  });
});

describe("round LM-C94: the amounts beside the cases", () => {
  const table = wholly(casesOfLogSlices(orders, ["Order", "Ship"])), amount = chosenAmount(table.amounts, [])!;
  const south = (index: number) => index % 4 === 0;

  it("are added up for each value, with their share", () => {
    const [region] = attributeBreakdowns(orders, { key: "Region", amounts: amount.values });
    expect(region.values.map((row) => [row.label, row.amount])).toEqual([["North", { total: NORTH, cases: 30 }], ["South", { total: SOUTH, cases: 10 }]]);
    const sheet = breakdownTable(region, 40, null, undefined, { label: "Order value", total: NORTH + SOUTH });
    expect(sheet.columns.slice(-3).map((column) => column.header)).toEqual(["Order value, total", "Share of Order value", "Order value, average case"]);
    expect([...sheet.rows][1].slice(-3)).toEqual([SOUTH, SOUTH / (NORTH + SOUTH), 1000.5]);
    expect(breakdownTable(region, 40).columns).toHaveLength(6);
  });

  it("are told of two groups when a typical case differs", () => {
    const names = [{ short: "South", words: "cases with South" }, { short: "The others", words: "the other cases" }] as const;
    const compared = compareCases(table, Uint8Array.from(orders, (_, index) => south(index) ? 1 : 2), calendar, [], amount)!;
    expect(compared.amount).toMatchObject({ label: "Order value", apart: true, groups: [{ total: SOUTH, cases: 10 }, { total: NORTH, cases: 30 }] });
    const said = comparisonSentences(compared, names, { duration: String, share: String }).map((line) => line.map((run) => typeof run === "string" ? run : run.b).join(""));
    expect(said).toContain("Order value of a typical case: 1,001, 120 for the other cases.");
    expect([...comparisonTables(compared, names)[0].rows].slice(-3)[0]).toEqual(["Order value, total", SOUTH, NORTH]);
  });

  it("are added up for each group side by side", () => {
    const group = (id: string, holds: (index: number) => boolean) => ({ id, name: { short: id, words: id }, holds });
    const overview = groupOverview(table, [group("South", south), group("North", (index) => !south(index))], calendar, false, { amount })!;
    const [sheet] = overviewTables(overview, "Region");
    expect([...sheet.rows].map((row) => [row[0], row.at(-3)]).sort()).toEqual([["All cases", NORTH + SOUTH], ["North", NORTH], ["South", SOUTH]]);
  });
});
