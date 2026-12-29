// Round LM-C292: conditions put together by hand are no finding of the cases they keep, one sentence says them all, and a
// report's files carry the cases' own columns and a number on each page
import { describe, expect, it } from "vitest";
import type { CaseCondition } from "../src/case-conditions";
import { attributeBreakdowns, standOuts, wholeLogCounts } from "../src/attribute-breakdown";
import { calendarSeconds } from "../src/calendar-seconds";
import { withCaseColumnSlices } from "../src/case-table";
import { compareSlices, comparisonSentences } from "../src/compare";
import { conditionOn, filtersAfterCount, withoutConditionChanges } from "../src/condition-names";
import { describeFilters } from "../src/filter-summary";
import type { LogChanges } from "../src/log-changes";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { logCasesSlices } from "../src/over-time";
import { inShort, reportAbout, type Report } from "../src/report";
import { reportDocx } from "../src/report-docx";
import { reportFindingSlices } from "../src/report-findings";
import { reportHtml } from "../src/report-html";
import { wholly } from "../src/slices";
import type { SheetTable } from "../src/sheet-export";
import { longDuration } from "../src/timing-overview";
import type { MineraExport, Trace } from "../src/types";
import { partText, workbookParts } from "../src/xlsx-table";

const NAMES = ["Logged", "Attended", "Closed"], HOUR = 3_600_000;
const inWords = (lines: CaseCondition[][]) => describeFilters({ caseConditions: lines });
const south: CaseCondition = { kind: "value", key: "case:Branch", values: ["South"] }, costly: CaseCondition = { kind: "number", key: "case:Cost", min: 400 };
const closes: CaseCondition = { kind: "step", step: "Closed" };
const traces: Trace[] = Array.from({ length: 900 }, (_, index) => ({
  case_id: `R-${index}`, attributes: { Branch: ["South", "North", "West"][index % 3], Cost: String(index * 37 % 500), Trade: index % 3 === 0 && index % 2 ? "Damp" : index % 5 ? "Roof" : "Damp" },
  events: NAMES.map((_, step) => ({ activity: step, resource: "Ann", timestamp: new Date(Date.UTC(2025, 0, 6, 9) + index * 9 * HOUR + step * 20 * HOUR).toISOString() })),
}) as unknown as Trace);
const kept = (trace: Trace) => trace.attributes!.Branch === "South" || Number(trace.attributes!.Cost) >= 400;

describe("round LM-C292: what conditions ask for is no news", () => {
  const words = inWords([[south, costly], [closes]]);
  it("knows the columns that conditions name, by the words of any of them", () => {
    expect(words).toEqual(["cases where Branch is “South” or Cost is at least 400", "cases where “Closed” is done"]);
    for (const label of ["Branch", "Cost"]) expect(conditionOn(words[0], label), label).toBe(true);
    for (const label of ["", "Bran", "South", "Trade", "Closed"]) expect(words.some((line) => conditionOn(line, label)), label).toBe(false);
    const each: CaseCondition[] = [{ ...south, not: true }, { ...south, step: "Closed" }, { kind: "same", key: "case:Branch", step: "Closed", otherKey: "case:Trade" } as never, { kind: "text", key: "case:Branch", values: ["ou"] }, { kind: "text", key: "case:Branch", values: ["ou"], not: true }, { kind: "blank", key: "case:Branch" }, { ...costly, key: "case:Branch" }];
    for (const condition of each) { const [line] = inWords([[condition]]); expect(conditionOn(line, "Branch"), line).toBe(true); }
    expect(conditionOn("only cases with Branch is “South”", "Branch")).toBe(false);
  });
  it("in what sets the cases shown apart", () => {
    const table = wholly(logCasesSlices(traces, NAMES)).table, found = wholly(compareSlices(table, Uint8Array.from(traces, (trace) => kept(trace) ? 1 : 2), calendarSeconds))!;
    const lines = (keptBy: string[]) => comparisonSentences(found, [{ short: "Shown", words: "the cases shown" }, { short: "Left out", words: "the others" }], { duration: longDuration, share: (part, all) => `${Math.round(100 * part / all)}%`, keptBy }).map(plainText).join("\n");
    expect(lines([])).toContain("are cases with Branch “South”");
    expect(lines(words)).not.toContain("Branch");
    expect(lines(words)).toContain("Trade “Damp”");
  });
  it("in the values more and less common among them", () => {
    const shown = traces.filter(kept), own = attributeBreakdowns(shown), whole = wholeLogCounts(traces, attributeBreakdowns(traces)), keys = (filters?: string[]) => new Set(standOuts(shown, own, whole, NAMES, 5, filters).map(({ key }) => key));
    expect([...keys()]).toEqual(expect.arrayContaining(["Branch", "Trade"]));
    expect([...keys(words)]).toEqual(["Trade"]);
  });
  it("in what changed on the day that stands beside it", () => {
    const of = (words: string) => ({ deed: { kind: "of", group: { id: words, name: { short: words, words } } } }), ends = { deed: { kind: "ends", step: 1 } };
    const changes = { kinds: [of("cases with Branch “South”"), of("cases with Trade “Damp”"), of("cases with no Branch"), of("cases with Cost of 400 or more"), ends] } as unknown as LogChanges;
    const left = (lines: CaseCondition[][]) => withoutConditionChanges(changes, inWords(lines)).kinds.map((change, at) => change.deed.kind === "of" ? change.deed.group.name.words : at);
    const since: CaseCondition = { kind: "gap", moment: { kind: "start" }, against: { kind: "date", name: "2025-10-01" }, min: 0 } as never;
    expect(inWords([[south, since]])).toEqual(["cases where Branch is “South” or the case starts on or after 2025-10-01"]);
    expect(left([[south, since]])).toEqual(["cases with Trade “Damp”", "cases with Cost of 400 or more", 2]);
    expect(left([[costly, since]])).toEqual(["cases with Branch “South”", "cases with Trade “Damp”", "cases with no Branch", 3]);
    // Alone, or without a day, a change among the cases kept is one of the process.
    for (const lines of [[[south], [since]], [[south, costly]]]) expect(withoutConditionChanges(changes, inWords(lines))).toBe(changes);
  });
});

