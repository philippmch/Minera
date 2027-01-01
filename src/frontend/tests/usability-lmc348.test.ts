// Round LM-C348: cases of the same customer, patient or machine that come again: soon after the last one, while another is open, for the third time. Told as a cause, shown of a column with too many values to list, and as a column.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { addedColumnRows, columnWords, type AddedColumn } from "../src/added-columns";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { besideColumn } from "../src/beside-column";
import { againSlices, comingAgainSlices, earlierSlices, showCasesOf } from "../src/cases-again";
import { columnDraft, draftColumn, newColumnDraft, suggestedName } from "../src/column-drafts";
import { AddedColumnsContext } from "../src/components/AddedColumns";
import { AddColumnForm } from "../src/components/AddColumnForm";
import { ComingAgainLines } from "../src/components/ComingAgain";
import { logPartSlices, plainText } from "../src/log-parts";
import { logCasesSlices } from "../src/over-time";
import { inShort, reportSections, type ReportFindings } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import { showTimeColumns, timeColumnsOf } from "../src/time-columns";
import { besideWords, casesWith, type Beside } from "../src/two-numbers";
import type { Trace } from "../src/types";
import { namesOne, saysWhose } from "../src/whose-cases";

const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2025, 0, 6, 8);
const draws = (seed: number) => () => { seed = seed + 0x6d2b79f5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const names = ["Opened", "Checked", "Closed", "Refused"];
const seconds = (from: number, to: number) => (to - from) / 1000;
/** What is known of a case when it begins: the how-manieth of its customer, days since the last one ended (none: Infinity; 0 while it is open). */
interface Known { nth: number; since: number; open: boolean; who: number; day: number; draw: () => number }
/** `gap`: the days from one case of a customer to the next. `way`: whether it is refused, and how many days the check takes. */
function log(way: (known: Known) => { refused: number; days?: number }, { who = 260, each = 4, many: always, spread = 300, gap = (draw: () => number) => 2 + 90 * draw() ** 2, seed = 5, column = "Customer", level = "event", name = (one: number) => `K${1000 + one}` }: { who?: number; each?: number; many?: number; spread?: number; gap?: (draw: () => number) => number; seed?: number; column?: string; level?: "event" | "case"; name?: (one: number) => string } = {}): Trace[] {
  const draw = draws(seed), cases: { at: number; events: { activity: number; time: number }[]; who: number }[] = [];
  for (let one = 0; one < who; one++) {
    let at = START + spread * DAY * draw(), last = -Infinity;
    for (let nth = 1, many = always ?? 1 + Math.floor(each * draw()); nth <= many; nth++) {
      const since = nth === 1 ? Infinity : Math.max(0, (at - last) / DAY), { refused, days = 1 } = way({ nth, since, open: nth > 1 && last > at, who: one, day: (at - START) / DAY, draw });
      const checked = at + days * DAY * (0.6 + 0.8 * draw()), done = checked + DAY * (0.6 + 0.8 * draw());
      cases.push({ at, who: one, events: [{ activity: 0, time: at }, { activity: 1, time: checked }, { activity: draw() < refused ? 3 : 2, time: done }] });
      last = Math.max(last, done); at += gap(draw) * DAY;
    }
  }
  return cases.sort((a, b) => a.at - b.at).map(({ events, who: one }, id) => ({ case_id: `C${id}`, attributes: level === "case" ? { [column]: name(one) } : {}, events: events.map(({ activity, time }) => ({ activity, timestamp: new Date(time).toISOString(), attributes: level === "case" ? {} : { [column]: name(one) } })) })) as never;
}
const again = (traces: Trace[]) => wholly(againSlices(traces, wholly(logCasesSlices(traces, names)), attributeBreakdowns(traces), seconds));
const earlier = (traces: readonly Trace[]) => wholly(earlierSlices(traces, wholly(logCasesSlices(traces, names)).table, { key: "Customer", level: "event" }))!;
const words = (beside: Beside) => `${casesWith(beside)}${besideWords(beside, names).join("")}`;
const told = (traces: Trace[]) => { const { readings, waits } = again(traces); return [...readings.map(({ beside, step }) => `${words(beside)} > ${names[step]}`), ...waits.map(({ beside, step, other }) => `${words(beside)} ~ ${step === null ? "all" : `${names[step]} ${names[other!]}`}`)]; };
function findings(traces: readonly Trace[]): ReportFindings {
  const variants = new Map<string, number>();
  for (const { events } of traces) { const path = events.map(({ activity }) => activity).join(); variants.set(path, (variants.get(path) ?? 0) + 1); }
  const data = { dataset: "x.csv", trace_count: traces.length, event_count: 3 * traces.length, edges: [], performance: { edges: [] }, resources: { resources: [] }, traces,
    activities: names.map((name, step) => ({ name, count: traces.length, start_count: step ? 0 : traces.length, end_count: step > 1 ? traces.length / 2 : 0, rework_cases: 0 })), variants: [...variants].sort((a, b) => b[1] - a[1]).map(([path, count]) => ({ count, activities: path.split(",").map(Number) })) };
  return wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never)) as ReportFindings;
}
const short = (f: ReportFindings) => inShort(f).shown.map(({ text }) => plainText(text));
const report = (f: ReportFindings) => reportSections(f).flatMap(({ blocks }) => blocks).flatMap((block) => block.kind === "list" ? block.items.map((item) => typeof item === "string" ? item : plainText(item)) : block.kind === "text" ? [plainText(block.text)] : []);
const soon = ({ since }: Known) => ({ refused: since < 14 ? 0.5 : 0.06 });

