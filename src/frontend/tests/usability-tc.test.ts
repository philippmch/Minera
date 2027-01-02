// Round TC: helper threads share the findings of one process, and a firm that looks after lifts.
import { afterEach, describe, expect, it } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { eachProcessSlices, type EachProcess } from "../src/each-process";
import { eitherSteps } from "../src/either-step";
import { casesOfLogSlices } from "../src/flat-cases";
import { helpersFor, useFindingHelpers, type HelpAnswered, type HelpAsked } from "../src/finding-help";
import { findingAnswers } from "../src/finding-jobs";
import { logClock } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { countedLog } from "../src/ocel-in-short";
import { logCasesSlices } from "../src/over-time";
import { reportSections } from "../src/report";
import { reportFindingSlices, type ReportRequest } from "../src/report-findings";
import { inSlices, wholly } from "../src/slices";
import { stepJoinSlices } from "../src/step-spans";
import { kindStepsSlices } from "../src/steps-of-a-kind";
import type { HelperThread } from "../src/table-work";
import { turnedOrderSlices } from "../src/turned-orders";
import type { Trace } from "../src/types";

const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2026, 0, 5, 9);
/** Numbers from 0 to 1 without an order, the same each time. */
const noise = (id: number, salt: number) => { let x = Math.imul(id + 1, 0x9e3779b1) ^ Math.imul(salt, 0x85ebca6b); x = Math.imul(x ^ x >>> 15, 0x2c1b3c6d); x = Math.imul(x ^ x >>> 12, 0x297a2d39); return ((x ^ x >>> 15) >>> 0) / 4_294_967_296; };
const NAMES = ["Registration", "Surgery", "Moved to ward", "Physio", "Discharged", "Back within 30 days", "Infusion"];
/** Stays in a hospital, five in six for surgery: who had no physiotherapy is back far more often. */
const stays = (size = 3000): Trace[] => Array.from({ length: size }, (_, id) => {
  const surgery = id % 6 > 0, physio = surgery && noise(id, 3) < 0.7, back = surgery && noise(id, 4) < (physio ? 0.05 : 0.3);
  const way = [...surgery ? [0, 1, 2] : [0, 6], ...physio ? [3] : [], 4, ...back ? [5] : []];
  let time = START + noise(id, 1) * 200 * DAY;
  return { case_id: `s${id}`, attributes: { "Kind of stay": surgery ? "Surgery" : "Day clinic", Ward: ["A", "B", "C"][id % 3] }, events: way.map((activity, at) => ({ activity, resource: ["Ana", "Bo", "Cy"][(id >> at) % 3], timestamp: new Date(time += (activity === 5 ? 200 : 1 + noise(id, 10 + at) * 9) * HOUR).toISOString(), attributes: {} })) } as unknown as Trace;
});
const requestOf = (traces: readonly Trace[], more: Partial<ReportRequest> = {}): ReportRequest => ({ data: countedLog({ type: "stays", names: NAMES, traces: [...traces] }), traces, working: { on: false, text: "" }, map: null, mapNote: null, ...more } as unknown as ReportRequest);
const words = (found: EachProcess | null) => found!.each.map(({ value, cases, lines }) => [value, cases, ...lines.map(({ text }) => text.map((run) => typeof run === "string" ? run : run.b).join(""))]);

interface Thread { asked: string[]; offered: string[]; back: number; given: (boolean | undefined)[]; over: boolean }
let threads: Thread[] = [];
/** A worker as the browser's: messages are copied and answered later, by its own copy of the cases; `mute`: the parts it says nothing of. */
const helper = (mute: (job: string) => boolean = () => false) => (): HelperThread => {
  const own: Thread = { asked: [], offered: [], back: 0, given: [], over: false };
  threads.push(own);
  const parts = new Set<number>();
  const answers = findingAnswers((answer) => {
    const sent = structuredClone(answer) as HelpAnswered;
    if (sent.offered) { if ("back" in sent.offered) own.back++; else own.offered.push(sent.offered.job); }
    setTimeout(() => { if (!own.over) thread.onmessage?.({ data: sent } as MessageEvent); });
  }, ({ trace_count }) => Promise.resolve(stays(trace_count)));
  const thread: HelperThread = {
    onmessage: null, onerror: null, onmessageerror: null,
    terminate() { own.over = true; },
    postMessage(message) {
      const copy = structuredClone(message) as HelpAsked;
      if ("are" in copy && copy.are.process !== undefined) parts.add(copy.settings);
      if ("given" in copy) own.given.push(copy.answer !== undefined);
      if ("ask" in copy) {
        own.asked.push(parts.has(copy.settings) ? `part ${copy.job}` : copy.job);
        if (parts.has(copy.settings) && mute(copy.job)) { setTimeout(() => thread.onmessage?.({ data: { ask: copy.ask } } as MessageEvent)); return; }
      }
      answers(copy);
    },
  };
  return thread;
};
const hire = (start: () => HelperThread) => useFindingHelpers(start, { cores: 8, fewestEvents: 1 }); // Three of them: one is left over beside the two processes.
const open = (traces: readonly Trace[]) => helpersFor(traces, { source_id: "s", run_id: "r", trace_count: traces.length, event_count: traces.reduce((sum, { events }) => sum + events.length, 0), names: NAMES }, logClock(traces), new AbortController().signal);
const all = (of: (thread: Thread) => readonly string[]) => threads.flatMap(of);
const parts = () => all(({ asked }) => asked).filter((job) => job.startsWith("part"));
afterEach(() => { useFindingHelpers(null, { cores: 1 }); threads = []; });

