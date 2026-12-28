// Round PF: which step comes next, by what a step was done with (a game's level, a plant's tool); runs that are over sooner as they failed.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns, durationStandOuts } from "../src/attribute-breakdown";
import { cutShort } from "../src/case-columns";
import { plainText } from "../src/log-parts";
import { tooLargeWords } from "../src/log-sample";
import { inShort } from "../src/report";
import { rarelyApart } from "../src/outcomes";
import { reportFindingSlices } from "../src/report-findings";
import { saidOutcomeSentence, saidOutcomeTable, withoutNextOfCases } from "../src/said-outcomes";
import { wholly } from "../src/slices";
import { stepOutcomeSlices } from "../src/step-outcomes";
import type { Trace } from "../src/types";

const moment = (minutes: number) => new Date(Date.UTC(2025, 0, 1) + minutes * 60_000).toISOString();
/** Numbers from 0 to 1 that look drawn, the same each time. */
const draws = (seed: number) => () => { seed = seed + 0x6d2b79f5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
interface Done { step: number; after: number; by?: string; with?: Record<string, string>; }
const caseOf = (at: number, done: Done[], attributes: Record<string, string> = {}): Trace => ({
  case_id: `c${at}`, attributes, events: done.map(({ step, after, by, with: own }) => ({ activity: step, timestamp: moment(at * 11 + after), resource: by ?? null, attributes: own ?? {} })),
}) as unknown as Trace;
const findingsOf = (traces: Trace[], steps: string[]) => {
  const count = (own: (trace: Trace) => boolean) => traces.filter(own).length, ways = new Map<string, { activities: number[]; count: number }>();
  for (const { events } of traces) { const activities = events.map(({ activity }) => activity as number), key = activities.join(), way = ways.get(key); if (way) way.count++; else ways.set(key, { activities, count: 1 }); }
  const data = { dataset: "log.csv", trace_count: traces.length, event_count: traces.reduce((sum, { events }) => sum + events.length, 0), edges: [], traces, resources: { resources: [] }, variants: [...ways.values()].sort((a, b) => b.count - a.count),
    activities: steps.map((name, step) => ({ name, count: count(({ events }) => events.some(({ activity }) => activity === step)), start_count: count(({ events }) => events[0].activity === step), end_count: count(({ events }) => events.at(-1)!.activity === step) })) };
  return wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never));
};
const outcomes = (traces: Trace[], names: string[]) => wholly(stepOutcomeSlices(traces, { names }, attributeBreakdowns(traces)));

