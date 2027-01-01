// Round LM-C363: two lists of open bills or orders: what was paid, or done, of what was due by the later one's day.
import { describe, expect, it } from "vitest";
import type { ChosenAmount } from "../src/case-amounts";
import { caseNamed, guessCsvRoles } from "../src/csv-column-guess";
import { milestoneColumns, milestonePlan, milestoneText, withMilestoneSteps } from "../src/csv-milestones";
import { closesDeal, dealOver } from "../src/csv-deals";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { joinLogSlices, type FlatCases } from "../src/flat-cases";
import { UTC_CLOCK } from "../src/log-clock";
import { sinceAgesAbout, sinceExportSlices, sinceRows, sinceStanding, sinceTables, type SinceExport } from "../src/since-export";
import { DUE_BY_DAY, dueSinceCells, dueSinceChoices, dueSinceHeads, dueSinceRows, dueSinceSheets, dueSinceText, dueStillCases } from "../src/since-due";
import { wholly } from "../src/slices";
import { namedOfOpen } from "../src/open-items";
import { statedOpenIn } from "../src/stated-open";

const DAY = 86_400_000, THEN = Date.UTC(2026, 6, 6, 9), NOW = Date.UTC(2026, 6, 13, 9), VENDORS = ["Adler", "Birk"], EARLY = "6 Jul 2026", LATE = "13 Jul 2026";
/** A bill: due on a day of July 2026 (below 1: in June), in that week's list. */
interface Bill { id: string; vendor: number; due: number; left: number }
function listOf(bills: readonly Bill[], end: number): FlatCases {
  return {
    names: ["Bill date"], ids: bills.map(({ id }) => id), offsets: Int32Array.from({ length: bills.length + 1 }, (_, n) => n), steps: new Int32Array(bills.length), starts: null, ends: Float64Array.from(bills, (_, n) => n ? THEN - 60 * DAY : end),
    dates: new Map([["case:Due date", { label: "Due date", at: Float64Array.from(bills, ({ due }) => Date.UTC(2026, 6, due + 1) - 1), named: true, begins: false, days: true }]]),
    columns: new Map([["case:Vendor", { label: "Vendor", values: VENDORS, of: Uint8Array.from(bills, ({ vendor }) => vendor), tells: true }]]),
  } as unknown as FlatCases;
}
const bill = (id: string, due: number, left = 100, vendor = 0): Bill => ({ id, vendor, due, left });
// b0 carries the day each list was made. Overdue on the 6th: 1 to 3; due from the 6th to the 12th: 4 to 9; on the 13th, in time still, and later: 10 to 12.
const FIRST = [bill("b0", 40), bill("b1", 1), bill("b2", 2, 200), bill("b3", 5, 300, 1), bill("b4", 6, 1000), bill("b5", 7, 1000, 1), bill("b6", 8, 1000), bill("b7", 9, 500, 1), bill("b8", 10, 400), bill("b9", 12, 300), bill("b10", 13), bill("b11", 20), bill("b12", 25)];
// Paid: 1, 4, 5, 11. Of 6 a part is paid, 7 is put off; 20 came in since.
const SECOND = [bill("b0", 40), bill("b2", 2, 200), bill("b3", 5, 300, 1), bill("b6", 8, 250), bill("b7", 30, 500, 1), bill("b8", 10, 400), bill("b9", 12, 300), bill("b10", 13), bill("b12", 25), bill("b20", 11, 900)];
function compared(first = FIRST, second = SECOND, listed: readonly [boolean, boolean] = [true, true], running = (_: number) => 1): { found: SinceExport; table: FlatCases; amount: ChosenAmount } {
  const log = (table: FlatCases) => ({ table, clock: UTC_CLOCK }), both = wholly(joinLogSlices(log(listOf(first, THEN)), log(listOf(second, NOW))));
  const found = wholly(sinceExportSlices(both, Uint8Array.from({ length: first.length + second.length }, (_, n) => running(n)), (from, to) => (to - from) / 1000, listed, UTC_CLOCK))!;
  return { found, table: both.table, amount: { id: "case:Open balance", how: "last", label: "Open balance", values: Float64Array.from([...first, ...second], ({ left }) => left) } as unknown as ChosenAmount };
}
const textOf = (said: readonly (string | { b: string })[]) => said.map((run) => typeof run === "string" ? run : run.b).join("");

