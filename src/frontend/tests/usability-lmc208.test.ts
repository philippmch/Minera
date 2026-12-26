// Round LM-C208: a declined case is over by that, what each step adds to a cost is told in one line, "straight on" where others come to it later, and logs where each case has a path of its own.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns, durationStandOuts } from "../src/attribute-breakdown";
import { endGrouping, partGroupingSlices } from "../src/case-groups";
import { runningCaseSlices } from "../src/case-target";
import { casesOfLogSlices } from "../src/flat-cases";
import { goesLater, nextStepSlices } from "../src/next-steps";
import { numberLine, numberSentence, numberStandOutSlices, numberStandOutTable } from "../src/numbers-by-value";
import { caseEndingSlices } from "../src/open-cases";
import { plainText } from "../src/log-parts";
import { inShort } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { saidOverSlices, saysOver } from "../src/said-over";
import { shareChangeCases, shareChangeSentence, type ShareChange } from "../src/share-changes";
import { wholly } from "../src/slices";
import { tellsWhenStarted } from "../src/when-started";
import type { MineraExport, Trace } from "../src/types";

/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const HOUR = 3_600_000, START = Date.UTC(2026, 0, 5, 8);
const trace = (id: string, attributes: Record<string, string>, steps: readonly number[], took: () => number, begin: number) => {
  let time = begin;
  return { case_id: id, attributes, events: steps.map((activity) => ({ activity, timestamp: new Date(time += took() * HOUR).toISOString(), attributes: {} })) };
};

describe("a step whose name says that a case is over", () => {
  it("is known in many languages, and not where it is asked for or taken back", () => {
    expect(["A_DECLINED", "O_CANCELLED", "Application rejected", "orderCancelled", "Antrag abgelehnt", "Storniert", "Demande refusée", "Solicitud rechazada", "Respinta", "Pedido cancelado", "Afgewezen"].filter((name) => !saysOver(name))).toEqual([]);
    expect(["Cancellation requested", "Not declined", "Reopened after rejection", "A_ACCEPTED", "Decision", "Teilweise storniert", "Paid"].filter(saysOver)).toEqual([]);
  });

  const names = ["Submitted", "Call", "Declined", "Offer", "Approved", "Call closed", "Refund paid"];
  /** The step each path is over with, -1 where its last step says it. */
  const over = (paths: readonly number[][]) => wholly(saidOverSlices({ cases: paths.length, names, length: (index) => paths[index].length, step: (index, at) => paths[index][at] }));
  const many = (count: number, path: number[]) => Array.from({ length: count }, () => path);
  it("ends the case though the call is closed after it", () => {
    const found = over([...many(30, [0, 1, 2, 5]), ...many(20, [0, 2]), ...many(50, [0, 1, 3, 5, 4])]);
    expect([found?.[0], found?.[30], found?.[60]]).toEqual([2, 2, -1]);
  });
  it("does not where the case then goes on, or gets something of its own", () => {
    // Sent in again after it, as often as not.
    expect(over([...many(30, [0, 2, 0, 1, 3, 4]), ...many(30, [0, 2]), ...many(50, [0, 1, 3, 4])])).toBeNull();
    // The money goes back: that is where these end.
    expect(over([...many(30, [0, 1, 2, 6]), ...many(20, [0, 2]), ...many(50, [0, 1, 3, 4])])).toBeNull();
    // Put right and approved after all, without a step that says so.
    expect(over([...many(30, [0, 1, 2, 4]), ...many(20, [0, 2]), ...many(50, [0, 1, 3, 4])])).toBeNull();
    // Hardly ever the last one, and too few to tell.
    expect(over([...many(60, [0, 1, 2, 5]), ...many(50, [0, 1, 3, 5, 4])])).toBeNull();
    expect(over([...many(5, [0, 2]), ...many(50, [0, 1, 3, 4])])).toBeNull();
  });

  /** Applications: half are declined, most of them during a call that is closed after it; `left` of the others never get an answer. */
  const applications = (left: number): Trace[] => {
    const roll = dice(208);
    return Array.from({ length: 1200 }, (_, index) => {
      const declined = index % 2 === 0;
      return trace(`A${index}`, {}, declined ? roll() < 0.6 ? [0, 1, 2, 5] : [0, 2] : index % 100 < left ? [0, 1, 5] : [0, 1, 5, 3, 4], () => 5 + 20 * roll(), START + index * HOUR);
    }) as unknown as Trace[];
  };
  it("leaves no declined one among those that stop early or still run", () => {
    const traces = applications(6), stopped = wholly(caseEndingSlices(traces, names)).stopped?.ids ?? [];
    expect(stopped.length).toBeGreaterThan(25);
    expect(stopped.filter((id) => Number(id.slice(1)) % 2 === 0)).toEqual([]);
    const running = wholly(runningCaseSlices(wholly(casesOfLogSlices(traces, names))));
    expect([...running.subarray(0, 1000)].filter((state, index) => state && index % 2 === 0)).toEqual([]);
  });
  it("is what Compare says these cases end with", () => {
    const traces = applications(0), table = wholly(casesOfLogSlices(traces, names)), grouping = endGrouping(table, new Uint8Array(traces.length))!;
    expect(grouping.groups.map(({ name }) => name.short).sort()).toEqual(["Approved", "Declined"]);
  });
});

