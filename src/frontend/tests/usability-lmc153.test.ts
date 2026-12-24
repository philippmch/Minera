// Round LM-C153: exports of one process opened together: a case that comes again is read once, as the later export has it.
import { describe, expect, it } from "vitest";

import { attributeBreakdowns } from "../src/attribute-breakdown";
import { calendarSeconds } from "../src/calendar-seconds";
import { carriedOverSlices } from "../src/carried-over";
import { combinedLogFile, combinedLogOf, combinedName, combinedNotice } from "../src/combined-log";
import { exportsBeside, sameIds } from "../src/exports-together";
import { forgetKeptLogs, keepWholeCases, type FlatCases } from "../src/flat-cases";
import { UTC_CLOCK } from "../src/log-clock";
import { logChangeSlices } from "../src/log-changes";
import { logCasesSlices, periodOverviewSlices } from "../src/over-time";
import { wholly } from "../src/slices";
import type { Trace } from "../src/types";

const HEAD = "case_id,activity,timestamp,user,status";
const file = (name: string, rows: readonly string[], head = HEAD) => new File([`${head}\n${rows.join("\n")}\n`], name);
const together = async (...files: File[]) => { const log = await combinedLogFile(files); return { rows: (await log.text()).trim().split("\n").slice(1), note: combinedNotice(combinedLogOf(log)!), info: combinedLogOf(log)! }; };
/** Twelve requests of three steps, two days apart; what an export of the day `until` says of them. */
const export_ = (until: number, from = 0) => Array.from({ length: 12 }, (_, index) => index).flatMap((index) => {
  const steps = [["Logged", index * 2 + 1], ["Assigned", index * 2 + 3], ["Closed", index * 2 + 6]].filter(([, day]) => (day as number) <= until) as [string, number][];
  return steps.some(([, day]) => day > from) ? steps.map(([step, day]) => `R-${100 + index},${step},2026-03-${String(day).padStart(2, "0")} 09:00,Ann,${steps.length === 3 ? "Closed" : "In progress"}`) : [];
});