describe("round LM-C363: what became of what was due", () => {
  const { found, table, amount } = compared(), due = found.ages!.due!;
  it("tells the overdue, what fell due since and what is due later apart, and what became of each", () => {
    const { rows, all } = dueSinceRows(table, due, DUE_BY_DAY, EARLY, amount);
    expect(dueSinceHeads(all, "Due", EARLY, LATE, amount)).toEqual(["Due", "Open on 6 Jul 2026", "Closed since", "Given a later date", "Still open", "Open balance, 6 Jul 2026", "Settled since", "Left on 13 Jul 2026"]);
    expect(rows.map((row) => dueSinceCells(row, all, amount))).toEqual([
      ["Overdue on 6 Jul 2026", "3", "1", "0", "2", "600", "100", "500"],
      ["Due 6 to 12 Jul 2026", "6", "2", "1", "3", "4,200", "2,750", "1,450"],
      ["Due later", "4", "1", "0", "3", "400", "100", "300"],
    ]);
    expect(dueSinceCells(all, all, amount).slice(0, 5)).toEqual(["All", "13", "4", "1", "8"]);
  });
  it("says it in a sentence, with what was paid in part", () => {
    expect(textOf(dueSinceText(due, EARLY, amount))).toBe("Of the 6 cases whose “Due date” was 6 to 12 Jul 2026, 2 are closed. 1 was given a later date. 3 are open still. Of 4,200 in “Open balance” 2,750 is settled, 750 of it on cases open still. Of the 3 overdue already, 1 is closed.");
    // Of what an order is worth no part is paid.
    expect(textOf(dueSinceText(due, EARLY, { ...amount, label: "Order value" }))).toBe("Of the 6 cases whose “Due date” was 6 to 12 Jul 2026, 2 are closed: 2,000 of 4,200 in “Order value”. 1 was given a later date. 3 are open still. Of the 3 overdue already, 1 is closed.");
    expect(dueSinceHeads(dueSinceRows(table, due, DUE_BY_DAY, EARLY, amount).all, "Due", EARLY, LATE, { ...amount, label: "Order value" })[6]).toBe("Closed since");
    expect(textOf(dueSinceText(due, EARLY, null))).toBe("Of the 6 cases whose “Due date” was 6 to 12 Jul 2026, 2 are closed. 1 was given a later date. 3 are open still. Of the 3 overdue already, 1 is closed.");
  });
  it("counts what was due by now by vendor, those with the most left first", () => {
    expect(dueSinceChoices(table, due).map(({ id }) => id)).toEqual([DUE_BY_DAY, "case:Vendor"]);
    const { rows, all } = dueSinceRows(table, due, "case:Vendor", EARLY, amount);
    expect(rows.map(({ name, all: open, fates }) => [name, open, fates.closed, fates.open])).toEqual([["Adler", 6, 2, 4], ["Birk", 3, 1, 1]]);
    expect(all.all).toBe(9);
  });
  it("keeps those still open, by their places in the later list", () => {
    const { rows, all } = dueSinceRows(table, due, DUE_BY_DAY, EARLY, amount), day = [EARLY, LATE] as const, by = { id: DUE_BY_DAY, label: "" };
    expect(rows[1].still.map((index) => table.ids[index])).toEqual(["b6", "b7", "b8", "b9"]);
    expect(rows[1].still.every((index) => index >= FIRST.length)).toBe(true);
    expect(rows.map((row) => dueStillCases(row, by, due, day, false))).toEqual(["cases open on 6 Jul 2026 past their “Due date” and open still", "cases open on 6 Jul 2026, due 6 to 12 Jul 2026, and open still", "cases open on 6 Jul 2026 and due later and open still"]);
    expect(dueStillCases(all, by, due, day, true)).toBe("cases open on 6 Jul 2026 and open still");
    expect(dueStillCases(dueSinceRows(table, due, "case:Vendor", EARLY, null).rows[0], { id: "case:Vendor", label: "Vendor" }, due, day, false)).toBe("cases open on 6 Jul 2026 with Vendor “Adler”, due before 13 Jul 2026, and open still");
  });
  it("is in the workbook, each case by itself too, and is not said twice", () => {
    const sheets = dueSinceSheets(table, due, EARLY, LATE, amount), one = [...sheets[2].rows];
    expect(sheets.map(({ name }) => name)).toEqual(["What was due then", "What was due by Vendor", "What was due, one by one"]);
    expect(new Set(sheets[0].columns.map(({ header }) => header)).size).toBe(sheets[0].columns.length);
    expect(one).toHaveLength(13);
    expect(one.find(([id]) => id === "b7")).toEqual(["b7", "Birk", Date.UTC(2026, 6, 9), "Due 6 to 12 Jul 2026", "Given a later date", Date.UTC(2026, 6, 30), 500, 500]);
    expect(one.find(([id]) => id === "b4")!.slice(4)).toEqual(["Closed since", null, 1000, null]);
    const standing = { ...sinceStanding(found, table.names, LATE), day: EARLY, amount };
    expect(sinceAgesAbout(standing)).not.toContain("open no more");
    expect(sinceTables([{ what: "x", cases: [0], of: null, more: "", keep: null }], table, standing).map(({ name }) => name)).toContain("What was due then");
  });
  it("does not say at which step they stood where there is only one", () => {
    const more = (own: SinceExport) => sinceRows(own, table.names, { day: EARLY, duration: String, filtered: [false, false] }).map(({ more: text }) => text).join("; ");
    expect(more(found)).toContain("holds open cases only");
    expect(more(found)).not.toContain("Bill date");
    expect(more({ ...found, standing: [...found.standing, { ...found.standing[0], step: 0 }] })).toContain("then 4 at “Bill date”");
  });
  it("does not call a case closed that the later export of a whole log lacks", () => {
    const { found: whole, table: both } = compared(FIRST, [...SECOND, bill("b4", 6, 0)], [false, false], (n) => n === FIRST.length + SECOND.length ? 0 : 1), { rows, all } = dueSinceRows(both, whole.ages!.due!, DUE_BY_DAY, EARLY, null);
    expect(rows.map(({ fates }) => [fates.closed, fates.gone])).toEqual([[0, 1], [1, 1], [0, 1]]);
    expect(dueSinceHeads(all, "Due", EARLY, LATE, null)).toContain("Not in the later export");
  });
  it("is nothing where nothing was due yet", () => {
    const ahead = FIRST.map((own, n) => ({ ...own, due: 20 + n }));
    expect(compared(ahead, ahead.slice(0, -2)).found.ages?.due ?? null).toBeNull();
  });
});

