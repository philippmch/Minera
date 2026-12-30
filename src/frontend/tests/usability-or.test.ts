// Round OR: a big log's amounts are counted as the numbers they are, not as a million texts.
import { afterEach, describe, expect, it } from "vitest";
import { caseOrderSlices, caseSearchIndex, compareCaseIds } from "../src/app-logic";
import { logColumnsText } from "../src/components/LogColumnsLine";
import { guessCsvRoles, peopleColumn } from "../src/csv-column-guess";
import { attributeBreakdownSlices } from "../src/attribute-breakdown";
import { amountsOfLogSlices, chosenAmount } from "../src/case-amounts";
import { fileWithMilestoneSteps, withMilestoneSteps, type MilestonePlan, type RowsAgain } from "../src/csv-milestones";
import { helpersAhead, helpersFor, askAhead, columnsByPage, useFindingHelpers } from "../src/finding-help";
import { leanLog } from "../src/lean-cases";
import { logClock } from "../src/log-clock";
import { CompactCases } from "../src/mine-traces";
import { PlainNumbers, plainText } from "../src/plain-numbers";
import { wholly } from "../src/slices";
import { calendarSeconds } from "../src/calendar-seconds";
import { helperAnswers } from "../src/table-jobs";
import { useHelpers, type HelperThread } from "../src/table-work";
import type { Trace } from "../src/types";

const random = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
type Next = () => number;
/** What a column holds at an event, by its row, its case and its place there. */
type Holds = (next: Next, row: number, index: number, at: number) => string | null;
const cents = (next: Next, up = 5_000) => (next() * up - up / 5).toFixed(2);
/** Columns with more numbers than are numbered while a log is read; `amounts`: those read as numbers. */
const COLUMNS: Record<string, { holds: Holds; amounts: boolean }> = {
  "Amount": { amounts: true, holds: (next) => cents(next).replace("-0.00", "0.00") },
  "Balance": { amounts: true, holds: (next) => next() < 0.05 ? null : `${Number(cents(next, 900_000))}` },
  "Income": { amounts: true, holds: (next) => next() < 0.2 ? "0" : `${40_000 + Math.floor(next() * 90_000)}` },
  "Units": { amounts: true, holds: (next) => `${Math.floor(next() ** 4 * 200_000)}` },
  "Counter": { amounts: true, holds: (_, row, _index, at) => `${1_000_000 + row * 7 - at * 40}` },
  "Customer": { amounts: true, holds: (next) => `${Math.floor(next() * 15_000)}` },
  "Reading": { amounts: true, holds: (_, row) => `${row}.5` },
  "Due": { amounts: true, holds: (next) => `20${10 + Math.floor(next() * 80)}${String(1 + Math.floor(next() * 12)).padStart(2, "0")}${String(1 + Math.floor(next() * 28)).padStart(2, "0")}` },
  "Cost": { amounts: false, holds: (next, row) => row === 23_000 ? "n/a" : cents(next) },
  "Fee": { amounts: false, holds: (next, row) => row % 2 ? cents(next) : `${Number(cents(next))}` },
  "Tax": { amounts: false, holds: (next, row) => row === 900 ? "-0" : `${Math.floor(next() * 90_000)}` },
  "Weight": { amounts: true, holds: (next, _, index) => next() < 0.3 ? "" : `${index}.25` },
};
const STEPS = 4, CASES = 11_000, LAYOUT = [...Object.keys(COLUMNS), "Site"];

function cases(seed: number, lean: boolean): Trace[] {
  const next = random(seed), events = CASES * STEPS, reader = new CompactCases(STEPS, { events, cases: CASES }, lean);
  const lines = Array.from({ length: CASES }, (_, index) => {
    let time = Date.UTC(2025, 0, 6) + index * 3_600_000;
    return JSON.stringify({ case_id: `C${index}`, events: Array.from({ length: STEPS }, (_, at) => [at, new Date(time += (1 + Math.floor(next() * 90)) * 600_000).toISOString(), null, null, 0, ...Object.values(COLUMNS).map(({ holds }) => holds(next, index * STEPS + at, index, at)), `Site ${index % 3}`]) });
  });
  reader.add(`{"family":"ANALYSIS_TRACES","source_id":"7","run_id":"0123456789abcdef","trace_count":${CASES},"event_count":${events},"shape":"compact","traces":[\n${[JSON.stringify({ columns: [LAYOUT] }), ...lines].join(",\n")}\n]}`);
  expect(reader.end()).toBe(true);
  reader.keep();
  return reader.traces!;
}

