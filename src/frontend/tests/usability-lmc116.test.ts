// Round LM-C116: an opened case, columns that name periods, a line a value in what waits depend on, systems by name, the parts of a page.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { attributeBreakdowns, furtherWaitWords, waitStandOuts, waitStandOutTable } from "../src/attribute-breakdown";
import { partGroupingSlices } from "../src/case-groups";
import { gapsBefore, sameThroughout } from "../src/case-events";
import { CaseRow } from "../src/components/EventLogView";
import { sectionsOf } from "../src/components/PageSections";
import { logCasesSlices } from "../src/over-time";
import { namesPeriods } from "../src/period-values";
import { wholly } from "../src/slices";
import { systemNamed } from "../src/system-work";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import type { MineraExport, Trace } from "../src/types";

const HOUR = 3_600_000, DAY = 24 * HOUR;
type Step = readonly [activity: number, after: number, resource?: string, attributes?: Record<string, string>];
const trace = (id: string, start: number, steps: readonly Step[], attributes?: Record<string, unknown>): Trace =>
  ({ case_id: id, ...(attributes ? { attributes } : {}), events: steps.map(([activity, after, resource, own]) => ({ activity, timestamp: new Date(Date.UTC(2025, 0, 1) + start + after).toISOString(), ...(resource ? { resource } : {}), attributes: own ?? {} })) }) as unknown as Trace;
const rows = <T,>(count: number, of: (index: number) => T) => Array.from({ length: count }, (_, index) => of(index));

describe("columns whose values are periods", () => {
  const column = (key: string, ...values: string[]) => namesPeriods({ key, values: values.map((value) => ({ value })) as never, dates: false });
  it("are known by their values", () => {
    for (const values of [["2024/25", "2025/26"], ["Q3 2025", "Q4 2025"], ["FY24", "FY25"], ["KW 12", "KW 13"], ["Sprint 14", "Sprint 15"], ["Mar 2025", "Apr 2025"], ["WS 24/25", "SS 25"], ["2025-Q1", "2025-Q2"]]) expect(column("Gruppe", ...values), values.join()).toBe(true);
    expect(column("intake", "Autumn", "Spring")).toBe(true);
  });
  it("or by their name, where most values are", () => {
    expect(column("admissionTerm", "Autumn", "Spring", "Deferred")).toBe(true);
    expect(column("Channel", "Spring", "Web", "Phone")).toBe(false);
  });
  it("but not what a case was", () => {
    expect(column("ERP", "R/3", "S/4")).toBe(false);
    expect(column("Priority", "1", "2", "3")).toBe(false);
    expect(column("Period of notice", "Short", "Long")).toBe(false);
    expect(column("intake", "Autumn")).toBe(false);
  });
  it("are no part of the log a change is looked for in", () => {
    const traces = rows(400, (index) => trace(`A${index}`, index * DAY / 2, [[0, 0], [1, DAY]], { intake: index < 200 ? "Autumn" : "Spring", programme: index % 2 ? "Law" : "Art" }));
    const ids = JSON.stringify(wholly(partGroupingSlices(traces, wholly(logCasesSlices(traces, ["Submitted", "Decided"])).table, attributeBreakdowns(traces))).flatMap(({ groups }) => groups.map(({ id }) => id)));
    expect(ids).toContain("Law");
    expect(ids).not.toContain("Autumn");
  });
});

describe("what waits depend on", () => {
  // Urgent samples are quicker at each of four steps.
  const names = ["Received", "Prepared", "Measured", "Reviewed", "Released"];
  const samples = rows(1200, (index) => {
    const urgent = index % 5 === 0, slow = index % 7 === 3;
    let at = 0;
    const steps: Step[] = [[0, 0], ...[20, 30, 40, 50].map((hours, step): Step => { at += (urgent ? hours / 5 : hours) * (1 + index % 11 / 40) * HOUR + (slow && step === 1 ? 60 * HOUR : 0); return [step + 1, at]; })];
    return trace(`S${index}`, index * 0.3 * DAY, steps, { Priority: urgent ? "Urgent" : "Routine", Device: slow ? "HPLC-03" : `HPLC-0${index % 2 + 1}` });
  }), found = waitStandOuts(samples, attributeBreakdowns(samples), names);
  it("is a line a value, with the other places in it", () => {
    const lines = found.map((item) => `${item.key}:${item.value}:${item.median > item.othersMedian}`);
    expect(new Set(lines).size).toBe(lines.length);
    const urgent = found.find((item) => item.median < item.othersMedian && item.further)!;
    expect(urgent.further!.length).toBe(2);
    expect(furtherWaitWords(urgent, names, longDuration)).toMatch(/“[A-Z][a-z]+”.* \(.+, the others .+\) and .*\(.+, the others .+\)$/);
    // And room for what else there is to say.
    expect(found.some((item) => item.label.includes("HPLC-03"))).toBe(true);
  });
  it("and a row a place in the table", () => {
    const places = found.reduce((sum, item) => sum + 1 + (item.further?.length ?? 0), 0);
    expect(waitStandOutTable(found, names).rows).toHaveLength(places);
    expect(places).toBeGreaterThan(found.length);
  });
  it("says nothing further where there is nothing", () => expect(furtherWaitWords({} as never, names, longDuration)).toBe(""));
});

