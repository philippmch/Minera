// Round SQ: what stands out in each process of a log, found by the log's helper threads beside the page.
import { afterEach, describe, expect, it } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { calendarSeconds } from "../src/calendar-seconds";
import { withHoursSlices } from "../src/change-hours";
import { causeSentence, combinedCauseSlices } from "../src/combined-causes";
import { askForProcessesSlices, eachProcessSlices, type EachProcess } from "../src/each-process";
import { endsTogetherSlices, type Factor } from "../src/ends-together";
import { askAhead, helped, helpersDone, helpersFor, useFindingHelpers, type HelpAsked } from "../src/finding-help";
import { findingAnswers } from "../src/finding-jobs";
import { casesOfLogSlices } from "../src/flat-cases";
import { logClock, UTC_CLOCK } from "../src/log-clock";
import { casePeriodSlices, plainText } from "../src/log-parts";
import { countedLog } from "../src/ocel-in-short";
import { isTheirs, onlyTheirsSentence, onlyTheirsSlices } from "../src/only-theirs";
import type { ReportRequest } from "../src/report-findings";
import { inSlices, wholly } from "../src/slices";
import { logCasesSlices } from "../src/over-time";
import type { HelperThread } from "../src/table-work";
import type { Trace } from "../src/types";
import { valueChangeSentence, type ValueChange } from "../src/value-changes";
import { workingSchedule } from "../src/working-hours";

const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2026, 0, 5, 9);
/** Numbers from 0 to 1 without an order, the same each time. */
const noise = (id: number, salt: number) => { let x = Math.imul(id + 1, 0x9e3779b1) ^ Math.imul(salt, 0x85ebca6b); x = Math.imul(x ^ x >>> 15, 0x2c1b3c6d); x = Math.imul(x ^ x >>> 12, 0x297a2d39); return ((x ^ x >>> 15) >>> 0) / 4_294_967_296; };
const NAMES = ["Registration", "Surgery", "Moved to ward", "Physio", "Discharged", "Back within 30 days", "Triage", "Diagnosis", "Infusion"];
/** Stays in a hospital: who had surgery and no physiotherapy is back four times as often. */
const stays = (size = 1500): Trace[] => Array.from({ length: size }, (_, id) => {
  const kind = ["Surgery", "Emergency", "Emergency", "Day clinic", "Surgery", "Emergency"][id % 6], physio = kind === "Surgery" && noise(id, 3) < 0.7, back = kind === "Surgery" && noise(id, 4) < (physio ? 0.05 : 0.3);
  const way = [...kind === "Day clinic" ? [0, 8] : kind === "Emergency" ? [6, 7, 2] : [0, 1, 2], ...physio ? [3] : [], 4, ...back ? [5] : []];
  let time = START + noise(id, 1) * 200 * DAY;
  return { case_id: `s${id}`, attributes: { "Kind of stay": kind }, events: way.map((activity, at) => ({ activity, timestamp: new Date(time += (activity === 5 ? 200 : 1 + noise(id, 10 + at) * 9) * HOUR).toISOString(), attributes: {} })) } as unknown as Trace;
});
const requestOf = (traces: readonly Trace[], more: Partial<ReportRequest> = {}): ReportRequest => ({ data: countedLog({ type: "stays", names: NAMES, traces: [...traces] }), traces, working: { on: false, text: "" }, map: null, mapNote: null, ...more } as unknown as ReportRequest);
const words = (found: EachProcess | null) => found!.each.map(({ value, cases, lines }) => [value, cases, ...lines.map(({ text }) => text.map((run) => typeof run === "string" ? run : run.b).join(""))]);