describe("a big log's amounts", () => {
  it("are broken down as their texts were, whatever they are and however they are written", () => {
    const lean = cases(5, true), whole = cases(5, false), log = leanLog(lean)!;
    for (const [key, { amounts }] of Object.entries(COLUMNS)) expect(log.amounts(key) !== null, key).toBe(amounts);
    const told = wholly(attributeBreakdownSlices(whole));
    expect(wholly(attributeBreakdownSlices(lean))).toEqual(told);
    expect(told.find(({ key }) => key === "Balance")!.values).toHaveLength(5);
    expect(told.find(({ key }) => key === "Income")!.unset).toBe(true);
    expect(told.find(({ key }) => key === "Customer")!.values).toEqual([]);
    expect(told.find(({ key }) => key === "Due")!.dates).toBe(true);
    // Added up, and one column alone.
    const activities = ["a", "b", "c", "d"], sums = wholly(amountsOfLogSlices(whole, activities));
    expect(wholly(amountsOfLogSlices(lean, activities))).toEqual(sums);
    const { values } = chosenAmount(sums)!;
    for (const key of ["Amount", "Income", "Customer", "Fee"]) expect(wholly(attributeBreakdownSlices(lean, { key, amounts: values })), key).toEqual(wholly(attributeBreakdownSlices(whole, { key, amounts: values })));
  }, 30_000);

  it("have one text each, or are not read as numbers", () => {
    const read = (...texts: string[]) => { const numbers = new PlainNumbers(), values = texts.map((text) => numbers.read(`x${text}y`, 1, text.length + 1)); return { values, alike: numbers.alike, texts: values.map((value) => plainText(value, numbers.decimals)) }; };
    for (const texts of [["0", "7", "-12", "123456789012345"], ["0.00", "-0.05", "1234567890123.45", "10.10"], ["0.1", "-3", "17.25", "0.007"], ["1234567890123456"], ["0.1234567890123456"]]) expect(read(...texts)).toEqual({ values: texts.map(Number), alike: true, texts });
    expect(read("1.5", "1.50").alike).toBe(false);
    expect(read("5", "5.0").alike).toBe(false);
    for (const text of ["", "-", "+3", "007", "-0", "-0.00", "1.", ".5", "1e5", "1,5", " 1", "1 ", "NaN", "12345678901234567", "0.12345678901234567", "1.2.3"]) expect(read(text).values, text).toEqual([NaN]);
  });
});

afterEach(() => { useHelpers(null); useFindingHelpers(null, { cores: 1 }); });

