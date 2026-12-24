import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { everyGroup, groupingSlices, pickGroups } from "../src/case-groups";
import { carryCaseTargets, caseTarget, countTarget, resetCaseTargets, runningCaseSlices, setCaseTargets, targetAmount, targetResultSlices } from "../src/case-target";
import { compareCases, type ComparisonText } from "../src/compare";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { changeLogColumns, changeTime } from "../src/csv-activity-join";
import { looksLikeDate } from "../src/csv-column-guess";
import { timeColumnRewrite, withReadableTimes } from "../src/csv-date-time";
import { flatCaseSlices } from "../src/flat-cases";
import { groupOverview, overviewSentences, overviewTables } from "../src/group-overview";
import { UTC_CLOCK } from "../src/log-clock";
import { looksLikeLooseTime, looseTimeConverter } from "../src/loose-times";
import { brokenLine, CHART_TIMES, periodChart } from "../src/period-chart";
import { wholly } from "../src/slices";
import { parseStartTime } from "../src/step-durations";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import type { Trace } from "../src/types";

// Round LM-C68: a target cases are held to, the months as a chart and when they changed, exports of more tools, and
// times as people and browsers write them.

const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2025, 0, 1, 8);
const words = (line: readonly ComparisonText[]) => line.map((run) => typeof run === "string" ? run : run.b).join("");
const NAMES = ["Receive", "Check", "Ship"];

/** Two orders a day for 240 days: "Ship" waits two days until June, one from then on; `open` last days are not shipped. */
const orders = (open = 0) => Array.from({ length: 480 }, (_, i) => {
  const at = START + Math.floor(i / 2) * DAY + (i % 2) * HOUR, before = at < Date.UTC(2025, 5, 1);
  const event = (activity: number, time: number) => ({ activity, timestamp: new Date(time).toISOString(), resource: "ana", attributes: {} });
  const ship = event(2, at + (4 + i % 5) * HOUR + (before ? 48 : 24) * HOUR);
  return { case_id: `O-${i}`, attributes: {}, events: [event(0, at), event(1, at + (4 + i % 5) * HOUR), ...(i / 2 >= 240 - open ? [] : [ship])] };
}) as unknown as Trace[];

const TWO_DAYS = caseTarget({ amount: "2", unit: "days" }, null)!;
const read = (traces: Trace[]) => {
  const flat = wholly(flatCaseSlices(traces, NAMES)), running = wholly(runningCaseSlices(flat)), targets = wholly(targetResultSlices(flat, [TWO_DAYS], calendarSeconds, running));
  const groupings = wholly(groupingSlices(traces, flat, attributeBreakdowns(traces), { measure: calendarSeconds, clock: UTC_CLOCK, duration: longDuration, since: null, targets }));
  const months = everyGroup(groupings.find((grouping) => grouping.id === "start")!);
  return { flat, running, groupings, overview: groupOverview(flat, months, calendarSeconds, true, { running, targets })!, targets };
};

