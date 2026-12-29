// Round LM-C277: things lent out and returned, dates promised to a customer, rounds a log's end cuts off, routes called by numbers, cases that may still go on, and what was done to everybody on one day.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { allAtOnceSlices } from "../src/all-at-once";
import { AllAtOnceNote } from "../src/components/AllAtOnceNote";
import { guessCsvRoles, plannedColumnName } from "../src/csv-column-guess";
import { lentOut } from "../src/csv-lent-out";
import { decidedSlices } from "../src/decided-cases";
import { flatCaseSlices } from "../src/flat-cases";
import { UTC_CLOCK } from "../src/log-clock";
import { roundSlices } from "../src/log-rounds";
import { namesCases } from "../src/restarted-numbers";
import { wholly } from "../src/slices";
import type { Trace } from "../src/types";

/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2025, 0, 6, 9);
const iso = (time: number) => new Date(time).toISOString(), plain = (time: number) => iso(time).slice(0, 19).replace("T", " ");
type Step = readonly [name: string, at: number];
function logOf(cases: readonly (readonly Step[])[], attributes: (index: number) => Record<string, string> = () => ({}), id: (index: number) => string = (index) => `C${index}`) {
  const names = [...new Set(cases.flatMap((steps) => steps.map(([name]) => name)))];
  return { names, traces: cases.map((steps, index) => ({ case_id: id(index), attributes: {}, events: [...steps].sort((a, b) => a[1] - b[1]).map(([name, at]) => ({ activity: names.indexOf(name), timestamp: iso(at), attributes: attributes(index) })) })) as unknown as Trace[] };
}

describe("round LM-C277: a list of what is lent out and returned", () => {
  /** 60 books, lent out and returned in turns by 40 readers in two branches. */
  const rowsOf = (out: string, back: string, extra?: string) => {
    const luck = dice(5), rows: { at: number; row: string[] }[] = [];
    for (let book = 0; book < 60; book++) for (let at = START + luck() * 20 * DAY, turn = 0; turn < 3; turn++) {
      const reader = String(10_001 + Math.floor(luck() * 40)), row = (kind: string, time: number) => rows.push({ at: time, row: [`3190${4_000 + book}`, book % 2 ? "Riverside" : "Central", kind, plain(time), kind === back ? "" : reader] });
      row(out, at); if (extra && luck() < 0.4) row(extra, at + 9 * DAY);
      row(back, at += (12 + luck() * 8) * DAY); at += luck() * 9 * DAY;
    }
    return rows.sort((a, b) => a.at - b.at).map(({ row }) => row);
  };
  it("is read by the thing, with what was done as the step, and not by its readers", () => {
    const names = ["barcode", "branch", "type", "datetime", "borrowernumber"];
    expect(guessCsvRoles(names, rowsOf("issue", "return", "renew"))).toMatchObject({ caseColumn: "barcode", activityColumn: "type", timestampColumn: "datetime" });
  });
  it("in other words and languages as well", () => {
    for (const [out, back] of [["Checked out", "Checked in"], ["Ausleihe", "Rückgabe"], ["Prêt", "Retour"], ["Uitgeleend", "Teruggebracht"]])
      expect(lentOut(["Item", "Site", "Action", "Time", "User"], rowsOf(out, back), (index) => index === 3), out).toEqual({ thing: "Item", action: "Action" });
  });
  it("is not made of a shop's returns, where nothing goes out and back in turns", () => {
    const rows = Array.from({ length: 60 }, (_, at) => [`O${Math.floor(at / 3)}`, ["Ordered", "Shipped", "Returned"][at % 3], plain(START + at * HOUR)]);
    expect(lentOut(["Order", "Status", "Time"], rows, (index) => index === 2)).toBeNull();
  });
});

describe("round LM-C277: the day something is promised for", () => {
  it("is a deadline and no step", () => {
    for (const name of ["Promised for", "Promise date", "Needed by", "Wanted on", "Zugesagt für", "Beloofd op"]) expect(plannedColumnName(name), name).toBe(true);
    for (const name of ["Ready on", "Collected on", "Ordered on"]) expect(plannedColumnName(name), name).toBe(false);
  });
});

describe("round LM-C277: rounds that the end of the log cuts off", () => {
  const books = (last: string) => {
    const luck = dice(11);
    return Array.from({ length: 80 }, (_, book) => {
      const steps: Step[] = []; let at = START + luck() * 20 * DAY;
      for (let turn = 0; turn < 7; turn++) { steps.push(["issue", at]); if (luck() < 0.3) steps.push(["renew", at + 7 * DAY]); steps.push(["return", at + 12 * DAY]); if (luck() < 0.95) steps.push(["shelve", at + 13 * DAY]); at += (20 + luck() * 20) * DAY; }
      if (book % 5 < 2) steps.push(["issue", at], [last, at + 7 * DAY]);
      return steps;
    });
  };
  const starts = (cases: readonly (readonly Step[])[]) => { const { names, traces } = logOf(cases); return wholly(roundSlices(traces, names))?.starts.map(({ step }) => names[step]) ?? []; };
  it("are rounds all the same: a book last renewed is still out", () => { expect(starts(books("renew"))).toContain("issue"); });
  it("while a step that comes at the end only is the case's own", () => { expect(starts(books("written off"))).toEqual([]); });
});

