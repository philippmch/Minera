// Round LM-C360: what is owed or promised, by how far it is past the day it was due.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { OpenAges } from "../src/components/OpenAges";
import { caseSpanSlices } from "../src/case-groups";
import { dimensionName, startTables, tableDimensionSlices } from "../src/cross-table";
import { joinLogSlices, type FlatCases } from "../src/flat-cases";
import { UTC_CLOCK, wallToInstant, type LogClock } from "../src/log-clock";
import { ageSheets, ageTableSlices, ageNames, ageWords, bandsFrom, BY_STEP, dueBands, firstFrom, olderCases, olderText, openAgeSlices, outsideDue, pastDue, pastDueCases, pastDueText, reportAgeSlices, unsaidDueSlices } from "../src/open-ages";
import { sinceAges, sinceAgesAbout, sinceExportSlices, sinceStanding, sinceTables } from "../src/since-export";
import { targetResultSlices, type CaseTarget } from "../src/case-target";
import { CaseEndNotes } from "../src/components/OpenCasesNote";
import { milestoneColumns } from "../src/csv-milestones";
import { holdsOpenItems } from "../src/open-items";
import { statedOpenIn } from "../src/stated-open";
import { wholly } from "../src/slices";
import type { CaseDate } from "../src/case-dates";
import type { Trace } from "../src/types";

