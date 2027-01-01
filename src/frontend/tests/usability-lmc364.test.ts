// Round LM-C364: two lists of deals, bills or orders: why the open ones are worth more or less than then, and how those due have ended.
import { describe, expect, it } from "vitest";
import type { ChosenAmount } from "../src/case-amounts";
import { onlyOfOpen } from "../src/csv-deals";
import { joinLogSlices, type FlatCases } from "../src/flat-cases";
import { UTC_CLOCK } from "../src/log-clock";
import { sinceExportSlices, sinceRows, sinceStanding, sinceTables, standingInSlices, type SinceExport } from "../src/since-export";
import { DUE_BY_DAY, dueSinceCells, dueSinceHeads, dueSinceRows, dueSinceSheets, dueSinceText } from "../src/since-due";
import { endsNamed, flowCases, flowCells, flowChoices, flowParts, flowRowCells, flowRows, flowSentence, flowSheets, flowSign } from "../src/since-flow";
import { OLD_BY_PERSON, oldChoices, oldRows, rowWords } from "../src/since-old";
import { wholly } from "../src/slices";

const DAY = 86_400_000, THEN = Date.UTC(2026, 6, 6, 9), NOW = Date.UTC(2026, 6, 13, 9), EARLY = "6 Jul 2026", LATE = "13 Jul 2026", OWNERS = ["Ann", "Bo"];
const STEPS = ["Create Date", "Closed Won", "Closed Lost"];
/** A deal: how it stands (0: open), the day of July it is expected to close or was closed, its amount (NaN: none given), and when it came in, in days before the 6th. */
interface Deal { id: string; end: 0 | 1 | 2; day: number; amount: number; owner?: number; began?: number }
function listOf(deals: readonly Deal[], end: number): FlatCases {
  const offsets = [0], steps: number[] = [], ends: number[] = [];
  deals.forEach((own, n) => { steps.push(0); ends.push(n ? THEN - (own.began ?? 30) * DAY : end); if (own.end) { steps.push(own.end); ends.push(Date.UTC(2026, 6, own.day, 8)); } offsets.push(steps.length); });
  return {
    names: STEPS, ids: deals.map(({ id }) => id), offsets: Int32Array.from(offsets), steps: Int32Array.from(steps), starts: null, ends: Float64Array.from(ends),
    dates: new Map([["case:Expected Close Date", { label: "Expected Close Date", at: Float64Array.from(deals, ({ end: over, day }) => over ? NaN : Date.UTC(2026, 6, day + 1) - 1), named: true, begins: false, days: true }]]),
    columns: new Map([["case:Owner", { label: "Owner", values: OWNERS, of: Uint8Array.from(deals, ({ owner = 0 }) => owner), tells: true }]]),
  } as unknown as FlatCases;
}
const deal = (id: string, day: number, amount = 100, more: Partial<Deal> = {}): Deal => ({ id, day, amount, end: 0, ...more });
const won = (own: Deal, day = 9, amount = own.amount): Deal => ({ ...own, end: 1, day, amount }), lost = (own: Deal): Deal => ({ ...own, end: 2, day: 9 });
// d0 carries the day each list was made. Expected by the 6th: 1, 2; 6 to 12 Jul: 3 to 7; later: 8 to 11. 20 and 21 were over already.
const FIRST = [deal("d0", 60), deal("d1", 2, 1000), deal("d2", 3, 500, { owner: 1 }), deal("d3", 6, 2000), deal("d4", 7, 3000, { owner: 1 }), deal("d5", 8, 400), deal("d6", 9, 600), deal("d7", 10, 700), deal("d8", 25, 800), deal("d9", 26), deal("d10", 27), deal("d11", 28), won(deal("d20", 0, 9000), 1), lost(deal("d21", 0, 9000))];
FIRST[13].day = 2;
const at = (id: string) => FIRST.find((own) => own.id === id)!;
// Won: 1, 3 (200 less than hoped for); lost: 4; 5 is put off and worth more, 6 less; 2 and 7 stand as they did. 30 came in, 31 came in and was won.
const SECOND = [at("d0"), won(at("d1")), at("d2"), won(at("d3"), 8, 1800), lost(at("d4")), { ...at("d5"), day: 40, amount: 450 }, { ...at("d6"), amount: 350 }, at("d7"), at("d8"), at("d9"), at("d10"), at("d11"), at("d20"), at("d21"), deal("d30", 50, 5000, { owner: 1, began: -2 }), won(deal("d31", 0, 250, { began: -1 }), 10)];
function compared(first = FIRST, second = SECOND, label = "Amount", listed: readonly [boolean, boolean] = [false, false]): { found: SinceExport; table: FlatCases; amount: ChosenAmount } {
  const log = (table: FlatCases) => ({ table, clock: UTC_CLOCK }), both = wholly(joinLogSlices(log(listOf(first, THEN)), log(listOf(second, NOW))));
  const found = wholly(sinceExportSlices(both, Uint8Array.from([...first, ...second], ({ end }) => end ? 0 : 1), (from, to) => (to - from) / 1000, listed, UTC_CLOCK))!;
  return { found, table: both.table, amount: { id: `case:${label}`, how: "last", label, values: Float64Array.from([...first, ...second], ({ amount }) => amount) } as unknown as ChosenAmount };
}
const textOf = (said: readonly (string | { b: string })[]) => said.map((run) => typeof run === "string" ? run : run.b).join("");