describe("what each step adds to a cost", () => {
  const names = ["Received", "Part ordered", "Repaired", "Second repair", "Paid", "Tested"];
  /** Repairs: 90 EUR, 120 more with a part, 80 with a second repair; or 40 each time one is tested. */
  const repairs = (column: string, tests = false): Trace[] => {
    const roll = dice(41);
    return Array.from({ length: 1500 }, (_, index) => {
      const part = roll() < 0.4, again = roll() < 0.2, times = tests ? 1 + Math.floor(3 * roll()) : 0;
      const cost = (90 + (part ? 120 : 0) + (again ? 80 : 0) + 40 * times) * (0.95 + 0.1 * roll());
      return trace(`R${index}`, { [column]: cost.toFixed(2) }, [0, ...(part ? [1] : []), 2, ...(again ? [3] : []), ...Array(times).fill(5), 4], () => 5 + 20 * roll(), START + index * HOUR);
    }) as unknown as Trace[];
  };
  const found = (traces: Trace[]) => wholly(numberStandOutSlices(traces, attributeBreakdowns(traces), names)).filter(({ name }) => /Cost/u.test(name));
  it("is told in one line, by what they add together", () => {
    const [item, ...rest] = found(repairs("Cost (EUR)"));
    expect(rest).toEqual([]);
    expect(plainText(numberSentence(item))).toBe("“Part ordered” adds about 120 EUR to the Cost of a case, and “Second repair” 80 EUR.");
    expect(plainText(numberLine(item))).toMatch(/^“Part ordered” adds about 120 EUR \(\d+ cases\) to the Cost of a case, and “Second repair” 80 EUR \(\d+ cases\)$/u);
    expect((numberStandOutTable([item]).rows as unknown[][]).map((row) => [row[1], row[4]])).toEqual([["going through “Part ordered”", "adds"], ["going through “Second repair”", "adds"]]);
  });
  it("counts each time where a step is done more than once", () => {
    const [item] = found(repairs("Cost (EUR)", true)), tested = item.adds!.find(({ name }) => name === "Tested")!;
    expect(tested.each).toBe(true);
    expect(Math.round(tested.amount / 5) * 5).toBe(40);
  });
  it("keeps the cases that go through the first of them", () => {
    const traces = repairs("Cost (EUR)"), [item] = found(traces);
    expect([...item.ids]).toEqual(traces.flatMap(({ events }, index) => events.some(({ activity }) => activity === 1) ? [index] : []));
  });
});

describe("where cases go on to", () => {
  const names = ["Notice", "Penalty", "Payment", "Closed"];
  const share = (paths: [number, number[]][]) => {
    const traces = paths.flatMap(([count, path], part) => Array.from({ length: count }, (_, index) => trace(`${part}-${index}`, {}, path, () => 1, START + index * HOUR))) as unknown as Trace[];
    const table = wholly(casesOfLogSlices(traces, names));
    return wholly(nextStepSlices(table, Uint8Array.from(traces, (_, index) => index % 2 + 1))).find(({ from, to }) => from === 0 && to === 2)!;
  };
  it("is straight on where others get there by way of another step", () => {
    expect(share([[200, [0, 1, 2]], [100, [0, 2]], [100, [0, 1, 3]]]).straight).toBe(true);
    expect(share([[200, [0, 1, 3]], [100, [0, 2]]]).straight).toBeUndefined();
    expect([goesLater(0.01, 0.23), goesLater(0.5, 0.55), goesLater(0.01, 0.03)]).toEqual([true, false, false]);
  });
  it("is said so", () => {
    const change = (straight?: true) => ({ deed: { kind: "next", after: 0, step: 2, ...(straight ? { straight } : {}) }, group: null, since: "2025-07", at: 6, cases: [1000, 1000], held: [300, 5], periods: 12 }) as unknown as ShareChange;
    expect(plainText(shareChangeSentence(change(true), names))).toContain("go straight on to “Payment”");
    expect(plainText(shareChangeSentence(change(), names))).toContain("go on to “Payment”");
    expect(shareChangeCases(change(true), names)).toContain("not going straight on from “Notice” to “Payment”");
  });
});