describe("round LM-C68: a target cases are held to", () => {
  const stored = new Map<string, string>();
  beforeEach(() => {
    stored.clear(); resetCaseTargets();
    vi.stubGlobal("localStorage", { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => void stored.set(key, value), removeItem: (key: string) => void stored.delete(key) });
  });
  afterEach(() => { vi.unstubAllGlobals(); resetCaseTargets(); });

  it("reads the amount as typed, a day as a working day while those are counted", () => {
    expect(["5", "1.5", "1,5", " .5 ", "0", "-1", "soon", ""].map(targetAmount)).toEqual([5, 1.5, 1.5, 0.5, null, null, null, null]);
    expect(caseTarget({ amount: "5", unit: "days" }, null)).toMatchObject({ seconds: 5 * 86400, words: "5 days" });
    expect(caseTarget({ amount: "1", unit: "days" }, { dayHours: 8 })).toMatchObject({ seconds: 8 * 3600, words: "1 working day" });
    expect(caseTarget({ amount: "", unit: "days" }, null)).toBeNull();
  });

  it("leaves a case still running open until it is past the target", () => {
    // Five cases of 10, 30, 10 and 30 hours, the last two still running, and one without a time.
    const table = { names: NAMES, ids: ["a", "b", "c", "d", "e"], offsets: Int32Array.of(0, 2, 4, 6, 8, 9), steps: Int32Array.of(0, 1, 0, 1, 0, 1, 0, 1, 0), ends: Float64Array.from([0, 10, 0, 30, 0, 10, 0, 30, NaN], (hour) => hour * HOUR), starts: null };
    const [result] = wholly(targetResultSlices(table, [caseTarget({ amount: "20", unit: "hours" }, null)!], calendarSeconds, Uint8Array.of(0, 0, 1, 1, 0)));
    expect([...result.met]).toEqual([1, 0, -1, 0, -2]);
    expect(countTarget(result)).toEqual({ met: 1, missed: 2 });
  });

  it("keeps the target of a log, and carries it to one opened beside it", () => {
    setCaseTargets("orders25.csv", [{ amount: "2", unit: "days" }]);
    carryCaseTargets("other.csv", "orders24.csv");
    expect(JSON.parse(stored.get("minera.caseTarget")!).log).toBe("orders25.csv");
    carryCaseTargets("orders25.csv", "orders24.csv");
    expect(JSON.parse(stored.get("minera.caseTarget")!)).toMatchObject({ log: "orders24.csv", targets: [{ amount: "2", unit: "days" }] });
  });

  it("offers the cases over and within it as groups", () => {
    const { flat, groupings, targets } = read(orders());
    const { a, b } = pickGroups(groupings, { by: "duration", a: "over", b: "within", since: null })!;
    expect([a.name.short, b!.name.short]).toEqual(["Over 2 days", "Within 2 days"]);
    const sides = Uint8Array.from({ length: 480 }, (_, index) => a.holds(index) ? 1 : 2), over = sides.filter((side) => side === 1).length;
    expect(compareCases(flat, sides, calendarSeconds, targets)!.targets[0].kept).toEqual([{ met: 0, missed: over }, { met: 480 - over, missed: 0 }]);
  });
});

describe("round LM-C68: the months beside each other", () => {
  it("says since when cases take shorter, and what that did for the target", () => {
    const { overview } = read(orders());
    expect(overview.rows[overview.change!.row].name.short).toBe("Jun 2025");
    const lines = overviewSentences(overview, longDuration).map(words);
    expect(lines[0]).toBe("Since Jun 2025 cases take 1 day less: 1.3 days on average, 2.2 days before. They spend 1 day less between “Check” and “Ship”.");
    expect(lines.at(-1)).toBe("Since Jun 2025 100% of them do, 0% before.");
    const [sheet] = overviewTables(overview, "Started in");
    expect(JSON.stringify(sheet)).toContain("Within 2 days");
  });

  it("finds no change where there is none", () => {
    const same = orders().map((trace) => ({ ...trace, events: trace.events.map((event, index) => index < 2 ? event : { ...event, timestamp: new Date(Date.parse(trace.events[1].timestamp!) + 30 * HOUR).toISOString() }) })) as unknown as Trace[];
    expect(read(same).overview.change).toBeNull();
  });

  it("tells a month whose cases still run apart, and finds nothing in it", () => {
    const { overview, running } = read(orders(8));
    expect(running.reduce((sum, one) => sum + one, 0)).toBeGreaterThan(0);
    const last = overview.rows.at(-1)!;
    expect(last.running / last.cases).toBeLessThan(0.1);
    // With most of August's orders not yet shipped, its short cases are no success.
    const cut = orders().map((trace) => ({ ...trace, events: trace.events.filter((event) => Date.parse(event.timestamp!) < Date.UTC(2025, 6, 2, 12)) })).filter((trace) => trace.events.length) as unknown as Trace[];
    const july = read(cut).overview.rows.at(-1)!;
    expect([july.name.short, july.unfinished, july.apart]).toEqual(["Jul 2025", true, false]);
    expect(overviewSentences(read(cut).overview, longDuration).map(words).join(" ")).not.toContain("Jul 2025:");
  });

  it("draws each month's average as its times on top of each other", () => {
    const { overview } = read(orders()), chart = periodChart(overview, { left: 0, right: 800, top: 0, floor: 100 }, 4);
    expect(chart.bars).toHaveLength(8);
    chart.bars.forEach((bar, index) => {
      expect(bar.parts.every((part) => part.time <= CHART_TIMES && part.height > 0)).toBe(true);
      expect(bar.parts.reduce((sum, part) => sum + part.height, 0)).toBeCloseTo(overview.rows[index].mean / chart.top * 100, 6);
    });
    expect(chart.bars[7].kept).toEqual([1]);
    expect(chart.marks).toEqual([0, 2, 4, 6]);
    expect(brokenLine([[0, 1], [1, 2], null, [3, 4]])).toBe("M0.0,1.0 L1.0,2.0 M3.0,4.0");
  });
});