let threads: { asked: (string | { stop: number })[]; told: string[]; over: boolean }[] = [];
/** A worker as the browser's: messages are copied and answered later, by its own copy of the cases. */
const helper = (fails: (job: string) => boolean = () => false) => (): HelperThread => {
  const own: typeof threads[number] = { asked: [], told: [], over: false }, asks = new Map<number, string>();
  threads.push(own);
  const thread: HelperThread = {
    onmessage: null, onerror: null, onmessageerror: null,
    terminate() { own.over = true; },
    postMessage(message) {
      const copy = structuredClone(message) as HelpAsked;
      if ("stop" in copy) own.asked.push(copy);
      if ("ask" in copy) { own.asked.push(copy.job); asks.set(copy.ask, copy.job); if (fails(copy.job)) { setTimeout(() => thread.onmessage?.({ data: { ask: copy.ask } } as MessageEvent)); return; } }
      answers(copy);
    },
  };
  const answers = findingAnswers((answer) => { const sent = structuredClone(answer); own.told.push(`${asks.get(answer.ask)} ${answer.stopped ? "stopped" : answer.answer ? "answered" : "cannot"}`); setTimeout(() => { if (!own.over) thread.onmessage?.({ data: sent } as MessageEvent); }); }, ({ trace_count }) => Promise.resolve(stays(trace_count)));
  return thread;
};
const hire = (start: () => HelperThread) => useFindingHelpers(start, { cores: 4, fewestEvents: 1 });
const open = (traces: readonly Trace[]) => helpersFor(traces, { source_id: "s", run_id: "r", trace_count: traces.length, event_count: traces.reduce((sum, { events }) => sum + events.length, 0), names: NAMES }, logClock(traces), new AbortController().signal);
const processJobs = () => threads.flatMap(({ asked }) => asked).filter((job): job is string => typeof job === "string" && job.startsWith("process")).sort();
afterEach(() => { useFindingHelpers(null, { cores: 1 }); threads = []; });

describe("round SQ: each process by a helper thread", () => {
  const alone = words(wholly(eachProcessSlices(requestOf(stays()))));
  it("says what the page finds itself, one after the other", async () => {
    expect(JSON.stringify(alone)).toContain("Physio");
    hire(helper());
    const traces = stays(), heard: number[] = [];
    open(traces);
    expect(words(await inSlices(eachProcessSlices(requestOf(traces), (now) => heard.push(now.each.length)), undefined, 0))).toEqual(alone);
    expect(heard[0]).toBe(0);
    expect(heard.at(-1)).toBe(3);
    expect(processJobs()).toEqual(["process0", "process1", "process2"]);
    // What was begun before anybody waits for it is not asked for again, nor by a second view.
    expect(words(await inSlices(eachProcessSlices(requestOf(traces)), undefined, 0))).toEqual(alone);
    expect(processJobs()).toHaveLength(3);
  }, 60_000);

  it("is the same with targets, rules and hours of work, which the helper is told", async () => {
    const more: Partial<ReportRequest> = { working: { on: true, text: "Mon-Fri 08:00-18:00" }, targets: [{ amount: "2", unit: "days" } as never], rules: [{ kind: "before", a: "Physio", b: "Discharged" }] as never }, own = words(wholly(eachProcessSlices(requestOf(stays(), more))));
    expect(own).not.toEqual(alone);
    hire(helper());
    const traces = stays();
    open(traces);
    expect(words(await inSlices(eachProcessSlices(requestOf(traces, more)), undefined, 0))).toEqual(own);
    expect(processJobs()).toHaveLength(3);
  }, 60_000);

  it("leaves to the page what a helper cannot say, and a filtered log", async () => {
    hire(helper((job) => job === "process1"));
    const traces = stays();
    open(traces);
    expect(words(await inSlices(eachProcessSlices(requestOf(traces)), undefined, 0))).toEqual(alone);
    expect(processJobs()).toHaveLength(3);
    threads = [];
    hire(helper());
    const others = stays();
    open(others);
    const { casesOfLogSlices } = await import("../src/flat-cases");
    await inSlices(eachProcessSlices(requestOf(others, { whole: wholly(casesOfLogSlices(stays(), NAMES)) })), undefined, 0);
    expect(processJobs()).toEqual([]);
  }, 60_000);

  it("gives way to all else that is asked for, and goes on where it was", async () => {
    hire(helper());
    const traces = stays(6000), request = requestOf(traces), asked = { traces, activities: NAMES };
    open(traces);
    await inSlices(askForProcessesSlices(request), undefined, 0);
    // Both are at a process by now.
    while (processJobs().length < 2) await new Promise((resolve) => setTimeout(resolve, 1));
    // The log's models need not wait for them.
    const models = helpersDone();
    askAhead(asked);
    await inSlices(helped("steps", asked, () => { throw new Error("by the page"); }), undefined, 0);
    await models;
    expect(threads.some(({ asked: all }) => all.some((job) => typeof job !== "string"))).toBe(true);
    const own = words(await inSlices(eachProcessSlices(request), undefined, 0));
    expect(own).toEqual(words(wholly(eachProcessSlices(requestOf(stays(6000))))));
    const told = threads.flatMap(({ told: all }) => all).filter((text) => text.startsWith("process"));
    expect(told).toContainEqual(expect.stringMatching(/stopped$/));
    expect(told.filter((text) => text.endsWith("answered"))).toHaveLength(3);
  }, 60_000);

  it("is not gone on with for hours of work that are no longer set", async () => {
    hire(helper());
    const traces = stays(6000);
    open(traces);
    await inSlices(askForProcessesSlices(requestOf(traces)), undefined, 0);
    while (processJobs().length < 2) await new Promise((resolve) => setTimeout(resolve, 1));
    const more: Partial<ReportRequest> = { working: { on: true, text: "Mon-Fri 08:00-18:00" } }, now = requestOf(traces, more);
    askAhead({ traces, activities: NAMES, measure: workingSchedule(now.working, logClock(traces))!.measure });
    await Promise.resolve();
    // Those two leave off, and the third is not begun.
    expect(threads.flatMap(({ asked }) => asked).filter((job) => typeof job !== "string")).toHaveLength(2);
    await helpersDone();
    expect(processJobs()).toEqual(["process0", "process1"]);
    expect(words(await inSlices(eachProcessSlices(now), undefined, 0))).toEqual(words(wholly(eachProcessSlices(requestOf(stays(6000), more)))));
    expect(processJobs()).toHaveLength(5);
  }, 60_000);
});

