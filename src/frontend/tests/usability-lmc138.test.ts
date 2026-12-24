// Round LM-C138: whose cases take two steps the other way round, where cases go on to since when, limits that came during the log.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { ruleWords } from "../src/case-rules";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { handsNextSlices } from "../src/hands-next";
import { endBoardSentences, type EndBoard } from "../src/how-they-end";
import { changesInBrief, logChangeSlices } from "../src/log-changes";
import { UTC_CLOCK } from "../src/log-clock";
import { outcomeSlices } from "../src/log-findings";
import { plainText } from "../src/log-parts";
import { outcomeDeed, outcomeShares, outcomeStandOutTable } from "../src/outcomes";
import { logCasesSlices, periodOverviewSlices } from "../src/over-time";
import { suggestedRuleSlices } from "../src/rule-suggestions";
import { shareChangeSentence } from "../src/share-changes";
import { wholly } from "../src/slices";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import { turnedOrderSlices } from "../src/turned-orders";
import type { Trace } from "../src/types";

const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2025, 0, 1, 8);
/** The same numbers in every run, dealt as by chance. */
const dealer = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
type Step = readonly [step: number, days: number, who?: string];
interface At { late: boolean; index: number; chance: () => number; of: Record<string, string> }
/** Four cases a day (or `daily`) for 300 days, `late` from July on. */
const cases = (columns: (at: Omit<At, "of">) => Record<string, string>, path: (at: At) => Step[], until = Infinity, daily = 4) => {
  const chance = dealer(11);
  return Array.from({ length: 300 * daily }, (_, index) => {
    const day = Math.floor(index / daily), late = day >= 181, of = columns({ late, index, chance });
    let at = START + day * DAY + (index % daily) * HOUR / 2;
    const events = path({ late, index, chance, of }).map(([activity, days, resource]) => { at += days * DAY; return { at, activity, timestamp: new Date(at).toISOString(), ...(resource ? { resource } : {}) }; });
    return { case_id: `C-${index}`, attributes: of, events: events.filter((event) => event.at < START + until * DAY) };
  }).filter(({ events }) => events.length) as unknown as Trace[];
};
const read = (traces: Trace[], names: string[]) => {
  const log = wholly(logCasesSlices(traces, names)), periods = wholly(periodOverviewSlices(log, UTC_CLOCK, calendarSeconds));
  const changes = wholly(logChangeSlices(traces, log, attributeBreakdowns(traces), UTC_CLOCK, calendarSeconds, [], [], null, periods));
  return { log, changes, brief: changesInBrief(periods, changes, names, longDuration).map(({ text }) => plainText(text)) };
};