describe("round LM-C364: what the open cases are worth, then and now", () => {
  const { found, table, amount } = compared(), parts = flowParts(table, found, EARLY, LATE, amount)!;
  it("leads from the one sum to the other", () => {
    expect(parts.map(flowCells)).toEqual([["Open on 6 Jul 2026", "12", "9,400"], ["Came in since", "2", "+5,250"], ["Closed Won", "3", "−3,050"], ["Closed Lost", "1", "−3,000"], ["Went up since", "1", "+50"], ["Went down since", "2", "−450"], ["Open on 13 Jul 2026", "10", "8,200"]]);
    expect(parts.slice(0, -1).reduce((sum, part) => sum + (flowSign(part.kind) || 1) * part.amount, 0)).toBeCloseTo(parts[parts.length - 1].amount);
    expect(textOf(flowSentence(parts, amount))).toBe("“Amount” of the open cases went from 9,400 to 8,200, 1,200 less: 5,250 came in, 3,050 ended with “Closed Won”, 3,000 with “Closed Lost”, 50 was added to cases already open and 450 was taken off cases already open.");
  });
  it("keeps the cases of a line, by their places in the later list", () => {
    expect(parts.slice(1).map(({ held }) => held.map((index) => table.ids[index]))).toEqual([["d30", "d31"], ["d1", "d3", "d31"], ["d4"], ["d5"], ["d3", "d6"], ["d0", "d2", "d5", "d6", "d7", "d8", "d9", "d10", "d11", "d30"]]);
    expect(parts.every(({ held }) => held.every((index) => index >= FIRST.length))).toBe(true);
    expect([1, 2, 5].map((at) => flowCases(parts[at], amount, EARLY))).toEqual(["cases come in since 6 Jul 2026", "cases that ended with “Closed Won” since 6 Jul 2026", "cases whose “Amount” went down since 6 Jul 2026"]);
  });
  it("has a row for each owner, which add up too", () => {
    expect(flowChoices(table, found).map(({ id }) => id)).toEqual(["case:Owner"]);
    const { heads, rows, all } = flowRows(table, found, "case:Owner", parts, amount);
    expect(heads).toEqual(["Open on 6 Jul 2026", "Came in since", "Closed Won", "Closed Lost", "Changed since", "Open on 13 Jul 2026"]);
    expect([...rows, all].map(flowRowCells)).toEqual([["Bo", "3,500", "+5,000", "–", "−3,000", "–", "5,500"], ["Ann", "5,900", "+250", "−3,050", "–", "−400", "2,700"], ["All", "9,400", "+5,250", "−3,050", "−3,000", "−400", "8,200"]]);
  });
  it("counts what is paid of a bill, in part or in full, as that", () => {
    const first = Array.from({ length: 14 }, (_, n) => deal(`b${n}`, n ? 2 + n : 40, 100)), second = [...first.slice(0, 9), { ...first[9], amount: 30 }, deal("b20", 30, 500, { began: -2 })];
    const own = compared(first, second, "Open balance", [true, true]), paid = flowParts(own.table, own.found, EARLY, LATE, own.amount)!;
    expect(paid.map(flowCells)).toEqual([["Open on 6 Jul 2026", "14", "1,400"], ["Came in since", "1", "+500"], ["Closed since", "4", "−400"], ["Paid in part since", "1", "−70"], ["Open on 13 Jul 2026", "11", "1,430"]]);
    expect(textOf(flowSentence(paid, own.amount))).toBe("“Open balance” of the open cases went from 1,400 to 1,430, 30 more: 500 came in, 400 was closed and 70 was paid in part.");
    // A paid bill that is in the list still, with nothing left to pay, was paid as well.
    const whole = compared(first, [...second, ...first.slice(10).map((bill) => ({ ...bill, end: 1 as const, day: 9, amount: 0 }))], "Open balance");
    expect(flowParts(whole.table, whole.found, EARLY, LATE, whole.amount)!.map(flowCells)[2]).toEqual(["Closed Won", "4", "−400"]);
  });
  it("is nothing without an amount to add up, and says so where nothing changed", () => {
    expect(flowParts(table, found, EARLY, LATE, null)).toBeNull();
    expect(flowParts(table, found, EARLY, LATE, { ...amount, label: "Probability" })).toBeNull();
    expect(flowParts(table, { became: [], came: found.came }, EARLY, LATE, amount)).toBeNull();
    const same = flowParts(table, { became: found.became.filter(({ was }) => was === 1).map((own) => ({ ...own, fate: "open" as const, end: -1 })), came: [] }, EARLY, LATE, amount)!;
    expect(textOf(flowSentence(same, amount))).toBe("“Amount” of the open cases is as it was, 1,000.");
  });
  it("is in the workbook, each case by itself too", () => {
    const sheets = flowSheets(table, found, EARLY, LATE, amount), one = [...sheets[2].rows];
    expect(sheets.map(({ name }) => name)).toEqual(["Worth then and now", "Worth by Owner", "Worth, one by one"]);
    expect([...sheets[0].rows].reduce((sum, [, , own], row, all) => row < all.length - 1 ? sum + (own as number) : sum - (own as number), 0)).toBeCloseTo(0);
    expect(one).toHaveLength(sheets[2].size!);
    expect(one.find(([id]) => id === "d3")).toEqual(["d3", "Ann", "Closed Won", 2000, 1800]);
    expect(one.find(([id]) => id === "d31")).toEqual(["d31", "Ann", "Came in since: Closed Won", null, 250]);
    const names = sinceTables([{ what: "x", cases: [0], of: null, more: "", keep: null }], table, { ...sinceStanding(found, table.names, LATE), day: EARLY, amount }).map(({ name }) => name);
    expect(names).toContain("Worth then and now");
    expect(names.every((name) => name.length <= 31)).toBe(true);
  });
});