const caseOf = (id: number, attributes: Record<string, string>, steps: readonly (readonly [number, number])[]) => ({ case_id: `p${id}`, attributes, events: steps.map(([activity, at]) => ({ activity, timestamp: new Date(at).toISOString(), resource: null, attributes: {} })) }) as unknown as Trace;

describe("round SQ: cases that several values of one column and one of another stand for", () => {
  const STEPS = ["Received", "Rate fixed", "Settled"];
  /** Only foreign payments are in another currency than the euro, but for `strays` of a hundred others. */
  const payments = (strays = 0) => Array.from({ length: 1200 }, (_, id) => {
    const kind = ["Credit transfer", "Instant", "Foreign", "Direct debit"][id % 4], far = kind === "Foreign" || noise(id, 2) < strays / 100, at = START + id * HOUR;
    return caseOf(id, { Currency: far ? ["USD", "GBP", "CHF"][(id >> 2) % 3] : "EUR", "Payment type": kind }, [[0, at], ...far ? [[1, at + HOUR] as const] : [], [2, at + (far ? 30 : 4 + noise(id, 1)) * HOUR]]);
  });
  const only = (traces: Trace[]) => wholly(onlyTheirsSlices({ table: wholly(casesOfLogSlices(traces, STEPS)), running: new Uint8Array(traces.length) }, traces.map(({ events }) => (Date.parse(events.at(-1)!.timestamp!) - Date.parse(events[0].timestamp!)) / 1000)))!;
  const said = (traces: Trace[]) => plainText(onlyTheirsSentence(only(traces), STEPS, (seconds) => `${Math.round(seconds / 3600)} hours`));
  it("are told by the one", () => {
    expect(said(payments())).toMatch(/^All cases with Payment type “Foreign” go through “Rate fixed”, none of the others\. They typically take 30 hours, the others [45] hours\.$/);
    expect(only(payments())).toMatchObject({ key: "Payment type", cases: 300, others: 900, all: 300 });
  });
  it("are still what the values of the other column are told to be", () => {
    const found = only(payments());
    expect(isTheirs(found, "Currency", ["USD"])).toBe(true); expect(isTheirs(found, "Payment type", ["Foreign"])).toBe(true); expect(isTheirs(found, "Payment type", ["Instant"])).toBe(false);
  });
  it("are told by the values where the other one's cases are not the same", () => {
    expect(said(payments(8))).toMatch(/^All cases but those with Currency “EUR” go through “Rate fixed”/);
  });
});

