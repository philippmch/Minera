// Round LM-C192: tags looked at one by one, what most orders keep to and one kind does not on Rules, the bands of cases of which a few run on for long, and the first lines of "In short".
import { describe, expect, it } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { ruleWords } from "../src/case-rules";
import { outcomeSlices } from "../src/log-findings";
import { plainText } from "../src/log-parts";
import { logCasesSlices } from "../src/over-time";
import { labelOf } from "../src/outcomes";
import { inShort, reportSections } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { suggestedRuleSlices, turnedRuleSlices } from "../src/rule-suggestions";
import { wholly } from "../src/slices";
import { bandCaseIds, durationBuckets, workingBuckets, type CaseDuration } from "../src/timing-overview";
import type { MineraExport, Trace } from "../src/types";

const HOUR = 3600, DAY = 86400;
const dealer = (seed: number) => () => { seed += 0x6D2B79F5; let t = Math.imul(seed ^ seed >>> 15, seed | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
/** A log of cases, each with its attributes and its steps by name and hours after the one before. */
function logOf(names: readonly string[], cases: readonly { attributes: Record<string, string>; start: number; steps: readonly (readonly [string, number])[] }[]) {
  const traces = cases.map(({ attributes, start, steps }, index) => {
    let time = start;
    return { case_id: `c${index}`, attributes, events: steps.map(([name, hours]) => { time += hours * HOUR * 1000; return { activity: names.indexOf(name), timestamp: new Date(time).toISOString() }; }) };
  }) as unknown as Trace[];
  const paths = new Map<string, number>(), rows = traces.map(({ events }) => events.map(({ activity }) => activity));
  for (const row of rows) paths.set(row.join(), (paths.get(row.join()) ?? 0) + 1);
  const data = {
    dataset: "made up.csv", trace_count: traces.length, event_count: rows.reduce((sum, row) => sum + row.length, 0), edges: [], traces,
    activities: names.map((name, step) => ({ name, count: rows.reduce((sum, row) => sum + row.filter((own) => own === step).length, 0), start_count: rows.filter((row) => row[0] === step).length, end_count: rows.filter((row) => row[row.length - 1] === step).length, rework_cases: 0 })),
    variants: [...paths].sort((a, b) => b[1] - a[1]).map(([path, count]) => ({ activities: path.split(",").map(Number), count })),
  } as unknown as MineraExport;
  return { data, traces };
}
const told = ({ data, traces }: ReturnType<typeof logOf>) => {
  const found = wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never));
  return { first: inShort(found).shown.map(({ text }) => plainText(text)), all: JSON.stringify(reportSections(found)) };
};
const START = Date.UTC(2026, 0, 5, 9);

const TICKET = ["Opened", "Answered", "Reopened", "Closed"], TAGS = ["refund", "login", "invoice", "app", "delivery"];
/** Tickets with none to three tags; those with "refund" are opened again three times as often. */
function tickets(planted: boolean) {
  const next = dealer(192);
  return logOf(TICKET, Array.from({ length: 2000 }, () => {
    const tags = TAGS.filter(() => next() < 0.25), again = next() < (planted && tags.includes("refund") ? 0.35 : 0.1);
    return { attributes: { tags: tags.join("; "), Queue: next() < 0.5 ? "Phone" : "Web" }, start: START + next() * 200 * DAY * 1000, steps: [["Opened", 0], ["Answered", 1 + next() * 40], ...(again ? [["Reopened", 1 + next() * 20], ["Answered", 1 + next() * 40]] as const : []), ["Closed", 1 + next() * 20]] as const };
  }));
}

describe("round LM-C192: tags and labels", () => {
  const found = ({ traces }: ReturnType<typeof logOf>) => wholly(outcomeSlices({ traces, activities: TICKET, breakdowns: attributeBreakdowns(traces) }));
  it("are looked at one by one, beside all cases that do not hold them", () => {
    const log = tickets(true), items = found(log).filter(({ key }) => key === "tags");
    expect(items).toHaveLength(1);
    expect(items[0].label).toBe("tags holding “refund”");
    expect(items[0].cases + items[0].others).toBe(2000);
    expect(told(log).first.some((line) => /^\d+% of the cases with tags holding “refund” go through “Reopened”, \d+% of the others\.$/.test(line))).toBe(true);
  });
  it("are not told of where they make no difference", () => { expect(found(tickets(false)).filter(({ key }) => key === "tags")).toEqual([]); });
});

const ORDER = ["Create Order", "Send Order", "Goods Receipt", "Receive Invoice", "Pay"];
/** Orders: half of those for services get their invoice before the goods; one supplier is paid late. */
function orders(turned: number) {
  const next = dealer(77);
  return logOf(ORDER, Array.from({ length: 2400 }, () => {
    const group = ["Materials", "IT", "Services", "Facilities"][Math.floor(next() * 4)], vendor = ["Kestrel", "Olsen", "Meridian", "Tarn", "Quarry", "Parula", "Bluefin"][Math.floor(next() * 7)], early = group === "Services" && next() < turned;
    const wait = () => 24 + next() * 96;
    return { attributes: { Group: group, Vendor: vendor }, start: START + next() * 250 * DAY * 1000, steps: [["Create Order", 0], ["Send Order", wait()], ...(early ? [["Receive Invoice", wait()], ["Goods Receipt", wait()]] : [["Goods Receipt", wait()], ["Receive Invoice", wait()]]) as [string, number][], ["Pay", wait() + (vendor === "Meridian" ? 130 : 30)]] as const };
  }));
}

