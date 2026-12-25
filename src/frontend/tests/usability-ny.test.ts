// Round NY: the case table, the search and the report's workbook of a big log read its values by their numbers and in
// slices, a table is copied while the page goes on, and an anonymized release comes as its paths.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { releasedCase, releasedLog, releasedSteps, releaseEventCount, releaseHasXes, releaseReport, requestAttributeRelease, requestFittingRelease, shorterPathsNote } from "../src/anonymization";
import { caseSearchIndex } from "../src/app-logic";
import { columnValues, findCases, latestWall, parseCaseQuery, queryColumnNames, searchFilters } from "../src/case-search";
import { caseColumnSlices, caseTable, caseTableHeaders, stepsBetween, stepToStep } from "../src/case-table";
import { CaseColumnsPicker } from "../src/components/EventLogView";
import { eventTimes } from "../src/attribute-breakdown";
import { keptUpload } from "../src/kept-uploads";
import { firstStamp, LeanTrace, leanLog, logOf, stepsIn } from "../src/lean-cases";
import { logClock } from "../src/log-clock";
import { CompactCases } from "../src/mine-traces";
import { copyTextLater, copiesLater, tableTsv, tableTsvSlices, type SheetTable } from "../src/sheet-export";
import { inSlices, wholly } from "../src/slices";
import type { Trace } from "../src/types";

const NAMES = ["Order", "Check", "Ship", "Bill"], HOUR = 3_600_000;
type Values = Record<string, string | null>;
interface Told { case_id: string; attributes?: Values; events: { step: number; time: string; who: string | null; layout: number | null; values: Values }[]; }
const LAYOUTS = [["site", "Region", "amount", "zip", "policy", "remark", "begun"], ["team", "site", "zip"], ["late"]];

const random = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
/** Orders: some columns stay the same through a case, one is a case attribute on some, one has an id that begins with a zero. */
const log = (count: number, seed: number): Told[] => {
  const next = random(seed), below = (size: number) => Math.floor(next() * size);
  return Array.from({ length: count }, (_, index) => {
    const site = below(4), amount = 100 + below(4_000), steps = [0, 1, ...(below(3) ? [] : [1]), ...(below(4) ? [2] : []), 3];
    let time = Date.UTC(2025, 0, 6) + index * 4 * HOUR;
    return {
      case_id: `C${index}`, ...(index % 5 ? { attributes: { Region: `Region ${index % 3}`, rank: index % 7 ? `${index % 9}` : `0${index % 9}` } } : {}),
      events: steps.map((step, at) => {
        const from = time += (1 + below(20)) * HOUR, to = time += (1 + below(3)) * HOUR, who = below(6), odd = below(40);
        return {
          step, time: odd === 1 ? "no time" : new Date(to).toISOString(), who: who ? `Person ${who}` : null, layout: odd === 2 ? null : index === count - 1 ? 2 : step === 3 ? 1 : 0,
          values: { site: `Site ${site}`, Region: odd % 9 ? `Region ${index % 3}` : null, amount: `${amount}`, zip: site ? `1${site}067` : "01067", policy: `Policy ${index}`, remark: odd % 3 ? `Remark ${index} ${at}` : odd % 2 ? "" : null, begun: new Date(from).toISOString(), team: `Team ${below(3)}`, late: "yes" },
        };
      }),
    };
  });
};
/** As GET /api/traces writes them: a number for so many values that are those of the event before. */
const body = (cases: readonly Told[]) => `{"family":"ANALYSIS_TRACES","source_id":"7","run_id":"0123456789abcdef","trace_count":${cases.length},"event_count":${cases.reduce((sum, { events }) => sum + events.length, 0)},"shape":"compact","traces":[\n${[{ columns: LAYOUTS }, ...cases.map(({ case_id, attributes, events }) => ({
  case_id, ...(attributes ? { attributes } : {}), events: events.map(({ step, time, who, layout, values }, at) => {
    const head = [step, time, who, null], before = at && events[at - 1].layout === layout ? events[at - 1].values : null, told: unknown[] = [];
    if (layout === null) return head;
    let alike = 0;
    for (const key of LAYOUTS[layout]) if (before && before[key] === values[key]) alike++; else { if (alike) told.push(alike); alike = 0; told.push(values[key]); }
    return [...head, layout, ...told, ...(alike ? [alike] : [])];
  }),
}))].map((line) => JSON.stringify(line)).join(",\n")}\n]}`;
const read = (cases: readonly Told[], lean: boolean): Trace[] => {
  const reader = new CompactCases(NAMES.length, { events: cases.reduce((sum, { events }) => sum + events.length, 0), cases: cases.length }, lean);
  reader.add(body(cases));
  expect(reader.end()).toBe(true);
  reader.keep();
  return reader.traces!;
};
const rows = (table: SheetTable) => ({ columns: table.columns, size: table.size, rows: [...table.rows] });

