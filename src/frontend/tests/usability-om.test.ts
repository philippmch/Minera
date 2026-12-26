// Round OM: big logs: the time between steps from one short answer, long lists in portions, one of thousands of people by typing.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readStepTimes, requestStepTimes, unusualTimesCsv } from "../src/temporal-overview";
import { StepTimesFound } from "../src/components/TemporalOverview";
import { moreRowsText, rowFinder, rowsShown } from "../src/components/useRowsShown";
import { namesLike } from "../src/components/NamePicker";
import { FilterChips } from "../src/components/FilterChips";
import { Resources } from "../src/components/Resources";
import { StepRenameFields } from "../src/components/StepRenameFields";
import type { MineraExport } from "../src/types";

afterEach(() => { vi.unstubAllGlobals(); });

const body = {
  family: "STEP_TIMES", source_id: "3", measure: "next", zeta: 3, case_count: 1200, unusual_case_count: 2, events_left_out: 1, steps_repeat: true,
  activities: ["Check", "Pay", "Repair"], pairs: [[0, 1, 1300, 60, 5, 1, 1, "7", 600], [1, 2, 4, 3600, 0]],
};

describe("the time between steps", () => {
  it("is asked for once, with how it is measured", async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } }));
    vi.stubGlobal("fetch", fetch);
    const found = await requestStepTimes("3", "next", 3);
    expect((fetch.mock.calls[0] as unknown as [string])[0]).toBe("/api/step-times?source_id=3&measure=next&zeta=3");
    expect(found).toEqual({ measure: "next", zeta: 3, cases: 1200, flagged: 2, leftOut: 1, repeats: true, pairs: [
      { source: "Check", target: "Pay", times: 1300, mean: 60, deviation: 5, unusual: { longer: 1, shorter: 1, example: { caseId: "7", elapsed: 600, distance: 108 } } },
      { source: "Pay", target: "Repair", times: 4, mean: 3600, deviation: 0, unusual: null },
    ] });
  });
  it("says what the server says when it fails, and when the answer is incomplete", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "the source log changed; measure its steps again" }), { status: 409, headers: { "Content-Type": "application/json" } })));
    await expect(requestStepTimes("3", "every", 2)).rejects.toThrow("the source log changed");
    await expect(unusualTimesCsv("3", "every", 2)).rejects.toThrow("the source log changed");
    expect(() => readStepTimes({ activities: ["A"] })).toThrow("incomplete");
    expect(() => readStepTimes({ activities: ["A"], pairs: [[0, 1, 2, 3, 4]] })).toThrow("incomplete");
  });
  it("lists the unusual times on the server", async () => {
    const fetch = vi.fn(async () => new Response("case,from,to\n7,Check,Pay\n", { status: 200, headers: { "Content-Type": "text/csv" } }));
    vi.stubGlobal("fetch", fetch);
    expect(await unusualTimesCsv("3", "every", 2)).toBe("case,from,to\n7,Check,Pay\n");
    expect((fetch.mock.calls[0] as unknown as [string])[0]).toBe("/api/step-times?source_id=3&measure=every&zeta=2&list=csv");
  });
  it("offers the other way of measuring only where a case has a step twice", () => {
    const shown = (repeats: boolean) => renderToStaticMarkup(createElement(StepTimesFound, { found: { ...readStepTimes(body), repeats }, measure: "next", zeta: 3, onMeasure: () => {}, onZeta: () => {}, onDownload: () => {} }));
    expect(shown(true)).toContain("measure to the next time the other step comes");
    expect(shown(false)).not.toContain("measure to the next time");
    expect(shown(true)).toContain("2 of 1,200 cases");
    expect(shown(true)).toContain("1 event without a readable time or step is left out.");
    expect(shown(true)).toContain("1 longer, 1 shorter");
  });
});

describe("long lists", () => {
  it("show all of a few hundred rows, and more of thousands in portions", () => {
    expect([rowsShown(10, 15, 0), rowsShown(80, 15, 0), rowsShown(80, 15, 215), rowsShown(25_000, 15, 0), rowsShown(25_000, 15, 215), rowsShown(260, 15, 215)]).toEqual([10, 15, 80, 15, 215, 260]);
    expect(moreRowsText(80, 15, "people")).toBe("Show all 80 people");
    expect(moreRowsText(25_000, 15, "people")).toBe("Show 200 more of 25,000 people");
    expect(moreRowsText(400, 215)).toBe("Show all 400");
    expect(moreRowsText(80, 80)).toBeNull();
  });
  it("find a row by the words of it", () => {
    expect(rowFinder("  ")).toBeNull();
    expect(["Anna Berg → Tom", "Tom → Anna"].filter(rowFinder("berg tom")!)).toEqual(["Anna Berg → Tom"]);
  });
  const people = Array.from({ length: 2_000 }, (_, i) => `Person ${i + 1}`);
  const data = { dataset: "x.csv", trace_count: 1, event_count: 4_000, activities: [], resources: {
    resources: people.map((name) => ({ name, event_count: 2 })), handovers: people.slice(1).map((_, i) => ({ source: i, target: i + 1, count: 1 })), total_handovers: 1_999,
  } } as unknown as MineraExport;
  it("of people: the first of them, a field to find one, and no drop-down of all", () => {
    const html = renderToStaticMarkup(createElement(Resources, { data, available: true, mining: false }));
    expect(html).toContain("Show 200 more of 2,000 resources");
    expect(html).toContain("Find among 2,000 resources");
    expect(html).toContain("Show 200 more of 1,999 handovers");
    expect(html.match(/<option/g)!.length).toBeLessThan(400);
  });
  it("of chips and of names to rename", () => {
    const chips = renderToStaticMarkup(createElement(FilterChips, { names: people, dropped: (name) => name === "Person 1900", onToggle: () => {}, noun: "resources" }));
    expect(chips).toContain("Show 200 more of 2,000 resources");
    expect(chips).toContain("Person 1900");
    const renames = renderToStaticMarkup(createElement(StepRenameFields, { base: people, renames: [["Person 7", "Anna"]], onChange: () => {}, kind: "resource" }));
    expect(renames).toContain("Person 7");
    expect(renames).not.toContain("<select");
    expect(renames.match(/<option/g)!.length).toBeLessThan(400);
  });
  it("offer the names that start with what is typed, then those that hold it", () => {
    expect(namesLike(["Tom", "Anna"], "x")).toEqual(["Tom", "Anna"]);
    const like = namesLike([...people, "The person 12"], "person 12");
    expect(like.slice(0, 2)).toEqual(["Person 12", "Person 120"]);
    expect(like).toHaveLength(100);
    expect(namesLike(["The person 12", ...people], "person 1999")).toEqual(["Person 1999"]);
  });
});
