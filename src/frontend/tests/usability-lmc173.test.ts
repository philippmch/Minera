// Round LM-C173: the start page while a log is read, every value that leads to an outcome on its line, columns to click in the filters.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { ColumnValueFilter } from "../src/components/ColumnValueFilter";
import { Landing } from "../src/components/Landing";
import { furtherValues, outcomeDeed, outcomeShares, outcomeStandOutSlices } from "../src/outcomes";
import { logCasesSlices } from "../src/over-time";
import { wholly } from "../src/slices";
import { endGrouping, type Grouping } from "../src/case-groups";
import { endBoardSentences, endBoardSlices, toldOfEnds } from "../src/how-they-end";
import { UTC_CLOCK } from "../src/log-clock";
import { inShort } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { calendarSeconds } from "../src/timing-overview";
import type { MineraExport, Trace } from "../src/types";

const nothing = () => {};
const landing = (more: Partial<Parameters<typeof Landing>[0]> = {}) => renderToStaticMarkup(createElement(Landing, {
  onOpenFile: nothing, onOpenFolder: nothing, onPasteText: nothing, onLoadSample: nothing, onLoadOcelSample: nothing, onLoadResourceSample: nothing, onOpenTool: nothing, error: null, mining: false, ...more }));

describe("round LM-C173: while a log is read", () => {
  it("says which one, how far it is, and nothing else", () => {
    const html = landing({ mining: true, miningLabel: "Opening tickets.csv…", onCancel: nothing, reopen: { name: "r.csv", detail: "1 KB", onReopen: nothing, onForget: nothing },
      progress: { running: true, requestMatches: true, stage: "Reading", stageIndex: 1, stagesDone: 0, stagesTotal: 26, elapsedSeconds: 3 } });
    expect(html).toMatch(/role="status"[^>]*>Opening tickets.csv… /);
    expect(html).toContain("Reading · stage 1 of 26 · 0:03 elapsed");
    expect(html).toContain(">Cancel</button>");
    for (const text of ["Mine your processes locally", "Drop an event log here", "Or start from a sample", "Tools that work without an open log", "Pick up where you left off", "CSV logs need a case"]) expect(html).not.toContain(text);
  });
  it("is the whole start page again when it was stopped or failed", () => {
    for (const html of [landing({ miningLabel: "Opening tickets.csv…" }), landing({ error: "Not a log" })]) for (const text of ["Drop an event log here", "Or start from a sample"]) expect(html).toContain(text);
  });
});

const randomly = (seed: number) => () => { let t = seed += 0x6D2B79F5; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const NAMES = ["Arrival", "Seen by doctor", "Left without being seen", "Admitted", "Discharged"];
/** 1,800 visits; of each level as many leave as `leaves` says, and as many of the others are admitted as `admitted` says. */
const visits = (leaves: Record<string, number>, admitted: Record<string, number> = {}, seed = 3): Trace[] => {
  const next = randomly(seed);
  return Array.from({ length: 1800 }, (_, index) => {
    const draw = next(), level = draw < 0.05 ? "1" : draw < 0.2 ? "2" : draw < 0.56 ? "3" : draw < 0.9 ? "4" : "5", start = Date.UTC(2026, 2, 1) + index * 3_600_000;
    const steps = next() < (leaves[level] ?? 0) ? [0, 2] : [0, 1, next() < (admitted[level] ?? 0.1) ? 3 : 4];
    return { case_id: `v${index}`, attributes: {}, events: steps.map((activity, place) => ({ activity, resource: "", timestamp: new Date(start + place * 600_000).toISOString(), attributes: { "Triage level": level } })) } as unknown as Trace;
  });
};
const told = (traces: Trace[]) => wholly(outcomeStandOutSlices(traces, wholly(logCasesSlices(traces, NAMES)), attributeBreakdowns(traces)));
const said = (traces: Trace[]) => told(traces).map((item) => `${item.label}: ${outcomeShares(item)[0]} ${outcomeDeed(item, NAMES)}, ${outcomeShares(item)[1]}${furtherValues(item)}`);

describe("round LM-C173: all values that lead to an outcome", () => {
  it("names the rarer level that leaves about as often, and not that the others stay", () => {
    const lines = said(visits({ 4: 0.12, 5: 0.13 }));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^Triage level “4”: \d+% go through “Left without being seen”, none; also with “5” \(\d+%\)$/);
  });
  it("does not add a value that does it hardly more often than the rest", () => {
    const lines = said(visits({ 1: 0.03, 2: 0.03, 3: 0.03, 4: 0.2, 5: 0.05 }));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^Triage level “4”: \d+% go through “Left without being seen”, \d+% of the others$|^Triage level “4”: \d+% go through “Left without being seen”, \d+%$/);
  });
  it("names each value once", () => {
    const items = told(visits({ 4: 0.12, 5: 0.13 }, { 1: 0.8, 2: 0.45 })), values = items.flatMap((item) => [item.row.value, ...(item.more ?? []).map(({ row }) => row.value)]);
    expect(new Set(values).size).toBe(values.length);
    expect([...values].sort()).toEqual(["1", "2", "4", "5"]);
  });
  it("finds nothing where nothing is", () => {
    let lines = 0;
    for (let seed = 1; seed <= 40; seed++) lines += told(visits({ 1: 0.06, 2: 0.06, 3: 0.06, 4: 0.06, 5: 0.06 }, {}, seed * 7919)).length;
    // As before the round: a share of one in ten, looked at five ways, is off by so much now and then.
    expect(lines).toBeLessThanOrEqual(3);
  });
});

