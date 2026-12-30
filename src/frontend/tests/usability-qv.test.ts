// Round QV: whether what unusual newer cases share is new or was so before, who broke a rule, the page in a few sentences and as a document, and cases read on from the export they began in.
import { describe, expect, it } from "vitest";
import { begunBesideSlices } from "../src/begun-beside";
import { calendarSeconds } from "../src/calendar-seconds";
import { sameIds } from "../src/exports-together";
import { flatCaseSlices, joinLogSlices } from "../src/flat-cases";
import { UTC_CLOCK } from "../src/log-clock";
import { newerOdditySlices, newerTimesSlices, type NewerCase } from "../src/newer-events";
import { newerJoinedSlices, newerKeptSlices } from "../src/newer-kept";
import { newerReport, plainText, unusualHead, unusualIn, type NewerAll } from "../src/newer-report";
import { beforeWords, newerSharedSlices, sharedTables, withTelling, type NewerGroup } from "../src/newer-shared";
import { newerSlowSlices } from "../src/newer-slow";
import { logCasesSlices } from "../src/over-time";
import { reportDocument } from "../src/report-docx";
import { wholly } from "../src/slices";
import type { MineraExport, Trace } from "../src/types";

const DAY = 86_400_000, START = Date.UTC(2025, 2, 3, 8), STEPS = ["Received", "Checked", "Paid"], countries = ["DE", "FR", "PL", "IT"], clerks = ["Ann", "Bo", "Cy", "Di"];
type Step = readonly [step: number, day: number];
const trace = (id: string, path: readonly Step[], day: number, country: string, who = "Ann"): Trace => ({ case_id: id, events: path.map(([activity, at]) => ({ activity, timestamp: new Date(START + (day + at) * DAY).toISOString(), resource: who, attributes: { country } })) });
const quick = (at: number): Step[] => [[0, 0], [1, 1], [2, 8 + at % 5 / 2]], slow: Step[] = [[0, 0], [1, 1], [2, 40]], own = "old.csv";
const words = (seconds: number) => `${Math.round(seconds / 86_400)} days`;
const data = { activities: STEPS.map((name, at) => ({ name, start_count: at ? 0 : 200 })), edges: [{ source: 0, target: 1 }, { source: 1, target: 2 }] } as unknown as MineraExport;
const usual = Array.from({ length: 300 }, (_, at) => trace(`O${at}`, quick(at), at / 4, countries[at % 4], clerks[(at >> 2) % 4]));
/** Beside them twelve slow ones, all of one country or of each. */
const oldOf = (country?: string) => [...usual, ...Array.from({ length: 12 }, (_, at) => trace(`S${at}`, slow, at, country ?? countries[at % 4]))];
const columnsOf = (traces: readonly Trace[]) => withTelling(["who"], traces);
const newer = (one: Trace, columns: readonly string[]): NewerCase => ({ id: one.case_id, steps: one.events.map(({ activity }) => STEPS[activity]), at: one.events.map(({ timestamp }) => Date.parse(timestamp!)), more: one.events.map(({ resource, attributes }) => columns.map((column) => column === "who" ? resource! : attributes![column.slice(6)] ?? "")) });
const fresh = [...Array.from({ length: 80 }, (_, at) => trace(`N${at}`, quick(at), 100 + at / 8, countries[at % 4], clerks[(at >> 2) % 4])), ...Array.from({ length: 12 }, (_, at) => trace(`P${at}`, slow, 100, at < 10 ? "PL" : "DE"))];