describe("round LM-C153: a case in two exports of one process", () => {
  it("is read once, with the status of the later one, whatever the files are called", async () => {
    for (const [first, second] of [["requests_1.csv", "requests_2.csv"], ["b.csv", "a.csv"]]) {
      const { rows, info, note } = await together(file(first, export_(14)), file(second, export_(31, 14)));
      expect(rows).toHaveLength(36);
      expect(new Set(rows.map((row) => row.split(",").slice(0, 3).join())).size).toBe(36);
      expect(rows.filter((row) => row.endsWith("In progress"))).toEqual([]);
      expect(info.versions).toBe(2);
      expect(note).toContain("2 cases are in more than one file, with more steps or other values in the later one: each is read once, as the latest file has it.");
    }
  });
  it("is read once where a step got another name since", async () => {
    const later = export_(31, 14).map((row) => row.replace("Assigned", "Given to a team"));
    const { rows } = await together(file("r1.csv", export_(14)), file("r2.csv", later));
    expect(rows.filter((row) => row.startsWith("R-105")).map((row) => row.split(",")[1])).toEqual(["Logged", "Given to a team", "Closed"]);
  });
  it("is one row where a table has a date for each step", async () => {
    const head = "Loan No,Product,Status,Received,Checked,Paid out";
    const loan = (index: number, dates: number) => [`LN${index}`, "Car", ["", "Received", "Checked", "Paid out"][dates], ...[1, 5, 9].map((day, at) => at < dates ? `2026-0${1 + (index % 3)}-${String(day + (index % 9)).padStart(2, "0")}` : "")].join(",");
    const first = Array.from({ length: 20 }, (_, index) => loan(index + 10, index < 15 ? 3 : 2)), second = Array.from({ length: 20 }, (_, index) => loan(index + 25, index < 12 ? 3 : 1));
    const { rows, info } = await together(file("loans_1.csv", first, head), file("loans_2.csv", second, head));
    expect(rows).toHaveLength(35);
    expect(info.versions).toBe(5);
    expect(rows.filter((row) => row.startsWith("LN25,"))).toEqual([loan(25, 3)]);
  });
  it("keeps every row of files that hold different parts of the same cases", async () => {
    const line = (article: string, amount: number) => export_(31).map((row, index) => `${row.split(",").slice(0, 4).join()},${article}${index % 4},${amount + index}`), head = "case_id,activity,timestamp,user,article,amount";
    const lines = await together(file("food.csv", line("F", 10), head), file("other.csv", line("O", 500), head));
    expect(lines.rows).toHaveLength(72);
    const rows = export_(31), departments = await together(file("lab.csv", rows.filter((row) => row.includes("Assigned"))), file("ward.csv", rows.filter((row) => !row.includes("Assigned"))));
    expect(departments.rows).toHaveLength(36);
    expect(lines.info.versions ?? departments.info.versions).toBeUndefined();
  });
  it("reads the days two exports both cover once, where each holds the rows of its own month", async () => {
    const rows = (from: number, until: number, owner: string) => Array.from({ length: 30 }, (_, day) => day + 1).filter((day) => day >= from && day <= until).flatMap((day) => [`R-${day},Logged,2026-03-${String(day).padStart(2, "0")} 09:00,Ann,${owner}`, `R-${Math.max(1, day - 2)},Closed,2026-03-${String(day).padStart(2, "0")} 15:00,Ann,${owner}`]);
    const { rows: read, info } = await together(file("week_1.csv", rows(1, 20, "Open")), file("week_2.csv", rows(8, 28, "Done")));
    expect(read).toHaveLength(56);
    expect(read.filter((row) => row.endsWith("Open"))).toHaveLength(14);
    expect(info.versions).toBe(15);
  });
  it("keeps the photographs of the open cases, a file a day", async () => {
    const day = (date: number) => Array.from({ length: 6 }, (_, index) => `2026-04-0${date},T-${index},${index < date ? "Done" : "Open"},2026-03-0${index + 1}`);
    const { rows } = await together(file("open_1.csv", day(1), "snapshot_date,ticket,status,created"), file("open_2.csv", day(2), "snapshot_date,ticket,status,created"));
    expect(rows).toHaveLength(12);
  });
  it("has the attributes and events of the later XES log", async () => {
    const event = (step: string, day: number, owner: string) => `<event><string key="concept:name" value="${step}"/><string key="owner" value="${owner}"/><date key="time:timestamp" value="2026-03-0${day}T09:00:00Z"/></event>`;
    const xes = (name: string, status: string, extra: string, ...events: string[]) => new File([`<log><trace><string key="concept:name" value="c1"/><string key="status" value="${status}"/>${extra}\n${events.join("\n")}\n</trace></log>`], name);
    const log = await combinedLogFile([xes("a.xes", "Open", `<string key="desk" value="North"/>`, event("Logged", 1, "Ann"), event("Assigned", 2, "Ann")), xes("b.xes", "Closed", "", event("Logged", 1, "Bo"), event("Assigned", 2, "Bo"), event("Closed", 4, "Bo"))]), text = await log.text();
    expect(text.match(/<event>/g)).toHaveLength(3);
    expect(text).toContain(`key="status" value="Closed"`);
    expect(text).toContain(`key="desk" value="North"`);
    expect(text).not.toMatch(/value="(Open|Ann)"/);
    expect(combinedLogOf(log)).toMatchObject({ versions: 1, joinedCases: 1 });
  });
});

