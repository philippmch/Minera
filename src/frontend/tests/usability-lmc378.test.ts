// Round LM-C378: files nobody had tried: an airline's turnarounds and a railway's stops day by day, a yard's gates, port calls, a laboratory's
// initials, court dockets, a works' week days, and visits whose events stand as pairs.
import { describe, expect, it } from "vitest";
import { stepsNamedLike } from "../src/attribute-breakdown";
import { seenBefore } from "../src/csv-across";
import { dayRunRoles, dayRunsText, daysOn, fileWithDayRuns } from "../src/csv-day-runs";
import { delayedClocksText, fileWithDelayedClocks } from "../src/csv-delayed-clocks";
import { writtenTimeText } from "../src/csv-date-time";
import { placeEntered, placeMark, stepMark } from "../src/csv-step-marks";
import { recurringSteps } from "../src/csv-step-texts";
import { timelineRecords } from "../src/json-table";
import { casesOfLogSlices } from "../src/flat-cases";
import { onPlanSlices, toldPlans } from "../src/on-plan";
import { wholly } from "../src/slices";
import type { Trace } from "../src/types";

const table = (name: string, rows: readonly (readonly (string | number)[])[], delimiter = ",") => new File([rows.map((row) => row.join(delimiter)).join("\n") + "\n"], name, { type: "text/csv" });
const two = (value: number) => String(value).padStart(2, "0");

describe("round LM-C378: what runs again every day", () => {
  const steps = ["On block", "Cleaning done", "Boarding", "Off block"];
  /** A flight that lands at 23:10 and leaves after midnight, and one of the morning, on eight days. */
  const turns = () => [["Flight", "Flight Date", "Milestone", "Target Time", "Actual Time"], ...Array.from({ length: 8 }, (_, day) => [["KL923", 23 * 60 + 10], ["KL101", 6 * 60]].flatMap(([flight, from]) =>
    steps.map((step, at) => { const planned = Number(from) + 20 * at, clock = (minutes: number) => `${two(Math.floor(minutes / 60) % 24)}:${two(minutes % 60)}`; return [flight, `${two(day + 27 > 31 ? day - 4 : day + 27)}${day + 27 > 31 ? "FEB" : "JAN"}26`, step, clock(planned), clock(planned + 7)]; }))).flat()];

  it("has each clock on its day, those after midnight on the next, over the end of a month", async () => {
    const file = table("turns.csv", turns()), read = await fileWithDayRuns(file, await file.text(), false);
    expect(dayRunRoles(read)).toMatchObject({ caseColumn: "Flight", day: "Flight Date", timestampColumn: "Actual Time", steps: ["Milestone"] });
    const lines = (await read!.text()).trim().split("\n");
    expect(lines).toHaveLength(65);
    const late = lines.filter((line) => line.startsWith("KL923,31JAN26"));
    expect(late[0]).toMatch(/2026-01-31 23:?10.*2026-01-31 23:?17/);
    expect(late[3]).toMatch(/2026-02-01 00:?10.*2026-02-01 00:?17/);
    expect(dayRunsText(read)).toBe("“Target Time” and “Actual Time” hold times of day. They are read on the day in “Flight Date”, those after midnight on the next one.");
  });

  it("goes by the plan where the first step was already late into the next day", () => {
    const at = (hour: number, minute: number) => hour * 3600 + minute * 60;
    expect(daysOn([at(0, 10), at(0, 40)], [at(23, 50), at(0, 20)])).toEqual([1, 1]);
    expect(daysOn([at(22, 0), at(23, 50), at(0, 30)])).toEqual([0, 0, 1]);
    expect(daysOn([at(0, 30), at(23, 50), at(22, 0), at(21, 0)])).toEqual([1, 0, 0, 0]);
    expect(daysOn([at(8, 0), Number.NaN, at(9, 0)])).toEqual([0, 0, 0]);
  });

  it("leaves a table alone whose orders come on one day, or whose times have a day", async () => {
    const orders = table("orders.csv", [["Order", "Date", "Step", "Time"], ...Array.from({ length: 30 }, (_, id) => steps.map((step, at) => [`O${id}`, `2026-03-${two(id % 28 + 1)}`, step, `${two(8 + at)}:15`])).flat()]);
    expect(await fileWithDayRuns(orders, await orders.text(), false)).toBeNull();
    const dated = table("dated.csv", [["Flight", "Flight Date", "Milestone", "Actual"], ...Array.from({ length: 10 }, (_, day) => steps.map((step, at) => ["KL1", `2026-03-${two(day + 1)}`, step, `2026-03-${two(day + 1)} ${two(8 + at)}:15`])).flat()]);
    expect(await fileWithDayRuns(dated, await dated.text(), false)).toBeNull();
  });
});

