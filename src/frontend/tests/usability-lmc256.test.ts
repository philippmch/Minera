// Round LM-C256: the keyboard's place on a page that changes, cases opened with a key, a time of the week that is only a longer
// wait told once, the cases of the one colleague a longer time comes from, and who did it in a Thai export.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { doerCasesWords } from "../src/change-doers";
import { personNamed } from "../src/csv-column-guess";
import { plainText } from "../src/log-parts";
import { focusOn, pageSearched, placesFor, shownWords, toNewRows, type PageShown } from "../src/page-focus";
import { reportSections } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { EventLogView } from "../src/components/EventLogView";
import { Landing } from "../src/components/Landing";
import { retainTraces } from "../src/mine-traces";
import { wholly } from "../src/slices";
import type { MineraExport, Trace } from "../src/types";

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); retainTraces(null); });

/** The same numbers on every run. */
function drawn(seed: number): () => number {
  return () => { seed = (Math.imul(seed, 1_103_515_245) + 12_345) & 0x7fffffff; return seed / 0x80000000; };
}
const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2025, 0, 6);

function dataOf(traces: readonly Trace[], names: readonly string[]): MineraExport {
  const variants = new Map<string, number>(), resources = new Map<string, number>();
  for (const { events } of traces) { const key = events.map(({ activity }) => activity).join(); variants.set(key, (variants.get(key) ?? 0) + 1); for (const { resource } of events) if (resource) resources.set(resource, (resources.get(resource) ?? 0) + 1); }
  return { dataset: "log", activities: names.map((name) => ({ name, count: 1, start_count: 0, end_count: 0 })), edges: [], trace_count: traces.length, event_count: traces.reduce((sum, { events }) => sum + events.length, 0),
    resources: { resources: [...resources].map(([name, event_count]) => ({ name, event_count })) }, variants: [...variants].sort((a, b) => b[1] - a[1]).map(([key, count]) => ({ count, activities: key.split(",").map(Number) })) } as unknown as MineraExport;
}
function told(traces: Trace[], names: readonly string[]) {
  const found = wholly(reportFindingSlices({ data: dataOf(traces, names), traces, working: { on: false, text: "" }, map: null, mapNote: null } as never));
  const all = reportSections(found).flatMap(({ blocks }) => blocks.flatMap((block) => block.kind === "text" ? [block.text] : block.kind === "list" ? block.items : []));
  return all.map((text) => typeof text === "string" ? text : plainText(text as never));
}

