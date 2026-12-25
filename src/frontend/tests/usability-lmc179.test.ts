// Round LM-C179: cases kept to an early end beside those that go on, the one of several deciders who sends back more, waits told only for the way taken, and an amount from which on offers are refused.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { attributeBreakdowns, waitStandOuts } from "../src/attribute-breakdown";
import { withoutSaidAfter, type CombinedCause } from "../src/combined-causes";
import { compareCases, comparisonSentences, eachTime, eachTimeWhy, type GroupName, type Pair } from "../src/compare";
import { AttributeBreakdownPanel } from "../src/components/AttributeBreakdownPanel";
import { casesOfLogSlices } from "../src/flat-cases";
import { plainText } from "../src/log-parts";
import { outcomeStandOutSlices } from "../src/outcomes";
import { logCasesSlices } from "../src/over-time";
import { inShort } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import { shareText } from "../src/share-words";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import type { MineraExport, Trace } from "../src/types";

const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2026, 2, 2, 8);
const randomly = (seed: number) => () => { let t = seed += 0x6D2B79F5; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
type Step = readonly [step: number, days: number, who?: string];
/** A case of steps, each so many days after the one before. */
const trace = (index: number, attributes: Record<string, string>, steps: readonly Step[]) => {
  let time = START + index * HOUR;
  return { case_id: `C-${index}`, attributes, events: steps.map(([activity, days, resource]) => ({ activity, timestamp: new Date(time += days * DAY).toISOString(), attributes: {}, ...(resource ? { resource } : {}) })) } as unknown as Trace;
};
const logOf = (traces: Trace[], names: readonly string[]) => {
  const paths = new Map<string, number>(), count = (of: (events: Trace["events"]) => number) => traces.reduce((sum, { events }) => sum + of(events), 0);
  for (const { events } of traces) { const path = events.map(({ activity }) => activity).join(); paths.set(path, (paths.get(path) ?? 0) + 1); }
  return { dataset: "x.csv", trace_count: traces.length, event_count: count((events) => events.length), edges: [], traces,
    resources: { resources: [...new Set(traces.flatMap(({ events }) => events.flatMap(({ resource }) => resource ?? [])))].map((name) => ({ name, event_count: count((events) => events.filter(({ resource }) => resource === name).length) })) },
    activities: names.map((name, step) => ({ name, count: count((events) => events.filter(({ activity }) => activity === step).length), start_count: 0, end_count: count((events) => Number(events.at(-1)!.activity === step)) })),
    variants: [...paths].sort(([, a], [, b]) => b - a).map(([path, cases]) => ({ activities: path.split(",").map(Number), count: cases })) } as unknown as MineraExport;
};
const short = (traces: Trace[], names: readonly string[]) => inShort(wholly(reportFindingSlices({ data: logOf(traces, names), traces, working: { on: false, text: "" }, map: null, mapNote: null } as never))).shown.map(({ text }) => plainText(text));

describe("round LM-C179: cases kept to an early end", () => {
  const VISAS = ["Submitted", "Documents checked", "Withdrawn", "Decision", "Visa printed"];
  const names: Pair<GroupName> = [{ short: "Shown", words: "the cases shown" }, { short: "Others", words: "the cases the filters leave out" }];
  const visas = () => { const next = randomly(4); return Array.from({ length: 900 }, (_, index) => trace(index, {}, next() < 0.15 ? [[0, 0], [1, 1 + next()], [2, 1 + next()]] : [[0, 0], [1, 1 + next()], [3, 3 + next()], [4, 2 + next()]])); };
  const compared = (first: (one: Trace) => boolean) => { const traces = visas(); return compareCases(wholly(casesOfLogSlices(traces, VISAS)), Uint8Array.from(traces, (one) => first(one) ? 1 : 2), calendarSeconds)!; };
  const withdrawn = ({ events }: Trace) => events.at(-1)!.activity === 2;
  it("are not told to save the time of steps none of them comes to", () => {
    const found = compared(withdrawn);
    expect(eachTime(found, 2)).toBe(true);
    expect(eachTimeWhy(found, names, 2)).toBe("None of the cases shown comes to “Decision”: an average case would count what is waited for there as time saved. ");
    expect(eachTimeWhy(found, [{ short: "Type", words: "cases with Type “A”" }, names[1]], 2)).toMatch(/^None of the cases with Type “A” comes to/);
  });
  it("are told so in words, and not of cases that only end with another step", () => {
    const said = (traces: Trace[], steps: readonly string[]) => plainText(comparisonSentences(compareCases(wholly(casesOfLogSlices(traces, steps)), Uint8Array.from(traces, ({ events }) => events.at(-1)!.activity === 2 ? 1 : 2), calendarSeconds)!, names, { duration: longDuration, share: shareText })[0]);
    expect(said(visas(), VISAS)).toMatch(/^The cases shown typically take \S+ days, as none of them comes to “Decision” or “Visa printed”; the cases the filters leave out typically take/);
    expect(said(Array.from({ length: 200 }, (_, index) => trace(index, {}, [[0, 0], [1, 1], index % 2 ? [2, 1 + index % 7 / 10] : [3, 4 + index % 7 / 10]])), ["Received", "Checked", "Ship", "Send off"])).not.toContain("none of them");
  });
  it("and others stay as they were", () => {
    const found = compared(({ case_id }) => Number(case_id.slice(2)) % 2 === 0);
    expect(eachTime(found)).toBe(false);
    expect(eachTimeWhy(found, names)).toBe("");
  });
});

const ORDERS = ["Create requisition", "Send back", "Change requisition", "Approve", "Create order", "Pay"];
/** Requisitions one of three approvers looks at each time; `back`: how often each sends one back. */
const requisitions = (back: Readonly<Record<string, number>>) => {
  const next = randomly(21), people = Object.keys(back);
  return Array.from({ length: 1500 }, (_, index) => {
    const steps: Step[] = [[0, 0, `user${Math.floor(next() * 12)}`]];
    for (;;) {
      const who = people[Math.floor(next() * people.length)];
      if (next() < back[who] && steps.length < 9) steps.push([1, 1 + next(), who], [2, 1 + next(), "user1"]);
      else { steps.push([3, 1 + next(), who]); break; }
    }
    return trace(index, {}, [...steps, [4, next(), "Mia"], [5, 5 + next(), "Payment run"]]);
  });
};

describe("round LM-C179: one of those who decide", () => {
  it("is named where they send back far more than the others", () => {
    const lines = short(requisitions({ Brandt: 0.35, Moreau: 0.08, Ueda: 0.08 }), ORDERS).filter((line) => line.includes("Brandt"));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^After “Create requisition” Brandt does “Send back” in 3\d% of the cases, the others who decide there in \d+%\./);
  });
  it("is not named where all do it as often", () => {
    expect(short(requisitions({ Brandt: 0.15, Moreau: 0.15, Ueda: 0.15 }), ORDERS).join("\n")).not.toContain("who decide there");
  });
  it("is not named for having another job", () => {
    // The clerk only ever sends back: that is their part, not a decision of theirs.
    const next = randomly(8), traces = Array.from({ length: 900 }, (_, index) => trace(index, {}, next() < 0.2 ? [[0, 0, "Web"], [1, 1, "Clerk"], [2, 1, "Web"], [3, 1, "Moreau"]] : [[0, 0, "Web"], [3, 1, next() < 0.5 ? "Moreau" : "Ueda"]]));
    expect(short(traces, ORDERS).join("\n")).not.toContain("who decide there");
  });
});