describe("round LM-C363: lists with a row an order, a quote or a repair", () => {
  const day = (n: number) => new Date(Date.UTC(2026, 4, 1 + n % 55)).toISOString().slice(0, 10), from = (own: readonly string[]) => (n: number) => own[n * 7 % own.length], STATE = from(["Ordered", "Confirmed", "In production", "Shipped"]), FIRM = from(["Adler KG", "Birk AG", "Celik Bau", "Dorn SE", "Ekholm Oy"]);
  /** Amounts a few of which come back, as they do. */
  const worth = (n: number) => n % 9 ? `${1200 + n * 37 % 4000}` : "2500";
  const list = (columns: Readonly<Record<string, (n: number) => string>>) => { const names = Object.keys(columns); return guessCsvRoles(names, Array.from({ length: 160 }, (_, n) => names.map((name) => columns[name](n)))); };
  it("are read by its number, not by its value", () => {
    for (const id of ["PO number", "PO", "PO #", "Purchase order"]) expect(list({ [id]: (n) => `PO${7000 + n}`, Supplier: FIRM, "Order date": day, "Promised delivery date": (n) => day(n + 40), "Order value": worth, Status: STATE }), id).toMatchObject({ caseColumn: id, activityColumn: "Status", timestampColumn: "Order date" });
    expect(list({ "PR": (n) => `PR-${300 + n}`, Requester: FIRM, "Created on": day, Value: worth, Status: STATE }).caseColumn).toBe("PR");
    for (const name of ["Order value", "Ticket price", "Order total (EUR)", "Auftragswert", "Case weight", "Order Amount EUR"]) expect(caseNamed(name), name).toBe(false);
    for (const name of ["Order value ID", "Order no", "Ticket", "Auftragsnummer", "Case", "Order"]) expect(caseNamed(name), name).toBe(true);
  });
  it("are read so where they are short", () => {
    const names = ["PO number", "Supplier", "Order date", "Order value", "Status"], rows = Array.from({ length: 30 }, (_, n) => [`PO${7000 + n}`, FIRM(n), day(n * 5), worth(n), STATE(n)]);
    expect(guessCsvRoles(names, rows)).toMatchObject({ caseColumn: "PO number", activityColumn: "Status", timestampColumn: "Order date" });
  });
  it("nor by whom it is from or what it is for", () => {
    expect(list({ "No.": (n) => `106${100 + n}`, "Buy-from Vendor No.": (n) => `${1000 + n * 13 % 40}`, "Order Date": day, Amount: worth, Status: STATE }).caseColumn).toBe("No.");
    expect(list({ "WO #": (n) => `WO-${2000 + n}`, Asset: (n) => `Pump ${10 + n * 13 % 30}`, "Requested on": day, "Est. cost": worth, Status: STATE }).caseColumn).toBe("WO #");
    expect(list({ Job: (n) => `${4400 + n}`, Customer: FIRM, "Booked on": day, Price: worth, Status: STATE }).caseColumn).toBe("Job");
  });
  it("and by when it was made, not when it runs out", () => {
    expect(list({ "Quote No": (n) => `Q-${n}`, Customer: FIRM, "Valid until": (n) => day(n + 20), "Quote date": day, Status: STATE }).timestampColumn).toBe("Quote date");
  });
});