/** All the page works out, as it does. */
function pageOf(old: readonly Trace[], traces: readonly Trace[], rules: Parameters<typeof newerKeptSlices>[4]["rules"] = []): NewerAll {
  const columns = columnsOf(old), cases = traces.map((one) => newer(one, columns)), joined = wholly(newerJoinedSlices(cases, columns, data, old, UTC_CLOCK));
  const found = wholly(newerOdditySlices(cases, data, old)), times = wholly(newerTimesSlices(cases, data, old, calendarSeconds)), slowOnes = wholly(newerSlowSlices(cases, columns, data, old, calendarSeconds, UTC_CLOCK));
  const kept = rules.length ? wholly(newerKeptSlices(cases, columns, data, old, { rules, targets: [], measure: calendarSeconds, clock: UTC_CLOCK, words })) : null;
  const open = function* () { return (yield* logCasesSlices(old, STEPS)).table; }, share = (groups: NewerGroup[]) => wholly(newerSharedSlices(joined, groups, open)), ids = (all: readonly { id: string }[]) => all.map(({ id }) => id);
  return { file: "new.csv", own, found, times, slow: slowOnes, kept, words, shares: { odd: share(found.kinds.map(({ oddity, ids }) => ({ ids, deed: oddity }))), oddAll: share([{ ids: ids(found.odd) }]), there: share([{ ids: ids(times.there) }]),
    slow: slowOnes ? share([...slowOnes.reasons.map((reason, at) => ({ ids: ids(slowOnes.cases.filter(({ why }) => why === reason)), there: slowOnes.there.reasons[at] })), { ids: ids(slowOnes.cases), there: slowOnes.there.all }]) : [],
    kept: share((kept?.each ?? []).map(({ broke, held, there, deed }) => ({ ids: broke, beside: held, there, deed: deed ?? undefined }))) } };
}

describe("what unusual newer cases share, beside the open log", () => {
  it("was so before where the slow ones there shared it too", () => {
    const [share] = pageOf(oldOf("PL"), fresh).shares.slow;
    expect(share).toMatchObject({ words: "country “PL”", before: { how: "same", share: 1, otherwise: 0.25 } });
    expect(beforeWords(share!, own)).toBe("It was so before: 100% and 25% in old.csv");
  });
  it("is new where they did not, or where no case has it", () => {
    const [share] = pageOf(oldOf("DE"), fresh).shares.slow;
    expect(share).toMatchObject({ words: "country “PL”", before: { how: "new", share: 0 } });
    expect(beforeWords(share!, own)).toBe("That is new: none and 25% in old.csv");
    const none = pageOf(oldOf(), fresh.map((one) => one.case_id[0] === "P" ? { ...one, events: one.events.map((event) => ({ ...event, attributes: { country: "SE" } })) } : one)).shares.slow[0];
    expect(beforeWords(none!, own)).toBe("No case of old.csv has it");
    const [sheet] = sharedTables([{ what: "Take far longer", cases: 12, shared: share! }], own);
    expect(sheet.columns.map(({ header }) => header).slice(5)).toEqual(["Of such cases in old.csv", "Of the others in old.csv"]);
    expect([...sheet.rows as Iterable<unknown[]>][0]).toHaveLength(7);
  });
  it("is not said where hardly any case there was as slow", () => {
    expect(pageOf(usual, fresh).shares.slow[0]).not.toHaveProperty("before");
  });
  it("says who broke a rule", () => {
    const broken = Array.from({ length: 20 }, (_, at) => trace(`B${at}`, [[0, 0], [2, 9]], 100, countries[at % 4], at < 18 ? "Cy" : "Bo")), page = pageOf(oldOf(), [...fresh.slice(0, 80), ...broken], [{ kind: "before", a: "Checked", b: "Paid" }]);
    expect(page.shares.kept[0]).toMatchObject({ words: "Cy", share: 0.9, otherwise: 0.25, by: true });
    const { lines } = unusualIn(page);
    expect(lines.map(({ said }) => plainText(said))).toContain("20 break a rule: “Paid” only after “Checked”, 90% of them by Cy.");
  });
});