describe("round LM-C277: numbers that name a few routes", () => {
  const named = (values: readonly string[]) => { const { traces } = logOf(values.map((_, index) => [["Start", START + index * HOUR], ["Done", START + (index + 1) * HOUR]]), (index) => ({ Nr: values[index] }), (index) => `${values[index]} ${plain(START + index * HOUR).slice(0, 16)}`); return namesCases(traces, "Nr"); };
  const number = (at: number) => `R${String(at).padStart(2, "0")}`;
  it("are told of like any other column", () => { expect(named(Array.from({ length: 600 }, (_, at) => number(1 + at % 12)))).toBe(false); });
  it("while numbers handed out from 1 each morning are the cases' names", () => {
    const luck = dice(3);
    expect(named(Array.from({ length: 30 }, () => Array.from({ length: 15 + Math.floor(luck() * 20) }, (_, at) => number(at + 1))).flat())).toBe(true);
  });
});

describe("round LM-C277: cases that may still go on", () => {
  it("count as open for as long as others took to go on from the same step", () => {
    // Half of the members cancel, up to 100 days after their induction; the others go on training.
    const cases = Array.from({ length: 200 }, (_, at): Step[] => [["Joined", START + at * HOUR], ["Induction", START + at * HOUR + DAY], ...(at % 2 ? [["Cancelled", START + at * HOUR + DAY + (at / 2) * DAY] as const] : [])]);
    cases.push([["Joined", START + 300 * DAY]]);
    const { names, traces } = logOf(cases), table = wholly(flatCaseSlices(traces, names)), cancelled = names.indexOf("Cancelled");
    const decided = wholly(decidedSlices(table, cases.map((steps, at) => at === 200 ? -1 : steps.length === 3 ? 0 : 1), 2));
    const after = (at: number) => (decided[at] - (START + at * HOUR + DAY)) / DAY;
    expect(cancelled).toBeGreaterThan(0);
    expect(after(21)).toBeCloseTo(10.5, 5);
    expect(after(20)).toBeGreaterThan(90);
    expect(after(20)).toBeLessThanOrEqual(100);
    expect(decided[200]).toBeNaN();
  });
});

describe("round LM-C277: what was done to everybody on one day", () => {
  const RISE = START + 200 * DAY;
  /** Members who join over 300 days; `rise`: when each has the price rise, or null. */
  const members = (rise: (luck: () => number, joined: number, at: number) => number | null) => {
    const luck = dice(17);
    return logOf(Array.from({ length: 900 }, (): Step[] => {
      const joined = START + luck() * 300 * DAY, steps: Step[] = [["Joined", joined]]; let at = joined;
      for (const [name, part] of [["Induction", 0.7], ["Class booked", 0.6], ["Frozen", 0.4], ["Cancelled", 0.5]] as const) if (luck() < part) steps.push([name, at += (5 + luck() * 60) * DAY]);
      const on = rise(luck, joined, at); if (on !== null) steps.push(["Price changed", on]);
      return steps;
    }));
  };
  const found = ({ names, traces }: ReturnType<typeof logOf>) => { const got = wholly(allAtOnceSlices(wholly(flatCaseSlices(traces, names)), UTC_CLOCK)); return got && { ...got, step: names[got.step] }; };
  it("is found with its day, whatever the cases had come to", () => {
    const log = members((luck, joined) => joined < RISE ? RISE + luck() * HOUR : null), got = found(log)!;
    expect(got).toMatchObject({ step: "Price changed", day: new Date(RISE).toISOString().slice(0, 10) });
    expect(got.cases).toBe(log.traces.filter(({ events }) => events.some(({ activity }) => log.names[activity as unknown as number] === "Price changed")).length);
  });
  it("is not a step that comes on many days", () => { expect(found(members((luck, joined) => joined + luck() * 90 * DAY))).toBeNull(); });
  it("nor one that cases come to in turn, after the step before it", () => {
    const luck = dice(23);
    expect(found(logOf(Array.from({ length: 400 }, (): Step[] => { const at = START + luck() * 150 * DAY; return [["Applied", at], ["Checked", at + DAY], ["Exam", RISE], ["Result", RISE + (3 + luck() * 9) * DAY]]; })))).toBeNull();
  });
  it("is said with a button that leaves it out", () => {
    const html = renderToStaticMarkup(createElement(AllAtOnceNote, { found: { step: 1, day: "2025-09-01", cases: 2203 }, name: "Price changed", onDropSteps: () => {} }));
    expect(html).toContain("“Price changed” came to 2,203 cases on one day, 1 Sep 2025");
    expect(html).toContain("Leave this step out");
  });
});
