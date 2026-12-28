// Round OZ: what came of the cases is what the log is read for, not why they took long; an airport's bags, a bank's payments, a shop's reviews.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns, durationStandOuts, waitStandOuts } from "../src/attribute-breakdown";
import { givesOpinion, verdicts } from "../src/case-columns";
import { countsOn } from "../src/counts-on";
import { guessCsvRoles } from "../src/csv-column-guess";
import { goesCaseByCase, rowsToGuessBy } from "../src/csv-guess-rows";
import { groupOverview } from "../src/group-overview";
import { casesOfLogSlices } from "../src/flat-cases";
import { plainText } from "../src/log-parts";
import { inShort } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { cameOut, cameOutSentence } from "../src/said-outcomes";
import { wholly } from "../src/slices";
import { doerOf, OUTSIDE } from "../src/system-work";
import type { Trace } from "../src/types";
import { calendarSeconds } from "../src/timing-overview";

const DAY = 1440;
const moment = (minutes: number) => new Date(Date.UTC(2025, 0, 1) + minutes * 60_000).toISOString();
const caseOf = (at: number, minutes: number[], attributes: Record<string, string>, steps = minutes.map((_, step) => step)): Trace => ({
  case_id: `c${at}`, attributes, events: minutes.map((plus, place) => ({ activity: steps[place], timestamp: moment(at * 11 + plus), resource: null, attributes: {} })),
}) as unknown as Trace;
const lines = (traces: Trace[], steps: string[]) => {
  const count = (own: (trace: Trace) => boolean) => traces.filter(own).length, ways = new Map<string, { activities: number[]; count: number }>();
  for (const { events } of traces) { const activities = events.map(({ activity }) => activity as number), key = activities.join(); const way = ways.get(key); if (way) way.count++; else ways.set(key, { activities, count: 1 }); }
  const data = { dataset: "log.csv", trace_count: traces.length, event_count: traces.reduce((sum, { events }) => sum + events.length, 0), edges: [], traces, resources: { resources: [] }, variants: [...ways.values()].sort((a, b) => b.count - a.count),
    activities: steps.map((name, step) => ({ name, count: count(({ events }) => events.some(({ activity }) => activity === step)), start_count: count(({ events }) => events[0].activity === step), end_count: count(({ events }) => events.at(-1)!.activity === step), rework_cases: 0 })) };
  return inShort(wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never))).shown.map(({ text }) => plainText(text));
};

describe("what customers thought of it (round OZ)", () => {
  const steps = ["Ordered", "Shipped", "Delivered"];
  // Every fourth parcel is late, and most of those are rated badly, few of the others; not everybody rates.
  const orders = (key: string, given: number) => Array.from({ length: 2400 }, (_, at) => {
    const late = at % 4 === 0, way = (late ? 20 : 5) * DAY + at * 37 % DAY, low = (at * 7919 >> 3) % 100 < (late ? 70 : 6), rating = (low ? 1 : 4) + (at >> 2) % 2;
    return caseOf(at, [0, 600 + at * 13 % 300, 900 + way], at * 31 % 100 < given ? { [key]: String(rating) } : {});
  });
  it("is known by its name, a bare rating by those without one", () => {
    expect(givesOpinion("review_score", 100, 100)).toBe(true);
    expect(givesOpinion("rating", 40, 100)).toBe(true);
    expect(givesOpinion("rating", 100, 100)).toBe(false);
    expect(givesOpinion("credit_score", 40, 100)).toBe(false);
  });
  it.each([["review_score", 100], ["rating", 50]])("is no reason for it to take long, but follows from it (%s)", (key, given) => {
    const traces = orders(key, given), found = attributeBreakdowns(traces);
    expect(durationStandOuts(traces, found, steps)).toEqual([]);
    expect(waitStandOuts(traces, found, steps)).toEqual([]);
    const told = lines(traces, steps);
    expect(told.some((line) => line.startsWith("Cases with"))).toBe(false);
    expect(told.some((line) => line.startsWith("When “Delivered” comes more than") && line.includes(`“${key}”`) && /is under \d in/.test(line))).toBe(true);
  });
  it("leaves a rating that every case has as the reason it may be", () => {
    const traces = orders("rating", 100);
    expect(durationStandOuts(traces, attributeBreakdowns(traces), steps).some(({ key }) => key === "rating")).toBe(true);
  });
});

describe("what came of the cases (round OZ)", () => {
  const tickets = Array.from({ length: 1000 }, (_, at) => caseOf(at, [0, 60 + at * 7 % 50], { ticket_queue: at % 10 < 6 ? "Paid" : at % 10 < 9 ? "Notice" : "Dismissed", total_payments: at % 10 < 6 ? "50" : "0" }));
  it("is known by its values", () => {
    const of = (...values: string[]) => values.map((value) => ({ value }));
    expect(verdicts(of("Paid", "Notice", "Dismissed"))).toBe(true);
    expect(verdicts(of("Abgelehnt", "Genehmigt"))).toBe(true);
    expect(verdicts(of("Paid", "Notice", "Hearing"))).toBe(false);
    expect(verdicts(of("Gold", "Silver"))).toBe(false);
    expect(verdicts(undefined)).toBe(false);
  });
  it("is said where every case takes the same path", () => {
    expect(plainText(cameOutSentence(cameOut(attributeBreakdowns(tickets), tickets.length)!))).toBe("60% of the cases have ticket_queue “Paid”, 30% “Notice” and 10% “Dismissed”.");
    const told = lines(tickets, ["Issued", "Queued"]);
    expect(told.some((line) => line.includes("60% of the cases have ticket_queue “Paid”"))).toBe(true);
    // What was paid is the same said in money.
    expect(told.some((line) => line.includes("total_payments"))).toBe(false);
  });
  it("is nothing where no column says so", () => {
    const plain = tickets.map((trace) => ({ ...trace, attributes: { colour: "red" } })) as Trace[];
    expect(cameOut(attributeBreakdowns(plain), plain.length)).toBeNull();
  });
});