describe("round LM-C378: a plan and its delay in one cell", () => {
  const stops = ["Hamburg", "Hannover", "Fulda", "Frankfurt"];
  const trains = (mark: (by: number) => string) => table("zuglauf.csv", [["Zug", "Datum", "Halt", "Ankunft"], ...Array.from({ length: 9 }, (_, day) => stops.map((stop, at) => ["IC 2045", `${two(day + 2)}.03.2026`, stop, `${two((21 + at) % 24)}:5${at}${mark([0, 7, 12, 35][(at + day) % 4] - (day === 8 ? 1 : 0))}`])).flat()], ";");

  it("is the time it came at, beside the one planned", async () => {
    const file = trains((by) => by ? ` (${by > 0 ? "+" : ""}${by})` : ""), read = await fileWithDelayedClocks(file, await file.text(), false), lines = (await read!.text()).trim().split("\n");
    expect(lines[0]).toBe("Zug;Datum;Halt;Ankunft;Ankunft (Plan)");
    expect(lines.slice(1, 5).map((line) => line.split(";").slice(3))).toEqual([["21:50", "21:50"], ["22:58", "22:51"], ["00:04", "23:52"], ["01:28", "00:53"]]);
    expect(delayedClocksText(read)).toBe("“Ankunft” holds the planned time with the minutes it came later: “22:51 (+7)” is read as 22:58. The planned time is in “Ankunft (Plan)”.");
    const daily = await fileWithDayRuns(read!, await read!.text(), false), row = (await daily!.text()).split("\n")[3];
    expect(row).toMatch(/03\.03\.2026 00:04;02\.03\.2026 23:52/);
  });

  it("is no delay where it is the next day's flight, a zone, or hardly ever there", async () => {
    for (const mark of [(by: number) => by > 7 ? " (+1)" : "", () => " +01", () => " +0100"]) { const file = trains(mark); expect(await fileWithDelayedClocks(file, await file.text(), false)).toBeNull(); }
  });
});

describe("round LM-C378: places entered and left", () => {
  const moves = (words: readonly [string, string], column = "Geofence") => [["Container", column, "Event", "Time"], ...Array.from({ length: 12 }, (_, id) => ["Gate", "Yard", "Quay"].flatMap((place, at) => words.map((word, which) => [`C${id}`, place, word, `2026-03-0${1 + at} 0${which + 8}:00`]))).flat()];
  const placed = ([names, ...rows]: string[][]) => placeEntered(names, rows, "Container", "Event");

  it("make the place the step, entered when it began and left when it was over", () => {
    expect(placed(moves(["ENTER", "EXIT"]))).toBe("Geofence");
    expect(placed(moves(["Ankunft", "Abfahrt"], "Standort"))).toBe("Standort");
    expect(placed(moves(["ENTER", "EXIT"], "Colour"))).toBeNull();
    expect(placed(moves(["Loaded", "Weighed"]))).toBeNull();
  });
  it("leave “Enter details” a step", () => {
    expect([placeMark("Enter details"), stepMark("Enter"), placeMark("geofence_exit")]).toEqual([null, null, "complete"]);
  });
});