describe("a table of flights, a number and a day each", () => {
  let asked = 0;
  const helper = (): HelperThread => {
    const thread: HelperThread = { onmessage: null, onerror: null, onmessageerror: null, terminate() {}, postMessage(message) { asked++; answers(structuredClone(message)); } };
    const answers = helperAnswers((answer, handedOver) => { const sent = structuredClone(answer, { transfer: handedOver }); setTimeout(() => thread.onmessage?.({ data: sent } as MessageEvent), asked % 3 * 2); });
    return thread;
  };
  const plan: MilestonePlan = { caseColumn: "Flight", caseDay: "Day", caseName: "Case", steps: ["Left", "Landed"], days: ["Day", "Day"], dayFirst: false, stepName: "Activity", timeName: "Timestamp" };
  /** Numbers that come several times a day, rows that are there twice, days that come back at the end of the file, one row without a number and a blank line. */
  const flights = () => {
    const next = random(7), clock = (minutes: number) => `${String(Math.floor(minutes / 60) % 24).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`, rows: string[] = [];
    for (let row = 0; row < 60_000; row++) {
      const day = Math.floor(next() < 0.01 ? next() * 60 : row / 1_000), left = Math.floor(next() * 1_400);
      rows.push([new Date(Date.UTC(2024, 0, 1 + day)).toISOString().slice(0, 10), next() < 0.001 ? "" : `${100 + Math.floor(next() * 900)}`, next() < 0.02 ? "" : clock(left), next() < 0.02 ? "" : clock(left + 90), "a remark that fills the row, so that the table has several pieces, which are read by several threads at once"].join(","));
      if (next() < 0.01) rows.push(rows[Math.floor(next() * rows.length)]);
      if (row === 30_000) rows.push("");
    }
    return new File([["Day,Flight,Left,Landed,Remark", ...rows].join("\n") + "\n"], "flights.csv", { type: "text/csv" });
  };
  it("is written the same by several threads", async () => {
    const file = flights(), left: RowsAgain[] = [0, 1, 2].map(() => ({ again: 0 })), whole = withMilestoneSteps(await file.text(), ",", plan, undefined, left[0]);
    expect(whole).toContain(" (3)");
    const alone = await (await fileWithMilestoneSteps(file, ",", plan, left[1])).text();
    useHelpers(helper, 4, 0);
    const helped = await (await fileWithMilestoneSteps(file, ",", plan, left[2])).text();
    expect(asked).toBeGreaterThan(4);
    expect(alone === whole).toBe(true);
    expect(helped === whole).toBe(true);
    // The rows with neither time are told.
    expect(left[0].undated).toBeGreaterThan(5);
    expect(left.map(({ undated }) => undated)).toEqual(left.map(() => left[0].undated));
    const line = (undated?: number) => logColumnsText({ caseColumn: "Flight" }, undefined, plan.steps, undefined, undefined, false, { undated } as never);
    expect(line(11_082)).toContain("11,082 rows have no date in any of them and are left out.");
    expect(line(1)).toContain("1 row has no date in any of them and is left out.");
    expect(line()).not.toContain("left out");
  // Round QY: three seconds by itself, over five with other runs beside it.
  }, 20_000);

  it("whose cases have several rows each says the same of the rows without a date", async () => {
    const own: MilestonePlan = { caseColumn: "Flight", steps: ["Left", "Landed"], dayFirst: false, stepName: "Activity", timeName: "Timestamp" }, next = random(5), at = (row: number, hour: number) => new Date(Date.UTC(2024, 0, 1, hour, row)).toISOString().slice(0, 16).replace("T", " ");
    const rows = Array.from({ length: 60_000 }, (_, row) => { const none = next() < 0.01; return [Math.floor((next() < 0.01 ? next() * row : row) / 3), none ? "" : at(row, 0), none ? "" : at(row, 2), "a remark that fills the row, so that the table has several pieces, which are read by several threads at once"].join(","); });
    const file = new File([["Flight,Left,Landed,Remark", ...rows, ",,,"].join("\n")], "lines.csv", { type: "text/csv" }), left: RowsAgain[] = [{ again: 0 }, { again: 0 }], whole = withMilestoneSteps(await file.text(), ",", own, undefined, left[0]);
    useHelpers(helper, 4, 0);
    expect(await (await fileWithMilestoneSteps(file, ",", own, left[1])).text() === whole).toBe(true);
    expect(left[1].undated).toBe(left[0].undated);
    expect(left[0].undated).toBe(rows.filter((row) => row.includes(",,")).length);
  });

  it("whose rows each are a case is written the same from one row of a number to the next, also with many of them", () => {
    const own: MilestonePlan = { caseColumn: "Flight", ownRows: true, steps: ["Left", "Landed"], dayFirst: false, stepName: "Activity", timeName: "Timestamp" }, counted = { again: 0 };
    const at = (day: number, hour: number) => new Date(Date.UTC(2024, 0, day, hour)).toISOString().slice(0, 16).replace("T", " ");
    const text = ["Flight,Left,Landed", ...[1, 2, 1, 3, 2].map((day) => `7,${at(day, 8)},${at(day, 9)}`)].join("\n");
    const ids = withMilestoneSteps(text, ",", own, undefined, counted).trim().split("\n").slice(1).map((line) => line.split(",")[0]);
    expect(ids).toEqual(["7", "7", "7 (2)", "7 (2)", "7 (3)", "7 (3)"]);
    expect(counted.again).toBe(2);
  });
});