describe("round LM-C153: two exports opened as one log from the page", () => {
  const tableOf = (cases: readonly [string, readonly number[]][]): FlatCases => ({ names: ["Step"], ids: cases.map(([id]) => id), offsets: Int32Array.from([0, ...cases.map((_, index) => cases.slice(0, index + 1).reduce((sum, [, times]) => sum + times.length, 0))]),
    steps: new Int32Array(cases.reduce((sum, [, times]) => sum + times.length, 0)), ends: Float64Array.from(cases.flatMap(([, times]) => times)), starts: null });
  const numbered = (from: number, at: number) => tableOf(Array.from({ length: 20 }, (_, index) => [String(from + index), [at + index, at + index + 50]]));
  it("counts the files of a log put together before", () => {
    expect(combinedName([new File([], "claims_Q1 and 1 more.csv"), new File([], "claims_Q3.csv")])).toBe("claims_Q1 and 2 more.csv");
    expect(combinedName([new File([], "claims_Q1.csv"), new File([], "claims_Q2.csv")])).toBe("claims_Q1 and 1 more.csv");
  });
  it("is not offered where the exports number their cases from 1 on, nor where a file is gone or in it already", () => {
    expect(sameIds(numbered(1, 0), numbered(1, 1000))).toBe(false);
    expect(sameIds(numbered(1, 0), numbered(18, 1000))).toBe(true);
    expect(sameIds(numbered(1, 0), numbered(1, 0))).toBe(true);
    forgetKeptLogs();
    keepWholeCases("a\u0000Q1.csv", numbered(1, 0), "Q1.csv"); keepWholeCases("b\u0000Q2.csv", numbered(18, 1000), "Q2.csv");
    const kept = new Map([["Q1.csv", new File(["x"], "Q1.csv")]]);
    expect(exportsBeside(["Q1.csv"], kept, "b\u0000Q2.csv")).toHaveLength(1);
    expect(exportsBeside(["Q1.csv"], new Map(), "b\u0000Q2.csv")).toBeNull();
    expect(exportsBeside(["Q1.csv"], kept, "b\u0000Q2.csv", { files: [{ name: "Q1.csv", rows: 3 }], duplicates: 0, joinedCases: 0, kind: "table" })).toBeNull();
    forgetKeptLogs();
  });
});

describe("round LM-C153: what one of the exports has alone", () => {
  const START = Date.UTC(2025, 0, 1), DAY = 86_400_000;
  /** Four orders a day for 300 days, each done after three to five days. */
  const orders = (channel: (index: number, late: boolean) => string | undefined) => Array.from({ length: 1200 }, (_, index) => {
    const at = START + Math.floor(index / 4) * DAY, value = channel(index, index >= 724);
    return { case_id: `O-${index}`, attributes: value ? { Channel: value } : {}, events: [0, 3 + index % 3].map((days, activity) => ({ activity, timestamp: new Date(at + days * DAY).toISOString(), attributes: {} })) };
  }) as unknown as Trace[];
  const kinds = (traces: Trace[]) => { const cases = wholly(logCasesSlices(traces, ["Ordered", "Sent"])), periods = wholly(periodOverviewSlices(cases, UTC_CLOCK, calendarSeconds)); return wholly(logChangeSlices(traces, cases, attributeBreakdowns(traces), UTC_CLOCK, calendarSeconds, [], [], null, periods)).kinds; };
  it("does not take a column that begins midway for a change of what comes in", () => {
    expect(kinds(orders((index, late) => late ? index % 2 ? "Web" : "Phone" : undefined))).toEqual([]);
    expect(kinds(orders((index, late) => index % 10 < (late ? 7 : 2) ? "Web" : "Phone"))).not.toEqual([]);
  });
  it("does not take the day of each export for a kind of case", () => {
    expect(kinds(orders((_, late) => late ? "2025-10-01 06:00:00" : "2025-07-01 06:00:00"))).toEqual([]);
    expect(kinds(orders((index, late) => index % 10 < (late ? 9 : 2) ? "2025-10-01 06:00:00" : "2025-07-01 06:00:00"))).toEqual([]);
  });
  it("says what the cases carried over do to the typical duration", () => {
    // Forty slow cases from before, and three hundred of two days since.
    const first = Float64Array.from({ length: 340 }, (_, index) => index < 40 ? START - (40 - index) * DAY : START + index * 6 * 3_600_000), days = Float64Array.from({ length: 340 }, (_, index) => index < 40 ? 45 : 2 + index % 2);
    const found = wholly(carriedOverSlices({ first, last: first.map((time, index) => time + days[index] * DAY), seconds: days.map((value) => value * 86_400) }));
    expect(found?.cases).toHaveLength(40);
    expect(found?.typical.map((seconds) => seconds / 86_400)).toEqual([3, 2.5]);
  });
});
