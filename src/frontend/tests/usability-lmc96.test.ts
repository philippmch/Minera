// Round LM-C96: amounts written short ("1.2k", "2,5 Mio. €"), and money that comes in and goes out.
import { describe, expect, it } from "vitest";

import { amountFigures, amountHeader, amountOptions, amountReading, amountValues, caseAmountSlices, chosenAmount, joinAmounts, otherSide, pickAmount } from "../src/case-amounts";
import { tiedUpSlices } from "../src/case-worth";
import { amountColumns, amountsText, fileWithPlainAmounts, plainAmount, readAmounts } from "../src/csv-amounts";
import { comingsColumn } from "../src/csv-visits";
import { casesOfLogSlices } from "../src/flat-cases";
import { workPicture } from "../src/report-pictures";
import { wholly } from "../src/slices";
import type { Trace } from "../src/types";
import type { WorkOverTime } from "../src/work-over-time";

/** A column's cells as Minera writes them, with its new name first; null where it stays text. */
const read = (name: string, cells: string[], delimiter = ",") => {
  const [column] = amountColumns([name], cells.map((cell) => [cell]), delimiter);
  return column ? [column.newName, ...cells.map((cell) => plainAmount(cell, column.decimal, column.scaled))] : null;
};

describe("round LM-C96: amounts written short", () => {
  it("are read with their thousands and millions, whole to the last digit", () => {
    expect(read("Budget", ["2.5M", "850", "1.2k", "300k", "-5k", "(2.3M)", "1.23456M"])).toEqual(["Budget", "2500000", "850", "1200", "300000", "-5000", "-2300000", "1234560"]);
    expect(read("Deal size", ["$1.2m", "$350k", "$3.4bn", "$ 12 million", "$950", "$2MM"])).toEqual(["Deal size ($)", "1200000", "350000", "3400000000", "12000000", "950", "2000000"]);
    expect(read("Followers", ["1.2K", "850", "3.4M"])).toEqual(["Followers", "1200", "850", "3400000"]);
    expect(read("Views", ["1,250k", "30k", "2.5M"])).toEqual(["Views", "1250000", "30000", "2500000"]);
  });

  it("as other countries write them", () => {
    expect(read("Umsatz", ["1,2 Mio. €", "350 Tsd. €", "850 €", "1,5 Mrd. €"], ";")).toEqual(["Umsatz (€)", "1200000", "350000", "850", "1500000000"]);
    expect(read("Volumen", ["350 TEUR", "1.250 TEUR", "12,5 TEUR"], ";")).toEqual(["Volumen (EUR)", "350000", "1250000", "12500"]);
    expect(read("Volumen", ["TEUR 350", "TEUR 12"], ";")).toEqual(["Volumen (EUR)", "350000", "12000"]);
    expect(read("Montant", ["12 k€", "1 250 k€", "1,5 M€"], ";")).toEqual(["Montant (€)", "12000", "1250000", "1500000"]);
    expect(read("Belopp", ["12 tkr", "3,5 mkr", "500 kr"], ";")).toEqual(["Belopp (kr)", "12000", "3500000", "500"]);
    expect(read("Value", ["₹ 4.5 Cr", "₹ 80 L", "₹ 5.2 lakh"])).toEqual(["Value (₹)", "45000000", "8000000", "520000"]);
    expect(read("金額", ["120万", "1.5億"])).toEqual(["金額", "1200000", "150000000"]);
  });

  it("are not taken for sizes, lengths, temperatures and credits", () => {
    expect(read("Size", ["10 M", "12 M"])).toBeNull();
    expect(read("Resolution", ["4K", "8K"])).toBeNull();
    expect(read("Temperature", ["300K", "280K"])).toBeNull();
    // Round LM-C97: a balance with its side (usability-lmc97.test.ts), and no crores.
    expect(amountColumns(["Balance"], [["1,204.00 Cr"], ["50.00 Cr"]], ",")[0]).toMatchObject({ unit: "", sides: { column: null } });
    expect(read("Memory", ["512 MB", "2 GB"])).toBeNull();
    expect(read("Length", ["5m", "12 m"])).toEqual(["Length (m)", "5", "12"]);
    expect(read("Budget", ["5m", "12m"])).toEqual(["Budget", "5000000", "12000000"]);
    // Round LM-C283: two currencies are read, each amount's in a column beside it.
    expect(read("Amount", ["$5k", "12 €"])).toEqual(["Amount", "5000", "12"]);
  });

  it("are written as plain numbers when a file opens, and said", async () => {
    const text = "Deal,Stage,Entered,Deal value\n1,Lead,2025-03-03 08:00,$1.2M\n1,Won,2025-03-04 08:00,$1.2M\n2,Lead,2025-03-03 08:00,$850\n";
    const file = (await fileWithPlainAmounts(new File([text], "deals.csv"), text, false))!;
    expect(await file.text()).toBe("Deal,Stage,Entered,Deal value ($)\n1,Lead,2025-03-03 08:00,1200000\n1,Won,2025-03-04 08:00,1200000\n2,Lead,2025-03-03 08:00,850\n");
    expect(amountsText(readAmounts(file))).toContain("“Deal value ($)” (written “$1.2M”) is read as a number");
  });
});