describe("two steps the other way round", () => {
  const NAMES = ["Requested", "Approved", "Order sent", "Delivered"], DEPARTMENTS = ["Physics", "Chemistry", "Library"];
  const orders = (early: (at: At) => boolean) => cases(({ chance }) => ({ Department: DEPARTMENTS[Math.floor(chance() * 3)], Site: ["North", "South"][Math.floor(chance() * 2)] }), (at) => {
    const days = () => 0.5 + at.chance() * 3, buyer = ["Egan", "Frost"][at.index % 2];
    return early(at) ? [[0, 0, "Dent"], [2, days(), ["Crow", "Blythe", "Adams"][at.index % 3]], [1, days(), "Head"], [3, days(), "Store"]] : [[0, 0, "Dent"], [1, days(), "Head"], [2, days(), buyer], [3, days(), "Store"]];
  });
  const physics = orders(({ of, chance }) => of.Department === "Physics" && chance() < 0.25);
  const found = (traces: Trace[]) => wholly(outcomeSlices({ traces, breakdowns: attributeBreakdowns(traces), activities: NAMES }));

  it("is told of the cases that take them so", () => {
    const [item, ...rest] = found(physics);
    expect(rest).toEqual([]);
    expect(`${item.label}: ${outcomeShares(item)[0]} ${outcomeDeed(item, NAMES)}, ${outcomeShares(item)[1]} of the others`).toMatch(/^Department “Physics”: 2\d% do “Order sent” before “Approved”, none of the others$/);
    expect((outcomeStandOutTable([item], NAMES).rows as string[][])[0][1]).toBe("Order sent before Approved");
  });
  it("is not said to be the buyers' doing, whose orders the goods follow on", () => {
    const { table, running } = wholly(logCasesSlices(physics, NAMES));
    expect(wholly(handsNextSlices(table, running, new Set())).filter(({ then }) => then === 3)).toEqual([]);
  });
  it("is no finding where it is as often with every department, nor where both are of one moment", () => {
    const traces = orders(({ chance }) => chance() < 0.09);
    expect(found(traces)).toEqual([]);
    const sameDay = physics.map((trace) => ({ ...trace, events: trace.events.map((event) => event.activity === 1 || event.activity === 2 ? { ...event, timestamp: trace.events[1].timestamp } : event) })) as Trace[];
    expect(wholly(turnedOrderSlices(sameDay, wholly(logCasesSlices(sameDay, NAMES)), attributeBreakdowns(sameDay)))).toEqual([]);
  });
  const suggested = (traces: Trace[]) => { const { table, running } = wholly(logCasesSlices(traces, NAMES)); return wholly(suggestedRuleSlices(traces, table, running)).map(({ rule }) => ruleWords(rule)); };
  it("is offered as a rule even where one case in twelve breaks it", () => expect(suggested(physics)).toContain("“Order sent” only after “Approved”"));
  it("but not where as many are never approved at all", () => {
    expect(suggested(cases(() => ({}), ({ chance }) => chance() < 0.08 ? [[0, 0], [2, 1], [3, 1]] : [[0, 0], [1, 1], [2, 1], [3, 1]]))).not.toContain("“Order sent” only after “Approved”");
  });
});

describe("where cases go on to", () => {
  const NAMES = ["Applied", "Rejected", "Offer sent", "Accepted", "Declined"], FAMILIES = ["Engineering", "Sales", "Support"];
  const applications = (declines: (at: At) => number) => cases(({ chance }) => ({ Family: FAMILIES[Math.floor(chance() * 3)] }), (at) => at.chance() < 0.93 ? [[0, 0], [1, 1 + at.chance()]] : [[0, 0], [2, 1 + at.chance()], [at.chance() < declines(at) ? 4 : 3, 1 + at.chance()]], Infinity, 16);
  it("is told of those that come to the step, and which of them", () => {
    const { changes } = read(applications(({ late, of }) => late && of.Family === "Engineering" ? 0.75 : 0.12), NAMES);
    const said = changes.onward?.map((change) => plainText(shareChangeSentence(change, NAMES, longDuration)));
    expect(said).toHaveLength(1);
    expect(said![0]).toMatch(/^Since Jul 2025 7\d% of the cases with Family “Engineering” that come to “Offer sent” go on to “Declined”, 1\d% before\./);
  });
  it("and not where nothing changed", () => expect(read(applications(() => 0.2), NAMES).changes.onward ?? []).toEqual([]));
});

describe("more of one kind of cases", () => {
  it("names the region they come from", () => {
    const { changes } = read(cases(({ late, chance }) => { const Region = ["West", "North", "East"][Math.floor(chance() * 3)]; return { Region, Technology: chance() < (late && Region === "West" ? 0.85 : 0.35) ? "Fibre" : "Copper" }; }, ({ chance }) => [[0, 0], [1, 2 + chance()]]), ["Ordered", "Installed"]);
    const said = changes.kinds.map((change) => plainText(shareChangeSentence(change, ["Ordered", "Installed"], longDuration)));
    expect(said).toHaveLength(1);
    expect(said[0]).toMatch(/Technology “Fibre”.* That is among the cases with Region “West” alone: 8\d% of them, 3\d% before\./);
  });
});