describe("round LM-C363: a list of all tickets, done and open", () => {
  const stamp = (time: number) => new Date(time).toISOString().slice(0, 19).replace("T", " "), rows = (more: (n: number) => string[] = () => []) => Array.from({ length: 80 }, (_, n) => [`SUP-${n}`, ["To Do", "In Progress", "Done", "Done"][n % 4], stamp(THEN + n * DAY / 3), stamp(THEN + n * DAY / 3 + (1 + n * 7 % 90) * 3_600_000), ...more(n)]);
  const HEAD = ["Issue key", "Status", "Created", "Updated"], updated = (names: string[], list: string[][]) => milestoneColumns(names, list)?.dates.find(({ name }) => name === "Updated");
  it("has how each stands as its last step", () => expect(updated(HEAD, rows())).toMatchObject({ step: true, status: "Status" }));
  it("is left as it is where another date says when it was done", () => expect(updated([...HEAD, "Resolved"], rows((n) => [n % 4 > 1 ? stamp(THEN + n * DAY / 3 + 3_600_000) : ""]))?.status).toBeUndefined());
});

describe("round LM-C363: a list whose file is called one of open orders", () => {
  const STATES = ["Ordered", "Confirmed", "In production", "Shipped"], file = (name: string, states = STATES) => new File([["PO;Status;Order date", ...Array.from({ length: 40 }, (_, n) => `PO-${n};${states[n % states.length]};2026-05-${String(1 + n % 28).padStart(2, "0")}`)].join("\n")], name);
  const open = (own: File) => statedOpenIn(own, ";", { caseColumn: "PO", activityColumn: "Status", timestampColumn: "Order date" }, NOW);
  it("is told by its name", () => {
    for (const name of ["open_orders_6jul.csv", "Offene Aufträge KW 27.csv", "OpenPurchaseOrders.csv", "orders-open.csv", "Sales order backlog.csv", "commandes en cours.csv", "pedidos pendientes.csv"]) expect(namedOfOpen(name), name).toBe(true);
    for (const name of ["orders.csv", "opening_hours.csv", "open-data-permits.csv", "Open Source issues.csv", "reopened.csv"]) expect(namedOfOpen(name), name).toBe(false);
  });
  it("has all of them open, whatever they stand at", async () => {
    expect(await open(file("open_orders.csv"))).toMatchObject({ listed: true, stated: "Status" });
    expect((await open(file("open_orders.csv")))!.ids).toHaveLength(40);
    expect(await open(file("orders.csv"))).toBeNull();
    expect(await open(file("open_orders.csv", [...STATES, "Closed"]))).toBeNull();
  });
});

