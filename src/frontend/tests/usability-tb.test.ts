// Round TB: a firm that sells water filters by subscription: what changed since spring is that more customers think better of it, and nobody got quicker.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { casesOfLogSlices } from "../src/flat-cases";
import { helpersFor, useFindingHelpers, type HelpAnswered, type HelpAsked } from "../src/finding-help";
import { findingAnswers } from "../src/finding-jobs";
import { helpingStepSlices } from "../src/helping-steps";
import { logClock } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { retainTraces } from "../src/mine-traces";
import { countedLog } from "../src/ocel-in-short";
import { forgetPageLog } from "../src/page-log";
import { inShort, reportSections, type ReportFindings } from "../src/report";
import { reportFindingSlices, type ReportRequest } from "../src/report-findings";
import { skippedStepSlices } from "../src/skipped-steps";
import { inSlices, wholly } from "../src/slices";
import type { HelperThread } from "../src/table-work";
import type { Trace } from "../src/types";

const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2025, 9, 1), DAYS = 365;

function rolls(seed: number) {
  const roll = () => { seed = seed + 0x6d2b79f5 | 0; let x = Math.imul(seed ^ seed >>> 15, 1 | seed); x = x + Math.imul(x ^ x >>> 7, 61 | x) ^ x; return ((x ^ x >>> 14) >>> 0) / 4_294_967_296; };
  return { roll, pick: <T,>(from: readonly T[]): T => from[Math.floor(roll() * from.length)], between: (low: number, high: number) => low + (high - low) * roll() };
}
interface Log { names: string[]; traces: Trace[]; }
type Row = [name: string, time: number, who: string | null];

/** A log of cases given as rows; what stands on the case stands on each of its events. */
function logOf(size: number, rowsOf: (at: number) => { columns: Record<string, string>; rows: Row[] }): Log {
  const names: string[] = [], step = (name: string) => { const at = names.indexOf(name); return at < 0 ? names.push(name) - 1 : at; };
  const traces = Array.from({ length: size }, (_, id) => {
    const { columns, rows } = rowsOf(id);
    const events = rows.filter(([, at]) => at < START + DAYS * DAY).sort((a, b) => a[1] - b[1]).map(([name, at, resource]) => ({ activity: step(name), timestamp: new Date(Math.round(at / 60_000) * 60_000).toISOString(), ...(resource === null ? {} : { resource }), attributes: { ...columns } }));
    return { case_id: `F-${id}`, attributes: {}, events } as unknown as Trace;
  }).filter(({ events }) => events.length);
  return { names, traces };
}
const request = ({ names, traces }: Log): ReportRequest => ({ data: countedLog({ type: "cases", names, traces }), traces, working: { on: false, text: "" }, map: null, mapNote: null } as unknown as ReportRequest);
const findings = (log: Log): ReportFindings => wholly(reportFindingSlices(request(log)));
const lines = (found: ReportFindings): string[] => reportSections(found).flatMap(({ blocks }) => blocks.flatMap((block) => block.kind === "list" ? block.items.map((item) => plainText(Array.isArray(item) ? item : [item] as never)) : block.kind === "text" ? [plainText(block.text as never)] : []));
const firstPage = (found: ReportFindings): string[] => inShort(found).shown.map(({ text }) => plainText(text as never));

interface Plan { /** What part of those sold to at home think better of it, before and since April. */ regret?: readonly [number, number]; /** From June on more flats have a tap that reports by itself, so that fewer are asked for a picture of theirs. */ taps?: boolean; /** Two people of the workshop take longer since May. */ slow?: boolean; }