describe("round LM-C378: ships and aircraft by their codes", () => {
  const names = ["ATA", "ATB", "Ops Completed", "ATD"];
  it("hold each planned time to the same one that came about", () => {
    expect(["ETA", "ETB", "ETD", "STD"].map((key) => stepsNamedLike(key, names)?.indexOf(true))).toEqual([0, 1, 3, 3]);
    expect(stepsNamedLike("ETB", ["Arrived", "Berthed", "Sailed"])).toEqual([false, true, false]);
    expect(stepsNamedLike("SIBT", ["AIBT", "AOBT"])).toEqual([true, false]);
  });
  it("say nothing of a berth that is later than the arrival was planned", () => {
    const HOUR = 3_600_000, start = Date.UTC(2026, 0, 5), iso = (time: number) => new Date(time).toISOString();
    // Every third ship waits two days for her berth; she mostly arrives a while after her ETA.
    const calls = Array.from({ length: 300 }, (_, id) => {
      const eta = start + id * 9 * HOUR, ata = eta + (id % 5) * 3 * HOUR, etb = eta + 4 * HOUR, atb = ata + (id % 3 ? 4 : 48) * HOUR;
      return { case_id: `P${id}`, attributes: {}, events: [ata, atb, atb + 30 * HOUR, atb + 33 * HOUR].map((time, step) => ({ activity: step, resource: null, timestamp: iso(time), attributes: { ETA: iso(eta), ETB: iso(etb), ETD: iso(etb + 34 * HOUR) } })) } as unknown as Trace;
    });
    const told = toldPlans(wholly(onPlanSlices(wholly(casesOfLogSlices(calls, names as never)) as never)));
    expect(new Set(told.map(({ label, step }) => `${label} ${names[step]}`))).toEqual(new Set(["ETA ATA", "ETB ATB", "ETD ATD"]));
  });
});

describe("round LM-C378: days by their week, last year's board, signatures, pairs", () => {
  it("reads 2026-W05-3", () => {
    expect(["2026-W05-3", "2026W053", "2026-W53-7", "2025-W53-1", "2026-W05-8"].map((text) => writtenTimeText(text)?.slice(0, 10) ?? null)).toEqual(["2026-01-28", "2026-01-28", "2027-01-03", null, null]);
  });
  it("takes the year before for weeks that had all been seen", () => {
    const plan = (year: number) => ({ kind: "days", kept: [], days: [{ at: 1, date: `${year}-01-12` }, { at: 2, date: `${year}-06-01` }], period: "week", year, step: "Status" }) as never, last = () => plan(2025);
    expect(seenBefore(plan(2026), last, Date.UTC(2026, 0, 3))).toMatchObject({ year: 2025 });
    expect(seenBefore(plan(2026), last, Date.UTC(2026, 5, 3))).toMatchObject({ year: 2026 });
    const soon = { ...(plan(2026) as object), days: [{ at: 1, date: "2026-01-12" }, { at: 2, date: "2026-02-02" }] } as never;
    expect(seenBefore(soon, last, Date.UTC(2026, 0, 3))).toMatchObject({ year: 2026 });
    expect(seenBefore(plan(2026), () => null, Date.UTC(2026, 0, 3))).toMatchObject({ year: 2026 });
  });
  it("makes one step of an order whoever signed it", () => {
    const judges = ["P. Singh", "Ann Marie Lowe", "R. Ortega"], texts = Array.from({ length: 60 }, (_, at) => [`ORDER granting ${at + 2} Motion to Dismiss. Signed by Hon. ${judges[at % 3]} on 3/${at % 28 + 1}/2026.`, `COMPLAINT against Acme Corp. filed by Jane Roe ${at}.`]).flat(), step = recurringSteps(texts);
    expect(new Set(texts.filter((text) => text.startsWith("ORDER")).map((text) => step?.(text))).size).toBe(1);
  });
  it("gives each pair of a time and a step a record of its own", () => {
    const pairs = [1, 2, 3].map((id) => ({ id, timeline: [[`2026-03-0${id}T08:00:00`, "Checked in"], [`2026-03-0${id}T08:20:00`, "Left"]] }));
    expect((timelineRecords(pairs) as never as { timeline: unknown }[])[0].timeline).toEqual([{ time: "2026-03-01T08:00:00", activity: "Checked in" }, { time: "2026-03-01T08:20:00", activity: "Left" }]);
    const lists = [1, 2, 3].map((id) => ({ id, steps: ["Checked in", "Left"], times: [`2026-03-0${id}T08:00:00`, `2026-03-0${id}T08:20:00`] }));
    expect((timelineRecords({ visits: lists }) as never as { visits: unknown[] }).visits[1]).toEqual({ id: 2, events: [{ times: "2026-03-02T08:00:00", steps: "Checked in" }, { times: "2026-03-02T08:20:00", steps: "Left" }] });
    const other = [1, 2, 3].map((id) => ({ id, tags: ["a", "b"], sizes: [[1, 2], [3, 4]] }));
    expect(timelineRecords(other)).toEqual(other);
  });
});