describe("systems by their name", () => {
  it.each(["AutoCheck", "Auto Approve", "autoClose", "LIMS"])("%s is one", (name) => expect(systemNamed(name)).toBe(true));
  it.each(["Auto Levante", "Auto Claims", "Autohaus Meyer", "Auto Check Team"])("%s is none", (name) => expect(systemNamed(name)).toBe(false));
});

describe("an opened case", () => {
  const own = (extra: Record<string, string> = {}) => ({ programme: "Law", ...extra });
  const one = trace("APP-1", 0, [[0, 0, "Ann", own()], [1, 2 * HOUR, "Ben", own({ room: "B2" })], [2, 2 * HOUR, "Ben", own()], [3, 9 * DAY, "Ann", own()]]);
  const names = ["Submitted", "Checked", "Filed", "Decided"], data = { activities: names.map((name) => ({ name })) } as unknown as MineraExport;
  const render = (of: Trace) => renderToStaticMarkup(createElement(CaseRow, { trace: of, data, showResource: true, showLifecycle: false, showAttributes: true, initiallyOpen: true }));
  it("says what stays the same once", () => {
    expect(sameThroughout(one)).toEqual([["programme", "Law"]]);
    const markup = render(one);
    expect(markup.match(/programme: Law/g)).toHaveLength(1);
    expect(markup.match(/room: B2/g)).toHaveLength(1);
    expect(markup).toContain("<th>Details</th>");
  });
  it("needs no column of details where nothing else is known", () => expect(render(trace("APP-2", 0, [[0, 0, "Ann", own()], [3, DAY, "Ann", own()]]))).not.toContain("Details"));
  it("says how long each step came after the one before, and which pause was the longest", () => {
    const { gaps, longest } = gapsBefore(one, calendarSeconds);
    expect([...gaps]).toEqual([NaN, 7200, 0, 9 * 86_400 - 7200]);
    expect(longest).toBe(3);
    const markup = render(one);
    expect(markup).toContain(">2 hours</td>");
    expect(markup).toContain(">at once</td>");
    expect(markup).toMatch(/case-event-longest"[^>]*>8\.9 days<\/td>/);
  });
  it("marks no pause where none is a good part of the case, or it has but two events", () => {
    expect(gapsBefore(trace("E", 0, rows(9, (index): Step => [0, index * HOUR])), calendarSeconds).longest).toBe(-1);
    expect(gapsBefore(trace("T", 0, [[0, 0], [1, DAY]]), calendarSeconds).longest).toBe(-1);
  });
  it("keeps a single event as it was", () => {
    const markup = render(trace("APP-3", 0, [[0, 0, "Ann", own()]]));
    expect(markup).not.toContain("<thead>");
    expect(markup).toContain("programme: Law");
  });
});

describe("the parts of a page", () => {
  const page = (...tags: [string, string][]) => ({ querySelectorAll: (selector: string) => tags.filter(([tag]) => selector.includes(tag)).map(([, textContent]) => ({ textContent })) }) as unknown as ParentNode;
  const names = (of: ParentNode, seen: (heading: HTMLElement) => boolean = () => true) => sectionsOf(of, seen).map(({ name }) => name);
  it("are its headings that can be seen", () => {
    expect(names(page(["h2", " Cases "], ["h3", "By step"], ["h2", ""]))).toEqual(["Cases", "By step"]);
    expect(names(page(["h2", "Cases"], ["h2", "Folded"]), ({ textContent }) => textContent !== "Folded")).toEqual(["Cases"]);
  });
  it("without the smaller ones where those are many", () => expect(names(page(["h2", "One"], ...rows(12, (index): [string, string] => ["h3", `Part ${index}`]), ["h2", "Two"]))).toEqual(["One", "Two"]));
});