// The second log has more remarks than a column's values are numbered: they are texts of their own there.
const LOGS = [log(300, 11), log(6_500, 23)].map((cases) => ({ lean: read(cases, true), whole: read(cases, false) }));
/** Parts of the cases as a search leaves them, in the order it puts them. */
const PARTS: ((traces: Trace[]) => Trace[])[] = [(traces) => traces, (traces) => [...traces].reverse(), (traces) => traces.filter((_, index) => index % 7 === 3), (traces) => traces.slice(-1), () => []];

afterEach(() => { vi.unstubAllGlobals(); });

describe("the case table of a big log", () => {
  it("is the one its cases as objects have, of all of them and of those found", () => {
    for (const { lean, whole } of LOGS) for (const part of PARTS) {
      const clock = logClock(whole), some = part(lean), others = part(whole);
      for (const extra of [{}, { steps: ["Ship", "No such step"], spans: [["Check", "Bill"], ["Bill", "Check"]] as [string, string][], hidden: new Set(["Path", "zip"]), startSource: { kind: "column" as const, key: "begun", dayFirst: false } }]) {
        const options = { activities: NAMES, clock, ...extra };
        // In another order the columns may come in another one: those of all cases are the log's own.
        const own = rows(caseTable(some, options)), other = rows(caseTable(others, options));
        const order = other.columns.map(({ header }) => own.columns.findIndex((column) => column.header === header));
        expect(own.columns).toHaveLength(other.columns.length);
        expect(own.rows.map((row) => order.map((place) => row[place]))).toEqual(other.rows);
        if (some.length < lean.length || some[0] === lean[0]) expect(own.columns).toEqual(other.columns);
      }
    }
  });

  it("has the columns with one value a case, and says which have ids that begin with a zero", () => {
    for (const { lean, whole } of LOGS) {
      const found = wholly(caseColumnSlices(lean));
      expect(found).toEqual(wholly(caseColumnSlices(whole)));
      expect(found.ownKeys).toEqual(["Region", "rank"]);
      expect(found.eventKeys).toEqual(expect.arrayContaining(["site", "amount", "zip", "policy", "late"]));
      expect(found.eventKeys).not.toContain("remark");
      expect([...found.ids].sort()).toEqual(["rank", "zip"]);
      expect(found.hasResource).toBe(true);
      // Found once for the log, whatever the order of its cases.
      expect(wholly(caseColumnSlices([...lean].reverse()))).toBe(found);
    }
  });

  it("tells its headers without its rows, for the picker of its columns", () => {
    const { lean } = LOGS[0], options = { activities: NAMES, clock: logClock(lean), steps: ["Ship"] };
    const headers = wholly(caseTableHeaders(lean, options));
    expect(headers).toEqual(caseTable(lean, options).columns.map(({ header }) => header));
    const picker = (small: boolean) => renderToStaticMarkup(createElement(CaseColumnsPicker, { headers: () => caseTableHeaders(lean, options), small, activities: NAMES, choice: { hidden: [], steps: [], spans: [] }, onChoose: () => undefined, working: false }));
    expect(picker(true)).toContain("Columns");
    expect(picker(false)).toContain("Columns");
  });

  it("knows the log its cases are of", () => {
    const { lean, whole } = LOGS[0], own = leanLog(lean);
    expect(own).not.toBeNull();
    expect(logOf(lean.slice(3, 9))).toBe(own);
    expect(logOf([])).toBeNull();
    expect(logOf(whole)).toBeNull();
    expect(logOf([lean[0], whole[1]])).toBeNull();
    expect(logOf([lean[0], LOGS[1].lean[1]])).toBeNull();
    for (const place of [0, 77, 299]) {
      expect(lean[place]).toBeInstanceOf(LeanTrace);
      expect(firstStamp(lean[place])).toBe(firstStamp(whole[place]));
      const times = eventTimes(whole[place]);
      for (const [from, to] of [[0, 3], [3, 0], [1, 1], [2, 3]]) expect(stepsBetween(stepsIn(lean[place]), eventTimes(lean[place]), from, to)).toEqual(stepToStep(whole[place].events, times, from, to));
    }
  });
});