describe("round TC: one process by several threads", () => {
  const alone = words(wholly(eachProcessSlices(requestOf(stays()))));
  const found = async (more: Partial<ReportRequest> = {}) => { const traces = stays(); open(traces); return words(await inSlices(eachProcessSlices(requestOf(traces, more)), undefined, 0)); };

  it("is told as by one alone, each finding once", async () => {
    expect(JSON.stringify(alone)).toContain("Physio");
    hire(helper());
    expect(await found()).toEqual(alone);
    expect(all(({ offered }) => offered).length).toBeGreaterThan(1);
    expect(parts().length).toBeGreaterThan(0);
    // Nobody is asked for the same twice: two processes, each finding of theirs at most once.
    for (const part of new Set(parts())) expect(parts().filter((other) => other === part).length).toBeLessThanOrEqual(2);
    expect(threads.flatMap(({ given }) => given)).toContain(true);
  }, 60_000);

  it("is the same with hours of work, targets and rules", async () => {
    const more: Partial<ReportRequest> = { working: { on: true, text: "Mon-Fri 08:00-18:00" }, targets: [{ amount: "2", unit: "days" } as never], rules: [{ kind: "before", a: "Physio", b: "Discharged" }] as never };
    hire(helper());
    expect(await found(more)).toEqual(words(wholly(eachProcessSlices(requestOf(stays(), more)))));
    expect(parts().length).toBeGreaterThan(0);
  }, 60_000);

  it("is found by whoever offered it where nobody else can say it", async () => {
    hire(helper(() => true));
    expect(await found()).toEqual(alone);
    expect(threads.flatMap(({ given }) => given)).toContain(false);
  }, 60_000);

  it("of a filtered log is the page's, which gives its helpers the findings", async () => {
    const whole = () => ({ whole: wholly(casesOfLogSlices(stays(4000), NAMES)), allCases: 4000 }), own = words(wholly(eachProcessSlices(requestOf(stays(), whole()))));
    hire(helper());
    expect(await found(whole())).toEqual(own);
    expect(all(({ asked }) => asked).filter((job) => job.startsWith("process"))).toEqual([]);
    expect(parts().length).toBeGreaterThan(0);
    expect(threads.every(({ asked }) => asked.some((job) => job.startsWith("part")))).toBe(true);
  }, 60_000);
});

