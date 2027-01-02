import { describe, expect, it } from "vitest";
import { asksForTable, tokensOf } from "../src/asked-words";
import { findCases, searchFilters, type CaseQueryContext } from "../src/case-search";
import { casesInWords, caseWordsKnownSlices, caseWordsReading, caseWordsToTry, saysSentence, type CaseWordsRead } from "../src/case-words";
import { wholly } from "../src/slices";
import { tableInWords, type WordsKnown } from "../src/table-words";
import type { Trace } from "../src/types";

// Round LM-C375: a search that says which cases are meant, in English and in German.

const HOUR = 3_600_000, DAY = 24 * HOUR;
const STEPS = ["Reported", "Triaged", "Appointment booked", "No access", "Visit", "Parts ordered", "Work completed", "Tenant signed off", "Reopened", "Cancelled by tenant"];
/** 420 repairs from January on, two a day: what each is like follows from its number. */
const repairs = Array.from({ length: 420 }, (_, n) => {
  const trade = ["Plumbing", "Electrical", "Gas & heating", "Roofing", "Damp and mould"][n % 5], estate = ["Elm Park", "St. Ann's", "Northgate", "Quayside"][n % 7 % 4], priority = ["Emergency", "Urgent", "Routine"][n % 11 % 3], cost = 20 + n * 37 % 1400;
  const path = n % 13 === 0 ? [0, 1, 9] : n > 408 ? [0, 1, 2] : [0, 1, 2, ...(n % 6 ? [] : [3, 2]), ...(n % 18 ? [] : [3, 2]), 4, ...(n % 4 ? [] : [5]), 6, ...(n % 17 ? [] : [8, 6]), ...(n % 9 ? [7] : [])];
  const at = Date.UTC(2026, 0, 5, 8) + Math.floor(n / 2) * DAY + n % 2 * HOUR, gap = 1 + Math.floor(n / 3) % 5;
  return { id: `RP-${4000 + n}`, trade, estate, priority, cost, due: at + 21 * DAY, events: path.map((step, place) => ({ step, at: at + place * gap * DAY, who: step === 4 || step === 6 || step === 3 ? ["Piotr Nowak", "Sam Reed"][n % 3 % 2] : "Desk" })) };
});
type Repair = typeof repairs[number];
const german = { step: ["Gemeldet", "Geprüft", "Termin vereinbart", "Niemand da", "Besuch", "Teile bestellt", "Repariert", "Abgenommen", "Erneut geöffnet", "Storniert"], Gewerk: { Plumbing: "Sanitär", Electrical: "Elektro", "Gas & heating": "Heizung", Roofing: "Dach", "Damp and mould": "Schimmel" }, Stadtteil: { "Elm Park": "Altstadt", "St. Ann's": "Südring", Northgate: "West", Quayside: "Hafen" } } as const;
const day = (time: number) => new Date(time).toISOString().slice(0, 10);
const tracesOf = (attributes: (own: Repair) => Record<string, string>) => repairs.map((own) => ({ case_id: own.id, attributes: attributes(own), events: own.events.map(({ step, at, who }) => ({ activity: step, timestamp: new Date(at).toISOString(), resource: who, attributes: {} })) })) as unknown as Trace[];

const english = tracesOf(({ trade, estate, priority, cost, due }) => ({ Trade: trade, Estate: estate, Priority: priority, "Est. cost (inc VAT)": String(cost), "Target date": day(due) }));
const deutsch = tracesOf(({ trade, estate, cost }) => ({ Gewerk: german.Gewerk[trade as "Roofing"], Stadtteil: german.Stadtteil[estate as "Northgate"], "Kosten in EUR": String(cost) }));
const last = Math.max(...repairs.flatMap(({ events }) => events.map(({ at }) => at)));

function reader(traces: readonly Trace[], steps: readonly string[]) {
  const known = wholly(caseWordsKnownSlices(traces, steps, null, last)), index = traces.map((trace, key) => ({ key, trace, text: "" }));
  const open = new Set(repairs.filter(({ events }) => events.length === 3 && events[2].step === 2).map(({ id }) => id)), states = { open, late: new Set(repairs.filter((own) => took(own) > 22).map(({ id }) => id)) };
  const context = { activities: steps, traces, working: false, states } as unknown as CaseQueryContext & Parameters<typeof searchFilters>[3];
  const read = (text: string) => casesInWords(text, known);
  const found = (own: CaseWordsRead) => findCases(index, own.parsed, context).map(({ trace }) => String(trace.case_id));
  return { known, read, found, context, says: (text: string) => caseWordsReading(read(text), context) };
}
const took = ({ events }: Repair) => (events.at(-1)!.at - events[0].at) / DAY;
const times = ({ events }: Repair, step: number) => events.filter((own) => own.step === step).length;
const first = ({ events }: Repair, step: number) => events.find((own) => own.step === step);
const month = (time: number) => new Date(time).getUTCMonth() + 1;
const ids = (meets: (own: Repair) => boolean) => { const own = repairs.filter(meets).map(({ id }) => id); expect(own.length).toBeGreaterThan(0); expect(own.length).toBeLessThan(repairs.length); return own; };
const en = reader(english, STEPS), de = reader(deutsch, german.step);