describe("round LM-C363: the deals of a sales team", () => {
  const OPEN = ["Appointment scheduled", "Presentation scheduled", "Contract sent"], HEAD = ["Record ID", "Deal Stage", "Close Date", "Deal owner", "Amount", "Create Date"], day = (n: number) => new Date(THEN + n * DAY).toISOString().slice(0, 16).replace("T", " ");
  /** Every third is won, every third lost, the rest are open and to be closed in the weeks to come, all but a few. */
  const deals = (kinds: readonly number[] = [0, 1, 2]) => Array.from({ length: 90 }, (_, n) => n).filter((n) => kinds.includes(n % 3)).map((n) => [`90${100 + n}`, n % 3 === 0 ? "Closed Won" : n % 3 === 1 ? "Closed Lost" : OPEN[n % 9 % 4 % 3], day(n % 3 === 2 ? n % 5 * 12 - 8 : -n - 1), ["Ann", "Bo", "Cy"][n * 7 % 11 % 3], `${1000 + n * 13}.50`, day(-n - 30)]);
  const file = (rows: string[][]) => new File([[HEAD, ...rows].map((row) => row.join(",")).join("\n")], "deals.csv");
  it("are known by the name of the day and by their stages", () => {
    for (const name of ["Close Date", "CloseDate", "Deal close date", "Closing date", "Abschlussdatum", "Date de clôture", "Fecha de cierre"]) expect(closesDeal(name), name).toBe(true);
    for (const name of ["Closed by", "Create Date", "Expected close date", "Closed"]) expect(closesDeal(name), name).toBe(false);
    for (const stage of ["Closed Won", "closed-lost", "6 - Closed Won", "Won", "Verloren", "Cerrada ganada"]) expect(dealOver(stage), stage).toBe(true);
    for (const stage of [...OPEN, "Negotiation/Review", "Proposal/Price Quote", "Qualified to buy"]) expect(dealOver(stage), stage).toBe(false);
  });
  it("end with how they were closed; of an open one the day is what it is expected by", () => {
    const columns = milestoneColumns(HEAD, deals())!, steps = columns.dates.filter(({ step }) => step).map(({ name }) => name), text = milestoneText(columns, steps);
    expect(text).toContain("“Close Date” is when it is expected to be closed: that is no step, and is kept in “Expected Close Date”.");
    const lines = withMilestoneSteps([HEAD, ...deals()].map((row) => row.join(",")).join("\n"), ",", milestonePlan(HEAD, columns, steps)).trim().split("\n").map((line) => line.split(","));
    expect(lines[0]).toEqual(["Record ID", "Deal Stage", "Deal owner", "Amount", "Expected Close Date", "Activity", "Timestamp"]);
    const of = (id: string) => lines.filter(([own]) => own === id).map((line) => line.slice(4));
    expect(of("90100")).toEqual([["", "Create Date", day(-30)], ["", "Closed Won", day(-1)]]);
    expect(of("90102")).toEqual([[day(16), "Create Date", day(-32)]]);
  });
  it("are open until they are won or lost", async () => {
    const columns = milestoneColumns(HEAD, deals())!, plan = milestonePlan(HEAD, columns, ["Close Date", "Create Date"]), read = new File([withMilestoneSteps(await file(deals()).text(), ",", plan)], "deals.csv");
    const found = await statedOpenIn(read, ",", { caseColumn: "Record ID", activityColumn: plan.stepName, timestampColumn: plan.timeName }, THEN);
    expect(found).toMatchObject({ stated: "Deal Stage" });
    expect(found!.listed).toBeUndefined();
    expect(found!.ids).toHaveLength(30);
  });
  it("are read by stage where the list holds the open ones alone, none of them over on that day", async () => {
    const rows = deals([2]);
    expect(milestoneColumns(HEAD, rows)).toBeNull();
    expect(guessedCsvRoles(HEAD, rows)).toMatchObject({ caseColumn: "Record ID", activityColumn: "Deal Stage", timestampColumn: "Create Date" });
    expect(await statedOpenIn(file(rows), ",", { caseColumn: "Record ID", activityColumn: "Deal Stage", timestampColumn: "Create Date" }, THEN)).toMatchObject({ listed: true, stated: "Deal Stage" });
  });
});