describe("round LM-C68: exports of more tools", () => {
  const at = (i: number) => new Date(START + i * 7 * HOUR).toISOString().slice(0, 19), who = (i: number) => ["Ana Ruiz", "Ben Cole", "Cy Park"][(i * 7) % 3];
  const table = (header: string, row: (item: number, step: number, i: number) => string) => {
    const names = header.split(","), rows = Array.from({ length: 60 }, (_, i) => row(Math.floor(i / 4), i % 4, i).split(","));
    return { names, rows };
  };
  const guess = (header: string, row: (item: number, step: number, i: number) => string) => {
    const { names, rows } = table(header, row), roles = guessedCsvRoles(names, rows);
    return [roles.caseColumn, roles.activityColumn, roles.timestampColumn, roles.resourceColumn];
  };

  it("picks the columns by what they hold", () => {
    expect(guess("Date,Action,Card ID,Card Name,List Before,List After,Member", (item, step, i) => `${at(i)}Z,updateCard,65fa${item},Card no ${item},${["", "Backlog", "Doing", "Review"][step]},${["Backlog", "Doing", "Review", "Done"][step]},${who(i)}`))
      .toEqual(["Card ID", "List After", "Date", "Member"]);
    expect(guess("PZINSKEY,PXHISTORYFORREFERENCE,PXTIMECREATED,PYPERFORMER,PYMESSAGEKEY,PXHISTORYTYPE", (item, step, i) => { const time = `${at(i).replace(/[-:]/g, "")}.000 GMT`; return `HISTORY C-${item} #${time},ORG-WORK C-${item},${time},${who(i)},${["Case created", "Assigned to Clerk", "Approved", "Closed"][step]},Work`; }))
      .toEqual(["PXHISTORYFORREFERENCE", "PYMESSAGEKEY", "PXTIMECREATED", "PYPERFORMER"]);
    expect(guess("Auftrag,AFO,Arbeitsgang,Maschine,Anmeldung,Abmeldung,Personalnr.,Gutmenge", (item, step, i) => `FA-${item},${step + 1}0,${["Sägen", "Drehen", "Fräsen", "Prüfen"][step]},M${step},${at(i)},${at(i).replace(/00$/, "30")},${4401 + i % 3},100`))
      .toEqual(["Auftrag", "Arbeitsgang", "Abmeldung", "Personalnr."]);
    expect(guess("Application ID,Candidate,Job Title,Stage,Entered Stage On,Recruiter", (item, step, i) => `${70000 + item},Candidate ${item},Analyst,${["Review", "Screen", "Interview", "Offer"][step]},${at(i).slice(0, 10)},${who(item)}`))
      .toEqual(["Application ID", "Stage", "Entered Stage On", "Recruiter"]);
  });

  it("opens Zendesk's updates as a change history", () => {
    const { names, rows } = table("Update - Timestamp,Update ticket status,Ticket ID,Updater name,Updater role,Changes - Field name,Changes - Previous value,Changes - New value",
      (item, step, i) => `${at(i)}Z,open,${1000 + item},${who(i)},Agent,status,${["", "new", "open", "pending"][step]},${["new", "open", "pending", "solved"][step]}`);
    expect(changeLogColumns(names, rows)).toMatchObject({ field: "Changes - Field name", value: "Changes - New value", old: "Changes - Previous value" });
  });
});