describe("round LM-C375: cases asked for in words", () => {
  it.each<[string, (own: Repair) => boolean]>([
    ["plumbing in Elm Park", ({ trade, estate }) => trade === "Plumbing" && estate === "Elm Park"],
    ["plumbing jobs in Elm Park that took more than 10 days", (own) => own.trade === "Plumbing" && own.estate === "Elm Park" && took(own) > 10],
    ["cases in Quayside or Northgate without a visit", (own) => /Quay|North/.test(own.estate) && !times(own, 4)],
    ["neither plumbing nor electrical", ({ trade }) => !/Plumb|Elec/.test(trade)],
    ["emergency repairs never completed", (own) => own.priority === "Emergency" && !times(own, 6)],
    ["no access more than once", (own) => times(own, 3) > 1],
    ["no visit", (own) => !times(own, 4)],
    ["parts ordered but not signed off", (own) => times(own, 5) > 0 && !times(own, 7)],
    ["reopened in Northgate", (own) => times(own, 8) > 0 && own.estate === "Northgate"],
    ["visited by Nowak and costing over 500", (own) => own.events.some(({ step, who }) => step === 4 && who === "Piotr Nowak") && own.cost > 500],
    ["under £50 or over £1,000", ({ cost }) => cost < 50 || cost > 1000],
    ["cost between 200 and 300 for gas", ({ cost, trade }) => cost >= 200 && cost <= 300 && trade === "Gas & heating"],
    ["roofing reported in March", (own) => own.trade === "Roofing" && month(own.events[0].at) === 3],
    ["logged last month", (own) => month(own.events[0].at) === month(last) - 1],
    ["roofing this quarter", (own) => own.trade === "Roofing" && Math.floor((month(own.events[0].at) - 1) / 3) === Math.floor((month(last) - 1) / 3)],
    ["repairs that skipped the visit", (own) => !times(own, 4)],
    ["visit in April", (own) => own.events.some(({ step, at }) => step === 4 && month(at) === 4)],
    ["target date in March", ({ due }) => month(due) === 3],
    ["cancelled by tenant, not emergency", (own) => times(own, 9) > 0 && own.priority !== "Emergency"],
    ["jobs that ended with appointment booked", ({ events }) => events.at(-1)!.step === 2],
    ["more than 3 days from appointment booked to visit", (own) => { const visit = first(own, 4), booked = first(own, 2); return !!visit && !!booked && visit.at - booked.at > 3 * DAY; }],
    ["St Anns", ({ estate }) => estate === "St. Ann's"],
    ["still open", ({ events }) => events.length === 3 && events[2].step === 2],
    ["late roofing", (own) => own.trade === "Roofing" && took(own) > 22],
  ])("%s", (text, meets) => {
    const read = en.read(text);
    expect(read.unread).toEqual([]);
    expect(en.found(read)).toEqual(ids(meets));
  });

  it.each<[string, (own: Repair) => boolean]>([
    ["Sanitär in der Altstadt, länger als 10 Tage", (own) => own.trade === "Plumbing" && own.estate === "Elm Park" && took(own) > 10],
    ["ohne Besuch im Hafen oder in West", (own) => !times(own, 4) && /Quay|North/.test(own.estate)],
    ["weder Dach noch Schimmel", ({ trade }) => !/Roof|Damp/.test(trade)],
    ["mehr als einmal niemand da", (own) => times(own, 3) > 1],
    ["nicht abgenommen", (own) => !times(own, 7)],
    ["Teile bestellt, aber nicht abgenommen", (own) => times(own, 5) > 0 && !times(own, 7)],
    ["Kosten über 1.000 €", ({ cost }) => cost > 1000],
    ["teurer als 1000 Euro", ({ cost }) => cost > 1000],
    ["Heizung, gemeldet im März", (own) => own.trade === "Gas & heating" && month(own.events[0].at) === 3],
  ])("%s", (text, meets) => {
    const read = de.read(text);
    expect(read.unread).toEqual([]);
    expect(de.found(read)).toEqual(ids(meets));
  });

  it("says what it understood, and names what it did not", () => {
    expect(en.says("plumbing in Elm Park that took more than 30 days without a visit")).toBe("Trade is “Plumbing”, Estate is “Elm Park”, the case takes more than 30 days, “Visit” is not done");
    expect(en.says("still open")).toBe("still open");
    const read = en.read("zebra roofing without a visit");
    expect(read.unread).toEqual(["zebra"]);
    expect(en.found(read)).toEqual(ids((own) => own.trade === "Roofing" && !times(own, 4)));
  });

  it("reads in which order the cases are asked for", () => {
    expect(en.read("the 10 slowest roofing jobs")).toMatchObject({ order: "longest", unread: [] });
    expect(en.read("most expensive in Northgate").order).toBe("largest");
    expect(de.read("die längsten in West").order).toBe("longest");
  });

  it("offers sentences of the log's own names that find cases", () => {
    const tries = caseWordsToTry(en.known);
    expect(tries.length).toBeGreaterThan(1);
    for (const text of tries) { const read = en.read(text); expect([text, read.unread, en.found(read).length > 0]).toEqual([text, [], true]); }
  });

  it("knows a sentence from words to look for", () => {
    for (const text of ["without a visit", "longer than 10 days", "ohne Besuch", "neither plumbing nor electrical"]) expect(saysSentence(text)).toBe(true);
    for (const text of ["RP-4012", "visit", "Piotr Nowak", "without", "“no access”"]) expect(saysSentence(text)).toBe(false);
  });

  it("keeps what was found as conditions that last, not as a list of cases", () => {
    const filter = (text: string, keep = true) => searchFilters(null, en.read(text).parsed, keep, en.context);
    for (const text of ["plumbing in Elm Park that took more than 10 days", "cases in Quayside or Northgate without a visit", "no access more than once", "under £50 or over £1,000", "visited by Nowak and costing over 500"]) {
      const own = filter(text);
      expect([text, own === null, JSON.stringify(own).includes("RP-4")]).toEqual([text, false, false]);
      if (!/took/.test(text)) expect([text, filter(text, false) === null]).toEqual([text, false]);
    }
    // Who is late today is another question tomorrow: these go by their numbers.
    expect(filter("still open")).toBeNull();
  });
});

