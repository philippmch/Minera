// Round RA: the cases a sentence of Compare is about can be kept, a change that is only another one is not told twice, and what a log can say at once is there at once.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { calendarSeconds } from "../src/calendar-seconds";
import { ruleResultSlices, type CaseRule } from "../src/case-rules";
import { comparisonLines, comparisonSentences, compareSlices, type Comparison, type ComparisonLine } from "../src/compare";
import { casesOfLogSlices } from "../src/flat-cases";
import type { HandsNext } from "../src/hands-next";
import { logChangeSlices } from "../src/log-changes";
import { UTC_CLOCK } from "../src/log-clock";
import { missingValueSlices } from "../src/missing-values";
import { logCasesSlices, periodOverviewSlices } from "../src/over-time";
import { shareText } from "../src/share-words";
import { doesStep, followsWork, sideCaseIds, sideCaseWords, worthKeeping, type HeldCases } from "../src/side-cases";
import { wholly } from "../src/slices";
import { longDuration } from "../src/timing-overview";
import type { Trace } from "../src/types";

const DAY = 86_400_000, START = Date.UTC(2025, 0, 6, 8), NAMES = ["Asked", "Quoted", "Complaint", "Declined", "Built"];
const spread = (seed: number) => (seed * 0.6180339887) % 1;
const plain = ({ text }: Pick<ComparisonLine, "text">) => text.map((run) => typeof run === "string" ? run : run.b).join("");

describe("the cases a sentence of Compare is about", () => {
  /** Phone cases complain more often and more than once, are declined more often, come from PL more often, and Ben quotes them. */
  const phone = (at: number) => at % 3 === 0;
  const traces: Trace[] = Array.from({ length: 900 }, (_, at) => {
    const own = phone(at), more = (seed: number, few: number, many: number) => spread(at * seed + 1) < (own ? many : few), steps = [0, 1];
    if (more(7, 0.1, 0.45)) { steps.push(2); if (more(11, 0.1, 0.6)) steps.push(2); }
    if (at < 860) steps.push(more(13, 0.12, 0.35) ? 3 : 4);
    const country = more(17, 0.15, 0.5) ? "PL" : "DE", who = more(19, 0.2, 0.7) ? "Ben" : "Ann";
    return { case_id: `C${at}`, events: steps.map((activity, step) => ({ activity, timestamp: new Date(START + (at / 5 + step * (1 + spread(at))) * DAY).toISOString(), attributes: { Channel: own ? "Phone" : "Web", Country: country }, resource: activity === 1 ? who : "Desk" })) };
  }) as unknown as Trace[];
  const table = wholly(casesOfLogSlices(traces, NAMES)), sides = Uint8Array.from(traces, (_, at) => phone(at) ? 1 : 2), running = Uint8Array.from(traces, (_, at) => at < 860 ? 0 : 1);
  const breakdowns = attributeBreakdowns(traces), missing = wholly(missingValueSlices(traces, breakdowns));
  const rule: CaseRule = { kind: "never", a: "Complaint", b: "" }, rules = wholly(ruleResultSlices(traces, table, running, [rule]));
  const compared = wholly(compareSlices(table, sides, calendarSeconds, [], null, "Channel", rules, running, missing))!;
  const group = [{ words: "cases with Channel “Phone”", short: "Phone" }, { words: "the other cases", short: "the others" }] as const, asked = { duration: longDuration, share: shareText };
  const held: HeldCases = { table, sides, running, rules, missing: () => missing }, lines = comparisonLines(compared, group, asked), kept = lines.filter(({ cases }) => cases);

  it("are as many as the button says, all of the group", () => {
    expect(kept.length, lines.map(plain).join("\n")).toBeGreaterThanOrEqual(5);
    for (const line of kept) {
      const ids = sideCaseIds(line.cases!, held);
      expect([plain(line), ids.length]).toEqual([plain(line), line.cases!.count]);
      expect(ids.every((id) => phone(Number(id.slice(1))))).toBe(true);
    }
  });
  it.each([
    [/go through “Complaint”|“Complaint” more than once/, (steps: number[]) => steps.includes(2)], [/end with “Declined”/, (steps: number[]) => steps.at(-1) === 3],
    [/with Country “PL”/, null], [/“Quoted” by Ben/, null],
  ])("have what is said of them: %s", (says, has) => {
    const line = kept.find(({ cases }) => says.test(cases!.words));
    expect(line, kept.map(({ cases }) => cases!.words).join("\n")).toBeDefined();
    for (const id of sideCaseIds(line!.cases!, held)) {
      const { events } = traces[Number(id.slice(1))] as unknown as { events: { activity: number; resource: string; attributes: { Country: string } }[] };
      if (has) expect(has(events.map(({ activity }) => activity))).toBe(true);
      else if (/Country/.test(line!.cases!.words)) expect(events[0].attributes.Country).toBe("PL");
      else expect(events[1].resource).toBe("Ben");
    }
  });
  it("leave the sentences as they were, for the report", () => expect(comparisonSentences(compared, group, asked)).toEqual(lines.map(({ text }) => text)));
  it("are offered only where the group has more of them, and not nearly all of it", () => {
    expect(worthKeeping(30, 100, 10, 100, 100)).toBe(true);
    expect(worthKeeping(3, 100, 60, 100, 100)).toBe(false);
    expect(worthKeeping(98, 100, 10, 100, 100)).toBe(false);
    expect(worthKeeping(0, 100, 0, 100, 100)).toBe(false);
  });
  it("are named with the group, once", () => {
    expect(sideCaseWords({ words: "with Country “PL”" }, "cases with Channel “Phone”")).toBe("cases with Channel “Phone” and Country “PL”");
    expect(sideCaseWords({ words: "that go through “Complaint”" }, "the slowest quarter")).toBe("slowest quarter that go through “Complaint”");
    expect(sideCaseWords({ words: "that go through “Complaint”" }, null)).toBe("cases that go through “Complaint”");
  });
  it("tell what comes after somebody's work, and say no more that the steps are alike", () => {
    const of = sideCaseIds({ holds: doesStep(1) }, { ...held, sides: Uint8Array.from(sides, () => 1) }).length;
    const mine = sideCaseIds({ holds: followsWork(1, "Ben", 2, false) }, { ...held, sides: Uint8Array.from(sides, () => 1) });
    expect(mine.length).toBeGreaterThan(20);
    expect(mine.length).toBeLessThan(of);
    for (const id of mine) { const { events } = traces[Number(id.slice(1))] as unknown as { events: { activity: number; resource: string }[] }; expect([events[1].resource, events[2].activity]).toEqual(["Ben", 2]); }
    const after = [{ step: 1, then: 2, people: [{ name: "ben", times: mine.length, of: 300 }], others: { times: 20, of: 600 } }] as unknown as HandsNext[];
    const alike: Comparison = { ...compared, steps: compared.steps.map((step) => ({ ...step, notable: false, notableAgain: false })), kinds: [], hands: [], follows: [], after } as unknown as Comparison;
    const told = comparisonLines(alike, [{ words: "cases with Ben", short: "Ben" }, group[1]], asked), line = told.find(({ cases }) => /after “Quoted” by Ben/.test(cases?.words ?? ""));
    expect(line, told.map(plain).join("\n")).toBeDefined();
    expect(line!.cases!.count).toBe(mine.length);
    expect(told.map(plain).join("\n")).not.toMatch(/go through the same (steps|ones)/);
  });
});

