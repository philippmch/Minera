// The recheck of 2026-12-23: what the app says of a log, held against figures worked out from the log's cases one by one.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns, attributeBreakdownSlices, longerByChance } from "../src/attribute-breakdown";
import { standingSlices } from "../src/case-worth";
import { endGrouping, partGroupingSlices, type Grouping } from "../src/case-groups";
import { laterCaseSlices, RUNNING, STOPPED } from "../src/case-target";
import { endBoardSlices } from "../src/how-they-end";
import { logChangeSlices, shareChanges, wholeChangeSentence } from "../src/log-changes";
import { UTC_CLOCK } from "../src/log-clock";
import { casePeriodSlices, logPartSlices } from "../src/log-parts";
import { outcomeStandOutSlices } from "../src/outcomes";
import { logCasesSlices, periodOverviewSlices } from "../src/over-time";
import { partChangeSlices } from "../src/part-changes";
import { shareChangeSentence } from "../src/share-changes";
import { wholly } from "../src/slices";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import type { Trace } from "../src/types";

const DAY = 86_400_000, measure = calendarSeconds, FIRST = Date.UTC(2025, 0, 1);
/** Numbers from 0 to 1, the same ones every time. */
const chance = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const caseOf = (index: number, start: number, days: readonly (readonly [step: number, day: number])[], attributes: Record<string, string> = {}, own?: (at: number) => Record<string, string>) => ({
  case_id: `C-${index}`, attributes, events: days.map(([activity, day], at) => ({ activity, timestamp: new Date(start + day * DAY).toISOString(), attributes: own?.(at) ?? {} })),
}) as unknown as Trace;
const words = (line: readonly (string | { b: string })[]) => line.map((run) => typeof run === "string" ? run : run.b).join("");

describe("a list of closed cases", () => {
  const names = ["Opened", "Looked at", "Closed"];
  /** Twelve cases a day for 300 days, closed after `mean` days on average; those still open at the end are not in the list. */
  const closed = (seed: number, mean: (day: number) => number) => {
    const any = chance(seed);
    return Array.from({ length: 3600 }, (_, index) => { const day = index / 12, took = -Math.log(1 - any()) * mean(day); return { day, took, index }; })
      .filter(({ day, took }) => day + took < 300).map(({ day, took, index }) => caseOf(index, FIRST + day * DAY, [[0, 0], [1, took * any()], [2, took]]));
  };
  const said = (traces: readonly Trace[]) => {
    const cases = wholly(logCasesSlices(traces, names)), periods = wholly(periodOverviewSlices(cases, UTC_CLOCK, measure));
    const found = wholly(logChangeSlices(traces, cases, wholly(attributeBreakdownSlices(traces, { measure })), UTC_CLOCK, measure, [], [], null, periods)), whole = wholeChangeSentence(periods, found, names, longDuration);
    return [...whole ? [words(whole)] : [], ...shareChanges(found).map((change) => words(shareChangeSentence(change, names, longDuration)))];
  };
  it("is not told to have become faster because the slow ones of the last months are missing", () => {
    for (let seed = 1; seed <= 5; seed++) expect(said(closed(seed, () => 40))).toEqual([]);
  });
  it("is told of what did change", () => {
    expect(said(closed(7, (day) => day < 120 ? 40 : 12)).join(" ")).toMatch(/^Since May 2025 cases take \d+ days less/);
  });
  it("counts the missing ones by how many earlier cases took longer than the time that was left", () => {
    const traces = closed(3, () => 40), later = wholly(laterCaseSlices(wholly(logCasesSlices(traces, names)).table));
    const mean = (from: number, to: number) => { const own = traces.flatMap(({ events }, index) => { const day = (Date.parse(String(events[0].timestamp)) - FIRST) / DAY; return day >= from && day < to ? [later[index]] : []; }); return own.reduce((sum, value) => sum + value, 0) / own.length; };
    expect(mean(20, 100)).toBeLessThan(0.02);
    // Forty days before the end, one in e takes longer.
    expect(mean(255, 265)).toBeGreaterThan(0.25);
    expect(mean(255, 265)).toBeLessThan(0.45);
  });
});

describe("a value met by luck", () => {
  /** Cases go round a few times, and take longer the more often; each visit is at a desk drawn anew. */
  const rounds = (seed: number, slow: number) => {
    const any = chance(seed);
    return Array.from({ length: 900 }, (_, index) => {
      const times = 1 + Math.floor(any() * any() * 6), desks = Array.from({ length: times }, () => `Desk ${Math.floor(any() * 40)}`), late = desks[0] === "Desk 3" ? slow : 0;
      let day = 0;
      const visits = desks.map((_, at): readonly [number, number] => [0, at ? day += 1 + 3 * any() + late : 0]);
      return caseOf(index, FIRST + index * DAY / 4, [...visits, [1, day + 1 + any() + late]], {}, (at): Record<string, string> => at < times ? { Desk: desks[at] } : {});
    });
  };
  const byLuck = (traces: readonly Trace[]) => {
    const durations = traces.map(({ events }) => (Date.parse(String(events[events.length - 1].timestamp)) - Date.parse(String(events[0].timestamp))) / 1000);
    const asked = Array.from({ length: 40 }, (_, desk) => ({ key: "Desk", value: `Desk ${desk}`, step: null }));
    return [...wholly(longerByChance(traces, durations, asked, (events, at, key) => events[at].attributes?.[key]))].map(({ value }) => value);
  };
  it("is told from one that makes cases longer", () => {
    let left = 0;
    for (let seed = 1; seed <= 25; seed++) left += 40 - byLuck(rounds(seed, 0)).length;
    // Of 1,000 desks that make no difference; 111 before.
    expect(left).toBeLessThan(10);
    expect(byLuck(rounds(4, 3))).not.toContain("Desk 3");
  });
});