describe("a number that climbs (round OZ)", () => {
  const codesOf = (cases: string[][]): [number[], number[], string[]] => {
    const texts = [...new Set(cases.flat())], starts = [0];
    for (const values of cases) starts.push(starts.at(-1)! + values.length);
    return [cases.flat().map((value) => texts.indexOf(value) + 1), starts, texts];
  };
  it("is a player's level, from wherever the session began", () => {
    expect(countsOn(...codesOf(Array.from({ length: 60 }, (_, at) => [0, 0, 1, 1, 2].map((plus) => String(1 + at % 20 + plus)))))).toBe(true);
  });
  it("is none that falls, leaps or mostly stays", () => {
    expect(countsOn(...codesOf(Array.from({ length: 60 }, (_, at) => [2, 1, 0].map((plus) => String(1 + at % 20 + plus)))))).toBe(false);
    expect(countsOn(...codesOf(Array.from({ length: 60 }, (_, at) => [0, 5, 9].map((plus) => String(1 + at % 20 + plus)))))).toBe(false);
    // A number for each row of a file.
    expect(countsOn(...codesOf(Array.from({ length: 600 }, (_, at) => [0, 1, 2].map((plus) => String(at * 3 + plus)))))).toBe(false);
    expect(countsOn(...codesOf(Array.from({ length: 60 }, (_, at) => [0, 0, at % 5 ? 0 : 1].map((plus) => String(1 + at % 20 + plus)))))).toBe(false);
  });
});

describe("which column is the case (round OZ)", () => {
  const scans = ["Checked in", "Screened", "Sorted", "Loaded"], names = ["bag_tag", "event_description", "scan_time", "scanner_id", "flight"];
  const bags = Array.from({ length: 1200 }, (_, at) => { const bag = at >> 2; return [`0220${100000 + bag * 37}`, scans[at % 4], moment(bag * 3 + at % 4 * 20), `SC-${1000 + at * 389 % 900}`, `LH${400 + bag % 90}`]; });
  it("is the bag whose rows stand together, not the scanner", async () => {
    const first = bags.slice(0, 200), file = new File([[names, ...bags].map((row) => row.join(",")).join("\n")], "bags.csv");
    expect(goesCaseByCase(names, first)).toBe(true);
    expect(await rowsToGuessBy(file, names, first, ",")).toBe(first);
    expect(guessCsvRoles(names, first)).toMatchObject({ caseColumn: "bag_tag", activityColumn: "event_description", timestampColumn: "scan_time" });
  });
  it("is not seen in rows by the clock", () => {
    const mixed = Array.from({ length: 200 }, (_, at) => bags[at * 53 % 1200]);
    expect(goesCaseByCase(names, mixed)).toBe(false);
  });
  it("is the payment's long key, not the bank it goes to", () => {
    const states = ["Received", "Validated", "Sent to clearing", "Settled"], hex = (seed: number) => Array.from({ length: 32 }, (_, at) => ((seed * 2654435761 + at * at * 40503 + at * seed * 97) >>> 7 & 15).toString(16)).join("");
    const rows = Array.from({ length: 200 }, (_, at) => { const one = at >> 2; return [hex(one + 1), hex(1000 + at), states[at % 4], moment(one * 5 + at % 4), ["DEUTDEFF", "BNPAFRPP", "INGBNL2A"][one % 3], String(100 + one * 17)]; });
    expect(guessCsvRoles(["uetr", "message_id", "status", "event_ts", "creditor_bank", "amount"], rows)).toMatchObject({ caseColumn: "uetr", activityColumn: "status", timestampColumn: "event_ts" });
  });
});

describe("what is asked once (round OZ)", () => {
  it("is which cases a group holds, with the same answer", () => {
    const traces = Array.from({ length: 900 }, (_, at) => caseOf(at, [0, 30 + at % 3 * 40, 200], {})), table = wholly(casesOfLogSlices(traces, ["A", "B", "C"]));
    const asked = new Uint8Array(900), groups = (count: boolean) => [0, 1, 2].map((id) => ({ id: String(id), cases: 300, name: { short: `g${id}`, words: `g${id}` }, holds: (index: number) => { if (count && id === 0) asked[index]++; return index % 3 === id; } }));
    const found = groupOverview(table, groups(true), calendarSeconds)!;
    expect(found.rows.map(({ cases }) => cases)).toEqual([300, 300, 300]);
    expect(Math.max(...asked)).toBe(1);
  });
  it("is who somebody is", () => {
    for (let again = 0; again < 2; again++) {
      expect(doerOf("9f86d081884c7d659a2feaa0c55ad015", {})).toBe("person");
      expect(doerOf("System", {})).toBe("system");
      expect(doerOf("Customer", {})).toBe(OUTSIDE);
    }
  });
});
