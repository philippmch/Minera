// Round LM-C195: articles, products and events with a list of tasks are cases, rows a file holds twice are said from ten of them on, a pair
// told by one limit of a number is not told again by another, whose work is done again far more often is among the first things a log says,
// and that cases kept for a tag have tags is not told.
import { describe, expect, it } from "vitest";
import { withoutPairs, type CombinedCause } from "../src/combined-causes";
import { compareSlices, comparisonSentences } from "../src/compare";
import { guessCsvRoles } from "../src/csv-column-guess";
import { doubledRows, repeatsEvents, worthSaying } from "../src/csv-doubled-rows";
import { casesOfLogSlices } from "../src/flat-cases";
import { plainText } from "../src/log-parts";
import { missingInTable } from "../src/missing-values";
import { inShort } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import type { MineraExport, Trace } from "../src/types";

describe("round LM-C195: rows held twice", () => {
  it("are said where there are ten of them, though they are one in two hundred", () => {
    expect(worthSaying({ again: 67, rows: 13_284 })).toBe(true);
    expect(worthSaying({ again: 9, rows: 4_000 })).toBe(false);
    expect(worthSaying({ again: 12, rows: 90_000 })).toBe(false);
    expect(worthSaying({ again: 1, rows: 40 })).toBe(true);
    // A big log's file is not read again for a few.
    expect(worthSaying({ again: 5_000, rows: 1_000_000 })).toBe(false);
  });
  it("are looked for in the file where the log has as many", async () => {
    const log = (twice: number) => Array.from({ length: 1000 }, (_, index) => ({ events: [0, 1, 2, ...(index < twice ? [2] : [])].map((activity) => ({ activity, timestamp: new Date(Date.UTC(2026, 0, 1 + activity, 8, index % 60)).toISOString() })) }));
    expect(repeatsEvents(log(12))).toBe(true);
    expect(repeatsEvents(log(5))).toBe(false);
    const rows = Array.from({ length: 3000 }, (_, at) => `c${at % 1000},s${Math.floor(at / 1000)},2026-01-0${1 + Math.floor(at / 1000)}`);
    const counted = await doubledRows(new File([["case,step,day", ...rows, ...rows.slice(0, 12)].join("\n")], "log.csv"));
    expect(counted).toEqual({ again: 12, rows: 3012 });
    expect(worthSaying(counted)).toBe(true);
  });
});

describe("round LM-C195: a value that says a part of a pair", () => {
  const pair = (sought: { from: number } | { below: number }, words: string) => ({ ids: new Int32Array(), comes: { step: 4, cases: 80, held: 44, others: 5000, othersHeld: 250 }, causes: [
    { kind: "value", key: "Reason", words: "“Defect”", sought: { level: "case", value: "Defect" } }, { kind: "value", key: "Value in EUR", words, sought: { level: "case", ...sought } },
  ] }) as unknown as CombinedCause;
  const value = (label: string) => [{ key: "Reason", step: 4, within: { label } }];
  it("is left out though the two name another limit of the number", () => {
    expect(withoutPairs(value("Value in EUR of 120 or more"), [pair({ from: 123 }, "of 123 or more")])).toEqual([]);
    expect(withoutPairs(value("Value in EUR under 1,200"), [pair({ below: 1150 }, "under 1,150")])).toEqual([]);
  });
  it("stays where the limit is another one, lies on the other side or is of another column", () => {
    for (const label of ["Value in EUR of 200 or more", "Value in EUR under 123", "Value in EUR of 120 – 140", "Value of 120 or more"]) expect(withoutPairs(value(label), [pair({ from: 123 }, "of 123 or more")])).toHaveLength(1);
  });
});