describe("round LM-C364: how those due have ended", () => {
  const { found, table, amount } = compared(), due = found.ages!.due!;
  it("tells won from lost, by how many and by how much", () => {
    const { rows, all } = dueSinceRows(table, due, DUE_BY_DAY, EARLY, amount);
    expect(dueSinceHeads(all, "Due", EARLY, LATE, amount)).toEqual(["Due", "Open on 6 Jul 2026", "Closed Won", "Closed Lost", "Given a later date", "Still open", "Amount, 6 Jul 2026", "Amount, Closed Won", "Amount, Closed Lost", "Left on 13 Jul 2026"]);
    expect(rows.map((row) => dueSinceCells(row, all, amount))).toEqual([["Overdue on 6 Jul 2026", "2", "1", "0", "0", "1", "1,500", "1,000", "–", "500"], ["Due 6 to 12 Jul 2026", "5", "1", "1", "1", "2", "6,700", "2,000", "3,000", "1,500"], ["Due later", "5", "0", "0", "0", "5", "1,200", "–", "–", "1,200"]]);
    expect(textOf(dueSinceText(due, EARLY, amount))).toBe("Of the 5 cases whose “Expected Close Date” was 6 to 12 Jul 2026, 2 are closed: 1 with “Closed Won” (2,000), 1 with “Closed Lost” (3,000), of 6,700 in “Amount”. 1 was given a later date. 2 are open still. Of the 2 overdue already, 1 is closed, with “Closed Won”.");
  });
  it("in the workbook too, with a name of its own for each column", () => {
    const sheets = dueSinceSheets(table, due, EARLY, LATE, amount), heads = sheets[0].columns.map(({ header }) => header);
    expect(heads).toEqual(["Due", "Open on 6 Jul 2026", "Closed Won", "Closed Lost", "Given a later date", "Still open", "Amount, 6 Jul 2026", "Amount, Closed Won", "Amount, Closed Lost", "Amount, left on 13 Jul 2026"]);
    expect([...sheets[2].rows].find(([id]) => id === "d4")).toContain("Closed Lost");
  });
  it("names the ends where they tell the cases apart only", () => {
    const names = ["Lost", "Won", "Done", "Rejected", "A", "B", "C"], many = (own: readonly [number, number][]) => own.flatMap(([end, cases]) => new Array<number>(cases).fill(end));
    expect(endsNamed(names, many([[0, 9], [1, 3]]))).toEqual([1, 0]);
    expect(endsNamed(names, many([[3, 2], [2, 9]]))).toEqual([2, 3]);
    expect(endsNamed(names, many([[1, 4]]))).toEqual([1]);
    expect(endsNamed(names, many([[2, 9]]))).toEqual([]);
    expect(endsNamed(names, many([[2, 3], [3, 3], [4, 3], [5, 3], [6, 3]]))).toEqual([]);
    expect(endsNamed(names, [-1, -1, 2])).toEqual([]);
    expect(endsNamed(names, [])).toEqual([]);
  });
});