describe("what comes next, by what a step was done with (round PF)", () => {
  const names = ["session_start", "level_start", "level_complete", "level_fail"];
  /** Sessions of a game that go on where the one before ended; one level is failed more often. */
  const sessions = (hard: number, failed: number) => {
    const draw = draws(5);
    return Array.from({ length: 4000 }, (_, at) => {
      let level = 1 + Math.floor(draw() * 18), after = 1;
      const done: Done[] = [{ step: 0, after: 0 }];
      for (let turn = 0, turns = 2 + Math.floor(draw() * 5); turn < turns; turn++) {
        const fails = draw() < (level === hard ? failed : 0.25), with_ = { level: String(level) };
        done.push({ step: 1, after: after++, with: with_ }, { step: fails ? 3 : 2, after: after++, with: with_ });
        if (!fails) level++;
      }
      return caseOf(at, done, { country: ["DE", "BR", "JP"][Math.floor(draw() * 3)] });
    });
  };
  it("is told of the one level that is failed more often", () => {
    const traces = sessions(12, 0.75), [first, ...others] = outcomes(traces, names);
    expect(others).toEqual([]);
    expect(first).toMatchObject({ next: true, step: 1, key: "level", value: "level_fail" });
    const findings = findingsOf(traces, names), said = findings.said!.filter(({ next }) => next);
    expect(said.map((item) => plainText(saidOutcomeSentence(item)))).toEqual([expect.stringMatching(/^After “level_start” with level “12”, “level_fail” comes next in 7\d% of the times, after the others in 2\d%\.$/)]);
    expect(inShort(findings).shown.some(({ text }) => plainText(text).includes("with level “12”, “level_fail” comes next"))).toBe(true);
    expect([...saidOutcomeTable(said).rows][0].slice(0, 2)).toEqual(["level “12”", "level_start, next: level_fail"]);
  });
  it("is not told where all levels are alike", () => { expect(outcomes(sessions(12, 0.25), names)).toEqual([]); });
  it("is not told of a number for coming near the end of a case", () => {
    const draw = draws(9), steps = ["Work", "Check", "Close"];
    const traces = Array.from({ length: 4000 }, (_, at) => {
      const turns = 2 + Math.floor(draw() * 6), done: Done[] = [];
      for (let round = 1; round <= turns; round++) done.push({ step: 0, after: round * 2, with: { round: String(round) } }, { step: 1, after: round * 2 + 1, with: { round: String(round) } });
      return caseOf(at, [...done, { step: 2, after: 99 }]);
    });
    expect(outcomes(traces, steps)).toEqual([]);
  });
  it("is told of a tool, but not where the kind of case is why", () => {
    const steps = ["Etch", "Inspect", "Rework", "Ship"];
    const lots = (kindIsWhy: boolean) => {
      const draw = draws(13);
      return Array.from({ length: 4000 }, (_, at) => {
        const kind = Math.floor(draw() * 3), done: Done[] = [];
        for (let turn = 0; turn < 3; turn++) {
          const tool = kindIsWhy && draw() < 0.8 ? kind : Math.floor(draw() * 5), again = draw() < ((kindIsWhy ? kind === 1 : tool === 1) ? 0.3 : 0.05);
          done.push({ step: 0, after: turn * 4, with: { tool: `ETCH0${tool}` } }, { step: again ? 2 : 1, after: turn * 4 + 1, with: { tool: "X" } });
        }
        return caseOf(at, [...done, { step: 3, after: 20 }], { product: `P${kind}` });
      });
    };
    expect(outcomes(lots(false), steps)).toMatchObject([{ next: true, step: 0, label: "tool “ETCH01”", value: "Rework" }]);
    expect(outcomes(lots(true), steps)).toEqual([]);
  });
  it("is not told of steps that come in either order", () => {
    const draw = draws(17), traces = Array.from({ length: 4000 }, (_, at) => {
      const desk = () => `D${Math.floor(draw() * 4)}`, first = desk(), turned = draw() < (first === "D2" ? 0.7 : 0.4);
      return caseOf(at, [{ step: 0, after: 0, with: { desk: first } }, { step: turned ? 2 : 1, after: 5, with: { desk: desk() } }, { step: turned ? 1 : 2, after: 6, with: { desk: desk() } }, { step: 0, after: 7, with: { desk: desk() } }]);
    });
    expect(outcomes(traces, ["Asked", "Credit check", "Stock check"]).filter(({ step }) => step !== 0)).toEqual([]);
  });
  it("says so where the step itself comes again", () => {
    const item = { on: "Etch", next: true as const, key: "tool", label: "tool “E7”", column: "", value: "Etch", cases: 100, held: 26, others: 1000, othersHeld: 30 };
    expect(plainText(saidOutcomeSentence(item))).toBe("After “Etch” with tool “E7”, it is done again right away in 26% of the times, after the others in 3%.");
  });
});