describe("round LM-C68: times as people and browsers write them", () => {
  const one = (text: string) => looseTimeConverter([text])?.(text) ?? null;

  it("writes them as plain times", () => {
    const FEB = "2025-02-03T08:05:00";
    for (const text of ["3. Februar 2025 08:05", "Montag, 3. Februar 2025 um 08:05 Uhr", "Mo, 03.02.2025 08:05", "03.02.2025, 08:05", "03.02.2025 08:05 Uhr", "03.02.2025 08.05",
      "2025.02.03 08.05", "2025-02-03, 08:05", "2025-02-03 - 08:05:00", "3 Feb 2025, 08:05", "February 3, 2025 at 8:05 AM", "Monday, 3 February 2025, 8:05 AM", "lun. 3 févr. 2025 à 08:05",
      "3 de febrero de 2025, 8:05 a. m.", "Mon Feb  3 08:05:00 2025", "Mon 03/02/2025 08:05", "Mon 02/03/2025 08:05"]) expect([text, one(text)]).toEqual([text, FEB]);
    expect(one("Mon Feb 03 2025 08:05:00 GMT+0100 (Central European Standard Time)")).toBe(`${FEB}+01:00`);
  });

  it("leaves the order of day and month to the whole column where the sample does not show it", () => {
    expect(["03/02/2025, 08:05", "2/3/2025, 8:05:00\u202fPM", "08:05 03/02/2025", "3/02/25, 08:05"].map(one)).toEqual(["03/02/2025 08:05:00", "2/3/2025 20:05:00", "03/02/2025 08:05:00", "3/02/2025 08:05:00"]);
    const convert = looseTimeConverter(["3/02/25, 08:05", "14/02/25, 08:05"])!;
    expect(convert("3/02/25, 08:05")).toBe("2025-02-03T08:05:00");
    expect(looseTimeConverter(["2/3/25, 8:05 AM", "2/14/25, 8:05 AM"])!("2/3/25, 8:05 PM")).toBe("2025-02-03T20:05:00");
  });

  it("leaves alone what the CSV reader reads, and what is no time", () => {
    for (const text of ["2025-02-03 08:05:00", "2025-02-03T08:05:00.123+01:00", "03/02/2025 08:05", "Feb 3, 2025 8:05 AM", "3-Feb-2025 08:05", "Mon, 03 Feb 2025 08:05:00 +0000"]) expect([text, one(text)]).toEqual([text, null]);
    for (const text of ["Order 5 created 2025", "1.2.2025.3", "10.0.0.12", "Room 12, 2025", "Maintenance 12 2024", "08:05 - 09:10", "31. Februar 2025", "2025-02-03, 25:05", "Mon"]) expect([text, looksLikeLooseTime(text)]).toEqual([text, false]);
  });

  it("rewrites the timestamp column before the log opens, and reads a start column and changes the same way", () => {
    const rows = [["A", "03.02.2025 08:05 Uhr"], ["A", "04.02.2025 09:10 Uhr"]], rewrite = timeColumnRewrite(rows, 1)!;
    expect(rewrite.kind).toBe("loose");
    expect(withReadableTimes("Fall;Zeit\nA;03.02.2025 08:05 Uhr\nA;offen\n", ";", "Zeit", rewrite.convert)).toBe("Fall;Zeit\nA;2025-02-03T08:05:00\nA;offen\n");
    expect(looksLikeDate("Mo, 03.02.2025 um 08:05 Uhr")).toBe(true);
    expect(changeTime("Mo, 03.02.2025 um 08:05 Uhr")).toBe(Date.UTC(2025, 1, 3, 8, 5));
    expect(parseStartTime("03.02.2025 um 08:05 Uhr", true)).toBe(parseStartTime("03.02.2025 08:05", true));
  });
});
