// Round LM-C350: how long the last case of the same customer, patient or machine took, and what the last two had in common. Told as a cause, and as a column.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { addedColumnRows, columnSources, columnSteps, columnWords, type AddedColumn } from "../src/added-columns";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { besideColumn } from "../src/beside-column";
import { againSlices, comingAgainSlices, earlierSlices, earlierUnseen, showCasesOf } from "../src/cases-again";
import { guessCsvRoles } from "../src/csv-column-guess";
import { columnDraft, draftColumn, newColumnDraft } from "../src/column-drafts";
import { AddColumnForm } from "../src/components/AddColumnForm";
import { lastWasSlices } from "../src/last-case";
import { logCasesSlices } from "../src/over-time";
import { wholly } from "../src/slices";
import { earlierOf, showTimeColumns, timeColumnsOf } from "../src/time-columns";
import { besideWords, type Beside } from "../src/two-numbers";
import type { Trace } from "../src/types";

const DAY = 86_400_000, START = Date.UTC(2025, 0, 6, 8);
const draws = (seed: number) => () => { seed = seed + 0x6d2b79f5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const names = ["Booked", "Missed", "Called", "Closed"];
const seconds = (from: number, to: number) => (to - from) / 1000;
/** What came before a case of the same patient, the latest last: whether missed, and how many days it took. */
interface Before { missed: boolean; took: number }
interface Way { called?: number; wait?: number; slow?: number }
function log(way: (before: readonly Before[], who: number, far: number) => Way, { who = 260, seed = 3, missed = 0.35, unit = 1, oftenOf = () => 1 }: { who?: number; seed?: number; missed?: number; /** How long a day is, of how long the cases take. */ unit?: number; /** How long the patient stays away in between, of up to 60 days. */ oftenOf?: (who: number) => number } = {}): Trace[] {
  const draw = draws(seed), cases: { at: number; who: number; events: { activity: number; time: number }[] }[] = [];
  for (let one = 0; one < who; one++) {
    const before: Before[] = [], often = oftenOf(one);
    let at = START + 200 * DAY * draw();
    for (let many = 1 + Math.floor(6 * draw()); many > 0; many--) {
      const { called = 0.05, wait = 1, slow = 0.3 } = way(before, one, (at - START) / (400 * DAY)), miss = draw() < missed, first = at + wait * unit * DAY * (0.6 + 0.8 * draw()), took = wait * unit + unit * (draw() < slow ? 24 + 8 * draw() : 3 + 5 * draw());
      cases.push({ at, who: one, events: [{ activity: 0, time: at }, ...(draw() < called ? [{ activity: 2, time: first }] : []), ...(miss ? [{ activity: 1, time: first + 0.1 * unit * DAY }] : []), { activity: 3, time: at + (took + 1) * DAY }] });
      before.push({ missed: miss, took: took + 1 }); at += (took + 1 + 60 * draw() * often) * DAY;
    }
  }
  return cases.sort((a, b) => a.at - b.at).map(({ events, who: one }, id) => ({ case_id: `C${id}`, attributes: {}, events: events.map(({ activity, time }) => ({ activity, timestamp: new Date(time).toISOString(), attributes: { Patient: `P${1000 + one}`, Region: ["North", "South", "East", "West"][one % 4] } })) })) as never;
}
const table = (traces: readonly Trace[]) => wholly(logCasesSlices(traces, names));
const words = (beside: Beside) => besideWords(beside, names).join("");
const again = (traces: Trace[]) => wholly(againSlices(traces, table(traces), attributeBreakdowns(traces), seconds));
const told = (traces: Trace[]) => { const { readings, waits } = again(traces); return [...readings.map(({ beside, step }) => `${words(beside)} > ${names[step]}`), ...waits.map(({ beside, step, other }) => `${words(beside)} ~ ${step === null ? "all" : `${names[step]} ${names[other!]}`}`)]; };
const afterSlow = (before: readonly Before[]) => ({ called: (before.at(-1)?.took ?? 0) >= 20 ? 0.5 : 0.05 });
const afterTwo = (before: readonly Before[]) => ({ called: before.length > 1 && before.slice(-2).every(({ missed }) => missed) ? 0.6 : 0.05 });
const TWO = "whose last two with the same Patient both went through “Missed”", SLOW = "whose last one with the same Patient took 20 days or more";

afterEach(() => { showTimeColumns(undefined); showCasesOf(undefined, false); });

describe("round LM-C350: how long the last one took, and the last two together", () => {
  it("is known of one that was over, and of what the last two had come to by now", () => {
    const event = (activity: number, day: number) => ({ activity, timestamp: new Date(START + day * DAY).toISOString(), attributes: { Patient: "Ann" } });
    const pad = (step: number) => Array.from({ length: 40 }, (_, id) => ({ case_id: `p${step}${id}`, attributes: {}, events: [0, step].map((activity) => ({ activity, timestamp: new Date(START + 900 * DAY).toISOString(), attributes: { Patient: `${step}-${id}` } })) }));
    // a: 4 days, missed; b: 30 days, missed on its last; c begins while b goes on, d after all are over.
    const traces = [{ case_id: "a", attributes: {}, events: [event(0, 0), event(1, 3), event(3, 4)] }, { case_id: "b", attributes: {}, events: [event(0, 5), event(3, 6), event(1, 35)] }, { case_id: "c", attributes: {}, events: [event(0, 10), event(1, 12)] }, { case_id: "d", attributes: {}, events: [event(0, 40)] }, ...pad(1), ...pad(3)] as never as Trace[];
    const own = table(traces).table, entry = { key: "Patient", level: "event" as const }, earlier = wholly(earlierSlices(traces, own, entry))!, { asked, both } = wholly(lastWasSlices(traces, own, earlier, entry, attributeBreakdowns(traces)));
    expect([0, 1, 2, 3].map((index) => earlier.took[index] / DAY)).toEqual([NaN, 4, NaN, 2]);
    expect([0, 1, 2, 3].map((index) => asked.filter((_, bit) => both[index] & 1 << bit))).toEqual([[], [], [{ step: "Closed" }], [{ step: "Missed" }]]);
  });
  it("is told where what comes of this one hangs on it", () => {
    expect(told(log(afterTwo))).toEqual([`${TWO} > Called`]);
    expect(told(log(afterSlow))).toEqual([`${SLOW} > Called`]);
    // Or that it was over soon: a repair done in a hurry. In hours, too.
    expect(told(log((before) => ({ called: before.length && before.at(-1)!.took < 20 ? 0.5 : 0.03, slow: 0.7 })))).toEqual(["whose last one with the same Patient took less than 20 days > Called"]);
  });
  it("names the last one alone where only that one counts", () => {
    expect(told(log((before) => ({ called: before.at(-1)?.missed ? 0.5 : 0.05 })))).toEqual(["whose last one with the same Patient went through “Missed” > Called"]);
  });
  it("is told of the wait that is longer for it", () => {
    expect(told(log((before) => ({ called: 1, wait: (before.at(-1)?.took ?? 0) >= 20 ? 5 : 1 }))).filter((line) => line.includes("~"))).toEqual([expect.stringMatching(/^whose last one with the same Patient took \d+ days or more ~ Booked Called$/u)]);
  });
  it("counts the cases it is so of", () => {
    const traces = log(afterSlow), { readings: [{ ids, cases, others, beside }] } = again(traces), took = new Map<string, number>(), so: number[] = [];
    traces.forEach(({ events }, index) => { const own = events[0].attributes!.Patient!; if ((took.get(own) ?? 0) >= beside.limit) so.push(index); took.set(own, (Date.parse(events.at(-1)!.timestamp!) - Date.parse(events[0].timestamp!)) / DAY); });
    expect([[...ids], cases + others]).toEqual([so, traces.length]);
  });
  it("is not told where nothing hangs on it", () => {
    for (let seed = 1; seed <= 40; seed++) expect(told(log(() => ({ called: 0.2 }), { seed, who: 150 }))).toEqual([]);
    // Nor where the region makes them slow and has them called, or both grow from month to month.
    for (let seed = 1; seed <= 6; seed++) expect(told(log((_, who) => who % 4 === 1 ? { called: 0.5, slow: 0.9 } : { called: 0.04, slow: 0.05 }, { seed }))).toEqual([]);
    // Nor how soon they come again, where those of that region do so sooner.
    for (let seed = 1; seed <= 6; seed++) expect(told(log((_, who) => ({ called: who % 4 === 1 ? 0.5 : 0.04 }), { seed, oftenOf: (who) => who % 4 === 1 ? 0.1 : 2 }))).toEqual([]);
    for (let seed = 1; seed <= 6; seed++) expect(told(log((_, _who, far) => ({ called: 0.6 * far, slow: far }), { seed }))).toEqual([]);
  });
  it("is that of the whole log while a filter leaves some out", () => {
    for (const way of [afterSlow, afterTwo]) {
      const traces = log(way);
      showCasesOf("a", false);
      const whole = again(traces).readings[0], { nth } = wholly(earlierSlices(traces, table(traces).table, { key: "Patient", level: "event" }))!;
      showCasesOf("a", true);
      const { readings: [part] } = again(traces.filter((_, index) => nth[index] > (way === afterTwo ? 2 : 1)));
      expect([words(part.beside), part.cases, part.held]).toEqual([words(whole.beside), whole.cases, whole.held]);
    }
  });
});

describe("round LM-C350: a file that holds a part of another log", () => {
  it("tells nothing of earlier cases, which may have been left out", () => {
    const traces = log(afterSlow);
    showCasesOf("file", true);
    expect([told(traces), wholly(comingAgainSlices(traces, table(traces).table, { key: "Patient", level: "event" })), earlierUnseen()]).toEqual([[], null, true]);
    showCasesOf("whole", false);
    expect([told(traces), earlierUnseen()]).toEqual([[`${SLOW} > Called`], false]);
    // Filtered from then on, what was seen of the whole log holds.
    showCasesOf("whole", true);
    expect(earlierUnseen()).toBe(false);
  });
});

describe("round LM-C350: as a column", () => {
  const beside = (limit: number, above: boolean, again: NonNullable<Beside["again"]>): Beside => ({ key: "Patient", by: "again", above, limit, again }), keyOf = (key: string) => `case:${key}`;
  const took = besideColumn(beside(3, false, { by: "took", each: "hour" }), names, keyOf)!, row = besideColumn(beside(2, false, { by: "streak", step: "Missed" }), names, keyOf)!;
  it("is offered beside what is told of it, and sent to the server", () => {
    expect([words(beside(3, false, { by: "took", each: "hour" })), words(beside(2, false, { by: "streak", step: "Missed" }))]).toEqual(["whose last one with the same Patient took less than 3 hours", TWO]);
    expect([took.name, row.name]).toEqual(["Hours the last one took (Patient)", "Missed in a row before (Patient)"]);
    expect(addedColumnRows([took, row])).toEqual([["column", took.name, "number"], ["+", "took", "case:Patient", "3600"], ["column", row.name, "number"], ["+", "streak", "case:Patient", "Missed"]]);
    expect([columnWords(took), columnWords(row)]).toEqual(["How many hours the last case with the same Patient took", "How many of the last cases with the same Patient, one after another, had come to “Missed” when it began"]);
    expect([columnSteps(row), columnSources(row), columnSources(took)]).toEqual([["Missed"], ["Patient"], ["Patient"]]);
  });
  it("is asked for in the form, and opens there again as it was", () => {
    const schedule = {} as never;
    expect(draftColumn({ ...newColumnDraft("before", "Mine"), key: "Patient", before: "streak" }, schedule)).toEqual({ lacks: "pick the step" });
    for (const own of [took, row]) expect((draftColumn(columnDraft(own), schedule) as { column: AddedColumn }).column).toEqual(own);
    const markup = renderToStaticMarkup(createElement(AddColumnForm, { suggested: row, filters: {}, activities: names, attributes: [], caseAttributes: [], resources: [], stats: [], withStarts: async (filters: never) => filters, onDone: vi.fn(), onCancel: vi.fn() } as never));
    expect(markup).toContain("How many in a row came to a step");
    expect(markup).toMatch(/<option value="Missed" selected="">/u);
  });
  it("is known as one of the patient's earlier cases, of which nothing more is told", () => {
    showTimeColumns(timeColumnsOf([took, row]));
    expect([earlierOf(took.name), earlierOf(row.name)]).toEqual(["case:Patient", "case:Patient"]);
  });
});

describe("round LM-C350: a list of appointments beside whose they are", () => {
  const steps = ["Booked", "Reminder sent", "Checked in", "Closed"];
  /** 50 of 30 patients, by the time of their rows; `own`: the column of what they come for. */
  const rows = (own = (one: number, _step: number) => `PT${50100 + one}`, whose = (one: number) => `P-${3001 + one * 7 % 30}`) => Array.from({ length: 50 }, (_, one) => steps.map((step, at) => ({ hour: one * 20 + at * 26, row: [own(one, at), whose(one), step, new Date(START + (one * 20 + at * 26) * 3_600_000).toISOString().slice(0, 16).replace("T", " "), ["Knee", "Back"][one % 2]] }))).flat().sort((a, b) => a.hour - b.hour).map(({ row }) => row);
  const read = (own: string, whose: string, of = rows()) => guessCsvRoles([own, whose, "Event", "Time", "Area"], of);
  it("opens by the appointment, whichever way the two are named", () => {
    for (const [own, whose] of [["Appointment", "Patient No"], ["Termin", "Kundennummer"], ["Order No", "customer_id"], ["Commande", "N° client"]])
      expect(read(own, whose)).toMatchObject({ caseColumn: own, activityColumn: "Event", timestampColumn: "Time" });
  });
  it("leaves the patient the case where the other column is no way of its own", () => {
    // One for every row; or one that two patients share; or one that does each step again and again.
    expect(read("Appointment", "Patient No", rows((one, at) => `PT${one * 10 + at}`)).caseColumn).toBe("Patient No");
    expect(read("Appointment", "Patient No", rows((one) => `PT${one % 25}`)).caseColumn).toBe("Patient No");
  });
});
