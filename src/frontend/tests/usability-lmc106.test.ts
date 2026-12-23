// Round LM-C106: where longer waits and higher amounts come from, every amount a log has, and the team as who did a step.
import { describe, expect, it } from "vitest";

import { attributeBreakdowns, durationStandOuts, requestTest, stepStandOuts } from "../src/attribute-breakdown";
import { chosenAmount } from "../src/case-amounts";
import { compareSlices, comparisonSentences } from "../src/compare";
import { guessCsvRoles } from "../src/csv-column-guess";
import { casesOfLogSlices } from "../src/flat-cases";
import { changeTables, logChangeSlices } from "../src/log-changes";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { logCasesSlices, periodOverviewSlices } from "../src/over-time";
import { shareText } from "../src/share-words";
import { wholly } from "../src/slices";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import { findStartSource } from "../src/step-durations";
import type { Trace } from "../src/types";
import { valueChangeSentence } from "../src/value-changes";

const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2025, 0, 1, 8), NAMES = ["Ordered", "Sent", "Received", "Paid"];
/** A number between 0 and 1 for each order, spread evenly. */
const spread = (i: number, by = 37) => (i * by + Math.floor(i / 4) * 11) % 100 / 100;

interface Order { i: number; late: boolean; far: boolean; }
/** Four orders a day for 300 days, 20% of them from far away and 50% from July on; the days between their steps and what else is known of them. */
const orders = (days: (at: Order) => number[], more: (at: Order) => Record<string, string>) => Array.from({ length: 1200 }, (_, i) => {
  const day = Math.floor(i / 4), late = day >= 181, own = { i, late, far: spread(i, 53) < (late ? 0.5 : 0.2) };
  let at = START + day * DAY + (i % 4) * HOUR;
  return { case_id: `P-${i}`, attributes: { Region: own.far ? "Asia" : spread(i, 71) < 0.5 ? "North" : "South", ...more(own) }, events: days(own).map((wait, activity) => { at += wait * DAY; return { activity, timestamp: new Date(at).toISOString(), attributes: {} }; }) };
}) as unknown as Trace[];
const read = (traces: Trace[]) => {
  const cases = wholly(logCasesSlices(traces, NAMES)), periods = wholly(periodOverviewSlices(cases, UTC_CLOCK, calendarSeconds));
  return { periods, changes: wholly(logChangeSlices(traces, cases, attributeBreakdowns(traces), UTC_CLOCK, calendarSeconds, [], [], chosenAmount(cases.table.amounts, []), periods)) };
};
const said = (change: Parameters<typeof valueChangeSentence>[0]) => plainText(valueChangeSentence(change, NAMES, longDuration));
const value = (i: number) => 1000 + Math.round(9000 * spread(i, 41)), freight = ({ i, far }: Order) => far ? 300 + Math.round(200 * spread(i, 17)) : 50 + Math.round(60 * spread(i, 17));