const RENTALS = ["Picked up", "Reminder call", "Returned", "Inspected"];
/** Rentals of one to seven days; a third of the trailers come back only after a call, a day late; `slow` trailers then take three times as long. */
const rentals = (slow = false) => {
  const next = randomly(17), about = (days: number) => -days * Math.log(1 - next());
  return Array.from({ length: 1600 }, (_, index) => {
    const Equipment = ["Trailer", "Excavator", "Lift"][Math.floor(next() * 3)], booked = [1, 2, 3, 5, 7][Math.floor(next() * 5)], late = next() < (Equipment === "Trailer" ? 0.4 : 0.08), times = slow && Equipment === "Trailer" ? 3 : 1;
    return trace(index, { Equipment, "Days booked": String(booked) }, [[0, 0], ...(late ? [[1, booked + 0.9 + 0.2 * next()], [2, times * about(1)]] as const : [[2, times * (booked + 0.16 * (next() - 0.5))]] as const), [3, about(0.3)]]);
  });
};
const waitsOf = (traces: Trace[], names: readonly string[]) => waitStandOuts(traces, attributeBreakdowns(traces), names, 20, calendarSeconds).map(({ label, step, direction }) => `${label} ${direction} ${names[step]}`);

describe("round LM-C179: waits before a step come to on several ways", () => {
  it("are not told of a value that only takes the short way more often", () => {
    expect(waitsOf(rentals(), RENTALS).filter((line) => line.includes("Trailer"))).toEqual([]);
  });
  it("are told where it waits longer on each way", () => {
    expect(waitsOf(rentals(true), RENTALS).join("\n")).toMatch(/Trailer.* before Returned/);
  });
  it("are not told of the days booked, which are the wait", () => {
    expect(waitsOf(rentals(), RENTALS).filter((line) => line.includes("Days booked"))).toEqual([]);
    expect(waitsOf(rentals().filter(({ events }) => events[1].activity === 1), RENTALS)).toEqual([]);
    const inTime = rentals().flatMap((one) => one.events[1].activity === 2 ? [{ ...one, events: one.events.slice(0, 2) }] : []);
    expect(attributeBreakdowns(inTime).find(({ key }) => key === "Days booked")!.restates).toBe("duration");
  });
});

