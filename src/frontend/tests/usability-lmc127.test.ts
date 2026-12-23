// Round LM-C127: a limit that moved during the log, and dates an Excel set to another country read half.
import { describe, expect, it } from "vitest";
import { calendarSeconds } from "../src/timing-overview";
import { groupingSlices } from "../src/case-groups";
import { combinedLogFile } from "../src/combined-log";
import { closingOf, closingText, sheetWithoutClosing, withoutClosing } from "../src/csv-closing";
import { UTC_CLOCK } from "../src/log-clock";
import { openableLogFile } from "../src/opened-log-file";
import { shareOfCases } from "../src/share-words";
import { firstTwin } from "../src/step-twins";
import { weekCountSlices, weekSentence, weekTable, weekTimeSlices, windowWords } from "../src/week-times";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { movedLimit, outcomeShares, outcomeStandOutSlices, outcomeStandOutTable } from "../src/outcomes";
import { logCasesSlices } from "../src/over-time";
import { markSheetLayout, sheetLayoutText } from "../src/sheet-layout";
import { wholly } from "../src/slices";
import { movedWords, stepLimitSlices } from "../src/step-limits";
import type { Trace } from "../src/types";
import { sheetWithDaysRight } from "../src/swapped-days";
import { sheetsTable } from "../src/xlsx-table";

const DAY = 86_400_000, HOUR = 3_600_000, START = Date.UTC(2025, 0, 2, 8), NAMES = ["Requested", "Board approval", "Paid"];
/** A number from 0 to 1 for each case that follows no pattern of the others. */
const chance = (at: number, seed: number) => { const value = Math.sin(at * 12.9898 + seed * 78.233) * 43758.5453; return value - Math.floor(value); };
const cost = (at: number) => Math.round(20 * Math.exp(5.5 * chance(at, 1)));
/** Orders of a year, one in twenty withdrawn before it comes to the board. */
const orders = (count: number, board: (day: number, amount: number, at: number) => boolean) => Array.from({ length: count }, (_, at) => {
  const day = at / count * 340, amount = cost(at), withdrawn = at % 20 === 7, steps = withdrawn ? [0] : board(day, amount, at) ? [0, 1, 2] : [0, 2];
  return { case_id: `PR-${at}`, attributes: { Amount: String(amount) }, events: steps.map((activity, place) => ({ activity, timestamp: new Date(START + day * DAY + place * HOUR).toISOString() })) };
}) as unknown as Trace[];
const limits = (traces: readonly Trace[]) => wholly(stepLimitSlices(traces, { key: "Amount", level: "case" }));

describe("a limit that moved during the log", () => {
  it("is found with the one before and the day it moved, up and down, from it on and below it", () => {
    for (const [was, now, above] of [[1000, 2500, true], [2000, 500, true], [100, 400, false]] as const) {
      const [limit, ...others] = limits(orders(3000, (day, amount) => amount >= (day < 150 ? was : now) === above));
      expect(limit, `${was} ${now}`).toMatchObject({ step: 1, above, from: now, was });
      expect(Math.abs(limit.since! - START - 150 * DAY)).toBeLessThan(5 * DAY);
      expect(others).toEqual([]);
    }
  });
  it("is one limit where it stayed, and none where the step came, went or follows no number", () => {
    expect(limits(orders(3000, (_, amount) => amount >= 1000))).toEqual([{ step: 1, above: true, from: 1000 }]);
    for (const rule of [(day: number) => day >= 150, (day: number, amount: number) => day >= 150 && amount >= 1000, (_: number, __: number, at: number) => chance(at, 2) < 0.3, (_: number, amount: number, at: number) => chance(at, 2) < (amount > 1000 ? 0.7 : 0.1)])
      expect(limits(orders(3000, rule)), String(rule)).toEqual([]);
  });
  it("is told of the cases since then, with the limit before", () => {
    const traces = orders(3000, (day, amount) => amount >= (day < 150 ? 1000 : 2500)), breakdowns = attributeBreakdowns(traces);
    const labels = breakdowns.find(({ key }) => key === "Amount")!.values.map(({ label }) => label);
    expect(labels).toContain("1,000 – 2,499");
    expect(labels).toContain("2,500 or more");
    const [first, ...others] = wholly(outcomeStandOutSlices(traces, wholly(logCasesSlices(traces, NAMES)), breakdowns));
    expect(first).toMatchObject({ step: 1, limit: true, moved: { was: "1,000", since: "June 2025" } });
    expect(outcomeShares(first)[1]).toBe("none");
    expect(movedLimit(first)).toEqual(["since June 2025 ", "; before that the limit was 1,000"]);
    expect(others.filter(({ step }) => step === 1)).toEqual([]);
    expect([...outcomeStandOutTable([first], NAMES).rows][0].at(-1)).toBe("Since June 2025; before that the limit was 1,000");
  });
  it("names the month where it moved about the turn of one, else the day", () => {
    expect([Date.UTC(2025, 4, 28), Date.UTC(2025, 5, 3), Date.UTC(2025, 5, 16)].map(movedWords)).toEqual(["June 2025", "June 2025", "16 June 2025"]);
  });
});