describe("round LM-C195: which column is the case", () => {
  /** Forty things, each going through the steps, with columns that stay the same for each; by thing or in order of time. */
  const table = (steps: readonly string[], details: (thing: number) => readonly string[], byTime: boolean) => Array.from({ length: 40 }, (_, thing) => steps.filter((_, at) => (thing + at) % 7 !== 3).map((step, at) => ({
    time: Date.UTC(2026, 1, 1) + thing * 9 * 3_600_000 + at * (11 + thing % 5) * 3_600_000, cells: [`Thing ${thing + 1}`, step, ["Ida", "Ole", "Una"][(thing + 2 * at) % 3], ...details(thing)] }))).flat()
    .sort((a, b) => byTime ? a.time - b.time : 0).map(({ time, cells: [thing, step, who, ...rest] }) => [thing, step, new Date(time).toISOString().slice(0, 16).replace("T", " "), who, ...rest]);
  const guess = (header: readonly string[], rows: readonly string[][]) => { const { caseColumn, activityColumn, resourceColumn } = guessCsvRoles(header, rows); return [caseColumn, activityColumn, resourceColumn]; };
  const details = (thing: number) => [["Science", "Culture", "Travel"][thing % 3], String([600, 900, 1200, 1800, 2400][thing * 3 % 5])];
  it("is the article or the product all else stays the same for", () => {
    for (const byTime of [false, true]) {
      expect(guess(["Article", "Step", "Date", "Person", "Section", "Words"], table(["Pitched", "Accepted", "Draft in", "Edited", "Published"], details, byTime))).toEqual(["Article", "Step", "Person"]);
      expect(guess(["Artikel", "Arbeitsgang", "Ende", "Bediener", "Farbe", "Größe"], table(["Drehen", "Trocknen", "Brennen", "Prüfen"], details, byTime))).toEqual(["Artikel", "Arbeitsgang", "Bediener"]);
    }
  });
  it("is the event the tasks are for", () => {
    for (const byTime of [false, true]) expect(guess(["Event name", "Task", "Completed", "Responsible", "Hall", "Guests"], table(["Contract sent", "Contract signed", "Setup", "Held", "Invoiced"], details, byTime))).toEqual(["Event name", "Task", "Responsible"]);
    // With an order's number beside it, an "Event name" is what happened.
    expect(guess(["Order", "Event name", "Time", "User", "Region"], table(["Created", "Paid", "Shipped"], (thing) => [["N", "S"][thing % 2]], false)).slice(0, 2)).toEqual(["Order", "Event name"]);
  });
  it("is not whoever does the steps, in a table sorted by time", () => {
    const names = (who: string) => ({ Ida: "Ida Holm", Ole: "Ole Berg", Una: "Una Falk" })[who] ?? who;
    for (const [thing, step, who] of [["Produkt", "Meilenstein", "Produktmanager"], ["Store", "Audit step", "Auditor"], ["Titel", "Arbeitsschritt", "Redakteurin"]])
      expect(guess([thing, step, "Date", who, "Region", "Size"], table(["Planned", "Visited", "Reported", "Closed"], details, true).map((row) => row.map(names)))).toEqual([thing, step, who]);
  });
  it("is still the visit, not the product looked at", () => {
    const rows = Array.from({ length: 60 }, (_, visit) => ["view", "view", "cart", "buy"].slice(0, 2 + visit % 3).map((type, at) => [`2026-03-01 ${String(8 + Math.floor(visit / 6)).padStart(2, "0")}:${String(visit % 6 * 10 + at).padStart(2, "0")}`, type, `P${(visit * 7 + at * 5) % 12}`, ["Shoes", "Bags"][(visit * 7 + at * 5) % 12 % 2], `s${visit}`])).flat();
    expect(guess(["event_time", "event_type", "product_id", "category", "user_session"], rows).slice(0, 2)).toEqual(["user_session", "event_type"]);
  });
  it("leaves an editor, a designer or a project manager to have done the step", () => {
    for (const role of ["Editor", "Designer", "Project manager", "Cook"]) expect(guess(["Campaign", "Status", "Updated", role, "Channel", "Country"], table(["Briefed", "Designed", "Approved", "Live"], details, true))[2]).toBe(role);
  });
});