describe("round LM-C256: a time of the week that is only a longer wait", () => {
  const NAMES = ["Arrived", "Discharged", "Cleared", "Demurrage charged", "Gate out"];
  /** 4,000 containers. Customs rests at weekends, and what is cleared more than five days after its discharge pays; `tuesdays`: what arrives on a Tuesday pays more often however soon it is cleared. */
  function containers(tuesdays: boolean): string[] {
    const draw = drawn(2552), weekday = (at: number) => Math.floor((at - START) / DAY) % 7;
    const traces = Array.from({ length: 4000 }, (_, index) => {
      let at = START + Math.floor(draw() * 330 * DAY); const events: unknown[] = [], add = (activity: number) => events.push({ activity, timestamp: new Date(at).toISOString(), attributes: {} });
      const tuesday = weekday(at) === 1; add(0); at += (6 + 66 * draw()) * HOUR; add(1); const discharged = at;
      at += (0.3 + 5.4 * draw()) * DAY; while (weekday(at) > 4) at += DAY; add(2);
      if (draw() < (at - discharged > 5 * DAY ? 0.7 : tuesdays && tuesday ? 0.45 : 0.01)) { at += 6 * HOUR * draw(); add(3); }
      at += (0.5 + draw()) * DAY; add(4);
      return { case_id: `C${index}`, attributes: {}, events } as unknown as Trace;
    });
    return told(traces, NAMES).filter((line) => line.includes("“Demurrage charged”"));
  }
  const onDays = (lines: readonly string[]) => lines.filter((line) => /\bon (?:a|an) (?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day/.test(line));
  it("is left to the line that says how long a wait leads there", () => {
    const lines = containers(false);
    expect(lines).toContainEqual(expect.stringMatching(/^When “Cleared” comes more than 5 days after “Discharged”, (?:6|7)\d% of the cases go on to “Demurrage charged”, otherwise (?:under )?1%\.$/));
    expect(onDays(lines)).toEqual([]);
  });
  it("is told where it is so among the quick ones too", () => { expect(onDays(containers(true)).join()).toContain("on a Tuesday"); });
});

describe("round LM-C256: the cases of the one colleague", () => {
  it("are named by the period as it is told", () => { expect(doerCasesWords({ name: "Kaya", step: 0 }, { short: "week 3", words: "", since: "the week of 13 Jan" }, ["Checked"])).toBe("cases since the week of 13 Jan where Kaya did “Checked”"); });
});

type Fake = { tagName: string; attrs: Map<string, string>; focused: number; isConnected: boolean; [other: string]: unknown };
const element = (tagName: string, more: Partial<Record<string, unknown>> = {}): Fake => {
  const own: Fake = { tagName, attrs: new Map(), focused: 0, isConnected: true, hasAttribute: (name: string) => own.attrs.has(name), setAttribute: (name: string, value: string) => own.attrs.set(name, value), focus: () => { own.focused++; }, matches: () => false, closest: () => null, ...more };
  return own;
};
const body = element("BODY"), page = (active: Fake | null, found: Record<string, Fake> = {}) => ({ activeElement: active, body, querySelector: (selector: string) => found[selector] ?? null }) as unknown as Document;
const open: PageShown = { log: "a", view: "view:log", cases: 7000, events: 47_357, total: 7000, name: "returns.csv", busy: false }, kept = { ...open, cases: 50, events: 300 };
const TITLE = [".shell-main .page-title"];

describe("round LM-C256: the keyboard's place", () => {
  it("is the title of a log that opened, and of a view", () => {
    expect(placesFor({ ...open, log: null, view: "" }, open, true, page(body))).toEqual(TITLE);
    expect(placesFor(open, { ...open, view: "view:timing" }, false, page(element("BUTTON", { isConnected: false })))).toEqual(TITLE);
  });
  it("is what is shown after a filter whose button is gone, also when it was stopped", () => {
    expect(placesFor(open, kept, true, page(body))![0]).toBe(".shell-main .filters-summary");
    expect(placesFor(open, open, true, page(body))![0]).toBe(".shell-main .filters-summary");
    expect(placesFor(open, open, false, page(body))).toBeNull();
  });
  it("stays on a control that is still there, but for a view chosen in the sidebar by key or searched for", () => {
    const there = element("BUTTON"), side = (byKey: boolean) => element("BUTTON", { closest: () => ({}), matches: () => byKey }), timing = { ...open, view: "view:timing" };
    expect(placesFor(open, kept, true, page(there))).toBeNull();
    expect(placesFor(open, timing, false, page(there))).toBeNull();
    expect(placesFor(open, timing, false, page(side(false)))).toBeNull();
    expect(placesFor(open, timing, false, page(side(true)))).toEqual(TITLE);
    pageSearched(); expect(placesFor(open, timing, false, page(there))).toEqual(TITLE);
    expect(placesFor(open, timing, false, page(there))).toBeNull();
  });
  it("goes back to the columns' line once they are not chosen again after all", () => { expect(placesFor({ ...open, asking: true }, open, false, page(body))![0]).toBe(".log-columns-line button"); });
  it("is not touched on the first page and the start page", () => { expect(placesFor(null, open, false, page(body))).toBeNull(); expect(placesFor(open, { ...open, log: null, view: "" }, false, page(body))).toBeNull(); });
  it("is taken by the first place there is, which need not be a control", () => {
    const toggle = element("BUTTON"), title = element("H1");
    expect(focusOn([".gone", ".toggle", ".title"], page(body, { ".toggle": toggle, ".title": title }))).toBe(true);
    expect([toggle.focused, title.focused, toggle.attrs.size]).toEqual([1, 0, 0]);
    focusOn([".title"], page(body, { ".title": title })); expect(title.attrs.get("tabindex")).toBe("-1");
    expect(focusOn([".gone"], page(body))).toBe(false);
  });
  it("is told in words where something is new", () => {
    expect(shownWords(null, open)).toBe("returns.csv is open: 7,000 cases, 47,357 events.");
    expect(shownWords(open, kept)).toBe("50 of 7,000 cases are shown.");
    expect(shownWords(kept, open)).toBe("All 7,000 cases are shown again.");
    expect(shownWords(open, { ...open, view: "view:timing" })).toBe("");
    expect(shownWords(open, { ...open, log: null })).toBe("");
  });
});

describe("round LM-C256: more rows, and a case, with a key", () => {
  class Row { tabIndex = 0; focused = 0; control = element("BUTTON"); constructor(readonly has: boolean) {} querySelector() { return this.has ? this.control : null; } focus() { this.focused++; } }
  const pressed = (detail: number, came: number, has = true, active: Fake | null = null) => {
    vi.useFakeTimers(); vi.stubGlobal("window", globalThis); vi.stubGlobal("HTMLElement", Row);
    const rows = [new Row(has), new Row(has)], list = { isConnected: true, children: rows, get lastElementChild() { return rows.at(-1); }, matches: () => true, previousElementSibling: null }, button = element("BUTTON", { previousElementSibling: list, parentElement: null });
    button.ownerDocument = page(active ?? button);
    toNewRows({ detail, currentTarget: button as unknown as Element });
    for (let more = 0; more < came; more++) rows.push(new Row(has));
    vi.runAllTimers();
    return rows.map((row) => row.focused + row.control.focused);
  };
  it("goes on with the first row that came", () => { expect(pressed(0, 3)).toEqual([0, 0, 1, 0, 0]); expect(pressed(0, 1, false)).toEqual([0, 0, 1]); });
  it("leaves the mouse alone", () => expect(pressed(1, 3)).toEqual([0, 0, 0, 0, 0]));
  it("stands on the last row where the button went and none came", () => { expect(pressed(0, 0, true, body)).toEqual([0, 1]); expect(pressed(0, 0)).toEqual([0, 0]); });
  it("opens a case by a button that says which", () => {
    const traces = [{ case_id: "RMA-1", attributes: {}, events: [{ activity: 0, timestamp: "2025-01-06T08:00:00Z", attributes: {} }] }] as unknown as Trace[], data = { ...dataOf(traces, ["Asked"]), traces } as unknown as MineraExport;
    const html = renderToStaticMarkup(createElement(EventLogView, { data } as never));
    expect(html).toMatch(/<button type="button" class="case-toggle" aria-expanded="false" aria-label="Events of case RMA-1">/);
  });
  it("has a main part with one heading on the start page, also while columns are checked", () => {
    const start = (more: object) => renderToStaticMarkup(createElement(Landing, { error: null, mining: false, onOpenFile() {}, onLoadSample() {}, onLoadOcelSample() {}, onLoadResourceSample() {}, ...more } as never));
    for (const html of [start({}), start({ columnPicker: createElement("p", null, "Columns") }), start({ mining: true })]) { expect(html.split("<main").length).toBe(2); expect(html.split("<h1").length).toBe(2); }
  });
});

describe("round LM-C256: a Thai export", () => {
  it("knows who did it by the column's name", () => { for (const name of ["ผู้ดำเนินการ", "ผู้รับผิดชอบ", "พนักงาน", "เจ้าหน้าที่"]) expect(personNamed(name)).toBe(true); expect(personNamed("สถานะ")).toBe(false); });
});
