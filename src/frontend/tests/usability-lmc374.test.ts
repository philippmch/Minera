import { describe, expect, it } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { chosenAmount } from "../src/case-amounts";
import { caseSpanSlices, groupingSlices } from "../src/case-groups";
import { runningCaseSlices } from "../src/case-target";
import { stepFigureChoices, stepNumberChoices, stepSideSlices } from "../src/cross-steps";
import { figureChoices, figuresOf, numberChoices, tableDimensionSlices, type TableFacts, type TableSpec } from "../src/cross-table";
import { casesOfLogSlices, flatSpan } from "../src/flat-cases";
import { UTC_CLOCK } from "../src/log-clock";
import { wholly } from "../src/slices";
import { askOf, askTables } from "../src/table-asks";
import { casesNamed } from "../src/components/TableWords";
import { answerSlices } from "../src/components/useTables";
import { amountColumns } from "../src/csv-amounts";
import { tableInWords, wordsToTry, wordsWith, type WordsKnown, type WordsRead } from "../src/table-words";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import type { Trace } from "../src/types";

// Round LM-C374: a table asked for in words, and case numbers that begin with "CR-".

const STEPS = ["Application received", "Documents requested", "Documents received", "Grid check", "Offer sent", "Offer accepted", "Offer declined", "Connection built", "Meter set", "Invoice sent"];
const HOUR = 3_600_000, DAY = 24 * HOUR;
/** 360 connection requests from March on, three every other day: what each is like follows from its number. */
const requests = Array.from({ length: 360 }, (_, n) => {
  const region = ["North", "South", "West", "City"][n % 4], type = ["Household", "Business", "Farm"][n % 3], contractor = ["Elbe Bau", "Nordkabel", "TiefWerk"][Math.floor(n / 3) % 3], at = Date.UTC(2026, 2, 2, 8) + Math.floor(n / 3) * 2 * DAY + n % 3 * HOUR;
  const path = [0, ...(n % 5 ? [] : [1, 2]), ...(n % 25 ? [] : [1, 2]), 3, 4, ...(n % 9 ? [5, 7, 8, 9] : [6])], planner = ["Ines Falk", "Tom Reiter", "Marta Nowak"][n % 7 % 3];
  const events = path.map((step, place) => ({ step, end: at + place * (2 + n % 3) * DAY, hours: 1 + (n + step) % 4, who: step === 3 ? planner : step === 7 || step === 8 ? "Crew 1" : "Lena Vogt" }));
  return { id: `CR-${26000 + n}`, region, type, contractor, fee: 600 + n * 3, amperage: [35, 50, 63][n % 11 % 3], events: n > 350 ? events.slice(0, 3) : events };
});
const traces = requests.map(({ id, region, type, contractor, fee, amperage, events }) => ({
  case_id: id, attributes: { Region: region, "Customer type": type, Contractor: contractor, "Connection fee": String(fee), Amperage: String(amperage) },
  events: events.flatMap(({ step, end, hours, who }) => [end - hours * HOUR, end].map((time, at) => ({ activity: step, timestamp: new Date(time).toISOString(), lifecycle: at ? "complete" : "start", resource: who, attributes: { Team: who === "Crew 1" ? "Field crew" : who === "Lena Vogt" ? "Office" : "Grid planning" } }))),
})) as unknown as Trace[];

function setUp(cases: readonly Trace[], names = STEPS) {
  const table = wholly(casesOfLogSlices(cases, names)), running = wholly(runningCaseSlices(table)), spans = wholly(caseSpanSlices(table, calendarSeconds)), end = flatSpan(table)![1];
  const groupings = wholly(groupingSlices(cases, table, attributeBreakdowns(cases), { measure: calendarSeconds, clock: UTC_CLOCK, duration: longDuration, since: null, targets: [], rules: [], running }));
  const facts: TableFacts = { table, spans, running, measure: calendarSeconds, working: false, targets: [], rules: [], amount: chosenAmount(table.amounts, []), end };
  const dimensions = wholly(tableDimensionSlices(groupings, spans, running, UTC_CLOCK, { table, end })), stepSides = wholly(stepSideSlices(table, groupings, UTC_CLOCK));
  const flat = (groups: { items: { id: string; label: string }[] }[]) => groups.flatMap(({ items }) => items);
  const known: WordsKnown = { dimensions, stepDimensions: stepSides.dimensions, steps: names, first: names[0], figures: [...flat(figureChoices(facts, false, dimensions)), { id: "target:due", label: "Share by their “Promised date”" }], stepFigures: flat(stepFigureChoices(facts, false, stepSides.dimensions)), numbers: numberChoices(table.amounts), stepNumbers: stepNumberChoices(table), called: { case: "Request", who: "Employee" } };
  return { facts, dimensions, stepSides, known };
}