describe("the search of a big log", () => {
  it("finds the same cases by every kind of term, and says the same filters", () => {
    for (const { lean, whole } of LOGS) {
      const context = { activities: NAMES, clock: logClock(whole) };
      const of = (traces: Trace[]) => ({ index: caseSearchIndex(traces, NAMES), columns: queryColumnNames(traces), values: columnValues(traces, NAMES), latest: latestWall(traces, context.clock) });
      const small = of(whole), big = of(lean);
      expect(big.columns).toEqual(small.columns);
      expect(big.latest).toBe(small.latest);
      for (const column of small.columns) expect([...big.values(column.column)].sort()).toEqual([...small.values(column.column)].sort());
      for (const query of ["site: Site 1", "site: site", "-site: Site 2", "site != Site 3", "Region: Region 1", "Region = region", "amount > 2000", "amount: 150", "zip: 01067", "rank <= 3", "policy: Policy 12", "policy: \"cy 12\"", "remark: 3", "remark: \"Remark 5 1\"", "team: Team 0", "late: yes", "-late: yes",
        "Step: Ship", "-Step: ship", "Step: hi", "Resource: Person 2", "Resource: 3", "Events >= 5", "Duration > 40h", "Started: January", "Ended < 2025-02-01", "Check → Bill > 20h", "ship Person", "C12", "nothing: here", "site: nowhere"]) {
        const asked = parseCaseQuery(query, small.columns, small.values, { latest: small.latest }), own = parseCaseQuery(query, big.columns, big.values, { latest: big.latest });
        expect(own).toEqual(asked);
        const ids = (index: typeof small.index, parsed: typeof asked) => findCases(index, parsed, context).map(({ trace }) => trace.case_id);
        expect(ids(big.index, own), query).toEqual(ids(small.index, asked));
        for (const keep of [true, false]) expect(searchFilters({}, own, keep, { ...context, traces: lean, working: false }), query).toEqual(searchFilters({}, asked, keep, { ...context, traces: whole, working: false }));
      }
    }
  });
});

describe("copying a big table", () => {
  it("writes it in slices, the same text", async () => {
    const table: SheetTable = { name: "Cases", columns: [{ header: "Case" }, { header: "Hours", kind: "hours" }, { header: "On", kind: "date" }], rows: Array.from({ length: 1_000 }, (_, row) => [`C\t${row}`, row / 7, row % 3 ? { date: Date.UTC(2025, 0, 1, row) } : null]) };
    const { text, rows: count } = wholly(tableTsvSlices(table, "en-US"));
    expect(count).toBe(1_000);
    expect(text).toBe(tableTsv(table, "en-US"));
    expect((await inSlices(tableTsvSlices(table, "de-DE"))).text).toContain("0,1429");
    expect([...tableTsvSlices(table)].length).toBeGreaterThan(2);
  });

  it("hands the browser a text still to come, or the text itself where it takes no such thing", async () => {
    vi.stubGlobal("ClipboardItem", undefined);
    expect(copiesLater()).toBe(false);
    const copied: string[] = [];
    class Item { constructor(readonly parts: Record<string, Promise<Blob>>) {} }
    vi.stubGlobal("ClipboardItem", Item);
    vi.stubGlobal("navigator", { clipboard: { write: async ([item]: Item[]) => { copied.push(await (await item.parts["text/plain"]).text()); }, writeText: async (text: string) => { copied.push(`plain ${text}`); } } });
    expect(copiesLater()).toBe(true);
    await copyTextLater(Promise.resolve("a\tb"));
    vi.stubGlobal("navigator", { clipboard: { write: async () => { throw new TypeError("no promises"); }, writeText: async (text: string) => { copied.push(`plain ${text}`); } } });
    await copyTextLater(Promise.resolve("c"));
    expect(copied).toEqual(["a\tb", "plain c"]);
    await expect(copyTextLater(Promise.reject(new Error("too many rows")))).rejects.toThrow("too many rows");
  });
});

