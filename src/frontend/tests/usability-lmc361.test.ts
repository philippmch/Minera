// Round LM-C361: what is due soon, lists with part payments and credit notes, and who has more overdue than last week.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { amountKind, chosenAmount, openAmount, type AmountColumn, type CaseAmounts } from "../src/case-amounts";
import { namedOutcome } from "../src/case-columns";
import { OpenAges } from "../src/components/OpenAges";
import { milestoneColumns } from "../src/csv-milestones";
import type { FlatCases } from "../src/flat-cases";
import { leftToPay } from "../src/left-to-pay";
import { UTC_CLOCK } from "../src/log-clock";
import { ageNames, ageTableSlices, ageWords, bandsFrom, BY_STEP, creditsText, dueSoonCases, dueSoonText, firstFrom, openAgeSlices, pastDue, pastDueText, type PastDue } from "../src/open-ages";
import { itemBeside } from "../src/open-items";
import { oldChoices, oldHeads, oldRows, oldSheet, oldSince, oldTitle, OLD_BY_STEP } from "../src/since-old";
import { showStillOpen } from "../src/still-open";
import { statedOpenIn } from "../src/stated-open";
import { wholly } from "../src/slices";
import type { Trace } from "../src/types";

const DAY = 86_400_000, END = Date.UTC(2026, 6, 13, 9), FROM = "due:case:Due date" as const, CUSTOMERS = ["Adler", "Birk", "Celik"];
/** Open invoices due so many days before 13 July 2026 (ahead: less), written 90 days before. */
const tableOf = (dues: readonly number[]): FlatCases => ({
  names: ["Invoice sent"], ids: dues.map((_, n) => `R${n}`), offsets: Int32Array.from({ length: dues.length + 1 }, (_, n) => n), steps: new Int32Array(dues.length), starts: null, ends: Float64Array.from(dues, () => END - 90 * DAY),
  dates: new Map([["case:Due date", { label: "Due date", at: Float64Array.from(dues, (due) => Date.UTC(2026, 6, 14 - due) - 1), named: true, begins: false, days: true }]]),
  columns: new Map([["case:Customer", { label: "Customer", values: CUSTOMERS, of: Uint8Array.from(dues, (_, n) => n % 3), tells: true }]]),
}) as unknown as FlatCases;
const everyOne = (list: readonly unknown[]) => list.map((_, index) => index), textOf = (said: readonly (string | { b: string })[] | null) => (said ?? []).map((run) => typeof run === "string" ? run : run.b).join("");
const agesOf = (dues: readonly number[]) => wholly(openAgeSlices(tableOf(dues), everyOne(dues), END, UTC_CLOCK));
const pastOf = (dues: readonly number[], worth: readonly number[] | null = null): PastDue => { const ages = agesOf(dues), table = wholly(ageTableSlices(ages, FROM, bandsFrom(ages, FROM), ageNames(BY_STEP, tableOf(dues), [], ages), worth)); return pastDue(ages, FROM, table, worth && "Amount (EUR)")!; };
const labels = (dues: readonly number[]) => bandsFrom(agesOf(dues), FROM).map(({ label }) => label);

describe("round LM-C361: what is due within the next days", () => {
  const LIST = [-20, -12, -9, -8, -7, -3, 0, 4, 40, 45];
  it("is a range of its own, today's among it", () => {
    expect(labels(LIST).slice(0, 2)).toEqual(["due in over 7 days", "due within 7 days"]);
    const past = pastOf(LIST, LIST.map(() => 10));
    expect(textOf(pastDueText(past))).toBe("3 of the 10 open cases are past their “Due date”, 2 of them by over 30 days: 30 of the 100 in “Amount (EUR)”.");
    expect(textOf(dueSoonText(past))).toBe("3 more are due within the next 7 days: 30 in “Amount (EUR)”.");
    expect(past.soon!.which).toEqual([4, 5, 6]);
    expect(dueSoonCases(past)).toBe("open cases whose “Due date” is within the next 7 days");
  });
  it("is the next 30 days where nothing is due in 7, and told where none is late", () => {
    expect(labels([-50, -60, -20, -25, 3, 9]).slice(0, 2)).toEqual(["due in over 30 days", "due within 30 days"]);
    const none = pastOf([-3, -5, -20, -30, -40]);
    expect(firstFrom(agesOf([-3, -5, -20, -30, -40]))).toBe(FROM);
    expect(textOf(pastDueText(none))).toBe("None of the 5 open cases is past its “Due date” yet.");
    expect(textOf(dueSoonText(none))).toContain("2 are due within the next 7 days");
    expect(ageWords(FROM, "due in over 7 days")).toBe("whose “Due date” is over 7 days ahead");
  });
  it("can be kept on Timing, beside those that are late", () => {
    const html = renderToStaticMarkup(createElement(OpenAges, { open: everyOne(LIST), cases: { table: tableOf(LIST), running: new Uint8Array(10).fill(1), end: END }, traces: LIST.map((_, n) => ({ case_id: `R${n}`, attributes: {}, events: [{ activity: 0, timestamp: "" }] })) as unknown as Trace[], clock: UTC_CLOCK, amount: null, small: true, onFilterCases: () => {} }));
    expect(html).toContain("due within the next 7 days");
    expect(html.match(/Keep these \d+/g)).toEqual(["Keep these 3", "Keep these 3"]);
  });
  it("says how much of what is late are credit notes", () => {
    const late = pastOf([3, 5, 9, -4, -20], [100, -40, 60, 70, 80]);
    expect(textOf(pastDueText(late))).toContain("120 of the 270");
    expect(creditsText(late)).toMatch(/^1 of those past it is below zero, such as credit notes.*40/);
    expect(creditsText(pastOf([3, 5, 9, -4, -20], [100, 40, 60, 70, -80]))).toBe("");
  });
});