/** Filters sold in the shop, by phone and at people's homes: sent out, put in, billed and paid. */
function filters(size: number, { regret = [0.06, 0.22], taps = true, slow = false }: Plan = {}, seed = 3): Log {
  const { roll, pick, between } = rolls(seed), april = Date.UTC(2026, 3, 1), may = Date.UTC(2026, 4, 1), june = Date.UTC(2026, 5, 1);
  return logOf(size, () => {
    const begun = START + roll() * DAYS * DAY, Sold = pick(["Shop", "Shop", "Shop", "Phone", "Phone", "At home"]), Tap = roll() < (taps && begun >= june ? 0.55 : 0.25) ? "Reports" : "Plain", Model = pick(["S", "M", "L"]), rows: Row[] = [], row = (name: string, time: number, who: string | null) => { rows.push([name, time, who]); return time; };
    const columns = { Sold, Tap, Model }, signed = row("Signed", begun, pick(["Ana", "Bo", "Cy"]));
    if (roll() < (Sold === "At home" ? regret[Number(begun >= april)] : 0.03)) { const back = row("Taken back", signed + between(1, 13) * DAY, null); row("Ended", back + between(4, 40) * HOUR, pick(["Ana", "Bo", "Cy"])); return { columns, rows }; }
    const packed = row("Packed", signed + between(1, 3) * DAY, pick(["Dee", "Eli"])), fitter = pick(["Fox", "Gil", "Hal", "Ivy"]), put = row("Put in", packed + between(4, 9) * DAY * (slow && begun >= may && ["Fox", "Gil"].includes(fitter) ? 2 : 1), fitter);
    let read = put;
    if (Tap === "Plain") read = row("Picture sent", row("Picture asked for", put + 8 * HOUR, null) + between(0.5, 6) * DAY, null);
    const bill = row("Billed", read + DAY, null), disputed = roll() < 0.02, corrected = disputed ? row("Bill corrected", row("Bill doubted", bill + between(1, 9) * DAY, null) + between(10, 90) * HOUR, pick(["Ana", "Bo", "Cy"])) : bill;
    const paid = row("Paid", disputed ? corrected - between(1, 30) * HOUR : bill + between(5, 16) * DAY, null);
    // One in twenty is reminded of the next one; whoever doubted the bill after paying it has other things to talk about.
    if (!disputed && roll() < 0.05) row("Reminder", paid + between(1, 4) * DAY, null);
    return { columns, rows };
  });
}

describe("round TB: more customers take it back since spring", () => {
  let first: string[], all: string[];
  beforeAll(() => { const found = findings(filters(12_000)); first = firstPage(found); all = lines(found); }, 180_000);
  it("is what the first page says of those sold to at home, and not that they have become quicker", () => {
    expect(first).toContainEqual(expect.stringMatching(/^Since Apr 2026 (?:more|2\d%) of the cases with Sold “At home” go through “Taken back”/));
    expect(all.filter((line) => /“At home” take [\d.]+ days less/.test(line) && !/“Taken back”/.test(line))).toEqual([]);
  });
  it("is told once, and not again of the step that follows on it each time", () => { expect(all.filter((line) => /^Since Apr 2026 \d+% of the cases with Sold “At home” go through “Ended”/.test(line))).toEqual([]); });
  it("stands beside the pictures fewer are asked for", () => { expect(all).toContainEqual(expect.stringMatching(/^Since Jun 2026 \d+% of the cases go through “Picture (?:asked for|sent)”, \d+% before/)); });
  it("is no news where as many do as before", () => { expect(lines(findings(filters(9_000, { regret: [0.12, 0.12] }, 5))).filter((line) => /^Since .*“At home”.*(?:“Taken back”|“Ended”)/.test(line))).toEqual([]); }, 120_000);
});

describe("round TB: a step that saves cases", () => {
  /** 0 asked, 1 called, 2 reminded, 3 done: of those nobody calls `ended` have nothing more to come to than the question. */
  const saves = (ended: number) => {
    const ways = [...Array.from({ length: 400 }, (_, at) => at % 10 === 0 ? [0, 1, 2] : [0, 1, 3]), ...Array.from({ length: 400 }, (_, at) => at % 2 ? [0, 2] : [0, 3]), ...Array.from({ length: ended }, () => [0])];
    const log = logOf(ways.length, (at) => ({ columns: {}, rows: [["Opened", START + at * HOUR, null], ...ways[at].map((step, place): Row => [["Asked", "Called", "Given up", "Done"][step], START + at * HOUR + (1 + place) * 2 * DAY, null])] })), table = wholly(casesOfLogSlices(log.traces, log.names));
    return wholly(helpingStepSlices(table, new Uint8Array(log.traces.length).fill(1))).map(({ step, cases, held }) => [table.names[step], cases, held]);
  };
  it("is told of all that come to the one before it", () => { expect(saves(0)).toEqual([["Called", 400, 200]]); expect(saves(40)).toEqual([["Called", 440, 200]]); });
  it("and not at all where hardly anybody had more to come to", () => { expect(saves(4_000)).toEqual([]); });
});