describe("an anonymized release", () => {
  const diagnostics = { candidate_count: 9, retained_variant_count: 2, released_trace_count: 3, output_truncated: false, message: "ok" };
  const brief = (k = 8) => ({ family: "ANONYMIZATION_RELEASE", source_id: "7", kept: "release-1", released_xes_error: null, result: { family: "TRACE_VARIANT_QUERY", variant: "sacofa", epsilon: 1, k, p: 1, seed: 0, frequencies: [{ activities: ["A"], count: 1 }, { activities: ["A", "B"], count: 2 }], diagnostics, cases: { ids: ["0", "1", "2"], paths: [1, 0, 1] } } });
  const pripel = { family: "ANONYMIZATION_RELEASE", source_id: "7", kept: "release-2", released_xes_error: null, result: { family: "PRIPEL", diagnostics: { epsilon: 1, seed: 0, query_trace_count: 1, released_trace_count: 1, exact_matches: 1, nearest_matches: 0, synthesized_traces: 0, synthesized_events: 0, output_truncated: false, message: "ok" }, paths: [["A", "B"]], cases: { ids: ["pripel-1"], paths: [0] } } };
  /** Answers each request by its address, and notes them. */
  const serve = (answer: (url: string) => { status?: number; body: string; headers?: Record<string, string> }) => {
    const urls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => { urls.push(url); const { status = 200, body: text, headers } = answer(url); return new Response(text, { status, headers }); }));
    return urls;
  };

  it("comes as its paths, its files when they are asked for", async () => {
    const urls = serve((url) => url.includes("file=xes") ? { body: "<log/>", headers: (url.includes("keep=true") ? { "X-Minera-Kept-Upload": "kept-5" } : {}) as Record<string, string> } : url.includes("file=report") ? { body: "{\"whole\":18446744073709551615}" } : { body: JSON.stringify(brief()) });
    const release = await requestFittingRelease("7", { tvq_k: 8 });
    expect(urls[0]).toContain("include_xes=true&brief=true");
    expect(release.result.log.traces.map((trace) => [trace.case_id, releasedSteps(trace), trace.events.map(({ activity }) => activity)])).toEqual([["0", 2, ["A", "B"]], ["1", 1, ["A"]], ["2", 2, ["A", "B"]]]);
    expect(releaseEventCount(release)).toBe(5);
    expect(releaseHasXes(release)).toBe(true);
    expect(releaseHasXes({ ...release, released_xes_error: "XES cannot represent this text" })).toBe(false);
    expect(shorterPathsNote(release, 8)).toBeNull();
    const file = await releasedLog(release);
    expect([file.name, await file.text(), keptUpload(file)]).toEqual(["minera-sacofa-released.xes", "<log/>", undefined]);
    expect(keptUpload(await releasedLog(release, true))).toBe("kept-5");
    expect(await (await releaseReport(release)).text()).toBe("{\"whole\":18446744073709551615}");
    expect(await releasedCase(release, 1)).toBe(release.result.log.traces[1]);
    expect(urls).toHaveLength(4);
  });

  it("is cut shorter where the paths asked for are too many, and says so", async () => {
    const urls = serve((url) => { const k = Number(/tvq_k=(\d+)/.exec(url)![1]); return k > 5 ? { status: 400, body: "{\"error\":\"trace variant query: released variants exceed max_output_variants\"}" } : { body: JSON.stringify(brief(k)) }; });
    const release = await requestFittingRelease("7", { tvq_k: 8 });
    expect(urls.map((url) => /tvq_k=(\d+)/.exec(url)![1])).toEqual(["8", "7", "6", "5"]);
    expect(shorterPathsNote(release, 8)).toMatch(/^Paths are cut after 5 steps instead of 8: longer ones would be more different paths than a release may hold\./);
    // Never below one step, and not for any other reason.
    serve(() => ({ status: 400, body: "{\"error\":\"trace variant query: candidate safety bound exceeded\"}" }));
    await expect(requestFittingRelease("7", { tvq_k: 2 })).rejects.toThrow(/candidate safety bound/);
    const others = serve(() => ({ status: 400, body: "{\"error\":\"the source log changed\"}" }));
    await expect(requestFittingRelease("7", { tvq_k: 6 })).rejects.toThrow(/source log changed/);
    expect(others).toHaveLength(1);
  });

  it("is named, not sent, for the attributes, and a case of those is asked for", async () => {
    const urls = serve((url) => url.includes("file=case") ? { body: "{\"case_id\":\"pripel-1\",\"events\":[{\"activity\":\"A\",\"timestamp\":\"2025\",\"resource\":\"R\",\"lifecycle\":\"\",\"input_order\":0}]}" } : url.includes("/api/pripel") ? { body: JSON.stringify(pripel) } : { body: JSON.stringify(brief()) });
    const variants = await requestFittingRelease("7", { tvq_k: 8 }), release = await requestAttributeRelease("7", variants, {});
    expect(urls[1]).toContain("release=release-1");
    expect((fetch as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[1][1].body).toBeUndefined();
    expect(release.result.log.traces.map(releasedSteps)).toEqual([2]);
    expect((await releasedCase(release, 0)).events[0].resource).toBe("R");
    expect(urls[2]).toContain("release=release-2&file=case&place=0");
  });

  it("says why a file cannot come, and refuses an answer that does not fit together", async () => {
    serve((url) => url.includes("anonymization-release") ? { status: 400, body: "{\"error\":\"the backend no longer keeps this release; release the paths again\"}" } : { body: JSON.stringify(brief()) });
    const release = await requestFittingRelease("7", { tvq_k: 8 });
    await expect(releasedLog(release)).rejects.toThrow("the backend no longer keeps this release; release the paths again");
    for (const cases of [{ ids: ["0"], paths: [0] }, { ids: ["0", "1", "2"], paths: [0, 1, 2] }, { ids: [0, 1, 2], paths: [0, 1, 1] }, { ids: ["0", "1", "2"], paths: [0, 1] }]) {
      const wrong = brief();
      wrong.result.cases = cases as never;
      serve(() => ({ body: JSON.stringify(wrong) }));
      await expect(requestFittingRelease("7", { tvq_k: 8 })).rejects.toThrow(/invalid anonymization release/);
    }
  });
});