describe("the page of newer events in short", () => {
  it("says how many cases are unusual and why", () => {
    const page = pageOf(oldOf("PL"), fresh), unusual = unusualIn(page);
    expect(plainText(unusualHead(unusual, page.found.cases, own))).toBe("12 of 92 cases have something unusual about them:");
    expect(unusual.lines.map(({ part, said }) => [part, plainText(said)])).toEqual([["Whole cases", expect.stringMatching(/^12 take far longer than nearly all of old\.csv did \(over \d+ days\)\. All of them waited long for “Paid”, 83% of them with country “PL”, as before\.$/)]]);
  });
  it("says so where none is", () => {
    const page = pageOf(oldOf(), fresh.slice(0, 80));
    expect(plainText(unusualHead(unusualIn(page), 80, own))).toBe("Nothing is unusual about these 80 cases, held against those of old.csv.");
    expect(newerReport(page, "").sections.map(({ title }) => title)).toEqual(["In short"]);
  });
  it("is a document with its cases in tables", () => {
    const many = [...fresh, ...Array.from({ length: 30 }, (_, at) => trace(`X${at}`, slow, 100, "PL"))], report = newerReport(pageOf(oldOf("PL"), many), "written today", (id) => `#${id}`);
    expect([report.title, plainText(report.about[0])]).toEqual(["What is unusual in new.csv", "new.csv · 122 cases · 366 events · written today"]);
    expect(report.sections.map(({ title }) => title)).toEqual(["In short", "Cases that take far longer"]);
    const { xml } = reportDocument(report);
    expect(xml).toContain("17 more are in the Excel file of this page.");
    expect(xml).toContain("#X0");
  });
});

describe("cases that began in an earlier export", () => {
  const flat = (traces: readonly Trace[]) => wholly(flatCaseSlices(traces, STEPS)), pathOf = (table: ReturnType<typeof flat>, index: number) => [...table.steps.subarray(table.offsets[index], table.offsets[index + 1])].map((step) => table.names[step]);
  const march = flat([trace("A", [[0, 0], [1, 1]], 0, "DE", "Ann"), trace("B", [[0, 0], [1, 1], [2, 2]], 0, "DE"), trace("C", [[0, 5]], 0, "DE")]);
  const readOn = (later: readonly Trace[]) => { const joined = wholly(joinLogSlices({ table: march, clock: UTC_CLOCK }, { table: flat(later), clock: UTC_CLOCK })); return wholly(begunBesideSlices(joined.table, [3, 3 + later.length])); };
  it("are read on from there", () => {
    const { table, cases } = readOn([trace("A", [[2, 10]], 0, "DE", "Bo"), trace("D", [[0, 11]], 0, "DE"), trace("C", [[0, 5], [1, 12]], 0, "DE")]);
    expect(cases).toEqual([0, 1]);
    expect([3, 4, 5].map((index) => pathOf(table, index))).toEqual([STEPS, ["Received"], ["Received", "Checked"]]);
    expect([...table.people!.of.subarray(table.offsets[3], table.offsets[4])].map((who) => table.people!.names[who])).toEqual(["ann", "ann", "bo"]);
    expect(pathOf(table, 0)).toEqual(["Received", "Checked"]);
  });
  it("once where both files have the step at the seam", () => {
    expect(pathOf(readOn([trace("A", [[1, 1], [2, 10]], 0, "DE"), trace("D", [[0, 11]], 0, "DE")]).table, 3)).toEqual(STEPS);
  });
  it("are not others that bear the same number", () => {
    expect(readOn([trace("B", [[0, 20], [1, 21]], 0, "DE"), trace("A", [[0, 20]], 0, "DE")]).cases).toEqual([0, 0]);
    const numbered = (day: number, path: readonly Step[]) => flat(Array.from({ length: 20 }, (_, at) => trace(`${at}`, path, day + at, "DE")));
    expect(sameIds(numbered(0, [[0, 0], [1, 1]]), numbered(100, [[0, 0], [1, 1]]))).toBe(false);
    // All cases of the first go on in the second, which has none of their steps again.
    expect(sameIds(numbered(0, [[0, 0], [1, 1]]), numbered(100, [[2, 0]]))).toBe(true);
  });
});