afterEach(() => { showTimeColumns(undefined); showCasesOf(undefined, false); });

describe("round LM-C348: the cases of one customer", () => {
  it("are put in the order they began, each held against those before it", () => {
    const event = (day: number, who = "") => ({ activity: 0, timestamp: new Date(START + day * DAY).toISOString(), attributes: { Customer: who } });
    // Not in the order of the log: Ann's from day 0 to 2, 1 to 10, 4 and 20; Ben's from 3 to 5, and as it ends from 5 to 6; of one nothing is known.
    const traces = [[event(20, "Ann"), event(20.5)], [event(0, " Ann "), event(2)], [event(1, "Ann"), event(10)], [event(4), event(4.25, "Ann")], [event(3, "Ben"), event(5)], [event(5, "Ben"), event(6)], [event(5), event(6)]].map((events, id) => ({ case_id: `${id}`, attributes: {}, events })) as never as Trace[];
    const { of, values, nth, ended, began, open } = earlier(traces);
    expect(Array.from(of, (value) => values[value] ?? null)).toEqual(["Ann", "Ann", "Ann", "Ann", "Ben", "Ben", null]);
    expect(Array.from(nth)).toEqual([4, 1, 2, 3, 1, 2, 0]);
    expect(Array.from(ended, (gap) => gap / DAY)).toEqual([10, NaN, 0, 0, NaN, 0, NaN]);
    expect(Array.from(began, (gap) => gap / DAY)).toEqual([16, NaN, 1, 3, NaN, 2, NaN]);
    expect(Array.from(open)).toEqual([0, 0, 1, 1, 0, 0, 0]);
  });
  it("that begin soon after the last one ended are told of, on either level, in short and in the report", () => {
    const traces = log(soon), line = "that begin less than 14 days after the last one with the same Customer ended";
    expect(told(traces)).toEqual([`${line} > Refused`]);
    expect(told(log(soon, { level: "case" }))).toEqual([`${line} > Refused`]);
    const f = findings(traces), said = short(f).find((text) => text.includes("same Customer"))!;
    expect(said).toMatch(/^[45]\d% of the cases that begin less than 14 days after the last one with the same Customer ended go on to “Refused”, \d% of the others\.$/u);
    expect(report(f)).toContain(said);
    const { ended } = earlier(traces);
    expect(inShort(f).shown.find(({ text }) => plainText(text) === said)!.cases?.count).toBe(ended.filter((gap) => gap < 14 * DAY).length);
  });
  it("that begin while another is open, or are the third or later, are told of as that", () => {
    expect(told(log(({ open }) => ({ refused: open ? 0.5 : 0.04, days: 4 }), { gap: (draw) => draw() < 0.4 ? 0.5 + draw() : 20 + 60 * draw() }))).toEqual(["that begin while another one with the same Customer is open > Refused"]);
    expect(told(log(({ nth }) => ({ refused: nth >= 3 ? 0.5 : 0.04 })))).toEqual(["that are the 3rd or later with the same Customer > Refused"]);
  });
  it("that take longer are told of with the wait they spend it on", () => {
    const traces = log(({ since }) => ({ refused: 0.1, days: since < 30 ? 6 : 1.5 }));
    expect(told(traces)).toEqual(["that begin less than 30 days after the last one with the same Customer ended ~ Opened Checked"]);
    expect(report(findings(traces)).some((text) => /^From “Opened” to “Checked” it typically takes \S+ days in cases that begin less than 30 days after the last one with the same Customer ended, otherwise \S+ days\.$/u.test(text))).toBe(true);
  });
  it("are not told of where nothing hangs on them", () => {
    for (let seed = 1; seed <= 60; seed++) expect(told(log(() => ({ refused: 0.2 }), { seed, who: 150 }))).toEqual([]);
    // Nor where it is the time that changes things: the later cases are refused, and have more before them.
    for (let seed = 1; seed <= 4; seed++) expect(told(log(({ day }) => ({ refused: day > 220 ? 0.6 : 0.05 }), { seed }))).toEqual([]);
    for (let seed = 1; seed <= 4; seed++) expect(told(log(({ day }) => ({ refused: day < 60 ? 0.05 : day < 120 ? 0.35 : 0.6 }), { seed, each: 6, spread: 40, gap: (draw) => 25 + 20 * draw() }))).toEqual([]);
    // Nor of a little longer.
    expect(told(log(({ since }) => ({ refused: 0.1, days: since < 30 ? 1.9 : 1.5 })))).toEqual([]);
    // Nor of one customer alone, who comes every other day.
    const one = log(() => ({ refused: 0.05 }), { who: 400, each: 1 }), often = log(() => ({ refused: 0.8 }), { who: 1, many: 100, gap: () => 2, name: () => "K1", seed: 3 });
    expect(often.length).toBe(100);
    expect(told([...one, ...log(() => ({ refused: 0.05 }), { who: 60, each: 3, seed: 9, name: (who) => `M${who}` }), ...often].map((trace, id) => ({ ...trace, case_id: `C${id}` })))).toEqual([]);
  });
  it("are held against all of the log's while a filter leaves some out", () => {
    const traces = log(soon), { nth, ended } = earlier(traces), again = traces.filter((_, index) => nth[index] > 1), line = "that begin less than 14 days after the last one with the same Customer ended > Refused";
    showCasesOf("a", false);
    expect(told(traces)).toEqual([line]);
    showCasesOf("a", true);
    expect(told(again)).toEqual([line]);
    expect(Array.from(earlier(again).ended)).toEqual(Array.from(ended).filter((_, index) => nth[index] > 1));
    const shown = wholly(comingAgainSlices(again, wholly(logCasesSlices(again, names)).table, { key: "Customer", level: "event" }))!;
    expect([shown.again.length, shown.cases, shown.values]).toEqual([again.length, again.length, new Set(again.map(({ events }) => events[0].attributes!.Customer)).size]);
    expect(shown.once + shown.twice + shown.more).toBe(shown.values);
    expect(told([...again, ...traces.slice(0, 1).map((trace) => ({ ...trace, case_id: "new" }))])).toEqual([]);
    // Of another log, or one never seen whole, nothing is known.
    showCasesOf("b", true);
    expect(told(again)).toEqual([]);
    showCasesOf("b", false);
    wholly(earlierSlices(traces, wholly(logCasesSlices(traces, names)).table, { key: "Region", level: "event" }));
    showCasesOf("b", true);
    expect(told(again)).toEqual([]);
  });
  it("are those of a column that says whose they are", () => {
    const entry = (traces: Trace[], key: string) => attributeBreakdowns(traces).find((own) => own.key === key)!;
    const numbered = (column: string) => entry(log(soon, { column, name: (one) => String(4000 + one * 7) }), column);
    expect(saysWhose(numbered("Customer ID"))).toBe(true);
    expect(namesOne(numbered("Price"))).toBe(false);
    // Of a few regions every case has one before it.
    expect(saysWhose(entry(log(soon, { name: (one) => `R${one % 8}` }), "Customer"))).toBe(false);
    for (const few of [20, 40]) expect(saysWhose(entry(log(soon, { who: 600, name: (one) => `R${one % few}` }), "Customer"))).toBe(false);
    // One that names nobody is not held against those before it.
    const traces = log(({ nth }) => ({ refused: nth >= 3 ? 0.5 : 0.04 })), nobody = traces.map((trace, index) => index % 3 ? trace : { ...trace, events: trace.events.map((event) => ({ ...event, attributes: {} })) }) as never as Trace[], [reading] = again(nobody).readings;
    expect(reading.cases + reading.others).toBe(nobody.filter(({ events }) => events[0].attributes!.Customer).length);
  });
  it("are counted for a column with too many values to list", () => {
    const traces = log(({ open }) => ({ refused: 0.1, days: open ? 2 : 3 }), { each: 5 }), table = wholly(logCasesSlices(traces, names)).table, found = wholly(comingAgainSlices(traces, table, { key: "Customer", level: "event" }))!;
    const counts = new Map<string, number>();
    for (const { events } of traces) { const who = events[0].attributes!.Customer as string; counts.set(who, (counts.get(who) ?? 0) + 1); }
    const having = (test: (many: number) => boolean) => [...counts.values()].filter(test).length;
    expect([found.values, found.cases, found.once, found.twice, found.more, found.most, found.again.length]).toEqual([counts.size, traces.length, having((many) => many === 1), having((many) => many === 2), having((many) => many > 2), 5, traces.length - counts.size]);
    expect(found.top.map(({ cases }) => cases.length)).toEqual([5, 5, 5, 5, 5]);
    for (const { value, cases } of found.top) for (const index of cases) expect(traces[index].events[0].attributes!.Customer).toBe(value);
    expect(found.whileOpen.length).toBeGreaterThan(0);
    const kept: string[] = [], markup = renderToStaticMarkup(createElement(AddedColumnsContext.Provider, { value: { columns: [], busy: false, onForm: vi.fn(), onRemove: vi.fn() } }, createElement(ComingAgainLines, { entry: { key: "Customer", values: [] }, coming: found, keyOf: (key) => key, duration: (time) => `${Math.round(time / 86_400)} days`,
      keepCases: (text, cases) => { kept.push(`${cases.length} ${text}`); return null; }, keepValue: (value) => { kept.push(value); return null; } }))), text = markup.replace(/<[^>]+>/gu, "");
    expect(text).toContain(`${Math.round(100 * found.again.length / traces.length)}% of the cases are not the first with their Customer (${found.again.length} of ${traces.length.toLocaleString("en-US")}).`);
    expect(text).toContain(`Of ${counts.size} different values, ${found.once} have one case, ${found.twice} have two and ${found.more} have more (up to 5).`);
    expect(text).toMatch(/The next case typically begins \d+ days after the last one ended\./u);
    expect(kept).toEqual([`${found.again.length} cases that are not the first with their Customer`, `${found.whileOpen.length} cases that begin while another one with the same Customer is open`, ...found.top.map(({ value }) => value)]);
    expect(markup.match(/As a column…/gu)).toHaveLength(3);
    // Where the table lists them, it has those with the most cases.
    expect(renderToStaticMarkup(createElement(ComingAgainLines, { entry: { key: "Customer", values: [{}] as never }, coming: found, keyOf: (key) => key, duration: String, keepCases: () => null }))).not.toContain("Most cases");
  });
});