describe("round LM-C292: the findings of a log seen through conditions", () => {
  const since: CaseCondition = { kind: "gap", moment: { kind: "start" }, against: { kind: "date", name: "2025-07-01" }, min: 0 } as never;
  const shown = traces.filter((trace) => trace.attributes!.Branch === "South" || trace.events[0].timestamp! >= "2025-07-01"), filters = inWords([[south, since], [closes]]);
  const data = { trace_count: shown.length, event_count: shown.length * 3, activities: NAMES.map((name) => ({ name })), variants: [{ activities: [0, 1, 2], count: shown.length }] } as unknown as MineraExport;
  const found = (words: readonly string[]) => wholly(reportFindingSlices({ data, traces: shown, working: { on: false, text: "" }, map: null, mapNote: null, filters: words, allCases: 900 }));
  it("does not say that the branch asked for was all there was before the day asked for", () => {
    const lines = (words: readonly string[]) => inShort(found(words)).shown.map(({ text }) => plainText(text)).join("\n");
    expect(lines([])).toMatch(/Since .* cases with Branch “South” make up \d+% of all, all before/);
    expect(lines(filters)).not.toContain("Branch “South”");
  });
  it("says under the title what is kept, in one sentence", () => {
    expect(reportAbout(found(filters), "repairs.csv", new Date(2025, 11, 2, 12)).map(plainText)[1]).toBe(`A part of the log: ${shown.length} of 900 cases, those where Branch is “South” or the case starts on or after 2025-07-01, and where “Closed” is done.`);
  });
});

describe("round LM-C292: the files of a report", () => {
  it("say several conditions in one sentence", () => {
    const [first, second] = inWords([[south, costly], [closes]]), web = "only cases with channel “Web”";
    expect(filtersAfterCount([first, second])).toBe("those where Branch is “South” or Cost is at least 400, and where “Closed” is done");
    expect(filtersAfterCount([web, first, second])).toBe(`${web}; ${first}, and where “Closed” is done`);
    expect(filtersAfterCount([web, "2025"])).toBe(`${web}; 2025`);
    expect(filtersAfterCount(["cases where work went from “A” to “B” left out"])).toBe("cases where work went from “A” to “B” left out");
  });
  it("list each case with its own columns, in the sheet's order", () => {
    const sheet: SheetTable = { name: "Cases", columns: [{ header: "Case" }, { header: "Duration (hours)", kind: "hours" }], rows: [["R-7", 40], ["R-2", 39]] };
    const wide = wholly(withCaseColumnSlices(sheet, traces, { activities: NAMES, clock: UTC_CLOCK }));
    expect(wide.columns.map(({ header }) => header)).toEqual(["Case", "Duration (hours)", "Branch", "Cost", "Trade"]);
    expect([...wide.rows].map((row) => row.map(String))).toEqual([["R-7", "40", "North", "259", "Roof"], ["R-2", "39", "West", "74", "Roof"]]);
    expect([...wide.rows]).toHaveLength(2);
    const other = { ...sheet, rows: [["not a case", 1]] };
    expect(wholly(withCaseColumnSlices(other, traces, { activities: NAMES, clock: UTC_CLOCK }))).toBe(other);
    const bare = traces.map((trace) => ({ ...trace, attributes: {} }));
    expect(wholly(withCaseColumnSlices(sheet, bare, { activities: NAMES, clock: UTC_CLOCK }))).toBe(sheet);
  });
  it("have a number on each page", async () => {
    const report: Report = { title: "Repairs & more: process report", notes: "", about: [[{ b: "repairs.csv" }]], sections: [{ id: "summary", title: "In short", blocks: [{ kind: "list", items: [["Half the cases take 3 days."]] }] }] };
    const file = await reportDocx(report, async () => new Uint8Array()), parts = await workbookParts(file), text = async (name: string) => await partText(file, parts.get(name)!);
    expect((await text("word/footer1.xml")).replace(/<[^>]*>/g, "").trim()).toBe("Repairs &amp; more: process reportPage 1 of 1");
    expect(await text("word/footer1.xml")).toMatch(/w:instr=" PAGE ".*w:instr=" NUMPAGES "/);
    expect(await text("word/document.xml")).toContain('<w:sectPr><w:footerReference w:type="default" r:id="footer"/>');
    expect(await text("word/_rels/document.xml.rels")).toContain('Id="footer"');
    expect(reportHtml(report)).toContain('@bottom-right{content:counter(page) " / " counter(pages)');
  });
});