describe("round LM-C364: where open cases stand that have one step alone", () => {
  const STAGES = ["New", "Offer", "Signed", "Closed Won"], PEOPLE = ["ann", "bo"];
  /** Each deal's stage (3: won), by its place; all have been created, whatever their stage. */
  const staged = (stages: readonly number[], end: number): FlatCases => {
    const own = listOf(stages.map((stage, n) => stage === 3 ? won(deal(`s${n}`, 20), 8) : deal(`s${n}`, 20)), end);
    return { ...own, columns: new Map([...own.columns!, ["case:Deal Stage", { label: "Deal Stage", values: STAGES, of: Uint8Array.from(stages), tells: true }]]), people: { names: PEOPLE, spelled: ["Ann", "Bo"], of: Int32Array.from({ length: own.steps.length }, (_, place) => (own.offsets as Int32Array).findIndex((from) => from > place) % 2) } } as unknown as FlatCases;
  };
  const before = [0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2], after = [0, 1, 1, 1, 0, 1, 1, 2, 3, 2, 2, 3, 0, 0];
  const compare = (first: readonly number[], second: readonly number[]) => {
    const both = wholly(joinLogSlices({ table: staged(first, THEN), clock: UTC_CLOCK }, { table: staged(second, NOW), clock: UTC_CLOCK }));
    return { table: both.table, found: wholly(sinceExportSlices(both, Uint8Array.from([...first, ...second], (stage) => stage === 3 ? 0 : 1), (from, to) => (to - from) / 1000, [false, false], UTC_CLOCK))! };
  };
  const { table, found } = compare(before, after), rows = sinceRows(found, found.names, { day: EARLY, duration: String, filtered: [false, false] }), of = (what: string) => rows.find((row) => row.what === what);
  it("is told by their stage, and from which to which they went", () => {
    expect(found.stands).toEqual({ label: "Deal Stage", id: "case:Deal Stage" });
    expect(sinceStanding(found, found.names, LATE).at.map(({ name, then, now }) => [name, then, now])).toEqual(expect.arrayContaining([["New", 5, 4], ["Offer", 4, 5], ["Signed", 3, 3]]));
    expect(of("Open then, stand elsewhere now")).toMatchObject({ cases: { length: 4 }, more: "3 from “New” to “Offer”, 1 from “Offer” to “Signed”" });
    expect(of("Open then, over now")).toMatchObject({ cases: { length: 2 } });
    expect(of("Open then, over now")!.more).toContain("2 at “Closed Won”");
    // The first one carries the day of each list, and so has another time.
    expect(of("Open then, stand where they did")!.cases).toHaveLength(5);
    expect(rows.map(({ what }) => what)).not.toContain("With other steps before that day than the earlier export has");
  });
  it("counts an export before both by the same column", () => {
    const counts = wholly(standingInSlices(staged(before, THEN), new Uint8Array(before.length).fill(1), "Deal Stage"));
    expect([...counts]).toEqual([["New", 5], ["Offer", 4], ["Signed", 3], ["Closed Won", 0]]);
  });
  it("is left to the steps where those tell them apart", () => {
    const { found: plain } = compared();
    expect(plain.stands).toBeUndefined();
    expect(plain.names).toHaveLength(STEPS.length);
  });
  it("can be read by person, as the cases of theirs are named", () => {
    const old = { words: "past their “Due date”", then: [0, 1, 2], now: [3, 4, 5] }, person = oldChoices(table, old).find(({ id }) => id === OLD_BY_PERSON)!;
    expect(person.label).toBe("Person");
    expect(new Set(oldRows(table, old, OLD_BY_PERSON, null).rows.map(({ name }) => name))).toEqual(new Set(["Ann", "Bo"]));
    expect(rowWords({ name: "Ann" }, person)).toBe(" of Ann");
    expect(rowWords({ name: "Adler" }, { id: "case:Vendor", label: "Vendor" })).toBe(" with Vendor “Adler”");
  });
});

describe("round LM-C364: a date only open deals have", () => {
  const dated = (label: string, filled: number) => ({ label, at: Float64Array.from({ length: 10 }, (_, n) => n < filled ? THEN : NaN) });
  it("is not offered as a target", () => {
    expect(onlyOfOpen(dated("Expected Close Date", 3))).toBe(true);
    expect(onlyOfOpen(dated("Expected Close Date", 9))).toBe(false);
    expect(onlyOfOpen(dated("Due date", 3))).toBe(false);
  });
});