describe("round LM-C106: where a longer wait and a higher amount come from", () => {
  it("names the cases there are more of behind a wait the durations do not show", () => {
    // Goods from far away take six days longer to come, and are paid as much sooner: the orders take as long as before.
    const { periods, changes } = read(orders(({ i, far }) => [0, 1, far ? 10 + spread(i) : 4 + spread(i), far ? 14 : 20], () => ({})));
    expect(periods?.change ?? null).toBeNull();
    const waits = changes.times.filter(({ value }) => value.kind === "time" && value.from === 1 && value.to === 2);
    expect(waits).toHaveLength(1);
    expect(said(waits[0])).toMatch(/ typically spend .* between “Sent” and “Received”, .* before\..* That comes from more cases with Region “Asia”\.$/);
  });

  it("does not name them where the wait grew for every case", () => {
    const { changes } = read(orders(({ i, late }) => [0, 1, (late ? 8 : 4) + spread(i), late ? 16 : 20], () => ({})));
    expect(changes.times.length).toBeGreaterThan(0);
    for (const change of changes.times) expect(change.origins).toBeUndefined();
  });

  it("looks at every amount, not only the one that is added up", () => {
    const { periods, changes } = read(orders(({ i }) => [0, 1, 4 + spread(i), 20], (at) => ({ "Order value": String(value(at.i)), "Freight cost": String(freight(at)) })));
    expect(changes.amounts.map(said)).toEqual([expect.stringMatching(/^Since Jul 2025 the Freight cost of a case is typically .* higher: .* That comes from more cases with Region “Asia”\.$/)]);
    // The ranges of an amount are no kinds of cases beside that, and no findings of their own.
    expect(changes.kinds.map(({ deed }) => deed.kind === "of" && deed.group.name.words)).toEqual(["cases with Region “Asia”"]);
    expect([...changes.steps, ...changes.parts, ...changes.times]).toEqual([]);
    expect(changeTables(periods, changes, NAMES, longDuration)[0].columns.map(({ header }) => header)).toContain("Freight cost before");
  });

  it("tells two amounts that go together once", () => {
    const { changes } = read(orders(({ i }) => [0, 1, 4 + spread(i), 20], ({ i, late }) => { const worth = value(i) * (late ? 2 : 1); return { "Order value": String(worth), "Invoice value": String(Math.round(worth * (1 + spread(i, 13) / 10))) }; }));
    expect(changes.amounts).toHaveLength(1);
    expect(said(changes.amounts[0])).toMatch(/^Since Jul 2025 the (Order|Invoice) value of a case is typically .* higher: .* The (Order|Invoice) value is higher too\.$/);
    expect(changes.amounts[0].origins).toBeUndefined();
  });
});

describe("round LM-C106: columns of more exports", () => {
  const rows = (cells: (id: number, step: number) => string[], steps = 4) => Array.from({ length: 12 * steps }, (_, at) => cells(Math.floor(at / steps), at % steps));
  const day = (id: number, step: number) => `2025-03-${String(1 + id + step).padStart(2, "0")} 0${step + 1}:15`;
  const STEPS = ["Plan", "Isolate", "Repair", "Release"], TEAMS = ["Planning", "Crew A", "Crew B", "Quality"];

  it("takes the team as who did a step where no person is named", () => {
    for (const name of ["Crew", "Team", "Department", "Abteilung", "Assignment group"]) expect(guessCsvRoles(["Work Order", "Operation", name, "Finished"], rows((id, step) => [`WO-${id}`, STEPS[step], TEAMS[step], day(id, step)])).resourceColumn).toBe(name);
  });

  it("leaves a team that stays through each case, a group of goods and a team beside a person", () => {
    const guess = (name: string, cell: (id: number, step: number) => string, more: string[] = []) => guessCsvRoles(["Work Order", "Operation", name, "Finished", ...more], rows((id, step) => [`WO-${id}`, STEPS[step], cell(id, step), day(id, step), ...more.map(() => ["Ann Bell", "Bo Carr"][(id + step) % 2])])).resourceColumn;
    expect(guess("Team", (id) => TEAMS[id % 4])).toBeUndefined();
    expect(guess("Material group", (_, step) => TEAMS[step])).toBeUndefined();
    expect(guess("Team", (_, step) => TEAMS[step], ["Employee"])).toBe("Employee");
  });

  it("takes the station a product was tested at for the step, not that it passed", () => {
    expect(guessCsvRoles(["SerialNumber", "WorkCenter", "MoveOutTime", "Result"], rows((id, step) => [`SN${1000 + id}`, ["SMT", "AOI", "ICT", "PACK"][step], day(id, step), (id + step) % 3 ? "PASS" : "FAIL"])).activityColumn).toBe("WorkCenter");
    expect(guessCsvRoles(["INVOCATION_ID", "NODE_NAME", "STATUS", "COMPLETED_AT"], rows((id, step) => [`run-${1000 + id}`, ["stg_orders", "stg_items", "fct_sales", "dim_dates"][step], (id + step) % 3 ? "success" : "error", day(id, step)])).activityColumn).toBe("NODE_NAME");
  });

  it("reads a Dutch insurer's steps with their start and end", () => {
    expect(guessCsvRoles(["Schadenummer", "Processtap", "Gestart op", "Afgerond op", "Team"], rows((id, step) => [`S${1000 + id}`, ["Melding", "Beoordeling", "Akkoord", "Betaling"][step], day(id, step), day(id, step).replace(":15", ":45"), TEAMS[step]])))
      .toMatchObject({ caseColumn: "Schadenummer", activityColumn: "Processtap", timestampColumn: "Afgerond op", resourceColumn: "Team" });
  });
});