describe("what changed", () => {
  const STEPS = ["Asked", "Sent", "Approved", "Built"];
  /** The last third of one grid operator's cases waits twelve days more for the approval, and that of those who phoned `phone` days, whoever the operator is. */
  const told = (phone: number) => {
    let seed = 7919;
    const next = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    const traces = Array.from({ length: 900 }, (_, at) => {
      const late = at >= 640, operator = next() < 0.4 ? "Westnetz" : "EnBW", channel = next() < 0.3 ? "Phone" : "Web", began = START + at / 3 * DAY, sent = 5 + 90 * next() * next();
      const approved = sent + 8 + 8 * (next() + next()) + (!late ? 0 : operator === "Westnetz" ? 12 : channel === "Phone" ? phone : 0);
      return { case_id: `C${at}`, events: [0, sent, approved, approved + 10 + 90 * next() * next()].map((day, activity) => ({ activity, timestamp: new Date(began + day * DAY).toISOString(), attributes: { Operator: operator, Channel: channel } })) };
    }) as unknown as Trace[];
    const cases = wholly(logCasesSlices(traces, STEPS)), periods = wholly(periodOverviewSlices(cases, UTC_CLOCK, calendarSeconds));
    return wholly(logChangeSlices(traces, cases, attributeBreakdowns(traces), UTC_CLOCK, calendarSeconds, [], [], null, periods)).times.map(({ group }) => group?.name.words);
  };
  it("does not tell of cases by phone what is only the grid operator's", () => expect(told(3)).toEqual(["cases with Operator “Westnetz”"]));
  it("tells of both where both are so", () => expect(told(12)).toEqual(["cases with Operator “Westnetz”", "cases with Channel “Phone”"]));
});