describe("round LM-C195: what the filters say is no news", () => {
  it("also of the cases without a tag, once those with one of them are kept", () => {
    const traces = Array.from({ length: 600 }, (_, index) => ({ case_id: `t${index}`, attributes: index % 5 ? { Tags: `${index % 3 ? "leak" : "damp"}, flat ${index % 97}` } : {}, events: [0, 1, 2].map((activity) => ({ activity, attributes: {}, timestamp: new Date(Date.UTC(2026, 0, 1) + index * 3_600_000 + activity * (1 + index % 7) * 3_600_000).toISOString() })) })) as unknown as Trace[];
    const kept = Uint8Array.from(traces, ({ attributes }) => String(attributes!.Tags ?? "").includes("damp") ? 1 : 2), cases = wholly(casesOfLogSlices(traces, ["Reported", "Visited", "Closed"]));
    const compared = wholly(compareSlices(cases, kept, calendarSeconds, [], null, null, [], null, wholly(missingInTable(cases))))!;
    const said = (keptBy: string[]) => comparisonSentences(compared, [{ short: "Shown", words: "the cases shown" }, { short: "Left out", words: "the others" }], { duration: longDuration, share: (part, all) => `${Math.round(100 * part / all)}%`, keptBy }).map(plainText).join("\n");
    expect(said([])).toContain("no Tags");
    expect(said(["only cases with Tags holding “damp”"])).not.toContain("no Tags");
  });
});

const NAMES = ["Reported", "Inspected", "Part ordered", "Part received", "Repaired", "Tested", "Closed"], CREW = ["R. Cole", "M. Diaz", "S. Whit", "J. Park"], HOUR = 3_600_000, START = Date.UTC(2026, 0, 5, 8);
/** Repairs with starts and ends: of one technician's one in three comes back from the test, of the others' one in twenty. */
function repairs(): Trace[] {
  return Array.from({ length: 1600 }, (_, index) => {
    const who = index % 4, turn = Math.floor(index / 4), again = who === 0 ? turn % 3 === 0 : turn % 20 === who, parts = turn % 5 < 3, events: Trace["events"] = [];
    let at = START + index * 5 * HOUR;
    for (const activity of [0, 1, ...(parts ? [2, 3] : []), 4, 5, ...(again ? [4, 5] : []), 6]) {
      at += (1 + (index * 7 + activity * 13) % 11) * (activity === 3 ? 6 : 1) * HOUR;
      const resource = activity === 0 || activity === 6 ? "Desk" : activity === 2 || activity === 3 ? "Store" : CREW[who];
      events.push({ activity, resource, lifecycle: "start", attributes: {}, timestamp: new Date(at).toISOString() } as never);
      at += (activity === 4 ? 2 : 0.2) * HOUR;
      events.push({ activity, resource, lifecycle: "complete", attributes: {}, timestamp: new Date(at).toISOString() } as never);
    }
    return { case_id: `r${index}`, attributes: { Part: parts ? ["Door motor", "Cable", "Lamp"][turn % 3] : "None" }, events } as unknown as Trace;
  });
}

describe("round LM-C195: \"In short\"", () => {
  it("says whose work is done again far more often before which step takes the most work", () => {
    const traces = repairs(), done = traces.map(({ events }) => events.filter(({ lifecycle }) => lifecycle !== "start").map(({ activity }) => activity)), paths = new Map<string, number>(), doers = new Map<string, number>();
    for (const path of done) paths.set(path.join(), (paths.get(path.join()) ?? 0) + 1);
    for (const { events } of traces) for (const { resource } of events) doers.set(resource!, (doers.get(resource!) ?? 0) + 0.5);
    const of = (step: number) => ({ name: NAMES[step], count: done.flat().filter((other) => other === step).length, start_count: 0, end_count: step === 6 ? done.length : 0, rework_cases: done.filter((path) => path.filter((other) => other === step).length > 1).length });
    const data = { dataset: "repairs.csv", trace_count: traces.length, event_count: done.flat().length, activities: NAMES.map((_, step) => of(step)), edges: [], traces, resources: { resources: [...doers].map(([name, count]) => ({ name, count, event_count: count })) },
      variants: [...paths].sort(([, a], [, b]) => b - a).map(([path, count]) => ({ activities: path.split(",").map(Number), count })) } as unknown as MineraExport;
    const lines = inShort(wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never))).shown.map(({ text }) => plainText(text));
    const again = lines.findIndex((line) => /is done again later more often after R\. Cole \(3\d% of the times\)/.test(line)), work = lines.findIndex((line) => line.includes("takes the most work"));
    expect(again).toBeGreaterThanOrEqual(0);
    if (work >= 0) expect(again).toBeLessThan(work);
  });
});