/** A garage: cars that are looked over, cars with a dent and cars that broke down, by the same mechanics. */
const STEPS = ["Booked", "Car in", "Looked over", "Part ordered", "Part in", "Part fitted", "Test drive", "Paid", "Damage reported", "Painted", "Towed", "Fault found", "Back again"];
/** `plan.back`: how often cars with a D5 engine are back; `plan.twice`: how often those with the other one come in twice, and nothing is written down of why. */
const garage = (size = 6000, { back = 0.35, twice = 0 }: { back?: number; twice?: number } = {}): Trace[] => Array.from({ length: size }, (_, id) => {
  const roll = (salt: number) => noise(id, 100 + salt), kind = roll(1) < 0.55 ? "Inspection" : roll(1) < 0.8 ? "Breakdown" : "Dent", engine = roll(2) < 0.35 ? "D5" : "B4", who = ["Uwe", "Vera", "Willi", "Xaver"][Math.floor(roll(3) * 4)];
  let time = START + roll(4) * 300 * DAY, salt = 10;
  const events: unknown[] = [], row = (name: string, hours: number, by: string | null = who) => { events.push({ activity: STEPS.indexOf(name), resource: by, timestamp: new Date(time += hours * (0.5 + noise(id, 100 + salt++)) * HOUR).toISOString(), attributes: {} }); };
  const part = () => { row("Part ordered", 1); row("Part in", 70, "Store"); row("Car in", 40); row("Part fitted", 2); };
  if (kind === "Inspection") { row("Booked", 0, "Desk"); row("Car in", 90); row("Looked over", 1); if (roll(5) < 0.2) part(); row("Test drive", 1); }
  else if (kind === "Breakdown") { row("Towed", 0, "Desk"); row("Car in", 1); row("Fault found", 1); if (roll(5) < 0.15) part(); if (roll(6) < (engine === "D5" ? back : 0.05)) { row("Back again", 90, "Desk"); row("Car in", 2); } else if (engine === "D5" && roll(7) < twice) row("Car in", 20); }
  else { row("Damage reported", 0, "Desk"); row("Part ordered", 20); row("Part in", 70, "Store"); row("Car in", 60); row("Painted", 9); row("Test drive", 1); }
  row("Paid", 20, "Desk");
  return { case_id: `c${id}`, attributes: { Kind: kind, Engine: engine, Colour: ["Red", "Blue", "Grey"][id % 3] }, events } as unknown as Trace;
});
const said = (traces: Trace[]) => { const data = countedLog({ type: "cars", names: STEPS, traces }); return reportSections(wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as unknown as ReportRequest))).flatMap(({ blocks }) => blocks.flatMap((block) => block.kind === "list" ? block.items.map((item) => plainText(Array.isArray(item) ? item : [item] as never)) : [])); };
const shown = (pairs: readonly { from: number; usual: number; rarer: number }[]) => pairs.map(({ from, usual, rarer }) => [from, usual, rarer].map((step) => STEPS[step]));

describe("round TC: a log of several processes", () => {
  const traces = garage(), lines = said(traces), table = wholly(casesOfLogSlices(traces, STEPS)), cases = wholly(logCasesSlices(traces, STEPS));
  it("does not take two steps for side by side that come one after the other wherever a third one waits for them", () => {
    // A dent's part is there before the car is in; an inspection's after that.
    expect(wholly(stepJoinSlices(table)).filter(({ to }) => STEPS[to] === "Painted")).toEqual([]);
    expect(lines.filter((line) => line.includes("“Painted” waits for"))).toEqual([]);
  });
  it("still tells what goes on side by side there", () => {
    const own = traces.map((trace, id): Trace => trace.attributes!["Kind"] === "Dent" && noise(id, 90) < 0.5 ? { ...trace, events: trace.events.map((event, at) => ({ ...event, activity: at === 2 ? 1 : at === 3 ? 4 : event.activity })) } : trace);
    expect(wholly(stepJoinSlices(wholly(casesOfLogSlices(own, STEPS)))).map(({ to, from }) => [STEPS[to], ...from.map((step) => STEPS[step])])).toContainEqual(expect.arrayContaining(["Painted", "Car in"]));
  });
  it("leaves which of two steps comes next to the kind whose step it is", () => {
    expect(shown(wholly(eitherSteps(traces, table, [])))).toContainEqual(["Car in", "Looked over", "Fault found"]);
    expect(shown(wholly(eitherSteps(traces, table, [], wholly(kindStepsSlices(cases)))))).not.toContainEqual(expect.arrayContaining(["Fault found"]));
  });
  it("does not hold the order of one process against that of another", () => {
    // Cars that are looked over wait there for their part.
    const once = traces.filter(({ attributes }) => attributes!["Kind"] !== "Breakdown").map((trace): Trace => ({ ...trace, events: trace.events.filter(({ activity }, at) => STEPS[activity as never] !== "Car in" || trace.events.findIndex((other) => other.activity === activity) === at) })), own = wholly(logCasesSlices(once, STEPS));
    expect(wholly(turnedOrderSlices(once, own, attributeBreakdowns(once))).map(({ key }) => key)).not.toContain("Kind");
    expect(said(once).filter((line) => /with Kind .* first/.test(line))).toEqual([]);
  });
  const again = (of: Trace[]) => said(of.filter(({ attributes }) => attributes!["Kind"] === "Breakdown")).filter((line) => /D5.*“Car in” more than once/.test(line));
  it("says that cars are back again, and not as well that they come in twice then", () => {
    expect(lines.some((line) => /D5.*“Back again”/.test(line))).toBe(true);
    expect(again(traces)).toEqual([]);
  });
  it("says that they come in twice where no step says why", () => { expect(again(garage(6000, { back: 0.05, twice: 0.3 }))).not.toEqual([]); });
});
