import { describe, expect, it } from "vitest";
import { caseSearchIndex, caseSearchIndexSlices } from "../src/app-logic";
import { attributeBreakdowns, dateMonth, dateWall, deadlineName, readsAsDate } from "../src/attribute-breakdown";
import { caseTargets, countTarget, targetGoal, targetLateness, withDueTarget, NO_TARGET, type TargetSetting } from "../src/case-target";
import { stepOfDate } from "../src/case-dates";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { anyUnixTimeText } from "../src/csv-date-time";
import { milestoneColumns, milestoneText } from "../src/csv-milestones";
import { stepDurationColumns, stepDurationPlan, withStepDurations } from "../src/csv-step-duration";
import { dottedColorColumns, dottedColorColumnSlices } from "../src/dotted-chart";
import { casesOfLogSlices, joinLogSlices } from "../src/flat-cases";
import { targetSentence } from "../src/group-overview";
import { eventInstants, logClock, logClockSlices } from "../src/log-clock";
import { logCasesSlices, targetsOfLogSlices } from "../src/over-time";
import { codedSteps } from "../src/sap-codes";
import { inSlices, wholly } from "../src/slices";
import { calendarSeconds, longDuration, slowestCases, summarizeDurations, traceWaits } from "../src/timing-overview";
import type { MineraExport, Trace } from "../src/types";
import { warmTraceSlices } from "../src/warm-traces";
import { pathWaits } from "../src/working-hours";

// Round LM-C70: cases held to their own due date, dates as people and SAP write them, SAP's step codes in words, and a
// big log's cases read in slices as they arrive.

const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2025, 0, 6, 8);
const NAMES = ["Open", "Reply", "Shipped"];
const iso = (time: number) => new Date(time).toISOString();
const spoken = (line: ReturnType<typeof targetSentence>) => (line ?? []).map((run) => typeof run === "string" ? run : run.b).join("");

/** 40 orders of 1 to 4 days, all due at the end of their third day. */
const orders = (due: (day: number) => string, key = "Due date") => Array.from({ length: 40 }, (_, i) => {
  const at = START + i * DAY;
  return { case_id: `O-${i}`, attributes: {}, events: [0, 1, 2].map((activity) => ({ activity, timestamp: iso(at + (activity === 2 ? (i % 4) + 1 : activity / 4) * DAY), resource: i % 2 ? "ana" : "ben", attributes: { [key]: due(at + 2 * DAY), Region: i % 3 ? "North" : "South" } })) };
}) as unknown as Trace[];
const dashed = (time: number) => iso(time).slice(0, 10);
const held = (traces: Trace[], settings: readonly TargetSetting[], end: number | null = null) => {
  const table = wholly(logCasesSlices(traces, NAMES, end));
  return { table: table.table, results: wholly(targetsOfLogSlices(table, caseTargets(settings, null), calendarSeconds)) };
};

describe("round LM-C70: cases held to their own date", () => {
  it("counts the cases that finish by their due date and how late the others are", () => {
    const { table, results } = held(orders(dashed), withDueTarget([], "event:Due date", null));
    expect([...table.dates!].map(([id, date]) => [id, date.named])).toEqual([["event:Due date", true]]);
    // Done after 1 and 2 days: in time (the day itself counts whole); after 3 and 4 days: 8 and 32 hours past midnight.
    expect(countTarget(results[0])).toEqual({ met: 20, missed: 20 });
    expect(targetGoal(results[0].target)).toBe("by their Due date");
    expect(Math.round(targetLateness(results[0]) / 3600)).toBe(8);
    expect(spoken(targetSentence(countTarget(results[0]), results[0].target, longDuration(targetLateness(results[0]))))).toMatch(/^50% of the cases finish by their Due date; 20 are late, typically by 8 hours/);
  });

  it("holds a step to it, and reads the date however it is written", () => {
    const german = (time: number) => { const [y, m, d] = dashed(time).split("-"); return `${["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"][new Date(time).getUTCDay()]}, ${d}.${m}.${y}`; };
    for (const write of [german, (time: number) => dashed(time).replaceAll("-", ""), (time: number) => `${dashed(time)} 00:00:00`]) {
      const { results } = held(orders(write), withDueTarget([], "event:Due date", "Shipped"));
      expect(countTarget(results[0])).toEqual({ met: 20, missed: 20 });
      expect(countTarget(held(orders(write), withDueTarget([], "event:Due date", "Reply")).results[0])).toEqual({ met: 40, missed: 0 });
    }
  });

  it("keeps the dates of two logs side by side, the second's on the first's clock", () => {
    const table = wholly(casesOfLogSlices(orders(dashed), NAMES)), clock = logClock(orders(dashed));
    const joined = wholly(joinLogSlices({ table, clock }, { table, clock })).table.dates!.get("event:Due date")!;
    expect(joined.at).toHaveLength(80);
    expect([...joined.at.slice(40)]).toEqual([...table.dates!.get("event:Due date")!.at]);
  });

  it("offers the step a date is for by its name, and no start date", () => {
    const { table } = held(orders(dashed, "Shipping date due"), [NO_TARGET]);
    const [date] = table.dates!.values();
    expect(stepOfDate(date, table)).toBe("Shipped");
    expect([...held(orders((time) => dashed(time - 400 * DAY), "Contract start"), [NO_TARGET]).table.dates!.keys()]).toEqual([]);
  });
});