describe("helper threads that still read the cases", () => {
  it("are asked for more without the page counting the columns beside them", () => {
    let started = 0;
    useFindingHelpers(() => { started++; return { onmessage: null, onerror: null, onmessageerror: null, terminate() {}, postMessage() {} }; }, { cores: 4, fewestEvents: 1 });
    const names = ["a", "b"], traces: Trace[] = [{ case_id: "1", events: [{ activity: 0, timestamp: "2025-01-06T08:00:00Z" }] }], log = { source_id: "1", run_id: "r", trace_count: 1, event_count: 800_000, names }, { signal } = new AbortController();
    helpersAhead(log, signal);
    helpersFor(traces, log, logClock(traces), signal);
    expect(askAhead({ traces, activities: names })).toBe(true);
    expect(started).toBe(2);
    expect(columnsByPage(traces, calendarSeconds)).toBeNull();
  });
});

describe("the order of a million ids", () => {
  it("is found in turns as at once, the cases of one id as they come", () => {
    const next = random(11), traces = (size: number, kinds: number): Trace[] => Array.from({ length: size }, () => ({ case_id: `${"ABab"[Math.floor(next() * 4)]}${Math.floor(next() * kinds)}`, events: [] }));
    for (const list of [traces(0, 1), traces(1, 1), traces(4_097, 900), traces(21_000, 9_000), [...traces(9_000, 50)].sort((a, b) => compareCaseIds(a.case_id, b.case_id))]) {
      const work = caseOrderSlices(list, []);
      let turns = 0, turn = work.next();
      while (!turn.done) { turns++; turn = work.next(); }
      expect(turns).toBeGreaterThanOrEqual(Math.floor(list.length / 4_096));
      expect(turn.value.map(({ key }) => key)).toEqual(caseSearchIndex([...list], []).map(({ key }) => key));
    }
  });

  it("is that of the collator, whatever they are written with", () => {
    const collator = new Intl.Collator("en", { numeric: true }), plain = /^[+-]?(?:\d+\.?\d*|\.\d+)$/, next = random(3);
    const before = (a: string, b: string) => { if (plain.test(a) && plain.test(b) && Number(a) !== Number(b)) return Number(a) - Number(b); return collator.compare(a, b); };
    const signs = ["0123456789", "0123456789ABCDEFabcdef", "aAbB12 0-_./#", "ab1.+-0é\u0301ßæ中", "Zz09-:,|()"], word = (from: string) => Array.from({ length: Math.floor(next() * 7) }, () => from[Math.floor(next() * from.length)]).join("");
    for (let pair = 0; pair < 60_000; pair++) {
      const from = signs[pair % signs.length], start = pair % 3 ? word(from) : "", a = start + word(from), b = start + word(from);
      if (Math.sign(compareCaseIds(a, b)) !== Math.sign(before(a, b))) expect([a, b, compareCaseIds(a, b)]).toEqual([a, b, before(a, b)]);
    }
  });
});

describe("who did a step", () => {
  const rows = (kinds: readonly string[]) => Array.from({ length: 40 }, (_, row) => [`R${1000 + row}`, `2024-01-07 ${String(8 + row % 12).padStart(2, "0")}:27:58`, `2024-01-07 ${String(8 + row % 12).padStart(2, "0")}:53:25`, ["8 Ave & Broadway", "Jay St", "Hudson St"][row % 3], kinds[row % kinds.length]]);
  it("is not the kind of customer who rode a bike", () => {
    const roles = (name: string, kinds: readonly string[]) => guessCsvRoles(["ride_id", "started_at", "ended_at", "start_station_name", name], rows(kinds)).resourceColumn;
    expect(roles("member_casual", ["member", "casual"])).toBeUndefined();
    expect(roles("usertype", ["Subscriber", "Customer"])).toBeUndefined();
    expect(roles("operator", ["Ann Lee", "Ben Ode"])).toBe("operator");
    expect(roles("user", ["guest", "alee", "bode"])).toBe("user");
    // Nor where the steps are the dates of each row.
    const beside = (name: string, kinds: readonly string[]) => peopleColumn(["ride_id", "started_at", "ended_at", "start_station_name", name], rows(kinds), ["ride_id"]);
    expect(beside("member_casual", ["member", "casual"])).toBeUndefined();
    expect(beside("operator", ["Ann Lee", "Ben Ode"])).toBe("operator");
  });
});