describe("round LM-C106: one line for what is one finding", () => {
  it("tells months that follow each other together, and keeps them all", () => {
    // Orders to be delivered in May, June and July take ten days longer than the others.
    const traces = Array.from({ length: 1200 }, (_, i) => {
      const at = START + Math.floor(i / 4) * DAY, due = new Date(at + 20 * DAY).toISOString().slice(0, 10), slow = due >= "2025-05-01" && due < "2025-08-01";
      return { case_id: `P-${i}`, attributes: { "Requested delivery": due }, events: [0, (slow ? 20 : 10) + spread(i)].map((days, activity) => ({ activity, timestamp: new Date(at + days * DAY).toISOString(), attributes: {} })) };
    }) as unknown as Trace[];
    const breakdowns = attributeBreakdowns(traces), found = durationStandOuts(traces, breakdowns, NAMES), months = found.filter(({ key }) => key === "Requested delivery");
    expect(months.map(({ label }) => label)).toEqual(["Requested delivery in May 2025 to July 2025"]);
    const held = traces.filter(requestTest({ key: months[0].key, level: months[0].level, row: months[0].row }));
    expect(held).toHaveLength(months[0].cases);
    expect(held.every(({ attributes }) => attributes!["Requested delivery"]!.startsWith("2025-05") || /^2025-0[67]/.test(attributes!["Requested delivery"]!))).toBe(true);
  });

  it("names the cases that go back to a step once, by the step that is only theirs", () => {
    // Every fifth order is sent back once it is paid, and goes through "Received" and "Paid" again.
    const traces = orders(({ i }) => [0, 1, 4 + spread(i), 20], () => ({})).map((trace, i) => i % 5 ? trace : { ...trace, events: [...trace.events, ...[4, 2, 3].map((activity, at) => ({ activity, timestamp: new Date(Date.parse(trace.events[3].timestamp!) + (at + 1) * 4 * DAY).toISOString(), attributes: {} }))] }) as Trace[];
    const names = [...NAMES, "Reopened"], [item, ...others] = stepStandOuts(traces, names);
    expect(others).toEqual([]);
    expect(item).toMatchObject({ kind: "through", label: "through “Reopened”", cases: 240 });
    expect([...item.also!].sort()).toEqual(["“Paid” more than once", "“Received” more than once"]);
    // The orders sent back and a few more, against the others.
    const sides = Uint8Array.from(traces, (_, i) => i % 5 && i % 7 ? 2 : 1), compared = wholly(compareSlices(wholly(casesOfLogSlices(traces, names)), sides, calendarSeconds))!;
    const said = comparisonSentences(compared, [{ words: "slow orders", short: "Slow" }, { words: "the other orders", short: "Others" }], { duration: longDuration, share: shareText }).map(plainText).filter((line) => /of them (go through|do)/.test(line));
    expect(said).toEqual([expect.stringMatching(/of them go through “Reopened”/)]);
  });

  it("takes no column for the steps' starts that repeats their times", () => {
    const log = (minutes: number) => [{ case_id: "1", attributes: {}, events: [8, 9, 10].map((hour, activity) => ({ activity, timestamp: `2025-03-01T${String(hour).padStart(2, "0")}:30:00`, attributes: { created_at: `2025-03-01T${String(hour).padStart(2, "0")}:${30 - minutes}:00` } })) }] as unknown as Trace[];
    expect(findStartSource(log(0))).toBeNull();
    expect(findStartSource(log(10))).toMatchObject({ kind: "column", key: "created_at" });
  });
});