describe("round LM-C70: dates as they are written", () => {
  it("reads weekdays, months by name and SAP's eight digits", () => {
    for (const text of ["Fr, 14.03.2025", "3. Februar 2025", "14/03/2025 17h00", "20250314", "20250314.0"]) expect(readsAsDate(text), text).toBe(true);
    for (const text of ["20251399", "4500000000", "12345678", "Fr", ""]) expect(readsAsDate(text), text).toBe(false);
    expect(dateMonth("20250314")).toEqual({ year: 2025, month: 3 });
    expect(dateMonth("3. Februar 2025")).toEqual({ year: 2025, month: 2 });
    expect(dateWall("20250314", false)).toBe(dateWall("2025-03-14", false));
  });

  it("shows a column of eight-digit days by month, not as amounts", () => {
    const [eindt] = attributeBreakdowns(orders((time) => dashed(time).replaceAll("-", ""), "EINDT")).filter((column) => column.key === "EINDT");
    expect(eindt.values.map((row) => row.label ?? row.value).slice(0, 2)).toEqual(["January 2025", "February 2025"]);
  });

  it("knows more names of deadlines", () => {
    for (const name of ["Streefdatum", "Need By Date", "Frist bis", "Liefertermin", "Date d'échéance"]) expect(deadlineName(name), name).toBe(true);
    for (const name of ["Needs approval", "Created", "Birthday"]) expect(deadlineName(name), name).toBe(false);
  });
});