const { known, facts, dimensions, stepSides } = setUp(traces);
/** A table in short: what is counted, rows / rows within / columns, and the figures. */
const short = (spec: TableSpec | null) => spec && [`${spec.count ?? "cases"}${spec.only ? ` of ${spec.only}` : ""}`, [spec.rows, spec.within, spec.columns].filter(Boolean).join(" x "), figuresOf(spec).map(({ show, step, to, of, value }) => [show, step, to, of?.replace(/^.*:/, ""), value].filter(Boolean).join(" ")).join(", "), ...(spec.change ? [spec.change] : [])].join(" | ");
const ask = (text: string, of = known): WordsRead => tableInWords(text, of);

describe("round LM-C374: a table asked for in words", () => {
  it.each([
    ["requests by region and month", "cases | case:Region x started:month | cases"],
    ["how many were finished each month", "cases | ended:month | cases"],
    ["How long do cases take by contractor?", "cases | case:Contractor | median, cases"],
    ["average duration by customer type per month", "cases | case:Customer type x started:month | mean"],
    ["typical duration per region and contractor and month", "cases | case:Region x case:Contractor x started:month | median"],
    ["how many cases and how long by region", "cases | case:Region | cases, median"],
    ["from Grid check to Offer sent by region", "cases | case:Region | between Grid check Offer sent, cases"],
    ["time between grid check and offer sent per month", "cases | started:month | between Grid check Offer sent, cases"],
    ["median time from \"Connection built\" to \"Meter set\" by contractor", "cases | case:Contractor | between Connection built Meter set, cases"],
    ["how long until the meter is set by contractor", "cases | case:Contractor | between Application received Meter set, cases"],
    ["how many kept the promised date, by region and by customer type", "cases | case:Region x case:Customer type | target:due"],
    ["on time by region and month", "cases | case:Region x started:month | target:due"],
    ["declined by contractor", "cases | case:Contractor | through Offer declined, cases"],
    ["documents requested more than once by customer type", "cases | case:Customer type | again Documents requested, cases"],
    ["average fee by region and month", "cases | case:Region x started:month | avg Connection fee"],
    ["total connection fee by region", "cases | case:Region | sum Connection fee, cases"],
    ["share of Household by region", "cases | case:Region | with Customer type Household, cases"],
    ["percentage of cases by region per month", "cases | case:Region x started:month | ofColumn"],
    ["how do cases end by region", "cases | case:Region x end | ofRow"],
    ["open cases by step", "cases | stands | cases"],
    ["open requests by contractor and step", "cases | case:Contractor x stands | cases"],
    ["backlog at the end of each month", "cases | open:month | cases"],
    ["cases per month compared with last month", "cases | started:month | cases | before"],
    ["cases per month compared to last year", "cases | started:month | cases | year"],
    ["number of steps per request by region", "cases | case:Region | steps, cases"],
    ["who does grid checks", "steps of Grid check | step:who | steps"],
    ["how many grid checks per person and month", "steps of Grid check | step:who x done:month | steps"],
    ["how long does a grid check take by person", "steps of Grid check | step:who | work, steps"],
    ["waiting time before grid check by region", "steps of Grid check | case:Region | wait, steps"],
    ["how many invoices did we send per month", "steps of Invoice sent | done:month | steps"],
    ["how many offers were accepted each month", "steps of Offer accepted | done:month | steps"],
    ["hours worked by team", "steps | step:Team | worked, steps"],
    ["employee workload per week", "steps | step:who x done:week | steps"],
    ["changes by region", "cases | case:Region | cases"],
  ])("%s", (text, table) => { const read = ask(text); expect(short(read.spec)).toBe(table); expect(read.unread).toEqual([]); expect(read.guesses).toEqual([]); });

  it("finds a word with a letter wrong, names what it does not know and never fills that in", () => {
    expect(short(ask("contracor by month").spec)).toBe("cases | case:Contractor x started:month | cases");
    expect(ask("banana by region")).toMatchObject({ unread: ["banana"], spec: { rows: "case:Region" } });
    expect(ask("what is the weather")).toMatchObject({ unread: ["weather"], spec: null });
    expect(ask("")).toMatchObject({ spec: null });
  });
  it("says which of several steps a word was taken for, and takes another on a click", () => {
    const text = "offer by region", read = ask(text), [guess] = read.guesses;
    expect(guess).toMatchObject({ said: "offer", as: "Offer sent", others: ["Offer accepted", "Offer declined"] });
    const next = wordsWith(text, guess, "Offer declined");
    expect(next).toBe("“Offer declined” by region");
    expect(ask(next)).toMatchObject({ guesses: [], spec: { rows: "case:Region", show: "through", step: "Offer declined" } });
  });
  it("offers to keep only the cases of the values and months it names", () => {
    const ids = requests.map(({ id }) => id), city = ask("requests in City and North by month"), march = ask("how many requests came in in March by region");
    expect(casesNamed(city, ids)).toEqual({ ids: requests.filter(({ region }) => region === "City" || region === "North").map(({ id }) => id), words: "cases with Region “City” or Region “North”" });
    expect(casesNamed(march, ids).ids).toEqual(requests.filter(({ events }) => new Date(events[0].end).getUTCMonth() === 2).map(({ id }) => id));
    expect(casesNamed(ask("City requests of Farm by month"), ids)).toEqual({ ids: requests.filter(({ region, type }) => region === "City" && type === "Farm").map(({ id }) => id), words: "cases with Region “City”, with Customer type “Farm”" });
  });
  it("says so where nothing tells what is late", () => {
    const none = { ...known, figures: known.figures.filter(({ id }) => !id.startsWith("target:")), due: "Promised date" };
    expect(ask("late by region", none)).toMatchObject({ spec: null, needsTarget: true, unread: [] });
  });
  it("shows the numbers of the log", () => {
    const answer = (text: string) => wholly(answerSlices({ facts, dimensions, stepSides }, [ask(text).spec!], false))![0].cross!;
    const fees = answer("average fee by region"), checks = answer("who does grid checks");
    for (const region of ["North", "South", "West", "City"]) { const own = requests.filter((request) => request.region === region); expect(fees.cells[fees.rows.findIndex(({ name }) => name === region)][0].value).toBeCloseTo(own.reduce((sum, { fee }) => sum + fee, 0) / own.length); }
    for (const who of ["Ines Falk", "Tom Reiter", "Marta Nowak"]) expect(checks.cells[checks.rows.findIndex(({ name }) => name === who)][0].value).toBe(requests.flatMap(({ events }) => events).filter((event) => event.step === 3 && event.who === who).length);
  });
  it("tries only what it can read", () => {
    const tries = wordsToTry(known, [0, 3, 4, 5, 7, 8, 9].map((step) => STEPS[step]));
    expect(tries.length).toBeGreaterThan(2);
    for (const text of tries) expect(ask(text), text).toMatchObject({ unread: [], guesses: [], spec: { rows: expect.any(String) } });
  });
  it("hands the same question over twice", () => {
    askTables("a.csv", "cases by region"); const first = askOf("a.csv")!;
    askTables("a.csv", "cases by region");
    expect(askOf("a.csv")).toMatchObject({ text: "cases by region" }); expect(askOf("a.csv")!.turn).toBeGreaterThan(first.turn); expect(askOf("b.csv")).toBeUndefined();
  });
});

describe("round LM-C374: numbers of change requests are no credits", () => {
  const read = (name: string, cells: readonly string[]) => amountColumns([name, "Step"], cells.map((cell) => [cell, "x"]), ",").map((column) => column.name);
  it("leaves “CR-27094” and “CAD-17” as they are", () => {
    expect(read("Request", ["CR-27094", "CR-27025", "CR-9"])).toEqual([]);
    expect(read("Request", ["CR-27094", "DR-27025"])).toEqual([]);
    expect(read("Issue", ["CAD-17", "CAD-1204"])).toEqual([]);
  });
  it("still reads credits and debits", () => {
    expect(read("Amount", ["CR 27,094.00", "DR 12.50"])).toEqual(["Amount"]);
    expect(read("Amount", ["EUR-100", "EUR 250.50"])).toEqual(["Amount"]);
  });
});