describe("a log where each case has a path of its own", () => {
  const names = ["A", "B", "C", "D", "E", "F", "G"].map((letter) => `Step ${letter}`);
  const lines = (paths: number[][]) => {
    const traces = paths.map((path, index) => trace(`P${index}`, {}, path, () => 3, START + index * HOUR)) as unknown as Trace[], counts = new Map<string, number>();
    for (const path of paths) counts.set(path.join(), (counts.get(path.join()) ?? 0) + 1);
    const variants = [...counts].sort((a, b) => b[1] - a[1]).map(([path, count]) => ({ activities: path.split(",").map(Number), count }));
    const data = { trace_count: traces.length, event_count: paths.flat().length, activities: names.map((name) => ({ name })), variants } as unknown as MineraExport;
    return inShort(wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null }))).shown.map(({ text }) => plainText(text)).join("\n");
  };
  it("says so instead of calling a path of 2% the most common one", () => {
    const roll = dice(3), paths = Array.from({ length: 96 }, () => { const left = [1, 2, 3, 4, 5], path = [0]; while (left.length) path.push(...left.splice(Math.floor(roll() * left.length), 1)); return [...path, 6]; });
    const own = lines([...paths, ...paths.slice(0, 4)]);
    expect(own).toMatch(/Most cases take a path of their own: \d+ different ones for 100 cases, and no more than \d take the same\./u);
    expect(own).not.toContain("the most common path");
    expect(lines(Array.from({ length: 100 }, (_, index) => index % 4 ? [0, 1, 6] : [0, 2, 6]))).toContain("the most common path");
  });
});

describe("a date that only says when a case started", () => {
  const roll = dice(16), days = Array.from({ length: 1200 }, (_, index) => index / 3), monthOf = (day: number) => Math.floor(day / 30);
  it("is known by its months, and one long before is not", () => {
    const due = days.map((day) => monthOf(day + 20 + 20 * roll())), since = days.map(() => Math.floor(40 * roll())), start = (index: number) => days[index];
    expect(tellsWhenStarted(days.length, (index) => due[index], start)).toBe(true);
    expect(tellsWhenStarted(days.length, (index) => since[index], start)).toBe(false);
    expect(tellsWhenStarted(days.length, () => -1, start)).toBe(false);
    expect(tellsWhenStarted(days.length, () => 0, start)).toBe(false);
  });
  /** Permits that took three times as long until the summer; or those of customers since before 2020. */
  const permits = (slow: (day: number, year: number) => boolean) => {
    const roll = dice(61);
    return days.map((day, index) => {
      const year = 2012 + Math.floor(12 * roll()), took = () => (slow(day, year) ? 60 : 20) * (0.7 + 0.6 * roll()), begin = START + day * 24 * HOUR;
      const due = (after: number) => new Date(begin + (after + 10 * roll()) * 24 * HOUR).toISOString().slice(0, 10);
      return trace(`D${index}`, { Deadline: due(40), "To be checked by": due(15), "Customer since": `${year}-0${1 + Math.floor(9 * roll())}-15` }, [0, 1, 2], took, begin);
    }) as unknown as Trace[];
  };
  const keys = (traces: Trace[]) => durationStandOuts(traces, attributeBreakdowns(traces), ["Asked", "Checked", "Granted"]).map(({ key }) => key);
  it("is told once, by one of the dates", () => {
    expect(new Set(keys(permits((day) => day < 180))).size).toBe(1);
    expect(new Set(keys(permits((_, year) => year < 2016)))).toEqual(new Set(["Customer since"]));
  });
});

describe("cases with a step that has no value", () => {
  it("are no part of a log, those without one of their own are said to be", () => {
    const roll = dice(4), traces = Array.from({ length: 300 }, (_, index) => { const one = trace(`E${index}`, { Region: index % 3 ? "North" : "EMPTY" }, [0, 1, 2], () => 3, START + index * HOUR); return { ...one, events: one.events.map((event, at) => ({ ...event, attributes: { Team: at === 1 && index % 5 ? "EMPTY" : roll() < 0.5 ? "Desk" : "Field" } })) }; }) as unknown as Trace[];
    const parts = wholly(partGroupingSlices(traces, wholly(casesOfLogSlices(traces, ["Asked", "Checked", "Granted"])), attributeBreakdowns(traces)));
    const teams = parts.find(({ label }) => label === "Team")!, words = parts.flatMap(({ groups }) => groups.map(({ name }) => name.words));
    expect(teams.groups.map(({ id }) => id).sort()).toEqual(["Desk", "Field"]);
    for (const index of [0, 1, 7]) { const places: number[] = []; teams.placesOf!(index, (place) => places.push(place)); expect(places.sort()).toEqual(teams.groups.flatMap(({ holds }, at) => holds(index) ? [at] : [])); }
    expect(words.filter((text) => /EMPTY/u.test(text))).toEqual([]);
    expect(words).toContain("cases without Region");
  });
});