type Cells = Record<string, string>;
const NAMES = ["Invoice", "Payment", "Refund", "Payout"];
const trace = (id: number, events: [number, Cells][]): Trace => ({ case_id: String(id), events: events.map(([activity, attributes], hour) => ({ activity, timestamp: new Date(Date.UTC(2025, 0, 1 + id, 8 + hour)).toISOString(), attributes })) }) as unknown as Trace;
const amountsOf = (traces: Trace[]) => wholly(caseAmountSlices(traces, NAMES));
const total = (values: Float64Array) => amountFigures(values).total;
const ids = Array.from({ length: 20 }, (_, index) => index + 1), SUM = 210;

describe("round LM-C96: money in and out", () => {
  // Each case is paid 100 x id; every second one gets 10 back, and what came in is paid out to the bank.
  const paypal = ids.map((id) => trace(id, [[1, { Gross: String(100 * id) }], ...(id % 2 ? [] : [[2, { Gross: "-10" }] as [number, Cells]]), [3, { Gross: String(-100 * id) }]]));

  it("is not added up to nothing: what came in, what went out and what is left", () => {
    const amounts = amountsOf(paypal), amount = chosenAmount(amounts, [])!;
    expect([amount.label, amount.how, total(amount.values), amountReading(amounts, amount)]).toEqual(["Gross (money in)", "in", 100 * SUM, ""]);
    expect(otherSide(amounts, amount)).toEqual({ label: "Gross (money out)", total: 100 * SUM + 100, net: { label: "in less out", total: -100 } });
    expect(amountOptions(amounts).map((option) => option.words)).toEqual(["Gross: the last one of each case", "Gross (money in)", "Gross (money out)", "Gross (in less out)"]);
    expect(amountHeader(amounts, amount)).toBe("Gross (money in)");
    const net = chosenAmount(amounts, [{ ids: ["event:Gross"], how: "added" }])!;
    expect([net.label, total(net.values), otherSide(amounts, net)]).toEqual(["Gross (in less out)", -100, null]);
  });

  it("stays one sum, less what was paid back, where little goes out", () => {
    const shop = ids.map((id) => trace(id, [[1, { "Amount ($)": String(100 * id) }], ...(id % 5 ? [] : [[2, { "Amount ($)": String(-100 * id) }] as [number, Cells]])]));
    expect(chosenAmount(amountsOf(shop), [])).toMatchObject({ label: "Amount ($, in less out)", how: "added" });
    // On every step of the case and once more as a refund: paid once, and paid back.
    const steps = ids.map((id) => trace(id, [[0, { Amount: String(100 * id) }], [1, { Amount: String(100 * id) }], [3, { Amount: String(100 * id) }], ...(id % 5 ? [] : [[2, { Amount: String(-100 * id) }] as [number, Cells]])]));
    const amount = chosenAmount(amountsOf(steps), [])!;
    expect([amount.label, total(amount.values)]).toEqual(["Amount (in less out)", 100 * (SUM - 50)]);
  });

  it("is told by a debit and a credit column", () => {
    const ledger = ids.map((id) => trace(id, [[0, { Debit: String(100 * id) }], ...(id > 15 ? [] : [[1, { Credit: String(50 * id) }], [1, { Credit: String(50 * id) }]] as [number, Cells][])]));
    const amounts = amountsOf(ledger), amount = chosenAmount(amounts, [])!;
    expect(amountOptions(amounts).map((option) => option.words)).toEqual(["Debit", "Credit", "Debit less Credit"]);
    expect([amount.label, total(amount.values), otherSide(amounts, amount)]).toEqual(["Debit", 100 * SUM, { label: "Credit", total: 100 * 120, net: { label: "Debit less Credit", total: 100 * 90 } }]);
    // A revenue and its cost on the same row are two amounts.
    const both = ids.map((id) => trace(id, [[0, { Income: String(100 * id), Expense: String(60 * id) }]]));
    expect(amountOptions(amountsOf(both)).map((option) => option.words)).not.toContain("Income less Expense");
  });

  it("is told by a column that says the side", () => {
    const items = ids.map((id) => trace(id, [[0, { Betrag: String(100 * id), "S/H": "S" }], ...(id > 15 ? [] : [[1, { Betrag: String(50 * id), "S/H": "H" }], [1, { Betrag: String(50 * id), "S/H": "H" }]] as [number, Cells][])]));
    const amounts = amountsOf(items), amount = chosenAmount(amounts, [])!;
    expect([amount.label, total(amount.values), otherSide(amounts, amount)]).toEqual(["Betrag (S)", 100 * SUM, { label: "Betrag (H)", total: 100 * 120, net: { label: "S less H", total: 100 * 90 } }]);
  });

  it("can be added up at one step alone", () => {
    const amounts = amountsOf(paypal), [column] = amounts.columns;
    expect(column.steps!.names).toEqual(["Payment", "Refund", "Payout"]);
    pickAmount({ ids: [column.id], how: "out", step: "Refund" });
    const amount = chosenAmount(amounts)!;
    expect([amount.label, amountFigures(amount.values)]).toEqual(["Gross (money out) at “Refund”", { cases: 10, total: 100, median: 10, mean: 10 }]);
    // Asked again it is the same list, so that no view adds up anew.
    expect(chosenAmount(amounts)!.values).toBe(amount.values);
    // A log without that step: what its name says.
    expect(chosenAmount(amountsOf(paypal.map((one) => ({ ...one, events: one.events.filter((event) => event.activity !== 2) }) as Trace)))!.how).toBe("in");
    const joined = joinAmounts(amounts, amounts).columns[0];
    expect([total(amountValues(joined, { how: "in", step: "Payment" })), total(amountValues(joined, { how: "added" })), total(joined.sides!.out)]).toEqual([200 * SUM, -200, 200 * SUM + 200]);
  });

  it("does not add up a deal's amount that was put right at each stage, nor a balance", () => {
    const deals = ids.map((id) => trace(id, [[0, { Amount: String(1000 * id) }], [1, { Amount: String(1050 * id) }], [3, { Amount: String(980 * id), Balance: String(id) }]]));
    expect(chosenAmount(amountsOf(deals), [])).toMatchObject({ label: "Amount", how: "last" });
    const balance = ids.map((id) => trace(id, [[0, { Balance: String(1000 * id) }], [1, { Balance: String(400 * id) }], [3, { Balance: "0" }]]));
    expect(amountOptions(amountsOf(balance)).map((option) => option.words)).toEqual(["Balance: the last one of each case"]);
  });
});