describe("round LM-C348: the cases before it as a column", () => {
  const beside = (by: NonNullable<Beside["again"]>["by"], each?: "day" | "hour"): Beside => ({ key: "Customer", by: "again", above: false, limit: 14, again: { by, ...(each ? { each } : {}) } });
  const column = (by: NonNullable<Beside["again"]>["by"], each?: "day" | "hour") => besideColumn(beside(by, each), names, (key) => `case:${key}`)!;
  it("is offered beside what is told of them", () => {
    expect([column("ended", "day"), column("began", "hour"), column("nth"), column("open")].map(({ name }) => name)).toEqual(["Days since the last with this Customer", "Hours since the last with this Customer began", "Earlier cases with this Customer", "Others open with this Customer"]);
    expect(addedColumnRows([column("began", "hour"), column("nth"), column("open")])).toEqual([
      ["column", "Hours since the last with this Customer began", "number"], ["+", "since", "case:Customer", "began", "3600"],
      ["column", "Earlier cases with this Customer", "number"], ["+", "earlier", "case:Customer", "any"],
      ["column", "Others open with this Customer", "number"], ["+", "earlier", "case:Customer", "open"]]);
    expect([2, 3, 11, 21].map((limit) => words({ ...beside("nth"), above: true, limit }))).toEqual(["that are not the first with the same Customer", ...["3rd", "11th", "21st"].map((nth) => `that are the ${nth} or later with the same Customer`)]);
    expect(columnWords(column("ended", "day"))).toContain("he days since the last case with the same Customer ended");
    expect(columnWords(column("open"))).toContain("ow many other cases with the same Customer were open when it began");
  });
  it("says nothing by itself once it is added, where the cases that come again are told of", () => {
    const traces = log(soon), { ended } = earlier(traces), own = { ...column("ended", "day"), terms: [{ ...column("ended", "day").terms![0], key: "Customer" }] };
    const added = traces.map((trace, index) => ({ ...trace, attributes: Number.isNaN(ended[index]) ? {} : { [own.name]: String(Math.round(ended[index] / DAY * 100) / 100) } })) as never as Trace[], before = short(findings(traces));
    expect(short(findings(added.map((trace) => ({ ...trace })))).filter((text) => text.includes(own.name)).length).toBeGreaterThan(0);
    showTimeColumns(timeColumnsOf([own]));
    const f = findings(added.map((trace) => ({ ...trace })));
    expect(short(f)).toEqual(before);
    expect(report(f).filter((text) => text.includes(own.name))).toEqual([]);
    expect(attributeBreakdowns(added.map((trace) => ({ ...trace }))).find(({ key }) => key === own.name)).toMatchObject({ restates: "earlier", sameAs: "Customer" });
    // Nor is it looked at for what changed: when a log begins nobody had a case before.
    const parts = (label: string) => wholly(logPartSlices([{ id: `case:${label}`, label, column: true, groups: [{ id: "0", name: { short: "0", words: "0" }, cases: 200, holds: (index: number) => index < 200 }] }] as never, 400)).length;
    expect([parts(own.name), parts("Region")]).toEqual([0, 1]);
    // Of ten machines, each with many faults, it is the column that tells.
    const few = added.map((trace, index) => ({ ...trace, events: trace.events.map((event) => ({ ...event, attributes: { Customer: `M${index % 10}` } })) })) as never as Trace[];
    expect(attributeBreakdowns(few).find(({ key }) => key === own.name)!.restates).toBeUndefined();
  });
  it("is asked for in the form, and opens there again as it was", () => {
    const schedule = {} as never, draft = { ...newColumnDraft("before", "Since"), key: "Customer", before: "ended" as const, beforeUnit: "weeks" as const };
    const made = (draftColumn(draft, schedule) as { column: AddedColumn }).column;
    expect(made.terms).toEqual([{ sign: "+", kind: "since", key: "Customer", others: "ended", unit: 604_800, unitName: "weeks" }]);
    for (const own of [made, column("nth"), column("open"), column("began", "hour")]) expect((draftColumn(columnDraft(own), schedule) as { column: AddedColumn }).column).toEqual(own);
    expect(draftColumn({ ...draft, key: "" }, schedule)).toEqual({ lacks: "pick what they have in common, such as the customer" });
    expect(suggestedName(made)).toBe("Weeks since the last with this Customer");
    const markup = renderToStaticMarkup(createElement(AddColumnForm, { suggested: column("ended", "day"), filters: {}, activities: names, attributes: [], caseAttributes: [], resources: [], stats: [], withStarts: async (filters: never) => filters, onDone: vi.fn(), onCancel: vi.fn() } as never));
    expect(markup).toContain("Of the cases with the same");
    expect(markup).toContain("The time since the last one ended");
  });
});
