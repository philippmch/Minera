// Round LM-C359: how old the open cases are, and a service desk's list of its open tickets.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { OpenAges } from "../src/components/OpenAges";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { chosenAmount } from "../src/case-amounts";
import { caseSpanSlices, groupingSlices } from "../src/case-groups";
import { answerSlices } from "../src/components/useTables";
import { stepSideSlices } from "../src/cross-steps";
import { tableDimensionSlices, tableNotes, tableTitle, type TableFacts, type TableSpec } from "../src/cross-table";
import { milestoneColumns } from "../src/csv-milestones";
import { resetEndMarks } from "../src/end-marks";
import { joinLogSlices, type FlatCases } from "../src/flat-cases";
import { UTC_CLOCK } from "../src/log-clock";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import { ageBands, ageChoiceSlices, ageNames, ageSheets, ageTableSlices, bandOf, begunBeforeText, olderCases, olderKindSlices, olderText, openAgeSlices, openEnded, openOf, reportAgeSlices } from "../src/open-ages";
import { inBands, sinceAges, sinceExportSlices, sinceRows, sinceStanding, sinceTables } from "../src/since-export";
import { wholly } from "../src/slices";
import { saysItIsOpen, statedOpenIn } from "../src/stated-open";
import { comesTo } from "../src/step-twins";
import { showStillOpen } from "../src/still-open";
import type { Trace } from "../src/types";