describe("round LM-C361: open items with part payments", () => {
  const day = (time: number) => new Date(time).toISOString().slice(0, 10), item = (no: string, who: string, n: number, sum: string) => [no, who, day(END - (20 + n) * DAY), day(END - (n - 10) * DAY), sum];
  const HEAD = ["Invoice no", "Vendor", "Invoice date", "Due date", "Amount"], bills = Array.from({ length: 40 }, (_, n) => item(`${1000 + n}`, CUSTOMERS[n % 3], n, "100"));
  it("are read by the invoice where a payment stands under the same number", () => {
    const paid = bills.filter((_, n) => n % 4 === 0).map(([no, who, , due]) => [no, who, day(END - 2 * DAY), due, "-40"]), read = milestoneColumns(HEAD, [...bills, ...paid])!;
    expect(read.caseColumn).toBe("Invoice no");
    // A column that says which row is the payment gives the steps.
    expect(milestoneColumns([...HEAD, "Document type"], [...bills.map((row) => [...row, "Invoice"]), ...paid.map((row) => [...row, "Payment"])])).toBeNull();
  });
  it("keep two suppliers' bills of the same number apart", () => {
    const shared = Array.from({ length: 40 }, (_, n) => item(`${1000 + Math.floor(n / 2)}`, CUSTOMERS[n % 2], n, "100"));
    expect(itemBeside(HEAD, shared, "Invoice no")).toBe("Vendor");
    expect(milestoneColumns(HEAD, shared)).toMatchObject({ caseColumn: "Invoice no", beside: "Vendor" });
    // One customer's payments under the number of the invoice.
    expect(itemBeside(HEAD, [...bills, ...bills.slice(0, 20)], "Invoice no")).toBeNull();
  });
  it("are open as long as something is left to pay", async () => {
    const roles = { caseColumn: "InvoiceNumber", activityColumn: "Step", timestampColumn: "Date" }, rows = Array.from({ length: 40 }, (_, n) => `${n},Invoice,2026-06-${10 + n % 20},${100 + n},${n % 4 ? "0.00" : 50 + n}`);
    const found = await statedOpenIn(new File([["InvoiceNumber,Step,Date,Total,InvoiceAmountDue", ...rows].join("\n")], "invoices.csv"), ",", roles, END);
    expect(found).toMatchObject({ stated: "InvoiceAmountDue" });
    expect([...found!.ids].map(Number).sort((a, b) => a - b)).toEqual([0, 4, 8, 12, 16, 20, 24, 28, 32, 36]);
  });
});