describe("round LM-C96: amounts below nothing", () => {
  const work = { period: "month", buckets: [0, 1, 2].map((month) => ({ start: Date.UTC(2025, month, 1), events: 1, open: 1 })) } as unknown as WorkOverTime;

  it("are drawn below the line in the report", () => {
    const { svg } = workPicture(work, "events", "Net", { values: [100, -50, 0], words: String })!;
    const bars = [...svg.matchAll(/<rect x="[\d.]+" y="([\d.]+)" width="[\d.]+" height="([\d.]+)"/g)].map((found) => [Number(found[1]), Number(found[2])]);
    expect(bars).toHaveLength(2);
    // The second starts where the first ends, half as high.
    expect(bars[1][0]).toBeCloseTo(bars[0][0] + bars[0][1], 0);
    expect(bars[1][1]).toBeCloseTo(bars[0][1] / 2, 0);
    expect(svg).toContain(">-50<");
    expect(workPicture(work, "events", "Net", { values: [100, 50, 0], words: String })!.svg).not.toContain("-50");
  });

  it("tie nothing up", () => {
    const traces = ids.map((id) => trace(id, [[1, { Gross: "100" }], [3, { Gross: "-150" }]])), table = wholly(casesOfLogSlices(traces, NAMES));
    const pick = (how: "in" | "added") => wholly(tiedUpSlices(table, chosenAmount(table.amounts, [{ ids: ["event:Gross"], how }])));
    expect(pick("in")!.all).toBeGreaterThan(0);
    expect(pick("added")).toBeNull();
  });
});

describe("round LM-C96: finance exports open by the right columns", () => {
  it("reads decimal commas in quotes between commas (PayPal in German)", async () => {
    const text = '"Typ","Brutto","Netto"\n"Zahlung","120,00","1.116,66"\n"Abbuchung","-120,00","-1.116,66"\n';
    const file = (await fileWithPlainAmounts(new File([text], "paypal.csv"), text, false))!;
    expect(await file.text()).toBe("Typ,Brutto,Netto\nZahlung,120.00,1116.66\nAbbuchung,-120.00,-1116.66\n");
  });

  it("takes a web service's ids for the case, not a pause", () => {
    const names = ["id", "Type", "Source", "Amount", "Created (UTC)"];
    const rows = ids.flatMap((id) => [[`txn_a${id}b7c9d1e3f5`, "charge", `ch_3f${id}a7c9d1e3f5`, "10", "2025-03-03 08:00"], [`txn_c${id}b7c9d1e3f5`, "refund", `ch_3f${id}a7c9d1e3f5`, "-10", "2025-03-05 08:00"]]);
    expect(comingsColumn(names, rows, { caseColumn: "Source", activityColumn: "Type", timestampColumn: "Created (UTC)" })).toBeUndefined();
    const programs = rows.map((row, at) => row.map((cell, index) => index === 2 ? ["kernel", "sshd", "cron"][at % 3] : cell));
    expect(comingsColumn(names, programs, { caseColumn: "Source", activityColumn: "Type", timestampColumn: "Created (UTC)" })).not.toBeUndefined();
  });
});