describe("dates with day and month changed over", () => {
  const days = Array.from({ length: 40 }, (_, at) => new Date(Date.UTC(2025, 1, 3 + 3 * at, 8, 5))), two = (value: number) => String(value).padStart(2, "0");
  const right = days.map((day) => day.toISOString().slice(0, 19).replace("T", " "));
  /** What an Excel makes of "03/02/2025 08:05" that takes the other number for the month. */
  const read = (dayFirst: boolean) => days.map((day) => {
    const month = day.getUTCMonth() + 1, date = day.getUTCDate();
    return date <= 12 ? `2025-${two(date)}-${two(month)} 08:05:00` : dayFirst ? `${two(date)}/${two(month)}/2025 08:05` : `${month}/${date}/2025 8:05 AM`;
  });
  const sheet = (times: readonly string[]) => [["Ticket", "Status", "Changed"], ...times.map((time, at) => [`T-${at >> 1}`, at % 2 ? "Closed" : "New", time])];
  it("are put right, whichever way the texts are written", () => {
    for (const dayFirst of [true, false]) {
      const made = sheetWithDaysRight(sheet(read(dayFirst)))!;
      expect(made.rows.slice(1).map((row) => row[2])).toEqual(right);
      const swapped = days.filter((day) => day.getUTCDate() <= 12).length;
      expect(made.columns).toEqual([{ column: "Changed", swapped, texts: 40 - swapped }]);
    }
  });
  it("are left alone where the sheet holds dates of every day, or texts of every day", () => {
    expect(sheetWithDaysRight(sheet(right))).toBeNull();
    expect(sheetWithDaysRight(sheet(right.map((time, at) => at < 12 ? "14/02/2025 08:05" : time)))).toBeNull();
    expect(sheetWithDaysRight(sheet(days.map((day) => `${two(day.getUTCDate())}/${two(day.getUTCMonth() + 1)}/2025`)))).toBeNull();
    expect(sheetWithDaysRight(sheet(read(true).map((time, at) => at === 5 ? "2025-03-25 08:05:00" : time)))).toBeNull();
  });
  it("are told with the sheet they are on", () => {
    const table = sheetsTable([{ name: "Export", hidden: false, rows: sheet(read(true)) }]), file = new File([], "tickets.xlsx");
    expect(table.csv.split("\n")[1]).toContain(right[0]);
    markSheetLayout(file, table.layout);
    expect(sheetLayoutText(file)).toMatch(/^Excel had read the dates in “Changed” with day and month the wrong way round: \d+ were changed over .* and \d+ were left as text\. They are put right here\.$/);
  });
});