describe("round LM-C361: what is added up of open invoices", () => {
  const column = (label: string, values: number[], more: Partial<AmountColumn> = {}): AmountColumn => ({ id: `case:${label}`, label, likely: "last", first: Float64Array.from(values), last: Float64Array.from(values), added: Float64Array.from(values), steps: null, ...more }) as unknown as AmountColumn;
  it("knows the column of what is left to pay", () => {
    for (const name of ["Open balance", "Outstanding GBP", "InvoiceAmountDue", "Restbetrag", "Reste à payer", "Offener Betrag (EUR)", "Balance due"]) expect(leftToPay(name), name).toBe(true);
    for (const name of ["Total", "Due date", "Opening balance", "Open", "Amount", "Outstanding issues"]) expect(leftToPay(name), name).toBe(false);
    expect(amountKind("InvoiceAmountDue")).toBe(2);
  });
  it("takes that, not the invoice's total, for the open ones alone, unless one is picked", () => {
    const amounts = { columns: [column("Total", [100, 200]), column("InvoiceAmountDue", [0, 50])], currencies: [] } as unknown as CaseAmounts, whole = chosenAmount(amounts, []);
    expect(whole?.label).toBe("Total");
    expect(openAmount(amounts, whole, [])?.label).toBe("InvoiceAmountDue");
    expect(openAmount(amounts, whole, [{ ids: ["case:Total"], how: "last" }])?.label).toBe("Total");
    expect(openAmount(amounts, whole, [{ ids: ["case:Another log's"], how: "last" }])?.label).toBe("InvoiceAmountDue");
    expect(openAmount({ ...amounts, columns: [column("Total", [100, 200])] } as CaseAmounts, whole, [])).toBe(whole);
  });
  it("is what comes of a case where it says which are open, not a reason of anything", () => {
    showStillOpen({ ids: ["R0"], until: [null], end: END, stated: "InvoiceAmountDue" });
    try { expect(namedOutcome("InvoiceAmountDue")).toBe(true); } finally { showStillOpen(null); }
    expect(namedOutcome("InvoiceAmountDue")).toBe(false);
  });
});

describe("round LM-C361: who has more overdue than last week", () => {
  const then = [2, 9, 40, -5, -3, 1], now = [9, 16, 47, 2, 4, 8], table = tableOf(now), bands = bandsFrom(agesOf(now), FROM), side = (dues: number[]) => ({ cases: everyOne(dues), ages: agesOf(dues).due![0].past });
  const old = oldSince("Due date", bands, side(then), side(now))!;
  it("counts them then and now by customer", () => {
    expect([old.then, old.now]).toEqual([[0, 1, 2, 5], [0, 1, 2, 3, 4, 5]]);
    expect(oldTitle(old)).toBe("Open cases past their “Due date”, then and now");
    expect(oldChoices(table, old).map(({ id }) => id)).toEqual(["case:Customer"]);
    const { rows, all } = oldRows(table, old, "case:Customer", null);
    expect(rows.map(({ name, then, now }) => [name, then, now])).toEqual([["Celik", 2, 2], ["Adler", 1, 2], ["Birk", 1, 2]]);
    expect([all.then, all.now]).toEqual([4, 6]);
    expect(rows[1].cases).toEqual([0, 3]);
  });
  it("says what they come to, and is a sheet of the workbook", () => {
    const amount = { id: "case:Amount", how: "last", label: "Amount", values: Float64Array.from([10, 20, 30, 40, 50, 60]) } as never, { all } = oldRows(table, old, "case:Customer", amount);
    expect(all.worth).toEqual([120, 210]);
    expect(oldHeads("Customer", "6 Jul", "13 Jul", amount)).toEqual(["Customer", "6 Jul", "13 Jul", "Change", "Amount, 6 Jul", "Amount, 13 Jul", "Change"]);
    const sheet = oldSheet(table, old, { id: "case:Customer", label: "Customer" }, "6 Jul", "13 Jul", amount);
    expect([...sheet.rows].at(-1)!.slice(0, 3)).toEqual(["All", 4, 6]);
    expect(sheet.columns).toHaveLength(5);
  });
  it("counts from where they are old where there is no such day, and by the step they stand at", () => {
    const ages = [{ from: 0, to: 30 * 86_400, label: "up to 30 days" }, { from: 30 * 86_400, to: Infinity, label: "over 30 days" }], at = (days: number[]) => ({ cases: everyOne(days), ages: Float64Array.from(days, (own) => own * 86_400) });
    const found = oldSince(null, ages, at([10, 35]), at([17, 42]))!;
    expect(found).toEqual({ words: "begun over 30 days before", then: [1], now: [1] });
    const steps = { ...table, names: ["Invoice sent", "Reminded"], steps: Int32Array.from([0, 1, 0, 1, 0, 0]), columns: new Map() } as unknown as FlatCases;
    expect(oldChoices(steps, old).map(({ id }) => id)).toEqual([OLD_BY_STEP]);
    expect(oldRows(steps, old, OLD_BY_STEP, null).rows.map(({ name, now }) => [name, now])).toEqual([["Invoice sent", 4], ["Reminded", 2]]);
  });
});