describe("round LM-C192: what most cases keep to and those of one kind do not", () => {
  const rules = (turned: number) => {
    const { traces } = orders(turned), log = wholly(logCasesSlices(traces, ORDER));
    return { usual: wholly(suggestedRuleSlices(traces, log.table, log.running)), turned: wholly(turnedRuleSlices(traces, log.table, log.running, [], wholly(outcomeSlices({ traces, activities: ORDER, breakdowns: attributeBreakdowns(traces) })))) };
  };
  it("is offered as a rule, with whose cases break it", () => {
    const { usual, turned } = rules(0.5);
    expect(usual.map(({ rule }) => ruleWords(rule))).not.toContain("“Receive Invoice” only after “Goods Receipt”");
    expect(turned).toHaveLength(1);
    const [{ result, item }] = turned;
    expect(ruleWords(result.rule)).toBe("“Receive Invoice” only after “Goods Receipt”");
    expect(labelOf({ column: { entry: { key: item.key, values: [item.row] } as never }, row: 0 })).toBe("Group “Services”");
    expect([result.kept.missed, item.othersHeld]).toEqual([item.held, 0]);
  });
  it("is not offered where nobody turns it", () => { expect(rules(0).turned).toEqual([]); });
  it("is among the first lines, as is the supplier who waits for the money", () => {
    const { first } = told(orders(0.5));
    expect(first.some((line) => /cases with Group “Services” do “Receive Invoice” before “Goods Receipt”, none of the others/.test(line))).toBe(true);
    expect(first.some((line) => /Vendor “Meridian” take longer.*Most of that is the wait for “Pay”/.test(line))).toBe(true);
  });
});

describe("round LM-C192: the bands of durations with a few cases that run on for long", () => {
  const cases = (seconds: readonly number[]): CaseDuration[] => seconds.map((own, index) => ({ caseId: `c${index}`, seconds: own, events: 5 }));
  const next = dealer(5), theatre = cases([...Array.from({ length: 868 }, () => (4 + 2 * next() + 2 * next()) * HOUR), ...Array.from({ length: 32 }, () => (24 + 17 * next()) * HOUR)]);
  it("part the others and keep the long ones in one", () => {
    const bands = durationBuckets(theatre), last = bands[bands.length - 1];
    expect(bands.map(({ label }) => label)).toEqual(["4 h – 4 h 30 min", "4 h 30 min – 5 h", "5 h – 5 h 30 min", "5 h 30 min – 6 h", "6 h – 6 h 30 min", "6 h 30 min – 7 h", "7 h – 7 h 30 min", "7 h 30 min – 8 h", "8 h or more"]);
    expect([last.from, last.to, last.count]).toEqual([8 * HOUR, Infinity, 32]);
    expect(bands.reduce((sum, { count }) => sum + count, 0)).toBe(900);
    for (const band of bands) expect(bandCaseIds(theatre, bands, band)).toHaveLength(band.count);
  });
  it("in days where the log has only dates", () => {
    const bands = durationBuckets(cases([...Array.from({ length: 950 }, () => (8 + Math.floor(20 * next())) * DAY), ...Array.from({ length: 50 }, () => (100 + Math.floor(700 * next())) * DAY)]), true);
    expect(bands.length).toBeGreaterThan(5);
    expect(bands[bands.length - 1].label).toMatch(/^\d+ days or more$/);
  });
  it("and in working time", () => {
    const bands = workingBuckets(cases([...Array.from({ length: 950 }, () => 9 * 8 * HOUR * next()), ...Array.from({ length: 50 }, () => (20 + 80 * next()) * 8 * HOUR)]));
    expect(bands.slice(-2).map(({ label }) => label)).toEqual(["8 – 9 working days", "9 working days or more"]);
    expect(bands[bands.length - 1].count).toBe(50);
  });
  it("stay as they were where they say enough, and where many cases are over at once", () => {
    const even = cases(Array.from({ length: 500 }, () => 40 * DAY * next()));
    expect(durationBuckets(even).every(({ label }) => !/or more/.test(label))).toBe(true);
    // Three in ten problems are solved within the hour, the others in weeks.
    const two = cases([...Array.from({ length: 300 }, () => HOUR * (0.1 + 0.8 * next())), ...Array.from({ length: 670 }, () => (8 + 20 * next()) * DAY), ...Array.from({ length: 30 }, () => (100 + 200 * next()) * DAY)]);
    expect(durationBuckets(two).map(({ label }) => label)).toContain("1 min – 1 hour");
  });
});