describe("round LM-C173: columns in the filters", () => {
  const column = (label: string) => ({ key: label, label, values: ["High", "Low"], distinct: 2 });
  it("shows them side by side, with the ones that filter marked", () => {
    const html = renderToStaticMarkup(createElement(ColumnValueFilter, { columns: [column("Priority"), column("Location")], conditions: [{ key: "Priority", keep: ["High"] }], onChange: nothing }));
    expect(html).toMatch(/aria-expanded="true"[^>]*>Priority ✓<\/button>/);
    expect(html).toMatch(/aria-expanded="false"[^>]*>Location<\/button>/);
    expect(html).toContain('aria-pressed="true">High</button>');
    expect(html).not.toContain("choose a column");
  });
  it("lists them where there are many", () => {
    const html = renderToStaticMarkup(createElement(ColumnValueFilter, { columns: Array.from({ length: 30 }, (_, at) => column(`Field ${at}`)), conditions: [], onChange: nothing }));
    expect(html).toContain("choose a column…");
  });
});

const HOUR = 3_600_000, words = (line: readonly (string | { b: string })[]) => line.map((run) => typeof run === "string" ? run : run.b).join("");
/** 2,000 cases, one a hour, with the steps (and the hours until then) `steps` gives them. */
const flat = (names: readonly string[], steps: (at: number) => readonly (readonly [step: number, hours: number])[]) => wholly(logCasesSlices(Array.from({ length: 2000 }, (_, at) => ({
  case_id: `C-${at}`, attributes: {}, events: steps(at).map(([activity, hours]) => ({ activity, timestamp: new Date(Date.UTC(2026, 0, 1) + (at + hours) * HOUR).toISOString() })),
}) as unknown as Trace), names)).table;
const boardOf = (table: ReturnType<typeof flat>, groupings: readonly Grouping[]) => { const running = new Uint8Array(table.ids.length); return wholly(endBoardSlices(table, running, endGrouping(table, running)!, groupings, UTC_CLOCK, calendarSeconds)); };
const ends = (table: ReturnType<typeof flat>, groupings: readonly Grouping[]) => endBoardSentences(boardOf(table, groupings), table.names).map(words).slice(1);