describe("when in the day and the week", () => {
  const STEPS = ["Arrival", "Seen", "Left unseen", "Discharged"], MINUTE = 60_000;
  /** Visits at any hour of 120 days; `at`: when they come, `wait` in minutes until they are seen, NaN where they leave. */
  const visits = (count: number, wait: (hour: number, day: number, at: number) => number, when = (at: number) => chance(at, 2) * 120 * DAY, attributes: (at: number) => Record<string, string> = () => ({})) => Array.from({ length: count }, (_, at) => {
    const start = Date.UTC(2025, 0, 6) + Math.floor(when(at) / MINUTE) * MINUTE, date = new Date(start), waits = wait(date.getUTCHours(), (date.getUTCDay() + 6) % 7, at);
    const events = Number.isNaN(waits) ? [[0, 0], [2, 90]] : [[0, 0], [1, waits], [3, waits + 30 + 60 * chance(at, 3)]];
    return { case_id: `V-${at}`, attributes: attributes(at), events: events.map(([activity, after]) => ({ activity, timestamp: new Date(start + after * MINUTE).toISOString() })) };
  }) as unknown as Trace[];
  const found = (traces: readonly Trace[], working = false) => wholly(weekTimeSlices(wholly(logCasesSlices(traces, STEPS)), UTC_CLOCK, calendarSeconds, working));
  const said = (traces: readonly Trace[]) => found(traces).map((item) => weekSentence(item, STEPS, (seconds) => `${Math.round(seconds / 60)} min`).map((run) => typeof run === "string" ? run : run.b).join(""));
  const usual = (at: number) => 20 + 30 * chance(at, 4);

  it("tells the hours in which cases wait longer and leave more often, and the days", () => {
    const evening = visits(4000, (hour, _day, at) => hour >= 18 && hour < 23 ? chance(at, 5) < 0.2 ? NaN : 2 * usual(at) : usual(at));
    const lines = said(evening);
    expect(lines).toHaveLength(2);
    expect(lines.find((line) => line.includes("Left"))).toMatch(/^(?:19|20|21)% of the cases that start between 18:00 and 23:00 go through “Left unseen”, none of the others\.$/);
    expect(lines.find((line) => line.startsWith("From"))).toMatch(/^From “Arrival” to “Seen” it typically takes 7\d min where “Arrival” is between 18:00 and 23:00, 3\d min at other times\.$/);
    expect(said(visits(4000, (_hour, day, at) => (day >= 5 ? 2 : 1) * usual(at)))[0]).toMatch(/“Arrival” is at the weekend, 3\d min on other days\.$/);
    const [item] = found(evening), sheet = weekTable([item], STEPS, String);
    expect([...sheet.rows][0]).toHaveLength(sheet.columns.length);
    expect(new Set(item.ids).size).toBe(item.ids.length);
  });
  it("says nothing of chance, of nights nobody works, of dates without a time and of the web shop's orders", () => {
    for (let seed = 1; seed <= 6; seed++) expect(found(visits(1500, (_hour, _day, at) => 20 + 60 * chance(at, 10 + seed), (at) => chance(at, 20 + seed) * 120 * DAY))).toEqual([]);
    // Work from 8 to 17: what comes at 16:30 waits for the morning.
    const office = visits(3000, (hour, _day, at) => { const after = usual(at) * 3; return hour * 60 + after >= 17 * 60 ? after + 15 * 60 : after; }, (at) => Math.floor(120 * chance(at, 2)) * DAY + (8 + 9 * chance(at, 6)) * HOUR);
    expect(found(office).filter(({ window }) => window.unit === "hour" && window.from > 12)).toEqual([]);
    expect(found(visits(2000, () => 24 * 60, (at) => Math.floor(120 * chance(at, 2)) * DAY)).filter(({ window }) => window.unit === "hour")).toEqual([]);
    // Orders of the web shop come at any hour and wait longer; those of the desk only by day.
    const web = (at: number) => at % 2 === 0;
    expect(found(visits(4000, (_hour, _day, at) => (web(at) ? 3 : 1) * usual(at), (at) => web(at) ? chance(at, 2) * 120 * DAY : Math.floor(120 * chance(at, 2)) * DAY + (8 + 10 * chance(at, 6)) * HOUR, (at) => ({ Channel: web(at) ? "Web" : "Desk" })))).toEqual([]);
  });
  it("counts the week, says its hours and days, and tells the cases of Compare apart by them", () => {
    const traces = visits(2000, (_hour, _day, at) => usual(at)), { table, running } = wholly(logCasesSlices(traces, STEPS)), counts = wholly(weekCountSlices(table, UTC_CLOCK, null));
    expect(counts.map((hours) => hours.length)).toEqual(Array(7).fill(24));
    expect(counts.flat().reduce((sum, times) => sum + times, 0)).toBe(2000);
    expect([{ unit: "hour", from: 21, length: 9 }, { unit: "day", from: 5, length: 2 }, { unit: "day", from: 4, length: 1 }, { unit: "day", from: 6, length: 2 }, { unit: "day", from: 4, length: 3 }].map((window) => windowWords(window as never)))
      .toEqual(["between 21:00 and 6:00", "at the weekend", "on a Friday", "on a Sunday or Monday", "from Friday to Sunday"]);
    const groupings = wholly(groupingSlices(traces, table, [], { measure: calendarSeconds, clock: UTC_CLOCK, duration: String, since: null, running }));
    const [weekday, daytime] = ["weekday", "daytime"].map((id) => groupings.find((item) => item.id === id)!);
    expect(weekday.groups.map(({ name }) => name.short)).toEqual(["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]);
    expect(weekday.groups.map(({ cases }) => cases)).toEqual(counts.map((hours) => hours.reduce((sum, times) => sum + times, 0)));
    expect(daytime.groups.map(({ name }) => name.words)[3]).toBe("cases started between 18:00 and 24:00");
    expect(daytime.groups.reduce((sum, { cases }) => sum + cases!, 0)).toBe(2000);
  });
});

describe("smaller things of real files", () => {
  const HEADER = "Invoice,Status,Changed on,Amount", rows = (from: number) => Array.from({ length: 12 }, (_, at) => `INV-${from + (at >> 1)},${at % 2 ? "Paid" : "Received"},2025-03-${String(3 + at).padStart(2, "0")} 08:00:00,${at + 0.5}`);
  it("leaves out a header that comes again between the rows, in a text and a sheet", async () => {
    const text = [HEADER, ...rows(1), HEADER, ...rows(20), ""].join("\n"), closed = await withoutClosing(new File([text], "both.csv"), text);
    expect(await closed!.file.text()).toBe([HEADER, ...rows(1), ...rows(20), ""].join("\n"));
    expect(closingText(closed!.lines)).toBe("The header comes again between the rows, as where two exports are put together: that row is no event and was left out.");
    const sheet = [HEADER, ...rows(1), HEADER, ...rows(20), HEADER, ...rows(40)].map((line) => line.split(",")), own = sheetWithoutClosing(sheet)!;
    expect(own.rows).toHaveLength(37);
    expect(closingText(own.lines)).toMatch(/^The header comes 2 times more between the rows/);
    expect(await withoutClosing(new File([[HEADER, ...rows(1)].join("\n")], "one.csv"), [HEADER, ...rows(1)].join("\n"))).toBeNull();
  });
  it("says what a “~$” file is, and passes over it beside others", async () => {
    await expect(openableLogFile(new File(["x"], "~$orders.xlsx"))).rejects.toThrow(/Open “orders\.xlsx” instead/);
    const text = [HEADER, ...rows(1)].join("\n"), log = new File([text], "orders.csv");
    expect(await combinedLogFile([new File(["x"], "~$orders.xlsx"), log])).toBe(log);
    expect(closingOf(log)).toEqual([]);
  });
  it("names no step nearly all cases go through as what decided another", () => {
    const steps = [...Array.from({ length: 90 }, () => [0, 1, 2]), ...Array.from({ length: 4 }, () => [0, 2])].flat(), offsets = [...Array.from({ length: 91 }, (_, at) => 3 * at), 272, 274, 276, 278];
    expect(firstTwin({ names: ["Arrival", "Seen", "Gone"], offsets: Int32Array.from(offsets), steps: Uint16Array.from(steps) } as never, 1)).toBeUndefined();
    expect([shareOfCases(0, 40, true), shareOfCases(0, 40), shareOfCases(1, 4)]).toEqual(["None", "none", "25%"]);
  });
});