const DAY = 86_400, MS = DAY * 1000, T0 = Date.UTC(2026, 0, 5), END = T0 + 200 * MS, NAMES = ["Ordered", "Sent", "Delivered", "Paid"], SUPPLIERS = ["Siemens", "Nordlicht", "Brandt", "Weber"];
const dealer = (seed: number) => () => { seed += 0x6D2B79F5; let t = Math.imul(seed ^ seed >>> 15, seed | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
interface Order { id: string; supplier: number; began: number; last: number; steps: number }
/** Open orders: how many days before the end each began and was last touched; those of supplier `slow` are older. */
const orders = (size: number, slow = -1, seed = 7): Order[] => { const next = dealer(seed); return Array.from({ length: size }, (_, n) => { const supplier = n % 4, began = supplier === slow ? 20 + 70 * next() : 45 * next() * next(), steps = 1 + Math.floor(3 * next()); return { id: `o${n}`, supplier, began, last: steps === 1 ? began : began * next(), steps }; }); };
const tableOf = (list: readonly Order[], end = END): FlatCases => ({
  names: NAMES, ids: list.map(({ id }) => id), offsets: Int32Array.from([0, ...list.map(((sum) => ({ steps }: Order) => sum += steps)(0))]), steps: Int32Array.from(list.flatMap(({ steps }) => Array.from({ length: steps }, (_, at) => at))),
  ends: Float64Array.from(list.flatMap(({ began, last, steps }) => Array.from({ length: steps }, (_, at) => end - MS * (at === steps - 1 ? last : at ? (began + last) / 2 : began)))), starts: null,
  columns: new Map([["case:Supplier", { label: "Supplier", values: SUPPLIERS, of: Uint8Array.from(list, ({ supplier }) => supplier), tells: true }]]),
}) as FlatCases;
const tracesOf = (list: readonly Order[]): Trace[] => list.map(({ id, supplier, steps }, n) => ({ case_id: id, attributes: { Supplier: SUPPLIERS[supplier], Customer: `Customer ${n % 40}`, Invoice: `R${n}` }, events: NAMES.slice(0, steps).map((activity) => ({ activity, timestamp: "" })) })) as unknown as Trace[];
const everyOne = (list: readonly unknown[]) => list.map((_, index) => index), textOf = (said: readonly (string | { b: string })[]) => said.map((run) => typeof run === "string" ? run : run.b).join("");

afterEach(() => { showStillOpen(null); resetEndMarks(); });

describe("round LM-C359: how old the open cases are", () => {
  it("takes the ranges that tell the ages apart, by whole days", () => {
    const even = (to: number) => Array.from({ length: 400 }, (_, n) => n / 400 * to * DAY);
    expect(ageBands(even(120)).map(({ label }) => label)).toEqual(["up to 7 days", "8 to 30 days", "31 to 60 days", "61 to 90 days", "over 90 days"]);
    // What is not yet 8 days old is in "up to 7 days".
    expect(ageBands(even(120))[0].to).toBe(8 * DAY);
    expect(ageBands(even(2500)).map(({ label }) => label).slice(-2)).toEqual(["3 to 5 years", "over 5 years"]);
    expect(ageBands(even(0.03))[0].label).toBe("under 5 minutes");
    // None younger, none older: no column for them.
    expect(ageBands([40, 45, 50, 70].map((days) => days * DAY)).map(({ label }) => label)).not.toContain("up to 7 days");
    expect(ageBands([])).toEqual([]);
    expect(ageBands([NaN, 3 * DAY])).toHaveLength(1);
  });
  it("puts every age in one range, those of another log too where the ranges have no end", () => {
    const bands = ageBands(Array.from({ length: 100 }, (_, n) => (20 + n / 2) * DAY));
    for (const band of bands) expect(band.from).toBeLessThan(band.to);
    expect(bandOf(2 * DAY, bands)).toBe(-1);
    expect(inBands([2 * DAY, 30 * DAY, 5000 * DAY], bands).reduce((sum, own) => sum + own, 0)).toBe(3);
    expect(openEnded(bands)[0].from).toBe(0);
  });
  it("counts the open cases by the step they stand at, or a column, as one counts them by hand", () => {
    const list = orders(300), table = tableOf(list), ages = wholly(openAgeSlices(table, everyOne(list), END)), bands = ageBands(ages.began);
    const counted = wholly(ageTableSlices(ages, "began", bands, ageNames("stands", table, [], ages)));
    for (const [step, name] of NAMES.slice(0, 3).entries()) expect(counted.rows.find((row) => row.name === name)!.bands.map((own) => own.length)).toEqual(bands.map(({ from, to }) => list.filter((order) => order.steps === step + 1 && order.began * DAY >= from && order.began * DAY < to).length));
    expect(counted.all.cases).toBe(300);
    const worth = list.map((_, n) => n), touched = wholly(ageTableSlices(ages, "touched", ageBands(ages.touched), ageNames("case:Supplier", table, [], ages), worth));
    expect(touched.rows.map(({ cases }) => cases)).toEqual([75, 75, 75, 75]);
    expect(touched.all.worth!.reduce((sum, own) => sum + own, 0)).toBe(300 * 299 / 2);
  });
  it("leaves out those that stopped only where most do", () => {
    expect(openOf(Uint8Array.from([0, 1, 2, 0, 0]))).toEqual([1, 2]);
    expect(openOf(Uint8Array.from([2, 2, 2, 1, 0]))).toEqual([3]);
  });
  it("offers the columns that tell them apart, customers too, and not each case's own number", () => {
    const list = orders(300), table = tableOf(list), ages = wholly(openAgeSlices(table, everyOne(list), END)), choices = wholly(ageChoiceSlices(table, tracesOf(list), ages));
    expect(choices.map(({ label }) => label)).toEqual(["the step they are at", "Supplier", "Customer"]);
    const byCustomer = wholly(ageTableSlices(ages, "began", ageBands(ages.began), ageNames(choices[2].id, table, tracesOf(list), ages)));
    expect(byCustomer.rows).toHaveLength(40);
    // A column that only says again which step they stand at is no other way to part them.
    const again = { ...table, columns: new Map([["case:State", { label: "State", values: NAMES, of: Uint8Array.from(list, ({ steps }) => steps - 1), tells: true }]]) } as unknown as FlatCases;
    expect(wholly(ageChoiceSlices(again, tracesOf(list), ages)).map(({ label }) => label)).not.toContain("State");
  });
  it("says whose open cases are much older, and only then", () => {
    const of = (list: readonly Order[]) => { const table = tableOf(list), ages = wholly(openAgeSlices(table, everyOne(list), END)); return wholly(olderKindSlices(table, ages, ageBands(ages.began))); };
    const list = orders(300, 1), [kind, ...more] = of(list), cut = kind.band.from / DAY;
    expect([kind.column, kind.value, more.length]).toEqual(["Supplier", "Nordlicht", 0]);
    expect(kind.old).toBe(list.filter(({ supplier, began }) => supplier === 1 && began >= cut).length);
    expect(kind.othersOld).toBe(list.filter(({ supplier, began }) => supplier !== 1 && began >= cut).length);
    expect(textOf(olderText(kind))).toMatch(/^(All|\d+%) of the 75 open cases with Supplier “Nordlicht” began over \d+ days before the log ends, (none|\d+%) of the 225 others\.$/);
    expect(olderCases(kind)).toMatch(/^open cases with Supplier “Nordlicht” that began over \d+ days before the log ends$/);
    for (let seed = 1; seed < 20; seed++) expect(of(orders(300, -1, seed))).toEqual([]);
  });
  it("gives the report and the workbook the same table, with the supplier's own beside it", () => {
    const list = orders(300, 1), table = tableOf(list), found = wholly(reportAgeSlices({ table, end: END }, tracesOf(list), everyOne(list), { label: "Order value", values: list.map(() => 10) }, ["o1", "o2", "gone"]))!;
    expect([found.before, found.kind?.label]).toEqual([2, "Supplier"]);
    const sheets = ageSheets(found, "Order value");
    expect(sheets.map(({ name }) => name)).toEqual(["How old the open cases are", "Open cases by Supplier"]);
    expect([...sheets[0].rows].at(-1)!.at(-1)).toBe(3000);
    expect(begunBeforeText(2, 300)).toBe("2 of them were already running when the log begins, and are older than it can tell.");
    // Four cases, or all of one age, make no table.
    expect(wholly(reportAgeSlices({ table, end: END }, tracesOf(list), [0, 1, 2, 3], null))).toBeNull();
    const one = tableOf(Array.from({ length: 50 }, (_, n) => ({ id: `n${n}`, supplier: 0, began: 2, last: 2, steps: 1 })));
    expect(wholly(reportAgeSlices({ table: one, end: END }, tracesOf(orders(50)), everyOne(one.ids), null))).toBeNull();
  });
  it("stands on Timing with its rows, sums and the sentence", () => {
    const list = orders(200, 1), html = renderToStaticMarkup(createElement(OpenAges, { open: everyOne(list), cases: { table: tableOf(list), running: new Uint8Array(200).fill(1), end: END }, traces: tracesOf(list), amount: null, small: true, onFilterCases: () => undefined, onTable: () => undefined }));
    expect(html).toContain("How old the open cases are");
    expect(html).toContain("Nordlicht");
    expect(html).toMatch(/Keep these \d+/);
    expect(html).toContain("Change it on Tables");
  });
});

describe("round LM-C359: the open cases by age on Tables", () => {
  it("counts them alone, by step and by any column, and how long they have been up to the log's end", () => {
    const list = orders(300), table = tableOf(list), running = Uint8Array.from(list, (_, n) => n % 3 ? 1 : 0), open = list.filter((_, n) => running[n]), traces = tracesOf(list), spans = wholly(caseSpanSlices(table, calendarSeconds));
    const groupings = wholly(groupingSlices(traces, table, attributeBreakdowns(traces), { measure: calendarSeconds, clock: UTC_CLOCK, duration: longDuration, since: null, targets: [], rules: [], running })), facts: TableFacts = { table, spans, running, measure: calendarSeconds, working: false, targets: [], rules: [], amount: chosenAmount(null, []), end: END } as TableFacts;
    const dimensions = wholly(tableDimensionSlices(groupings, spans, running, UTC_CLOCK, { table, end: END })), known = { facts, dimensions, stepSides: wholly(stepSideSlices(table, groupings, UTC_CLOCK)), traces }, of = (spec: TableSpec) => wholly(answerSlices(known, [spec], false))![0].cross!;
    const cross = of({ rows: "stands", columns: "age:began", show: "cases" }), bands = ageBands(open.map(({ began }) => began * DAY));
    expect(cross.columns.map(({ name }) => name)).toEqual([...bands.map(({ label }) => label), "All"]);
    expect(tableTitle(cross)).toBe("Number of open cases by step they are at and how long ago they began");
    for (const name of NAMES.slice(0, 3)) expect(cross.cells[cross.rows.findIndex((row) => row.name === name)].slice(0, -1).map((cell) => cell.value)).toEqual(bands.map(({ from, to }) => open.filter((order) => NAMES[order.steps - 1] === name && order.began * DAY >= from && order.began * DAY < to).length));
    expect(tableNotes(cross).join(" ")).toContain("Only the cases still open when the log ends are counted");
    // The typical one of those at a step has been open so long by the end of the log, not up to its last step.
    const long = of({ rows: "stands", columns: "", show: "median" } as TableSpec), sent = open.filter(({ steps }) => steps === 2).map(({ began }) => began * DAY).sort((a, b) => a - b);
    expect(long.cells[long.rows.findIndex(({ name }) => name === "Sent")][0].value).toBeCloseTo((sent[sent.length - 1 >> 1] + sent[sent.length >> 1]) / 2, 0);
    expect(wholly(tableDimensionSlices(groupings, spans, new Uint8Array(300), UTC_CLOCK, { table, end: END })).some(({ id }) => id === "stands")).toBe(false);
  });
});

describe("round LM-C359: two lists of open cases by their age", () => {
  const since = (first: FlatCases, second: FlatCases, listed: readonly [boolean, boolean] = [true, true]) => {
    const log = (table: FlatCases) => ({ table, clock: UTC_CLOCK }), both = wholly(joinLogSlices(log(first), log(second))), found = wholly(sinceExportSlices(both, new Uint8Array(both.table.ids.length).fill(1), (from, to) => (to - from) / 1000, listed))!;
    return { both, found, rows: sinceRows(found, both.table.names, { day: "1 Jul 2026", duration: String, filtered: [false, false] }) };
  };
  it("counts both in the same ranges, each to its own end", () => {
    const list = orders(300), week = 7, later = list.filter((_, n) => n % 5 > 0).map((order) => ({ ...order, began: order.began + week, last: order.last + week })), fresh = orders(60, -1, 3).map((order) => ({ ...order, id: `new ${order.id}`, began: order.began % week, last: Math.min(order.last, order.began % week) }));
    // Somebody did something at the very end of both, which is when they end.
    later[0].last = 0; list[0].last = 0;
    const { found, both, rows } = since(tableOf(list), tableOf([...later, ...fresh], END + week * MS)), ages = found.ages!;
    const by = (all: readonly Order[]) => ages.bands.map(({ from, to }, at) => all.filter(({ began }) => (began * DAY >= from || at === 0) && (began * DAY < to || at === ages.bands.length - 1)).length);
    expect(ages.then).toEqual(by(list));
    expect(ages.now).toEqual(by([...later, ...fresh]));
    const standing = { ...sinceStanding(found, both.table.names, "8 Jul 2026"), day: "1 Jul 2026" }, told = sinceAges(standing)!;
    expect(told.heads).toEqual(["How long ago they began", "1 Jul 2026", "8 Jul 2026", "Change"]);
    expect(told.rows[0]).toEqual({ name: ages.bands[0].label, cases: [ages.then[0], ages.now[0]], change: ages.now[0] === ages.then[0] ? "0" : `${ages.now[0] > ages.then[0] ? "+" : "−"}${Math.abs(ages.now[0] - ages.then[0])}` });
    expect(sinceTables(rows, both.table, standing).map(({ name }) => name)).toContain("Ages of the open cases then");
    expect(sinceAges({ ...standing, older: [{ day: "24 Jun 2026", at: [], ages: ages.then }] })!.rows[0].cases).toHaveLength(3);
  });
  it("knows a list that says only how each ticket stands now, and when that last changed", () => {
    const names = ["Opened", "New", "In Progress", "On Hold"], make = (tickets: readonly (readonly [id: string, state: number, updated: number])[]): FlatCases => ({
      names, ids: tickets.map(([id]) => id), offsets: Int32Array.from({ length: tickets.length + 1 }, (_, n) => 2 * n), steps: Int32Array.from(tickets.flatMap(([, state]) => [0, state])), ends: Float64Array.from(tickets.flatMap(([, , updated], n) => [T0 - (n + 1) * MS, T0 + updated * MS])), starts: null, columns: new Map(),
    }) as FlatCases;
    const then = make([["a", 1, 1], ["b", 2, 2], ["c", 3, 3], ["d", 3, 4], ["e", 2, 5]]), now = make([["a", 2, 8], ["b", 2, 9], ["c", 3, 3], ["d", 2, 10]]), { found, rows } = since(then, now);
    expect(found.latest).toBe(true);
    expect(["moved", "touched", "still", "closed"].map((kind) => found.cases.get(kind as "moved")?.length)).toEqual([2, 1, 1, 1]);
    expect(rows.map(({ what }) => what)).toEqual(["Open then, stand elsewhere now", "Open then, closed since", "Open then, changed since, but stand where they did", "Open then, not changed since"]);
    // “b” did not come to In Progress anew.
    expect(found.standing.find(({ step }) => names[step] === "In Progress")).toMatchObject({ then: 2, now: 3, came: 2, left: 1 });
  });
});

describe("round LM-C359: a service desk's list of its open tickets", () => {
  const STATES = ["New", "In Progress", "On Hold - Awaiting Vendor", "On Hold - Awaiting Caller"], HEAD = ["Number", "Opened", "Priority", "State", "Assignment group", "Assigned to", "Updated"];
  const stamp = (time: number) => new Date(time).toISOString().slice(0, 19).replace("T", " ");
  const rows = (states: readonly string[], size = 60) => { const next = dealer(5); return Array.from({ length: size }, (_, n) => { const came = T0 + n * MS * 1.7; return [`INC00${10450 + n}`, stamp(came), `${1 + n % 4} - Low`, states[n % states.length], ["Network", "Desk", "SAP"][n % 3], ["Ewa", "Ben", "Ines", "Jo"][n % 4], stamp(came + next() * 20 * MS)]; }); };
  const dateOf = (names: readonly string[], list: string[][], name: string) => milestoneColumns(names, list)?.dates.find((date) => date.name === name);
  it("is read as when each came in, and then how it stands", () => {
    expect(milestoneColumns(HEAD, rows(STATES))?.caseColumn).toBe("Number");
    expect(dateOf(HEAD, rows(STATES), "Updated")).toMatchObject({ step: true, status: "State" });
    expect(dateOf(HEAD, rows(STATES), "Opened")).toMatchObject({ step: true });
    const jira = ["Issue key", "Created", "Priority", "Status", "Project", "Assignee", "Last modified"];
    expect(dateOf(jira, rows(["Backlog", "Selected for Development", "Blocked", "In Review", "Ready for QA"]), "Last modified")).toMatchObject({ status: "Status" });
  });
  it("is not where a status says nothing of something being done", () => {
    // Round LM-C363: where some are over it is, too (usability-lmc363.test.ts).
    expect(dateOf(HEAD, rows([...STATES, "Resolved"]), "Updated")?.status).toBe("State");
    expect(dateOf(HEAD, rows(["Active", "Pending"]), "Updated")?.status).toBeUndefined();
    expect(dateOf(HEAD.map((name) => name === "Updated" ? "Last viewed" : name), rows(STATES), "Last viewed")?.status).toBeUndefined();
  });
  it("knows more words for what is open", () => {
    for (const open of ["New", "On Hold - Awaiting Vendor", "Pending (customer)", "Waiting: parts", "Blocked", "Ready for test", "Neu", "Zugewiesen", "Reopened", "Selected for Development"]) expect(saysItIsOpen(open), open).toBe(true);
    for (const other of ["Closed - awaiting feedback", "Resolved", "Done", "Paid", "New York", "In force", "Cancelled", "Shipped"]) expect(saysItIsOpen(other), other).toBe(false);
  });
  it("takes a list with a single date, whose status is the step, for one of open cases", async () => {
    const file = (states: readonly string[], again = false) => new File([["Ticket,Opened,Status", ...Array.from({ length: 40 }, (_, n) => `${again ? n >> 1 : n},2026-06-${10 + n % 20},${states[n % states.length]}`)].join("\n")], "open.csv"), roles = { caseColumn: "Ticket", activityColumn: "Status", timestampColumn: "Opened" };
    expect(await statedOpenIn(file(["Open", "Pending", "Waiting on customer"]), ",", roles, END)).toMatchObject({ listed: true, stated: "Status" });
    expect((await statedOpenIn(file(["Open", "Partly paid", "Reminded"]), ",", roles, END))?.ids).toHaveLength(40);
    expect(await statedOpenIn(file(["Open", "Pending", "Closed"]), ",", roles, END)).toBeNull();
    // A history of states says by its times which cases are open.
    expect(await statedOpenIn(file(["Open", "Pending"], true), ",", roles, END)).toBeNull();
  });
  it("says where they stand, and not that they end there", () => {
    expect(comesTo(["Opened", "On Hold"], { step: 1, last: true })).toBe("end with “On Hold”");
    showStillOpen({ ids: ["a"], until: [null], end: END, listed: true });
    expect(comesTo(["Opened", "On Hold"], { step: 1, last: true })).toBe("stand at “On Hold”");
  });
});