const DAY = 86_400_000, END = Date.UTC(2026, 6, 13, 9), FROM = "due:case:Due date" as const, CUSTOMERS = ["Adler", "Birk", "Celik", "Dorn"];
/** An invoice: written and due so many days before 13 July 2026 (the 13th: 0; ahead: less), by its day alone. */
interface Invoice { id: string; customer: number; written: number; due: number | null; reminded?: number; worth: number }
const dealer = (seed: number) => () => { seed += 0x6D2B79F5; let t = Math.imul(seed ^ seed >>> 15, seed | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const invoices = (size: number, late = -1, seed = 3): Invoice[] => { const next = dealer(seed); return Array.from({ length: size }, (_, n) => { const customer = n % 4, due = Math.floor(customer === late ? 5 + 90 * next() : 60 * next() - 40); return { id: `R${n}`, customer, written: due + 41, due, worth: 10 + n, ...(due > 10 ? { reminded: due - 10 } : {}) }; }); };
/** The last moment of a day, as a date alone is read. */
const dayEnd = (ago: number) => Date.UTC(2026, 6, 14 - ago) - 1;
const dateOf = (list: readonly Invoice[], more: Partial<CaseDate> = {}): CaseDate => ({ label: "Due date", at: Float64Array.from(list, ({ due }) => due === null ? NaN : dayEnd(due)), named: true, begins: false, days: true, ...more });
const tableOf = (list: readonly Invoice[], date = dateOf(list), names = ["Invoice sent", "Reminded"]): FlatCases => ({
  names, ids: list.map(({ id }) => id), offsets: Int32Array.from([0, ...list.map(((sum) => ({ reminded }: Invoice) => sum += reminded === undefined ? 1 : 2)(0))]), steps: Int32Array.from(list.flatMap(({ reminded }) => reminded === undefined ? [0] : [0, 1])),
  ends: Float64Array.from(list.flatMap(({ written, reminded }) => [END - written * DAY, ...(reminded === undefined ? [] : [END - reminded * DAY])])), starts: null, dates: new Map([[`case:${date.label}`, date]]),
  columns: new Map([["case:Customer", { label: "Customer", values: CUSTOMERS, of: Uint8Array.from(list, ({ customer }) => customer), tells: true }], ["case:Status", { label: "Status", values: ["Open", "Overdue"], of: Uint8Array.from(list, ({ due }) => Number((due ?? 0) > 0)), tells: true }]]),
}) as unknown as FlatCases;
const tracesOf = (list: readonly Invoice[]): Trace[] => list.map(({ id, customer, reminded }) => ({ case_id: id, attributes: { Customer: CUSTOMERS[customer] }, events: [{ activity: "Invoice sent", timestamp: "" }, ...(reminded === undefined ? [] : [{ activity: "Reminded", timestamp: "" }])] })) as unknown as Trace[];
const everyOne = (list: readonly unknown[]) => list.map((_, index) => index), textOf = (said: readonly (string | { b: string })[]) => said.map((run) => typeof run === "string" ? run : run.b).join("");
const agesOf = (list: readonly Invoice[], table = tableOf(list), clock: LogClock = UTC_CLOCK, end = END) => wholly(openAgeSlices(table, everyOne(list), end, clock));
const one = (due: number | null, more: Partial<Invoice> = {}): Invoice => ({ id: `x${due}`, customer: 0, written: (due ?? 0) + 30, due, worth: 1, ...more });
const some = (...dues: (number | null)[]) => dues.map((due, n) => one(due, { id: `x${n}` }));

describe("round LM-C360: how far the open cases are past the day they are due", () => {
  it("counts days as one counts them on a calendar", () => {
    // Due today is not late, due yesterday is a day over though only nine hours of it have gone by.
    const ages = agesOf(some(0, 1, 30, 31, -5, null)), due = ages.due![0];
    expect([...due.past].map((seconds) => seconds > 0 ? seconds / 86_400 : Number.isNaN(seconds) ? "none" : "ahead")).toEqual(["ahead", 1, 30, 31, "ahead", "none"]);
    expect([due.over, due.ahead, due.none, due.done, due.main]).toEqual([3, 2, 1, 0, true]);
  });
  it("counts them the same where the clocks were changed in between", () => {
    const march = Date.UTC(2026, 2, 29, 1), clock: LogClock = { starts: [-Infinity, march], offsets: [60, 120], label: "Europe/Berlin", utc: false }, midnight = wallToInstant(clock, Date.UTC(2026, 6, 13));
    const list = some(1, 120, 150, 10), date = dateOf(list, { at: Float64Array.from(list, ({ due }) => wallToInstant(clock, dayEnd(due!))) }), due = agesOf(list, tableOf(list, date), clock, midnight).due![0];
    expect([...due.past].map((seconds) => seconds / 86_400)).toEqual([1, 120, 150, 10]);
  });
  it("names the ranges as a ledger does, and puts each case in one", () => {
    const list = invoices(400, 2), ages = agesOf(list), bands = bandsFrom(ages, FROM);
    expect(firstFrom(ages)).toBe(FROM);
    expect(bands.map(({ label }) => label)).toEqual(["due in over 7 days", "due within 7 days", "1 to 30 days over", "31 to 60 days over", "61 to 90 days over", "more than 90 days over"]);
    const counted = wholly(ageTableSlices(ages, FROM, bands, ageNames("case:Customer", tableOf(list), [], ages), list.map(({ worth }) => worth))), within = (from: number, to: number) => list.filter(({ due }) => due! >= from && due! <= to);
    expect(counted.all.bands.map((own) => own.length)).toEqual([within(-99, -8), within(-7, 0), within(1, 30), within(31, 60), within(61, 90), within(91, 999)].map((own) => own.length));
    expect(counted.all.worth![2]).toBe(within(1, 30).reduce((sum, { worth }) => sum + worth, 0));
    expect(counted.all.cases).toBe(400);
    // Where none is that late, or most are years late, by what tells them apart.
    expect(bandsFrom(agesOf(some(1, 2, 3, 9, 12, 25, -3)), FROM).map(({ label }) => label)).toEqual(["due within 7 days", "1 day over", "2 to 3 days over", "4 to 7 days over", "8 to 14 days over", "more than 14 days over"]);
    expect(bandsFrom(agesOf(some(200, 500, 800, 20, -3)), FROM).map(({ label }) => label)).toContain("more than 2 years over");
    // Of a deadline to the minute what is an hour over is over.
    const hours = some(0, 0, 0), timed = dateOf(hours, { days: false, at: Float64Array.from([1, 30, -4], (own) => END - own * 3_600_000) });
    expect(agesOf(hours, tableOf(hours, timed)).due![0]).toMatchObject({ over: 2, ahead: 1 });
    expect(dueBands({ past: Float64Array.from([3600, 108_000, -14_400]), days: false }).map(({ label }) => label)).toEqual(expect.arrayContaining(["due within 4 hours"]));
  });
  it("says how many are past it, by how far and what they are worth", () => {
    const list = invoices(400, 2), table = tableOf(list), ages = agesOf(list), counted = wholly(ageTableSlices(ages, FROM, bandsFrom(ages, FROM), ageNames(BY_STEP, table, [], ages), list.map(({ worth }) => worth))), past = pastDue(ages, FROM, counted, "Amount (EUR)")!;
    const over = list.filter(({ due }) => due! > 0), far = list.filter(({ due }) => due! > 30), sum = (own: readonly Invoice[]) => own.reduce((all, { worth }) => all + worth, 0).toLocaleString("en-US");
    expect(textOf(pastDueText(past))).toBe(`${over.length} of the 400 open cases are past their “Due date”, ${far.length} of them by over 30 days: ${sum(over)} of the ${sum(list)} in “Amount (EUR)”.`);
    expect(past.late.which.map((index) => list[index].id)).toEqual(over.map(({ id }) => id));
    expect(pastDueCases(past)).toBe("open cases past their “Due date”");
    const few = (...dues: (number | null)[]) => { const own = some(...dues), all = agesOf(own); return textOf(pastDueText(pastDue(all, FROM, wholly(ageTableSlices(all, FROM, bandsFrom(all, FROM), () => "x")), null)!)); };
    expect(few(40)).toBe("The one open case is past its “Due date”.");
    expect(few(40, -3, -5)).toBe("1 of the 3 open cases is past its “Due date”.");
    expect(few(40, 80, 99)).toMatch(/^All 3 open cases are past their “Due date”/);
    expect(outsideDue(agesOf(some(3, null, -2)).due![0])).toBe("1 more has no “Due date”.");
  });
  it("is read from the first step where the day says nothing", () => {
    // None is late; hardly any has one; the column is when the case began; its name says of no deadline.
    expect(firstFrom(agesOf(some(-1, -2, -3)))).toBe("began");
    expect(firstFrom(agesOf(some(4, null, null, null)))).toBe("began");
    const begun = some(5, 9, 12).map((own) => ({ ...own, written: own.due! }));
    expect(firstFrom(agesOf(begun, tableOf(begun, dateOf(begun, { label: "Requested on", at: Float64Array.from(begun, ({ written }) => END - written * DAY) }))))).toBe("began");
    const list = some(4, 5, -6);
    expect(firstFrom(agesOf(list, tableOf(list, dateOf(list, { named: false }))))).toBe("began");
    // Without the log's clock, as before.
    expect(wholly(openAgeSlices(tableOf(list), everyOne(list), END)).due).toBeUndefined();
  });
  it("does not hold a case to a day it has kept, nor takes the invoice's sending for its payment", () => {
    const list = some(5, 6, -2).map((own, n) => ({ ...own, ...(n === 1 ? { reminded: 2 } : {}) })), due = (label: string, names: string[]) => agesOf(list, tableOf(list, dateOf(list, { label }), names)).due![0];
    expect(due("Promised delivery", ["Ordered", "Delivered"])).toMatchObject({ over: 1, ahead: 1, done: 1 });
    expect(outsideDue(due("Promised delivery", ["Ordered", "Delivered"]))).toBe("1 more has done what is due by then.");
    expect(due("Invoice due date", ["Invoice sent", "Reminded"])).toMatchObject({ over: 2, ahead: 1, done: 0 });
  });
  it("says whose are late far more often, and not that reminders go to those who are", () => {
    const list = invoices(400, 2), table = tableOf(list), found = wholly(reportAgeSlices({ table, end: END }, tracesOf(list), everyOne(list), { label: "Amount", values: list.map(({ worth }) => worth) }, undefined, UTC_CLOCK))!;
    expect(found.older.map(({ column, value }) => [column, value])).toEqual([["Customer", "Celik"]]);
    const [kind] = found.older, cut = kind.band.from / 86_400;
    expect(kind.old).toBe(list.filter(({ customer, due }) => customer === 2 && due! > Math.max(0, cut - 1)).length);
    expect(textOf(olderText(kind))).toMatch(/^(All|\d+%) of the 100 open cases with Customer “Celik” are (over \d+ days )?past their “Due date”, (none|\d+%) of the 300 others\.$/);
    expect(olderCases(kind)).toMatch(/^open cases with Customer “Celik” (over \d+ days )?past their “Due date”$/);
    expect(ageSheets(found, "Amount").map(({ name, about }) => [name, about])).toEqual([["How old the open cases are", "By the days from their “Due date” to the log's end, on the calendar."], ["Open cases by Customer", "By the days from their “Due date” to the log's end, on the calendar."]]);
    for (let seed = 1; seed < 20; seed++) expect(wholly(reportAgeSlices({ table: tableOf(invoices(400, -1, seed)), end: END }, tracesOf(list), everyOne(list), null, undefined, UTC_CLOCK))!.older).toEqual([]);
  });
  it("names the cases of a cell in words", () => {
    expect(ageWords(FROM, "not due yet")).toBe("whose “Due date” is still ahead");
    expect(ageWords(FROM, "31 to 60 days over")).toBe("31 to 60 days past their “Due date”");
    expect(ageWords(FROM, "more than 90 days over")).toBe("more than 90 days past their “Due date”");
    expect(ageWords(FROM, "")).toBe("past their “Due date”");
    expect(ageWords("began", "8 to 30 days")).toBe("that began 8 to 30 days before the log ends");
  });
  it("shows the table by that day first, and lets one count from the first step", () => {
    const list = invoices(200, 2), table = tableOf(list), html = renderToStaticMarkup(createElement(OpenAges, { open: everyOne(list), cases: { table, running: new Uint8Array(200).fill(1), end: END }, traces: tracesOf(list), clock: UTC_CLOCK, amount: null, small: true, onFilterCases: () => {} }));
    expect(html).toContain("due within 7 days");
    expect(html).toMatch(/<option value="due:case:Due date" selected="">their “Due date”<\/option>/);
    expect(html).toContain(">their first step</option>");
    expect(html).toContain(`Keep these ${list.filter(({ due }) => due! > 0).length}`);
  });
  it("is on Tables too", () => {
    const list = invoices(200, 2), table = tableOf(list), running = new Uint8Array(200).fill(1), spans = wholly(caseSpanSlices(table, (from, to) => (to - from) / 1000));
    const dimensions = wholly(tableDimensionSlices([], spans, running, UTC_CLOCK, { table, end: END })), own = dimensions.find(({ id }) => id === `age:${FROM}`)!;
    expect(own.label).toBe("Days past their “Due date”");
    expect(own.groups.reduce((sum, { cases }) => sum + cases!, 0)).toBe(200);
    expect(own.groups.slice(0, 2).map(({ cases }) => cases)).toEqual([list.filter(({ due }) => due! < -7).length, list.filter(({ due }) => due! <= 0 && due! >= -7).length]);
    expect(dimensionName(own.id, [])).toBe("how far they are past their “Due date”");
    expect(startTables(dimensions, { people: false, steps: 2 }).map(({ label }) => label)).toContain("The open cases by how far they are past their “Due date”");
  });
  it("tells two lists a week apart which were paid and which have passed their day since", () => {
    const then = invoices(300).map((own) => ({ ...own, id: own.id })), EARLY = END - 7 * DAY, was = then.filter(({ written }) => written > 7), now = then.filter((_, n) => n % 5 !== 0);
    const first = tableOf(was), second = tableOf(now), early = { ...first, offsets: Int32Array.from(was, (_, n) => n).slice(), ends: Float64Array.from(was, ({ written }) => END - written * DAY), steps: new Int32Array(was.length) } as FlatCases;
    (early as { offsets: Int32Array }).offsets = Int32Array.from({ length: was.length + 1 }, (_, n) => n);
    early.ends[0] = EARLY;
    const last = now.length - 1; second.ends[second.offsets[last + 1] - 1] = END;
    const log = (table: FlatCases) => ({ table, clock: UTC_CLOCK }), both = wholly(joinLogSlices(log(early), log(second))), found = wholly(sinceExportSlices(both, new Uint8Array(was.length + now.length).fill(1), (from, to) => (to - from) / 1000, [true, true], UTC_CLOCK))!;
    const overThen = was.filter(({ due }) => due! - 7 > 0), overNow = now.filter(({ due }) => due! > 0), ids = (own: readonly Invoice[]) => new Set(own.map(({ id }) => id)), nowIds = ids(now), thenIds = ids(overThen);
    expect(found.ages!.from).toBe(FROM);
    expect(found.ages!.passed).toEqual({ label: "Due date", then: overThen.length, closed: overThen.filter(({ id }) => !nowIds.has(id)).length, came: overNow.filter(({ id }) => !thenIds.has(id)).length });
    const standing = { ...sinceStanding(found, both.table.names, "13 Jul 2026"), day: "6 Jul 2026" }, told = sinceAges(standing)!;
    expect(told.heads).toEqual(["Past their “Due date”", "6 Jul 2026", "13 Jul 2026", "Change"]);
    expect([0, 1].map((of) => told.rows[0].cases[of] + told.rows[1].cases[of])).toEqual([was.length - overThen.length, now.length - overNow.length]);
    expect(told.rows.reduce((sum, { cases }) => sum + cases[1], 0)).toBe(now.length);
    // Round LM-C363: said of lists without the table of what was due only.
    const plain = { ...standing, ages: { ...standing.ages!, due: null } };
    expect(sinceAgesAbout(standing)).toBe("By the days from their “Due date” to the end of each export.");
    expect(sinceAgesAbout(plain)).toMatch(/^By the days from their “Due date” to the end of each export\. Of the \d+ past their “Due date” on 6 Jul 2026, \d+ are open no more; \d+ others have passed it since\.$/);
    expect(sinceTables([{ what: "x", cases: [0], of: null, more: "", keep: null }], both.table, plain).find(({ name }) => name === "Ages of the open cases then")?.about).toContain("have passed it since");
  });
});

describe("round LM-C360: a ledger's list of open items, which says of none that it is paid", () => {
  const HEAD = ["Belegnr.", "Debitor", "Belegdatum", "Fälligkeit", "Betrag", "Mahnstufe"], day = (time: number) => new Date(time).toISOString().slice(0, 10).split("-").reverse().join(".");
  const items = (names = CUSTOMERS, size = 60) => { const next = dealer(8); return Array.from({ length: size }, (_, n) => { const written = END - Math.floor(100 * next()) * DAY; return [`RE-${10300 + n}`, names[n % names.length], day(written), day(written + 30 * DAY), `${1 + n},50`, `${n % 3}`]; }); };
  it("is read by the number of each invoice, not by the customers as steps", () => {
    const read = milestoneColumns(HEAD, items())!;
    expect(read.caseColumn).toBe("Belegnr.");
    expect(read.dates.map(({ name, step, why }) => [name, Boolean(step), why])).toEqual([["Belegdatum", true, undefined], ["Fälligkeit", false, "plan"]]);
    expect(milestoneColumns(["Contact", "Invoice Number", "Invoice Date", "Due Date", "Total"], items().map(([id, who, written, due, sum]) => [who, id, written, due, sum]))?.caseColumn).toBe("Invoice Number");
  });
  it("is not where a row has no amount, or is due before it was written", () => {
    expect(milestoneColumns(["Nr.", "Debitor", "Belegdatum", "Fälligkeit", "Ort", "Stufe"], items())).toBeNull();
    expect(milestoneColumns(HEAD, items().map(([id, who, written, due, ...rest]) => [id, who, due, written, ...rest]))).toBeNull();
  });
  it("is known by its columns or by what the file is called", () => {
    for (const names of [HEAD, ["Invoice", "Due", "Amount outstanding"], ["N° facture", "Reste à payer", "Solde restant"], ["Document", "Arrears after net due date"], ["Invoice", "Balance due"]]) expect(holdsOpenItems(names), names.join()).toBe(true);
    for (const file of ["open_items.csv", "Offene Posten 2026.csv", "aged-receivables.csv", "factures_impayées.csv", "Unpaid invoices.csv"]) expect(holdsOpenItems(["Invoice", "Amount"], file), file).toBe(true);
    for (const file of ["invoices.csv", "opened_orders.csv", "packaging.csv", "receivables.csv"]) expect(holdsOpenItems(["Invoice", "Amount", "Opening hours"], file), file).toBe(false);
  });
  it("holds open cases alone, unless one of them has gone another way or is paid", async () => {
    const roles = { caseColumn: "No", activityColumn: "Step", timestampColumn: "Date" }, list = (steps: readonly string[], more: readonly string[] = []) => new File([["No,Step,Date,Arrears", ...Array.from({ length: 30 }, (_, n) => steps.map((step) => `${n},${step},2026-06-${10 + n % 20},4`)).flat(), ...more].join("\n")], "fbl5n.csv");
    expect(await statedOpenIn(list(["Document Date", "Posting Date"]), ",", roles, END)).toMatchObject({ listed: true });
    expect((await statedOpenIn(list(["Document Date"]), ",", roles, END))?.ids).toHaveLength(30);
    expect(await statedOpenIn(list(["Document Date"], ["3,Posting Date,2026-06-30,4"]), ",", roles, END)).toBeNull();
    expect(await statedOpenIn(list(["Document Date", "Paid"]), ",", roles, END)).toBeNull();
  });
  it("is asked about where nothing says what is paid", () => {
    const list = invoices(60).map((own) => ({ ...own, reminded: undefined })), table = tableOf(list), over = list.filter(({ due }) => due! > 0).length;
    const unsaid = wholly(unsaidDueSlices(table, END, UTC_CLOCK));
    expect(unsaid).toEqual({ label: "Due date", over, cases: 60 });
    const page = renderToStaticMarkup(createElement(CaseEndNotes, { endings: { open: null, stopped: null }, unsaid, timeText: String }));
    expect(page).toContain(`The “Due date” of ${over} of the 60 cases has passed`);
    expect(page).toContain("Yes, all are open");
    // Steps after the first say how each went on.
    expect(wholly(unsaidDueSlices(tableOf(list.map((own) => ({ ...own, reminded: 1 }))), END, UTC_CLOCK))).toBeNull();
    expect(wholly(unsaidDueSlices(tableOf(list, dateOf(list, { named: false })), END, UTC_CLOCK))).toBeNull();
  });
  it("offers no day on which something was last done to it", () => {
    const list = invoices(60), table = tableOf(list), more = dateOf(list, { label: "Letzte Mahnung am" });
    (table.dates as Map<string, CaseDate>).set("case:Letzte Mahnung am", more);
    expect(agesOf(list, table).due!.map(({ label }) => label)).toEqual(["Due date"]);
  });
  it("counts an invoice as not over where only a reminder came after its day", () => {
    const list = some(20, 20, -5).map((own, n) => n ? own : { ...own, reminded: 5 }), table = tableOf(list), target = { from: null, to: null, limit: 0, due: { id: "case:Due date", label: "Due date", step: null } } as unknown as CaseTarget;
    const [found] = wholly(targetResultSlices(table, [target], (from, to) => (to - from) / 1000, new Uint8Array(3).fill(1)));
    expect([...found.waits!]).toEqual([1, 1, 0]);
  });
  it("does not count what was due as open where the case goes on after it", () => {
    // Buried within days, as the "Deadline" wants it, and billed weeks later: 60 are over, of 20 the bill is open, 6 are not buried yet.
    const names = ["Registered", "Buried", "Billed"], cases = Array.from({ length: 86 }, (_, n) => { const begun = END - (40 + n % 30) * DAY, buried = begun + 6 * DAY; return { steps: n < 60 ? [0, 1, 2] : n < 80 ? [0, 1] : [0], ends: n < 60 ? [begun, buried, buried + 20 * DAY] : n < 80 ? [begun, buried] : [begun], due: begun + 9 * DAY }; });
    const offsets = new Int32Array(87); cases.forEach(({ steps }, n) => { offsets[n + 1] = offsets[n] + steps.length; });
    const table = { names, ids: cases.map((_, n) => `b${n}`), offsets, steps: Int32Array.from(cases.flatMap(({ steps }) => steps)), ends: Float64Array.from(cases.flatMap(({ ends }) => ends)), starts: null, dates: new Map([["case:Deadline", { label: "Deadline", at: Float64Array.from(cases, ({ due }) => due), named: true, begins: false, days: false }]]) } as unknown as FlatCases;
    const [due] = wholly(openAgeSlices(table, Array.from({ length: 26 }, (_, n) => 60 + n), END, UTC_CLOCK)).due!;
    expect([due.over, due.ahead, due.done, due.main]).toEqual([6, 0, 20, false]);
  });
});