describe("round SQ: a wait that is longer at some hours since then", () => {
  const STEPS = ["Screened", "Sent"];
  /** Since the seventh month what is screened between 14:00 and 18:00 goes out the next morning: that of every computer, or of the fourth alone. */
  const changed = (everyone: boolean) => {
    const traces = Array.from({ length: 6000 }, (_, id) => {
      const at = START + id * 1.15 * HOUR, hour = new Date(at).getUTCHours(), late = id >= 3600 && hour >= 14 && hour < 18 && (everyone || id % 4 === 0);
      return caseOf(id, {}, [[0, at], [1, at + (late ? 15 : 1) * (0.8 + 0.4 * noise(id, 1)) * HOUR]]);
    });
    const cases = wholly(logCasesSlices(traces, STEPS)), when = wholly(casePeriodSlices(cases.table, UTC_CLOCK, calendarSeconds))!, group = { id: "host:node-4", name: { short: "node-4", words: "cases with host “node-4”" }, holds: (index: number) => index % 4 === 0 };
    const at = when.of[3600], change = { value: { kind: "time", from: 0, to: 1 }, group, since: when.periods[at].name, from: when.periods[at].from, at, cases: [900, 600], median: [3600, 4300], others: [3600, 4300], also: [], periods: when.periods.map(({ name }) => ({ name: name.short, cases: 100, median: 3600, usable: true })) } as unknown as ValueChange;
    return wholly(withHoursSlices([change], cases.table, when, UTC_CLOCK, calendarSeconds)).map((item) => plainText(valueChangeSentence(item, STEPS, (seconds) => `${Math.round(seconds / 3600)} h`)));
  };
  it("is told of all cases where the others wait as long then", () => {
    expect(changed(true)).toEqual([expect.stringMatching(/^Since .* cases typically spend 1[45] h between “Screened” and “Sent” between 14:00 and 18:00, 1 h before\. At other times it is 1 h, as before\.$/)]);
  });
  it("is told of a part where it is the part's", () => {
    expect(changed(false)).toEqual([expect.stringMatching(/cases with host “node-4” typically spend 1[45] h .* between 14:00 and 18:00, 1 h before/)]);
  });
});

describe("round SQ: two things together that only name a kind of case", () => {
  const STEPS = ["Received", "Settled", "Customer notified"];
  /** Instant and foreign payments are notified, the others are not; or, for `own`, whatever is settled on a Monday morning is not. */
  const payments = (own: boolean) => Array.from({ length: 9000 }, (_, id) => {
    const day = Math.floor(noise(id, 1) * 180), monday = day % 7 === 0, early = noise(id, 2) < (monday ? 0.5 : 0.3), hour = early ? 4 + noise(id, 3) * 8 : 12 + noise(id, 3) * 12;
    const others = !own && monday && early ? 0.9 : 0.5, kind = noise(id, 4) < others ? ["Credit transfer", "Direct debit"][id % 2] : ["Instant", "Foreign"][id % 2], at = Date.UTC(2026, 0, 5) + day * DAY + hour * HOUR;
    return caseOf(id, { "Payment type": kind }, [[0, at - HOUR], [1, at], ...(own ? noise(id, 5) < (monday && early ? 0.1 : 0.5) : id % 2 === 0 ? kind === "Instant" : kind === "Foreign") ? [[2, at + 60_000] as const] : []]);
  });
  const said = (traces: Trace[]) => wholly(combinedCauseSlices(traces, wholly(logCasesSlices(traces, STEPS)), attributeBreakdowns(traces), UTC_CLOCK, calendarSeconds)).map((item) => plainText(causeSentence(item, STEPS, String))).filter((text) => text.includes("Monday"));
  it("are not told where several kinds always do it and several never", () => { expect(said(payments(false))).toEqual([]); });
  it("are told where it is not the kind", () => { expect(said(payments(true))).not.toEqual([]); });
});

describe("round SQ: an end that two things lead to together", () => {
  /** Who has a reason ends well in six of ten cases, no foreign one does; `named`: every how manieth case has one. */
  const told = (named: number) => {
    const size = 4000, reasonOf = (id: number) => id % named ? 0 : 1 + (id / named) % 2, foreign = (id: number) => noise(id, 1) < 0.3, each = Array.from({ length: size }, (_, id) => id);
    const factor = (by: string, of: number[], names: readonly string[]): Factor => ({ by, of, groups: names.map((name) => ({ words: `cases with ${by} “${name}”`, among: `with ${by} “${name}”`, ...(name ? {} : { left: true }) })) });
    const ends = each.map((id) => Number(reasonOf(id) === 2 ? false : reasonOf(id) === 1 ? !foreign(id) && noise(id, 2) < 0.8 : noise(id, 2) < 0.6));
    return wholly(endsTogetherSlices([factor("Reason", each.map(reasonOf), ["", "Name match", "Funds"]), factor("Type", each.map((id) => Number(foreign(id))), ["Domestic", "Foreign"])], ends, 2, [false, true])).map(({ by, other }) => `${by} and ${other}`);
  };
  it("is told of a value most cases have one of", () => { expect(told(1)).toEqual([expect.stringMatching(/^(Reason and Type|Type and Reason)$/)]); });
  it("is not where few have one: all other cases are not those with another reason", () => { expect(told(4)).toEqual([]); });
});