describe("round LM-C70: codes and exports", () => {
  it("offers words for SAP's codes, by the column where they are plain numbers", () => {
    const movements = codedSteps(["101", "261", "999"], "BWART")!;
    expect([movements.what, movements.groups.map((group) => group.names[0]), movements.unknown]).toEqual(["SAP movement types", ["101", "261"], ["999"]]);
    expect(codedSteps(["101", "261"], "Room")).toBeNull();
    expect(codedSteps(["ME51N", "ME21N", "MIGO"], "Step")!.groups).toHaveLength(3);
    expect(codedSteps(["Open", "Closed", "MIGO"], "Step")).toBeNull();
  });

  it("finds step and person columns of more tools", () => {
    const roles = (names: string[], row: (i: number) => string[]) => { const { caseColumn, activityColumn, timestampColumn, resourceColumn } = guessedCsvRoles(names, Array.from({ length: 40 }, (_, i) => row(i))); return [caseColumn, activityColumn, timestampColumn, resourceColumn]; };
    const time = (i: number) => iso(START + i * 5 * HOUR).slice(0, 16).replace("T", " "), case_ = (i: number) => `K-${Math.floor(i / 4)}`, step = (i: number) => ["New", "Work", "Test", "Done"][i % 4], who = (i: number) => ["Ana Ruiz", "Ben Cole"][i % 2];
    for (const names of [["WONUM", "STATUS", "CHANGEDATE", "CHANGEBY"], ["N° OT", "Statut", "Date de modification", "Technicien"], ["Meldingnummer", "Status", "Datum wijziging", "Gewijzigd door"], ["Auftrag", "Vorgang", "Rückmeldung", "Werker"]])
      expect(roles(names, (i) => [case_(i), step(i), time(i), who(i)])).toEqual(names);
  });

  it("leaves HubSpot's create and close date out where they say a stage again", () => {
    const names = ["Record ID", "Create Date", "Close Date", 'Date entered "Offer"', 'Date entered "Won"'];
    const rows = Array.from({ length: 30 }, (_, i) => { const a = iso(START + i * DAY).slice(0, 16), b = iso(START + (i + 3) * DAY).slice(0, 16); return [String(9000 + i), a, b, a, b]; });
    const columns = milestoneColumns(names, rows)!, steps = columns.dates.filter((date) => date.step).map((date) => date.name);
    expect(steps).toEqual(names.slice(3));
    expect(milestoneText(columns, steps)).toContain("“Close Date” (the moment of “");
    // A lost deal closes without a stage: its close date stays a step.
    const lost = rows.map((row, i) => i % 3 ? row : [...row.slice(0, 4), ""]);
    expect(milestoneColumns(names, lost)!.dates.find((date) => date.name === "Close Date")!.step).toBe(true);
  });

  it("reads how long steps took beside a time since 1970", () => {
    const names = ["build", "stage", "startTimeMillis", "durationMillis"], rows = Array.from({ length: 30 }, (_, i) => [`app-${Math.floor(i / 3)}`, ["Checkout", "Build", "Test"][i % 3], String(1745202240000 + i * 600_000), String(1000 * (60 + i))]);
    const [took] = stepDurationColumns(names, rows, "startTimeMillis", "build");
    expect([took.name, took.picked, took.side, took.reading.unit]).toEqual(["durationMillis", true, "start", "ms"]);
    const plan = stepDurationPlan(names, "startTimeMillis", { column: took.name, side: took.side, unit: "ms", dayHours: took.reading.dayHours }, false);
    const [head, first] = withStepDurations([names, ...rows].map((row) => row.join(",")).join("\n"), ",", plan).split("\n").map((line) => line.split(","));
    const at = (name: string) => first[head.indexOf(name)];
    expect(Date.parse(at(plan.endName!).replace(" ", "T")) - Date.parse(at("startTimeMillis"))).toBe(60_000);
    expect([anyUnixTimeText("1745202240"), anyUnixTimeText("202404180816"), anyUnixTimeText("4711")]).toEqual(["2025-04-21T02:24:00Z", null, null]);
  });
});

describe("round LM-C70: a big log's cases read in slices", () => {
  it("works out what the views read first, the same as at once", async () => {
    const once = orders(dashed), sliced = orders(dashed);
    await inSlices(warmTraceSlices(sliced, NAMES));
    const texts = (traces: Trace[]) => caseSearchIndex(traces, NAMES).map(({ key, text }) => [key, text]);
    expect(texts(sliced)).toEqual(texts(once));
    expect(dottedColorColumns(sliced)).toEqual(dottedColorColumns(once));
    expect(logClock(sliced)).toEqual(logClock(once));
    expect(wholly(logClockSlices(once))).toBe(logClock(once));
    expect(wholly(dottedColorColumnSlices(once))).toEqual(dottedColorColumns(once));
    expect([...eventInstants(sliced[3].events)]).toEqual(once[3].events.map((event) => Date.parse(event.timestamp)));
  });

  it("indexes the cases again when a step is renamed", () => {
    const traces = orders(dashed), renamed = ["Opened", "Reply", "Shipped"];
    const before = wholly(caseSearchIndexSlices(traces, NAMES));
    expect(caseSearchIndex(traces, [...NAMES])).toBe(before);
    expect(caseSearchIndex(traces, renamed)[0].text).toContain("opened");
  });

  it("counts waits, durations and the slowest cases as before", () => {
    const traces = orders(dashed), data = { activities: NAMES.map((name) => ({ name })) } as unknown as MineraExport;
    const waits = traceWaits(data, traces, calendarSeconds), paths = [...pathWaits(traces, calendarSeconds).values()];
    expect(waits.map((row) => [row.to, row.count, row.median / 3600])).toEqual([["Shipped", 40, 54], ["Reply", 40, 6]]);
    expect(paths.map((path) => path.median / 3600)).toEqual([6, 54]);
    const durations = [5, 1, 9, 9, 3, 7, 7, 2, 8, 4, 6, 7].map((seconds, i) => ({ caseId: `c${String(i).padStart(2, "0")}`, seconds, events: 2 }));
    expect(slowestCases(durations, 4).map((entry) => entry.caseId)).toEqual(["c02", "c03", "c08", "c05"]);
    expect(summarizeDurations(durations)).toMatchObject({ count: 12, max: 9 });
  });
});
