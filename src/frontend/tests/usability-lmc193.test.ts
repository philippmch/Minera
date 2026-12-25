// Round LM-C193: a list's items asked for the waits, for what they do together with another column, and one beside the other.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { attributeBreakdowns, durationStandOuts, itemColumns, standOuts, waitStandOuts, wholeLogCounts } from "../src/attribute-breakdown";
import { calendarSeconds } from "../src/calendar-seconds";
import type { CaseGroup } from "../src/case-groups";
import { brokenWords, listedItems, readRules, ruleReady, ruleResultSlices, type CaseRule } from "../src/case-rules";
import { causeParts, pairsWithNewsFirst, withoutPairs, type CombinedCause } from "../src/combined-causes";
import { StoppedCasesNote } from "../src/components/OpenCasesNote";
import { groupOverviewSlices, overviewSentences } from "../src/group-overview";
import { combinedSlices, outcomeSlices } from "../src/log-findings";
import { plainText } from "../src/log-parts";
import { likelyEnd, type StoppedCases } from "../src/open-cases";
import { logCasesSlices } from "../src/over-time";
import { wholly } from "../src/slices";
import { longDuration } from "../src/timing-overview";
import type { Trace } from "../src/types";

const HOUR = 3600, DAY = 86400, START = Date.UTC(2026, 0, 5, 9);
const dealer = (seed: number) => () => { seed += 0x6D2B79F5; let t = Math.imul(seed ^ seed >>> 15, seed | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const STEPS = ["Submitted", "Approved", "Ordered", "Handed over", "Resolved"], LABELS = ["laptop", "access", "printer", "phone", "training"];

/** Requests with one to three labels: laptops are ordered and handed over, late in Berlin, and what asks for access waits for its approval. */
function requests(planted: boolean): Trace[] {
  const next = dealer(193), wait = (hours: number) => -Math.log(1 - next()) * hours * HOUR * 1000;
  return Array.from({ length: 2400 }, (_, index) => {
    const labels = [...LABELS].map((label) => [next(), label] as const).sort(([a], [b]) => a - b).slice(0, 1 + Math.floor(next() * 3)).map(([, label]) => label), site = ["Berlin", "Lyon", "Porto"][Math.floor(next() * 3)];
    let time = START + next() * 250 * DAY * 1000;
    const events: { activity: number; timestamp: string }[] = [], step = (name: string, hours: number) => { time += wait(hours); events.push({ activity: STEPS.indexOf(name), timestamp: new Date(time).toISOString() }); };
    step("Submitted", 0.1); step("Approved", planted && labels.includes("access") ? 40 : 12);
    if (planted && labels.includes("laptop")) { step("Ordered", 4); step("Handed over", site === "Berlin" ? 200 : 60); }
    step("Resolved", 10);
    return { case_id: `R${index}`, attributes: { Labels: labels.join("; "), Site: site }, events };
  }) as unknown as Trace[];
}
const planted = requests(true), columns = attributeBreakdowns(planted), asked = { traces: planted, activities: STEPS, breakdowns: columns };

describe("round LM-C193: labels a case holds several of", () => {
  it("are each a column of their own, the most frequent first", () => {
    const items = itemColumns(columns, planted.length, 30);
    expect(items.map(({ key, values }) => [key, values.length])).toEqual(LABELS.map(() => ["Labels", 1]));
    expect(itemColumns(columns, planted.length, 30, 2)).toHaveLength(2);
    expect(itemColumns(columns, planted.length, planted.length)).toEqual([]);
  });
  it("say who waits longer, with the cases to keep", () => {
    const waits = waitStandOuts(planted, columns, STEPS), access = waits.find(({ value }) => value === "access")!;
    expect(access.label).toBe("Labels holding “access”");
    expect(STEPS[access.step]).toBe("Approved");
    expect(access.median).toBeGreaterThan(2 * access.othersMedian);
    expect(access.cases + access.others).toBe(planted.length);
    expect(access.row.item).toBeDefined();
    expect(waits.filter(({ row, step }) => row.item && STEPS[step] === "Approved")).toHaveLength(1);
  });
  it("are not told of where another label of the case is the reason", () => {
    // Fewer of those with "printer" ask for a laptop, too.
    expect(durationStandOuts(planted, columns, STEPS).filter(({ row }) => row.item).map(({ value }) => value).sort()).toEqual(["access", "laptop"]);
    expect(wholly(outcomeSlices(asked)).filter(({ key }) => key === "Labels")).toEqual([]);
  });
  it("are looked at together with another column", () => {
    const pair = wholly(combinedSlices(asked)).find(({ causes }) => causes.length === 2)!;
    expect(pair.causes.map((cause) => cause.kind === "value" ? `${cause.key} ${cause.words}` : cause.kind).sort()).toEqual(["Labels holding “laptop”", "Site “Berlin”"]);
    const parts = causeParts(pair, planted)!, label = parts.find(({ key }) => key === "Labels")!;
    expect(label.row.item!.members.every((member) => member.split("; ").includes("laptop"))).toBe(true);
  });
  it("say nothing where they make no difference", () => {
    const plain = requests(false), own = attributeBreakdowns(plain);
    expect(waitStandOuts(plain, own, STEPS)).toEqual([]);
    expect(wholly(combinedSlices({ traces: plain, activities: STEPS, breakdowns: own }))).toEqual([]);
  });
});

describe("round LM-C193: two things together", () => {
  it("name what is news before how the process is laid out", () => {
    const of = (held: number, last?: true): CombinedCause => ({ causes: [{ kind: "day", day: 1 }, { kind: "day", day: 2 }], ids: new Int32Array(), comes: { step: 1, cases: 100, held, others: 100, othersHeld: 5, ...(last ? { last } : {}) } });
    const always = of(100), ends = of(100, true), some = of(40);
    expect(pairsWithNewsFirst([always, ends, some])).toEqual([ends, some, always]);
  });
});

const labelsOf = (trace: Trace) => trace.attributes!.Labels!.split("; ");
describe("round LM-C193: labels in Compare, after a filter and in Rules", () => {
  const { table, running } = wholly(logCasesSlices(planted, STEPS));
  it("stand out in Compare only beside the cases without the labels told before", () => {
    const groups = LABELS.map((label): CaseGroup => ({ id: label, holds: (index) => labelsOf(planted[index]).includes(label), name: { short: label, words: `cases with ${label}` } }) as CaseGroup);
    const overview = wholly(groupOverviewSlices(table, groups, calendarSeconds, false))!;
    expect(overview.overlap).toBe(true);
    // The others hold a laptop less often, and are beyond chance quicker for it.
    expect(overview.rows.some(({ name, apart, gap }) => !["laptop", "access"].includes(name.short) && apart && gap < 0)).toBe(true);
    expect([...overview.standOut].sort()).toEqual(["access", "laptop"]);
    expect(overviewSentences(overview, longDuration).map(plainText).filter((line) => /printer|phone|training/.test(line))).toEqual([]);
  });
  it("are not called rarer where the filters kept the cases of another", () => {
    const whole = wholeLogCounts(planted, columns), shownOf = (keep: (trace: Trace) => boolean, filters: string[] = []) => {
      const kept = planted.filter(keep);
      return standOuts(kept, attributeBreakdowns(kept, { lists: whole.lists }), whole, STEPS, 10, filters).map(({ label }) => label).filter((label) => label.startsWith("Labels"));
    };
    expect(shownOf((trace) => labelsOf(trace).includes("laptop") && trace.attributes!.Site === "Berlin")).toEqual([]);
    const without = (trace: Trace) => !labelsOf(trace).some((label) => label === "laptop" || label === "access") && trace.attributes!.Site === "Berlin";
    expect(shownOf(without, ["not Labels “laptop”, “access”", "Site “Berlin”"])).toEqual([]);
    // Nobody filtered by them: that some never come in Berlin is worth telling.
    expect(shownOf(without)).not.toEqual([]);
  });
  it("are asked for one by one in a rule", () => {
    const listed = listedItems(planted, "case:Labels")!;
    expect(listed.list).toBe("; ");
    expect([...listed.items].sort()).toEqual([...LABELS].sort());
    expect(listedItems(planted, "case:Site")).toBeNull();
    const rule = (test: "holds" | "lacks" | "is"): CaseRule => ({ kind: "has", a: "Handed over", b: "", when: { column: "case:Labels", test, value: "laptop", ...(test === "is" ? {} : { list: "; " }) } });
    const [holds, lacks, only] = wholly(ruleResultSlices(planted, table, running, [rule("holds"), rule("lacks"), rule("is")])).map(({ kept }) => kept.met + kept.missed);
    const over = planted.filter((_, index) => !running[index]), laptops = over.filter((trace) => labelsOf(trace).includes("laptop")).length;
    expect([holds, lacks]).toEqual([laptops, over.length - laptops]);
    expect(only).toBeLessThan(laptops / 2);
    expect(brokenWords(rule("holds"))).toBe("cases with no “Handed over”, where Labels holds “laptop”");
    expect(brokenWords(rule("lacks"))).toBe("cases with no “Handed over”, where Labels does not hold “laptop”");
    expect(readRules(JSON.parse(JSON.stringify([rule("holds"), rule("is")])))).toEqual([rule("holds"), rule("is")]);
    expect(ruleReady({ ...rule("holds"), when: { column: "case:Labels", test: "holds", value: "laptop" } })).toBe(false);
  });
});

describe("round LM-C193: cases that end where most go on", () => {
  const stop = (cases: number, goOn: number, more = 0) => ({ ids: Array.from({ length: cases + more }, (_, index) => `D${index}`), usual: ["Rated"], median: 1, finishedMedian: 2, allMedian: 2, othersMedian: 2, total: 5200, finished: 3000,
    steps: [{ activity: 3, name: "Delivered", cases, goOn, within: 86400 }, ...(more ? [{ activity: 2, name: "Loaded", cases: more, goOn: 5000, within: 86400 }] : [])] }) as unknown as StoppedCases;
  it("are asked about as finished where a good part ends at that one step", () => {
    expect(likelyEnd(stop(1904, 3000))?.name).toBe("Delivered");
    expect(likelyEnd(stop(1904, 3000, 100))?.name).toBe("Delivered");
    expect(likelyEnd(stop(1904, 3000, 900))).toBeNull();
    expect(likelyEnd(stop(100, 4900))).toBeNull();
  });
  it("in the note, before they are left out", () => {
    const note = (stopped: StoppedCases) => renderToStaticMarkup(createElement(StoppedCasesNote, { stopped, duration: longDuration, onFilter: () => {} } as never)).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    expect(note(stop(1904, 3000))).toMatch(/1,904 cases \(37%\) end with “Delivered” , from which most go on\. Are they finished\?.*Yes, finished.*Leave them out/);
    expect(note(stop(100, 4900))).toMatch(/stop early/);
    expect(note(stop(100, 4900))).not.toMatch(/Are they finished/);
  });
});

describe("round LM-C193: a pair told once", () => {
  it("also covers the same share at the step that always comes with it", () => {
    const value = (key: string, words: string) => ({ kind: "value", key, words, label: words.slice(1, -1) }) as never;
    const pair = { causes: [value("Site", "“Berlin”"), value("Priority", "“High”")], ids: new Int32Array(), comes: { step: 4, cases: 100, held: 60, others: 900, othersHeld: 20 } } as unknown as CombinedCause;
    const item = (more: object) => ({ key: "Site", step: 5, within: { label: "Priority “High”" }, ...more }), left = (more: object) => withoutPairs([item(more)], [pair]).length;
    expect([left({}), left({ twin: 3 }), left({ twin: 4 })]).toEqual([1, 1, 0]);
  });
});