describe("a limit that came during the log", () => {
  const NAMES = ["Opened", "Committee", "Decided"];
  it("is told with its number, though the last cases are not decided yet", () => {
    const { brief } = read(cases(({ chance }) => ({ Amount: String(Math.round(500 + 99_500 * chance() ** 2)) }), ({ late, chance, of }) => [[0, 0], ...(late && Number(of.Amount) >= 50_000 ? [[1, 8 + 4 * chance()] as Step] : []), [2, 5 + 5 * chance()]], 300), NAMES);
    expect(brief.join("\n")).toMatch(/Since July 2025 “Committee” is for cases with Amount of 50,000 or more/);
  });
});

describe("a step done less often", () => {
  const NAMES = ["Submitted", "Review", "Decided"];
  it("is no longer wait for the first of them", () => {
    const { changes } = read(cases(() => ({}), ({ late, chance }) => { const times = Array.from({ length: late ? 2 : 4 }, () => 10 + 20 * chance()).sort((a, b) => a - b); return [[0, 0], ...times.map((time, at): Step => [1, time - (times[at - 1] ?? 0)]), [2, 2]]; }), NAMES);
    expect(changes.times.filter(({ value }) => value.kind === "time" && value.from === 0 && value.to === 1)).toEqual([]);
  });
});

describe("how the cases end", () => {
  const board = (...own: number[]): EndBoard => ({ ends: own.map((_, at) => ({ id: `${at}`, name: ["Paid", "Refused", "Withdrawn", "Received"][at], step: at })), all: { name: "", over: own.reduce((sum, cases) => sum + cases, 0), cases: own }, running: 0, periods: [], changes: [], values: [], told: [], together: [], tooLong: null });
  const said = (...own: number[]) => endBoardSentences(board(...own), [])[0].map((run) => typeof run === "string" ? run : run.b).join("");
  it("leaves out the one case that stopped somewhere", () => {
    expect(said(720, 270, 1)).toBe("73% of the cases end with “Paid” and 27% with “Refused”.");
    expect(said(700, 200, 90)).toBe("71% of the cases end with “Paid”, 20% with “Refused” and 9% with “Withdrawn”.");
    expect(said(700, 2)).toContain(" and under 1% with “Refused”.");
  });
});

describe("columns by what they are called (round LM-C138)", () => {
  const steps = ["Quote", "Bind", "Issue", "Endorse"], people = ["Ines Falk", "Tom Reuter", "Mia Lund"], day = (at: number, hour = 8) => `2025-03-${String(at % 28 + 1).padStart(2, "0")} ${String(hour + at % 9).padStart(2, "0")}:15:00`;
  const rows = (of: (id: number, step: number, at: number) => string[]) => Array.from({ length: 160 }, (_, at) => of(Math.floor(at / 4), at % 4, at));
  it("a transaction's date goes with its type, not the date the policy holds from", () =>
    expect(guessedCsvRoles(["PolicyNumber", "TransactionType", "TransactionDate", "EffectiveDate", "ProcessedBy"], rows((id, step, at) => [`HO${id}`, steps[step], day(at), day(at + 9).slice(0, 10), people[at % 3]])))
      .toMatchObject({ caseColumn: "PolicyNumber", activityColumn: "TransactionType", timestampColumn: "TransactionDate", resourceColumn: "ProcessedBy" }));
  it("the operator works at the bench a plan calls its resource", () =>
    expect(guessedCsvRoles(["Order", "Operation", "Finished", "Resource", "Operator"], rows((id, step, at) => [`MO-${id}`, steps[step], day(at), ["Bench 1", "Saw", "Paint line"][step % 3], people[at % 3]]))).toMatchObject({ resourceColumn: "Operator" }));
  it("a kind of resource is nobody, the name of who created it is", () =>
    expect(guessedCsvRoles(["target.gid", "created_at", "resource_subtype", "created_by.name"], rows((id, step, at) => [`${9000 + id}`, day(at), ["added", "assigned", "moved", "closed"][step], people[at % 3]]))).toMatchObject({ resourceColumn: "created_by.name" }));
  it("Unix times that say when a step ended go before when it began", () =>
    expect(guessedCsvRoles(["run", "name", "startTs", "endTs"], rows((id, step, at) => [`p${id}`, steps[step], `${START + at * HOUR}`, `${START + at * HOUR + 60_000}`]))).toMatchObject({ timestampColumn: "endTs" }));
});
