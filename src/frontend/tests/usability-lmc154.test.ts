// Round LM-C154: a case that is on several sheets of a workbook, or in several JSON exports, is read once, as the latest has it.
import { describe, expect, it } from "vitest";

import { attributeBreakdowns } from "../src/attribute-breakdown";
import { calendarSeconds } from "../src/calendar-seconds";
import { combinedLogFile, combinedLogOf, combinedNotice } from "../src/combined-log";
import { UTC_CLOCK } from "../src/log-clock";
import { logChangeSlices } from "../src/log-changes";
import { logCasesSlices, periodOverviewSlices } from "../src/over-time";
import { wholly } from "../src/slices";
import type { Trace } from "../src/types";
import { sheetsTable } from "../src/xlsx-table";

type Step = [id: string, step: string, time: string, user: string, status: string];
/** Twelve requests of three steps, two days apart; what an export of the day `until` says of them, all or those touched after `from`. */
const exported = (until: number, from = 0): Step[] => Array.from({ length: 12 }, (_, index) => index).flatMap((index) => {
  const steps = ([["Logged", index * 2 + 1], ["Assigned", index * 2 + 3], ["Closed", index * 2 + 6]] as [string, number][]).filter(([, day]) => day <= until);
  return steps.some(([, day]) => day > from) ? steps.map(([step, day]): Step => [`R-${100 + index}`, step, `2026-03-${String(day).padStart(2, "0")} 09:00:00`, "Ann", steps.length === 3 ? "Closed" : "In progress"]) : [];
});
const HEAD = ["Request", "Event", "Event time", "User", "Status"];
const sheet = (name: string, rows: readonly string[][], head = HEAD) => ({ name, hidden: false, rows: [head, ...rows] });
const rowsOf = (csv: string) => csv.trim().split("\n").slice(1).map((row) => row.split(","));

describe("round LM-C154: a sheet a month", () => {
  it("has each request once, as the latest sheet has it, in whatever order the sheets stand", () => {
    for (const sheets of [[sheet("1", exported(14)), sheet("2", exported(31, 14))], [sheet("2", exported(31, 14)), sheet("1", exported(14))]]) {
      const table = sheetsTable(sheets), rows = rowsOf(table.csv);
      expect(rows).toHaveLength(36);
      expect(table.rows).toBe(36);
      expect(new Set(rows.map((row) => row.slice(0, 3).join())).size).toBe(36);
      expect(rows.filter((row) => row[4] !== "Closed")).toEqual([]);
      expect(table.versions).toBe(2);
    }
  });
  it("has the rows of all there were by then once", () => {
    const table = sheetsTable([sheet("March, 1st half", exported(14)), sheet("March", exported(31))]);
    expect(table.rows).toBe(36);
    expect(table).toMatchObject({ versions: 2, duplicates: exported(14).filter(([, , , , status]) => status === "Closed").length });
  });
  it("keeps the rows of sheets that hold different parts of the same cases, and those that name a case once", () => {
    const rows = exported(31), parts = sheetsTable([sheet("Lab", rows.filter(([, step]) => step === "Assigned")), sheet("Ward", rows.filter(([, step]) => step !== "Assigned"))]);
    expect(parts.rows).toBe(36);
    expect(parts.versions).toBeUndefined();
    const once = (cases: readonly string[]) => cases.flatMap((id) => [[id, "Logged", "2026-03-01 09:00:00", "Ann", ""], ["", "Assigned", "2026-03-02 09:00:00", "Ann", ""], ["", "Closed", "2026-03-03 09:00:00", "Ann", ""]]);
    expect(sheetsTable([sheet("1", once(["A", "B", "C"])), sheet("2", once(["D", "E", "F"]))]).rows).toBe(18);
  });
  it("keeps what only the earlier sheet has a column for", () => {
    const channel = (id: string) => Number(id.slice(2)) % 2 ? "Web" : "Phone", table = sheetsTable([sheet("1", exported(14).map((row) => [...row, channel(row[0])]), [...HEAD, "Channel"]), sheet("2", exported(31, 14))]), rows = rowsOf(table.csv);
    expect(rows).toHaveLength(36);
    // Cases of the first sheet have it, also where the second goes on from them.
    for (const row of rows) expect(row[5]).toBe(Number(row[0].slice(2)) <= 106 ? channel(row[0]) : "");
    expect(table.union).toMatchObject({ kept: true });
  });
});

describe("round LM-C154: a column only the older file has", () => {
  it("stays with the cases read from the newer one, a step's own value with that step", async () => {
    const file = (name: string, head: readonly string[], rows: readonly (readonly string[])[]) => new File([[head, ...rows].map((row) => row.join(",")).join("\n") + "\n"], name);
    const log = await combinedLogFile([file("a.csv", [...HEAD, "Channel", "Note"], exported(14).map((row) => [...row, "Web", `${row[1]} by phone`])), file("b.csv", HEAD, exported(31, 14))]), rows = rowsOf(await log.text());
    expect(rows).toHaveLength(36);
    const carried = rows.filter(([id]) => id === "R-105");
    expect(carried.map((row) => row.slice(5))).toEqual([["Web", "Logged by phone"], ["Web", "Assigned by phone"], ["Web", ""]]);
    expect(combinedNotice(combinedLogOf(log)!)).toContain("They are empty in the rows of the other files, but for the cases that are in both.");
  });
});