describe("runs that are over sooner as they failed (round PF)", () => {
  it.each([["state", "upstream_failed", 5, 20, true], ["conclusion", "skipped", 5, 20, true], ["state", "failed", 30, 20, false], ["state", "success", 20, 5, true], ["Result", "passed", 5, 20, false], ["queue", "failed", 5, 20, false], ["status", "Waiting for parts", 5, 20, false]] as const)("%s %s", (key, value, took, others, plain) => {
    expect(cutShort(key, value, took, others)).toBe(plain);
  });
  it("are no news, what else takes longer is", () => {
    const draw = draws(23), names = ["extract", "load", "test"];
    const traces = Array.from({ length: 3000 }, (_, at) => {
      const slow = draw() < 0.2, failed = draw() < 0.1, took = failed ? 0 : (slow ? 60 : 20) * (0.8 + 0.4 * draw());
      return caseOf(at, [{ step: 0, after: 0, with: { state: "success" } }, { step: 1, after: 3, with: { state: failed ? "failed" : "success" } }, { step: 2, after: 3 + took, with: { state: failed ? "upstream_failed" : "success" } }], { pool: slow ? "small" : "large" });
    });
    expect(durationStandOuts(traces, attributeBreakdowns(traces), names).map(({ label }) => label)).toEqual(["pool “small”"]);
  });
});

const lines = (traces: Trace[], names: string[]) => inShort(findingsOf(traces, names)).shown.map(({ text }) => plainText(text));