describe("round TB: a step left out before one of several that follow", () => {
  it("is held against all cases that come so far, those that end there as well", () => {
    // 0 asked, 1 checked, 2 granted, 3 refused.
    const ways = [...Array.from({ length: 600 }, (_, at) => at % 10 === 0 ? [0, 1, 3] : [0, 1, 2]), ...Array.from({ length: 200 }, (_, at) => at % 5 < 2 ? [0, 3] : [0, 2]), ...Array.from({ length: 50 }, () => [0])];
    const log = logOf(ways.length, (at) => ({ columns: {}, rows: [["Opened", START + at * HOUR, null], ...ways[at].map((step, place): Row => [["Asked", "Checked", "Granted", "Refused"][step], START + at * HOUR + (1 + place) * HOUR, null])] })), table = wholly(casesOfLogSlices(log.traces, log.names));
    const [found] = wholly(skippedStepSlices({ table, running: new Uint8Array(ways.length) }, null)).filter(({ step }) => table.names[step] === "Checked");
    expect([found.branch, table.names[found.then], found.without, found.rest]).toEqual([true, "Refused", { cases: 250, held: 80 }, { cases: 600, held: 60 }]);
  });
});

describe("round TB: what the helper threads find out", () => {
  afterEach(() => { retainTraces(null); useFindingHelpers(null, { cores: 1 }); forgetPageLog(); vi.restoreAllMocks(); });
  it("reaches the page, whoever it is told of", async () => {
    const log = filters(3_000, { slow: true }), alone = findings(log), warned = vi.spyOn(console, "warn").mockImplementation(() => undefined), answered: HelpAnswered[] = [], asked: string[] = [];
    // Told of a person's cases, which are known by who did their steps.
    expect([...alone.changes?.parts ?? [], ...alone.changes?.times ?? []].some(({ group }) => group?.inEvent)).toBe(true);
    useFindingHelpers(() => {
      const thread: HelperThread = { onmessage: null, onerror: null, onmessageerror: null, terminate() {}, postMessage(message, handedOver) { const copy = structuredClone(message, { transfer: handedOver }) as HelpAsked; if ("ask" in copy) asked.push(copy.job); answers(copy); } };
      const answers = findingAnswers((answer: HelpAnswered) => { const copy = structuredClone(answer); answered.push(copy); setTimeout(() => thread.onmessage?.({ data: copy } as MessageEvent)); }, async () => log.traces);
      return thread;
    }, { cores: 4, fewestEvents: 1 });
    helpersFor(log.traces, { source_id: "1", run_id: "r", trace_count: log.traces.length, event_count: 3_000_000, names: log.names }, logClock(log.traces), new AbortController().signal);
    const found = await inSlices(reportFindingSlices(request(log)), undefined, 0);
    expect(asked).toContain("changes");
    expect(answered.filter(({ answer }) => answer === undefined)).toEqual([]);
    expect(warned).not.toHaveBeenCalled();
    expect(reportSections(found)).toEqual(reportSections(alone));
  }, 60_000);
});

describe("rounds TA and TB: the order of the first page", () => {
  let quiet: ReportFindings, step: (name: string) => number;
  beforeAll(() => { const log = filters(3_000, { regret: [0.03, 0.03], taps: false }, 8); quiet = findings(log); step = (name) => log.names.indexOf(name); }, 60_000);
  const differs = (key: string, value: string, name: string, cases: number, held: number, othersHeld: number, more: object = {}) => ({ key, level: "case", label: `${key} “${value}”`, row: { value, label: value, trace_count: cases }, step: step(name), cases, held, others: 3_000 - cases, othersHeld, ...more });
  const shown = (outcomes: object[]) => firstPage({ ...quiet, kindWays: null, outcomes } as never);
  it("puts whose few cases take two steps the other way round below the way most go", () => {
    const places = (cases: number) => { const lines = shown([differs("Model", "S", "Billed", cases, cases * 0.9, (3_000 - cases) * 0.1, { before: step("Put in") })]); return [lines.findIndex((line) => /do “Billed” before “Put in”/.test(line)), lines.findIndex((line) => line.includes("the most common path"))]; };
    const [many, few] = [places(900), places(90)];
    expect(many[0]).toBeGreaterThanOrEqual(0); expect(many[0]).toBeLessThan(many[1]); expect(few[0]).toBeGreaterThan(few[1]);
  });
  it("says first what happens to some, and then how the process is meant to go", () => {
    const meant = differs("Tap", "Plain", "Picture sent", 1_500, 1_455, 75), some = differs("Model", "S", "Bill doubted", 900, 400, 40), at = (lines: string[], name: string) => lines.findIndex((line) => line.includes(`go through “${name}”`));
    for (const outcomes of [[meant, some], [some, meant]]) { const lines = shown(outcomes); expect(at(lines, "Bill doubted")).toBeGreaterThanOrEqual(0); expect(at(lines, "Picture sent")).toBeGreaterThan(at(lines, "Bill doubted")); }
  });
});