const REPAIRS = ["Received", "Quote sent", "Quote refused", "Quote accepted", "Repaired"];
/** Repairs, half of them out of warranty and quoted; from a price of 200 on half the quotes are refused. */
const repairs = () => {
  const next = randomly(40);
  return Array.from({ length: 1400 }, (_, index) => {
    const Cost = Math.round(60 + 300 * next()), Warranty = next() < 0.5 ? "yes" : "no";
    if (Warranty === "yes") return trace(index, { Cost: String(Cost), Warranty }, [[0, 0], [4, 3 + next()]]);
    return trace(index, { Cost: String(Cost), Warranty }, next() < (Cost >= 200 ? 0.5 : 0.1) ? [[0, 0], [1, 1], [2, 1 + next()]] : [[0, 0], [1, 1], [3, 1 + next()], [4, 3 + next()]]);
  });
};

describe("round LM-C179: a price from which on quotes are refused", () => {
  it("is told of those that are quoted, by its own number", () => {
    const traces = repairs(), found = wholly(outcomeStandOutSlices(traces, wholly(logCasesSlices(traces, REPAIRS)), attributeBreakdowns(traces))).find(({ key, after }) => key === "Cost" && after)!;
    expect(found).toMatchObject({ label: "Cost of 200 or more", step: 2, after: { step: 1 } });
  });
  it("is said once in the first lines", () => {
    const lines = short(repairs(), REPAIRS).filter((line) => line.includes("Cost"));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/with Cost of 200 or more that come to “Quote sent” go on to “Quote refused”/);
  });
  it("takes the place of a pair with the same cases only", () => {
    const pair = (cases: number, held: number, again = false) => ({ causes: [{ kind: "value", key: "Warranty" }, { kind: "value", key: "Cost" }], comes: { step: 4, cases, held, ...(again ? { again } : {}) } }) as unknown as CombinedCause;
    const outcome = { key: "Cost", after: { step: 1, cases: 200, held: 100, others: 300, othersHeld: 30 } };
    expect(withoutSaidAfter([pair(200, 101), pair(202, 97), pair(300, 270)], [outcome])).toEqual([]);
    const kept = [pair(200, 60), pair(120, 60), pair(200, 100, true)];
    expect(withoutSaidAfter(kept, [outcome])).toEqual(kept);
    expect(withoutSaidAfter([pair(200, 100)], [{ ...outcome, key: "Shop" }])).toHaveLength(1);
  });
});

describe("round LM-C179: a time of day told once", () => {
  const VISITS = ["Registered", "Triage", "Left without being seen", "Seen"];
  it("is not told again after a pair with it", () => {
    const next = randomly(6), traces = Array.from({ length: 2400 }, (_, index) => {
      const Triage = ["Green", "Yellow", "Red"][Math.floor(next() * 3)], hour = Math.floor(next() * 24), late = hour >= 17 && hour < 23;
      const time = Date.UTC(2026, 2, 1 + Math.floor(next() * 90), hour, Math.floor(next() * 60)), left = next() < (Triage === "Green" && late ? 0.45 : 0.02);
      return { case_id: `V-${index}`, attributes: { Triage }, events: [[0, 0], [1, 0.2 * next()], [left ? 2 : 3, 1 + next()]].map(([activity, hours]) => ({ activity, timestamp: new Date(time + hours * HOUR).toISOString(), attributes: {} })) } as unknown as Trace;
    });
    const lines = short(traces, VISITS).filter((line) => line.includes("17:00"));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("Triage “Green”");
  });
});

describe("round LM-C179: the table of a column's values", () => {
  const shown = (days: number) => { const traces = Array.from({ length: 40 }, (_, index) => trace(index, { Channel: index % 2 ? "Web" : "Shop" }, [[0, 0], [1, days]])); return renderToStaticMarkup(createElement(AttributeBreakdownPanel, { traces, activities: ["Ordered", "Paid"] })); };
  it("has the durations of its cases", () => {
    expect(shown(2)).toContain("Median duration");
  });
  it("leaves them out where no case takes any time", () => {
    expect(shown(0)).toContain("Shop");
    expect(shown(0)).not.toContain("Median duration");
    expect(shown(0)).not.toContain("0 seconds");
  });
});