describe("round LM-C375: tables and amounts", () => {
  const known = { dimensions: [{ id: "case:Stadtbezirk", label: "Stadtbezirk", head: "Columns of the log", groups: [] }, { id: "case:Art", label: "Art", head: "Columns of the log", groups: [] }, { id: "started:month", label: "Month they started", head: "When", groups: [] }], stepDimensions: [], steps: ["Gemeldet", "Geprüft"], first: "Gemeldet", figures: [{ id: "cases", label: "Number of cases" }, { id: "median", label: "Typical duration" }], stepFigures: [], numbers: [], stepNumbers: [], values: [] } as unknown as WordsKnown;
  it.each([["Anzahl nach Monat und Bezirk", "started:month", "case:Stadtbezirk"], ["wie viele Fälle pro Stadtbezirk", "case:Stadtbezirk", undefined], ["Fälle je Art", "case:Art", undefined]])("reads “%s”", (text, rows, other) => {
    const { spec, unread } = tableInWords(text, known);
    expect(unread).toEqual([]);
    expect([spec?.rows, spec?.within || spec?.columns || undefined]).toEqual([rows, other]);
  });

  it("knows a question for a table from one for cases", () => {
    for (const text of ["how many cases by estate", "cost per month", "Anzahl nach Monat", "Kosten je Art"]) expect(asksForTable(text)).toBe(true);
    for (const text of ["late roofing", "visited by Nowak", "ohne Besuch in West"]) expect(asksForTable(text)).toBe(false);
  });

  it("takes an amount with its tax named for an amount", () => {
    const rows = Array.from({ length: 30 }, (_, n) => [`RP-${n}`, String(40 + n * 7.5)]);
    for (const head of ["Est. cost (inc VAT)", "Betrag inkl. MwSt."]) expect(JSON.stringify(wholly(caseWordsKnownSlices(rows.map(([id, value]) => ({ case_id: id, attributes: { [head]: value }, events: [{ activity: 0, timestamp: "2026-01-05T08:00:00Z", attributes: {} }] })) as unknown as Trace[], ["A"], null)).columns)).toContain('"money":true');
  });

  it("writes ß and ss alike", () => expect(tokensOf("Straße")[0].word).toBe(tokensOf("Strasse")[0].word));
});