describe("the figures of a finding", () => {
  it("of a value are held against all other cases, those with values too rare to be listed among them", () => {
    const names = ["Asked", "Granted", "Refused"], any = chance(11);
    // A thousand customers with two cases each; one large one is granted less often.
    const traces = Array.from({ length: 2600 }, (_, index) => {
      const customer = index % 4 === 0 ? "Large" : index % 4 === 1 ? `Middle ${index % 24}` : `Small ${index >> 2}`, share = customer === "Large" ? 0.1 : customer.startsWith("Middle") ? 0.7 : 0.35;
      return caseOf(index, FIRST + index * DAY / 8, [[0, 0], [any() < share ? 1 : 2, 1]], { Customer: customer });
    });
    const [first] = wholly(outcomeStandOutSlices(traces, wholly(logCasesSlices(traces, names)), attributeBreakdowns(traces)));
    expect(first.label).toBe("Customer “Large”");
    expect([first.cases, first.others]).toEqual([650, 1950]);
  });
  it("of a part that changed are those of all its cases, also where another part is told of first", () => {
    const names = ["In", "Out"], any = chance(5);
    const traces = Array.from({ length: 4000 }, (_, index) => {
      const day = index / 10, town = ["Oslo", "Bergen", "Tromsø", "Bodø"][Math.floor(any() * 4)], kind = ["Fire", "Water", "Theft"][Math.floor(any() * 3)];
      return caseOf(index, FIRST + day * DAY, [[0, 0], [1, 4 + 2 * any() + (town === "Oslo" && day >= 180 ? 6 : 0) + (kind === "Fire" && day >= 240 ? 4 : 0)]], { Town: town, Kind: kind });
    });
    const cases = wholly(logCasesSlices(traces, names)), when = wholly(casePeriodSlices(cases.table, UTC_CLOCK, measure))!;
    const found = wholly(partChangeSlices(cases, wholly(logPartSlices(wholly(partGroupingSlices(traces, cases.table, attributeBreakdowns(traces))), traces.length)), when));
    expect(found.length).toBeGreaterThan(1);
    for (const change of found) {
      const since = Date.parse(change.from), own = traces.map((_, index) => index).filter((index) => change.group.holds(index)), of = (late: boolean) => own.filter((index) => Date.parse(String(traces[index].events[0].timestamp)) >= since === late).map((index) => when.seconds[index]);
      for (const side of [0, 1] as const) expect(change.mean[side]).toBeCloseTo(of(side === 1).reduce((sum, value) => sum + value, 0) / of(side === 1).length, -4);
    }
  });
  it("of where unfinished cases are leave out those that stopped long ago where most do", () => {
    const names = ["Applied", "Looked at", "Paid"];
    const table = wholly(logCasesSlices(Array.from({ length: 100 }, (_, index) => caseOf(index, FIRST + index * DAY, index < 60 ? [[0, 0]] : index < 70 ? [[0, 0], [1, 1]] : [[0, 0], [1, 1], [2, 2]])), names)).table;
    const running = Uint8Array.from({ length: 100 }, (_, index) => index < 60 ? STOPPED : index < 70 ? RUNNING : 0), end = FIRST / 1000 + 200 * 86_400;
    expect(wholly(standingSlices(table, running, end, measure, null)).map(({ activity, cases }) => [activity, cases.length])).toEqual([["Looked at", 10]]);
  });
});

describe("how the cases of one value end", () => {
  it("is held against all the other cases, also those whose value is too rare to be listed", () => {
    // 60 orders of Adler and 340 of Birke, and 1,600 of customers with a few each. Adler's are cancelled half the time, all others one time in ten.
    const names = ["Ordered", "Delivered", "Cancelled"], any = chance(5), customer = (at: number) => at % 100 < 3 ? 0 : at % 100 < 20 ? 1 : -1;
    const { table } = wholly(logCasesSlices(Array.from({ length: 2000 }, (_, at) => caseOf(at, FIRST + at / 10 * DAY, [[0, 0], [any() < (customer(at) === 0 ? 0.5 : 0.1) ? 2 : 1, 5]])), names));
    const running = new Uint8Array(2000);
    const listed: Grouping = { id: "case:Customer", label: "Customer", column: true, groups: ["Adler", "Birke"].map((value, place) => ({ id: value, cases: 0, holds: (at: number) => customer(at) === place, name: { short: value, words: `cases with Customer “${value}”` } })) };
    const board = wholly(endBoardSlices(table, running, endGrouping(table, running)!, [listed], UTC_CLOCK, measure)), adler = board.values.find(({ id }) => id === "Adler")!;
    const cancelled = Array.from({ length: 2000 }, (_, at) => at).filter((at) => customer(at) !== 0 && table.steps[table.offsets[at + 1] - 1] === 2).length;
    expect(adler.over).toBe(60);
    expect(adler.others.over).toBe(1940);
    expect(adler.others.cases.reduce((total, count) => total + count, 0)).toBe(1940);
    expect(adler.others.cases).toContain(cancelled);
  });
});