describe("round LM-C154: JSON exports", () => {
  const json = (name: string, value: unknown) => new File([JSON.stringify(value)], name);
  const together = async (...files: File[]) => { const log = await combinedLogFile(files); return { rows: rowsOf(await log.text()), text: await log.text(), info: combinedLogOf(log)! }; };
  const byCase = (rows: readonly Step[]) => [...new Set(rows.map(([id]) => id))].map((id) => rows.filter((row) => row[0] === id));
  const ticket = (steps: readonly Step[]) => ({ id: steps[0][0], status: steps[0][4], history: steps.map(([, action, at, by]) => ({ action, at: at.replace(" ", "T"), by })) });
  it("has each step of a request once", async () => {
    const records = (rows: readonly Step[]) => rows.map(([request, event, time, user, status]) => ({ request, event, time, user, status }));
    const { rows, info } = await together(json("a.json", records(exported(14))), json("b.json", records(exported(31, 14))));
    expect(rows).toHaveLength(36);
    expect(rows.filter((row) => row[4] !== "Closed")).toEqual([]);
    expect(info.versions).toBe(2);
  });
  it("has a ticket with its history once, as the later export has it, also with a list beside the tickets", async () => {
    for (const wrap of [(items: unknown[]) => items, (items: unknown[]) => ({ tickets: items }), (items: unknown[]) => ({ tickets: items, users: [{ id: 1, name: "Ann", since: "2020-01-01" }, { id: 2, name: "Bo", since: "2021-01-01" }] })]) {
      const { text, info } = await together(json("a.json", wrap(byCase(exported(14)).map(ticket))), json("b.json", wrap(byCase(exported(31, 14)).map(ticket))));
      expect(text.match(/2026-03-/g)).toHaveLength(36);
      expect(text).not.toContain("In progress");
      expect(info.versions).toBe(2);
    }
  });
  it("keeps an order's states, a file a day", async () => {
    const day = (date: number) => Array.from({ length: 8 }, (_, index) => ({ order_id: 500 + index, status: ["created", "paid", "packed"][date - 1], created_at: `2026-05-01T0${index}:00:00`, updated_at: `2026-05-0${date}T0${index}:00:00` }));
    expect((await together(json("1.json", day(1)), json("2.json", day(2)), json("3.json", day(3)))).rows).toHaveLength(24);
  });
  it("keeps tickets of two systems that number theirs alike", async () => {
    const own = (month: number) => Array.from({ length: 9 }, (_, index) => ({ id: index + 1, status: "Closed", history: [1, 2].map((day) => ({ action: `Step ${day}`, at: `2026-0${month}-0${day}T0${index}:00:00`, by: "Ann" })) }));
    const { rows, info } = await together(json("a.json", own(1)), json("b.json", own(3)));
    expect(rows).toHaveLength(36);
    expect(info.versions).toBeUndefined();
  });
});

describe("round LM-C154: a step renamed while the log goes on", () => {
  const HOUR = 3_600_000, START = Date.UTC(2026, 2, 2), names = ["Received", "Payment ordered", "Payout initiated", "Closed"];
  /** 800 claims, one every six hours; `slow`: the last step takes longer since some weeks later. */
  const claims = (slow: number): Trace[] => Array.from({ length: 800 }, (_, index) => {
    const at = START + index * 6 * HOUR, late = index >= 400, times = [at, at + (20 + index * 7 % 11) * HOUR, at + (40 + index * 5 % 17 + (index >= 560 ? slow : 0)) * HOUR];
    return { case_id: `C-${index}`, attributes: {}, events: [0, late ? 2 : 1, 3].map((activity, step) => ({ activity, timestamp: new Date(times[step]).toISOString(), attributes: {} })) } as unknown as Trace;
  });
  const changes = (traces: Trace[]) => { const cases = wholly(logCasesSlices(traces, names)); return wholly(logChangeSlices(traces, cases, attributeBreakdowns(traces), UTC_CLOCK, calendarSeconds, [], [], null, wholly(periodOverviewSlices(cases, UTC_CLOCK, calendarSeconds)))); };
  it("is no change of what the cases do", () => {
    const found = changes(claims(0));
    expect([found.steps, found.times, found.onward ?? [], found.ends ?? []].flat()).toEqual([]);
  });
  it("does not hide what did change", () => {
    const found = changes(claims(60));
    expect(found.steps).toEqual([]);
    expect(found.times.length + found.whole.length).toBeGreaterThan(0);
  });
});