describe("round LM-C173: how cases end", () => {
  const LOAN = ["Received", "Paid out", "Refused", "Withdrawn"], next = randomly(11);
  const rating = Array.from({ length: 2000 }, () => { const one = next(); return one < 0.15 ? 5 : one < 0.22 ? 6 : 1 + Math.floor(next() * 4); });
  const byRating: Grouping = { id: "case:Rating", label: "Rating", column: true, groups: [1, 2, 3, 4, 5, 6].map((value) => ({ id: String(value), cases: 0, holds: (index) => rating[index] === value, name: { short: String(value), words: `cases with Rating “${value}”` } })), placesOf: (index, into) => into(rating[index] - 1) };
  const loans = (refused: (rating: number) => number) => { const deal = randomly(5); return flat(LOAN, (at) => [[0, 0], deal() < refused(rating[at]) ? [2, 10] : [deal() < 0.12 ? 3 : 1, 90]]); };
  it("names both ratings that are refused in one line, against the rest", () => {
    const table = loans((own) => own >= 5 ? 0.6 : 0.05), lines = ends(table, [byRating]), board = boardOf(table, [byRating]);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^(5|6)\d% of the cases with Rating “[56]” end with “Refused”, [456]% of the others; also with “[56]” \((5|6)\d%\)\.$/);
    for (const value of ["5", "6"]) expect(toldOfEnds(board, { label: `Rating “${value}”`, key: "Rating", step: -1, row: {} })).toBe(true);
  });
  it("leaves out a rating that is refused far less often than the one told", () => {
    expect(ends(loans((own) => own === 5 ? 0.7 : own === 6 ? 0.2 : 0.05), [byRating])[0]).toMatch(/“Refused”, [5-9]% of the others\.$/);
  });
  it("does not say that a trial is over once its two weeks are", () => {
    const TRIAL = ["Trial started", "Trial ended", "Subscribed", "Cancelled"], deal = randomly(8), byStep: Grouping = { id: "step", label: "The steps they take", column: false, groups: [] };
    const table = flat(TRIAL, () => { const day = 24 * (1 + Math.floor(deal() * 14)); return deal() < 0.45 ? [[0, 0], [1, day]] : [[0, 0], [2, day], [3, day + 24 * (30 + 200 * deal())]]; });
    expect(ends(table, [byStep]).filter((line) => line.includes("still undecided"))).toEqual([]);
  });
});

describe("round LM-C173: in short", () => {
  const NAMES = ["Applied", "CV screened", "Interview", "Hired", "Rejected"];
  /** 900 applications; one of three recruiters, Ann, leaves CVs for `ann` hours, the others for 48. */
  const short = (ann: number) => {
    const deal = randomly(21), traces = Array.from({ length: 900 }, (_, at) => {
      const who = ["Ann", "Bea", "Cem"][Math.floor(deal() * 3)], start = Date.UTC(2026, 0, 1) + at * 6 * HOUR, wait = (who === "Ann" ? ann : 48) * (0.6 + 0.8 * deal());
      const steps: [number, number][] = [[0, 0], [1, wait], ...(deal() < 0.5 ? [[4, wait + 24]] : [[2, wait + 72], [deal() < 0.4 ? 3 : 4, wait + 120]]) as [number, number][]];
      return { case_id: `A-${at}`, attributes: {}, events: steps.map(([activity, hours]) => ({ activity, resource: who, timestamp: new Date(start + hours * HOUR).toISOString(), attributes: {} })) };
    }) as unknown as Trace[];
    const paths = new Map<string, number>();
    for (const { events } of traces) { const path = events.map(({ activity }) => activity).join(); paths.set(path, (paths.get(path) ?? 0) + 1); }
    const data = { trace_count: traces.length, event_count: traces.reduce((sum, { events }) => sum + events.length, 0), activities: NAMES.map((name) => ({ name })), resources: { resources: ["Ann", "Bea", "Cem"].map((name) => ({ name })) },
      variants: [...paths].sort((a, b) => b[1] - a[1]).map(([path, count]) => ({ activities: path.split(",").map(Number), count })) } as unknown as MineraExport;
    return inShort(wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null })));
  };
  it("names who keeps a step waiting far longer than the others", () => {
    const lines = short(150).shown.map(({ text }) => words(text));
    expect(lines).toContainEqual(expect.stringMatching(/^“CV screened” waits longer for Ann \(typically 6\.\d days\) than for the others who do it \((1\.9|2|2\.1) days\)\.$/));
    expect(short(48).shown.map(({ text }) => words(text)).filter((line) => line.includes("Ann"))).toEqual([]);
  });
});