describe("four more usual exports (round PF)", () => {
  it("does not hold the attempts of a payment against each other, but says after which code it ends", () => {
    const draw = draws(29), names = ["created", "attempted", "failed", "paid", "reminded", "canceled"];
    const traces = Array.from({ length: 6000 }, (_, at) => {
      const done: Done[] = [{ step: 0, after: 0 }];
      for (let attempt = 1; attempt <= 4; attempt++) {
        const after = attempt * 60, turn = { attempt: String(attempt) };
        done.push({ step: 1, after, with: turn });
        if (draw() < (attempt === 1 ? 0.6 : 0.3)) { done.push({ step: 3, after: after + 1, with: turn }); break; }
        const code = ["no_funds", "no_funds", "no_honor", "expired"][Math.floor(draw() * 4)];
        done.push({ step: 2, after: after + 1, with: { ...turn, code } });
        if (attempt === 4 || draw() < (code === "expired" ? 0.45 : 0.12)) { done.push({ step: 5, after: after + 5 }); break; }
        done.push({ step: 4, after: after + 6 });
      }
      return caseOf(at, done);
    });
    const next = outcomes(traces, names).filter((item) => item.next);
    expect(next.map(({ key }) => key)).not.toContain("attempt");
    expect(next).toContainEqual(expect.objectContaining({ step: 2, label: "code “expired”", value: "canceled" }));
  });
  it("tells what comes next once, where the cases say it already", () => {
    const item = { on: "Moved", next: true as const, key: "ward", label: "ward “ICU-2”", column: "", value: "Readmitted", cases: 100, held: 26, others: 1000, othersHeld: 5 }, names = ["Moved", "Readmitted", "Home"];
    const cause = (step: number, comes: number) => ({ causes: [{ kind: "on", key: "ward", words: "“ICU-2”", step }], comes: { step: comes, cases: 1, held: 1, others: 1, othersHeld: 0 } }) as never;
    expect(withoutNextOfCases([item], [cause(0, 1)], names)).toEqual([]);
    expect(withoutNextOfCases([item], [cause(0, 2), cause(2, 1)], names)).toEqual([item]);
  });
  it("counts one in a hundred where it is many times the others' and the log is large", () => {
    expect([rarelyApart(0.05, 0.01, 20_000), rarelyApart(0.05, 0.01, 19_999), rarelyApart(0.009, 0.001, 50_000), rarelyApart(0.05, 0.02, 50_000), rarelyApart(0.01, 0.05, 50_000)]).toEqual([true, false, false, false, false]);
    const draw = draws(31), names = ["sent", "opened", "unsubscribed"];
    const traces = Array.from({ length: 24_000 }, (_, at) => {
      const campaign = ["Welcome", "Survey", "Black Week"][Math.floor(draw() * 3)];
      return caseOf(at, [{ step: 0, after: 0 }, { step: 1, after: 5 + Math.floor(draw() * 9) }, ...(draw() < (campaign === "Black Week" ? 0.045 : 0.008) ? [{ step: 2, after: 20 }] : [])], { campaign });
    });
    expect(lines(traces, names).some((line) => /campaign “Black Week”.*“unsubscribed”/.test(line))).toBe(true);
  });
  it("says whose patients wait to go home, not that those out of intensive care come later", () => {
    const draw = draws(37), names = ["Admitted", "Intensive care", "To ward", "Round", "Ordered home", "Home"], wards = ["Cardiology", "Surgery", "Medicine", "Geriatrics", "Neurology"];
    const traces = Array.from({ length: 4000 }, (_, at) => {
      const ward = wards[Math.floor(draw() * 5)], care = draw() < 0.25, unit = `ICU-${1 + Math.floor(draw() * 3)}`, done: Done[] = [{ step: 0, after: 0, with: { ward } }];
      let after = 0;
      const next = (step: number, hours: number, where: string) => { after += hours * 60 * (0.6 + 0.8 * draw()); done.push({ step, after, with: { ward: where } }); };
      if (care) next(1, 4, unit);
      next(2, care ? 50 : 4, care ? unit : ward); next(3, 20, ward); next(4, 55, ward); next(5, ward === "Geriatrics" ? 20 : 7, ward);
      return caseOf(at, done);
    });
    const said = lines(traces, names);
    expect(said.filter((line) => /ICU.*typically wait/.test(line))).toEqual([]);
    expect(said.some((line) => /ward “Geriatrics”.*typically wait .*the others/.test(line))).toBe(true);
  });
  it("does not call cases quicker that are cancelled, by what the refusal was for", () => {
    const draw = draws(41), names = ["Received", "Sent", "Refused", "Cancelled", "Confirmed", "Supplied"];
    const traces = Array.from({ length: 6000 }, (_, at) => {
      const refused = draw() < 0.3, reason = ["Wrong meter", "Unknown", "Old contract"][Math.floor(draw() * 3)], ends = refused && draw() < (reason === "Old contract" ? 0.95 : 0.1), slow = 0.7 + 0.6 * draw();
      return caseOf(at, [{ step: 0, after: 0 }, { step: 1, after: 60 }, ...(refused ? [{ step: 2, after: 60 + 1500 * slow, with: { reason } }, ...(!ends && draw() < 0.4 ? [{ step: 1, after: 61 + 1500 * slow }, { step: 2, after: 60 + 2000 * slow, with: { reason: "Unknown" } }] : [])] : []), ...(ends ? [{ step: 3, after: 60 + 2200 * slow }] : [{ step: 4, after: 60 + 3500 * slow }, { step: 5, after: 60 + 30_000 * slow }])]);
    });
    expect(findingsOf(traces, names).longer.filter(({ label }) => label.startsWith("reason “Old contract”"))).toMatchObject([{ step: 2, ends: { name: "Cancelled" } }]);
  });
});

describe("a log too large to open as a whole (round PF)", () => {
  it("is said in plain words above what can be opened of it", () => {
    const estimate = { events: 6_775_234, bytes: 12_660 * 2 ** 20, budgetBytes: 8_044 * 2 ** 20, limit: "mine_memory_budget" };
    expect(tooLargeWords("parcels.csv", estimate, true)).toBe("parcels.csv is too large to open as a whole: its 6,775,234 events need about 12.4 GB of memory, and Minera takes up to 7.9 GB here (minera_server --mine-memory-budget sets more). Open a part of its cases, or fewer of its columns:");
    expect(tooLargeWords("a.xes", { events: 5000, maxEvents: 2000, limit: "max_mine_events" }, false)).toBe("a.xes is too large to open as a whole: it has 5,000 events, and minera_server was started with --max-mine-events 2000. Open a part of its cases:");
    expect(tooLargeWords("a.xes", { bytes: 5000, budgetBytes: 2000 }, false)).toBeNull();
  });
});
