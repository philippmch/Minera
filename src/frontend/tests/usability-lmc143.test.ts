// Round LM-C143: a few different amounts have a limit too, a finding is told from the number on where it jumps, a middle time between two days is no finding, who is slow at the weekend only is said so, and dates and times offices write.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns, compareMedians, durationStandOuts, durationStandOutSlices, severalAmounts } from "../src/attribute-breakdown";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { joinedDayClock, splitDateTimeColumns } from "../src/csv-date-time";
import { longerStepSlices } from "../src/log-findings";
import { logCasesSlices } from "../src/over-time";
import { outcomeStandOutSlices } from "../src/outcomes";
import { wholly } from "../src/slices";
import type { Trace } from "../src/types";

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
/** The same numbers in every run, dealt as by chance. */
const dealer = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const iso = (at: number) => new Date(at).toISOString();

describe("a number with a few different values", () => {
  const NAMES = ["Placed", "Checked", "Rejected", "Packed", "Shipped"], RUNS = [100, 250, 500, 1000, 2500, 5000, 10000, 20000];
  const log = (rejected: (copies: number) => number, key = "Copies", seed = 2) => {
    const chance = dealer(seed);
    return Array.from({ length: 2400 }, (_, index) => {
      const copies = RUNS[Math.floor(chance() * RUNS.length)], steps = [0, 1, ...(chance() < rejected(copies) ? [2] : []), 3, 4];
      let at = Date.UTC(2025, 0, 6, 8) + index * HOUR;
      return { case_id: `J-${index}`, attributes: { [key]: String(copies) }, events: steps.map((activity) => ({ activity, timestamp: iso(at += (2 + 20 * chance()) * HOUR), attributes: {} })) };
    }) as unknown as Trace[];
  };
  const found = (traces: Trace[]) => wholly(outcomeStandOutSlices(traces, wholly(logCasesSlices(traces, NAMES)), attributeBreakdowns(traces)));
  it("is told by the number from which on cases go otherwise, with all of them", () => {
    const [item, ...rest] = found(log((copies) => copies >= 5000 ? 0.28 : 0.05));
    expect(item.label).toBe("Copies of 5,000 or more");
    expect(item.row.band).toMatchObject({ from: 5000, max: 20000 });
    expect(item.held / item.cases).toBeCloseTo(0.28, 1);
    expect(item.othersHeld / item.others).toBeCloseTo(0.05, 1);
    expect(rest).toEqual([]);
  });
  it("and stays a list of its values where there is none", () => {
    const [copies] = attributeBreakdowns(log(() => 0.1));
    expect(copies.values.map(({ label }) => Number(label)).sort((a, b) => a - b)).toEqual(RUNS);
    expect(copies.values.some(({ band }) => band)).toBe(false);
  });
  it("not where the number says which one", () => {
    expect(severalAmounts("Copies", RUNS)).toBe(true);
    expect(severalAmounts("Quantity", [1, 2, 3, 4, 5])).toBe(true);
    for (const [key, numbers] of [["Store", RUNS], ["Postal code", RUNS], ["Priority", [1, 2, 3, 4, 5]], ["Tables", [1, 2, 3, 4, 5]], ["Copies", [100, 5000, 20000]]] as const) expect(severalAmounts(key, numbers)).toBe(false);
  });
});

describe("a middle time between two days", () => {
  it("is no finding where both halves take the same", () => {
    // Cases take about 1, 2, 3 or 4 days, hardly any between; of the part a few more take 2 than 3.
    const days = (counts: readonly number[]) => Float64Array.from(counts.flatMap((count, day) => Array.from({ length: count }, (_, at) => (day + 1 + 0.1 * at / count) * 86_400))).sort();
    const part = days([170, 200, 85, 260]), others = days([600, 500, 600, 700]), all = Float64Array.from([...part, ...others]).sort();
    expect(compareMedians(all, part, 60)).toBeNull();
    const slower = days([60, 90, 200, 365]);
    expect(compareMedians(Float64Array.from([...slower, ...others]).sort(), slower, 60)).not.toBeNull();
  });
  it("whose cases do take longer is still told", () => {
    const chance = dealer(11), traces = Array.from({ length: 900 }, (_, index) => {
      const region = ["North", "South", "West"][index % 3], start = Date.UTC(2025, 0, 6, 8) + index * HOUR;
      return { case_id: `${index}`, attributes: { Region: region }, events: [0, (region === "South" ? 5 : 3.5) * DAY * (0.5 + chance())].map((after, activity) => ({ activity, timestamp: iso(start + after), attributes: {} })) };
    }) as unknown as Trace[];
    expect(durationStandOuts(traces, attributeBreakdowns(traces), ["Opened", "Closed"]).map(({ label }) => label)).toContain("Region “South”");
  });
});

describe("who is slow at some times only", () => {
  const NAMES = ["Entered", "Picked", "Delivered"], START = Date.UTC(2025, 0, 6);
  const found = (minutes: (who: string, weekend: boolean) => number) => {
    const chance = dealer(3), traces = Array.from({ length: 3600 }, (_, index) => {
      const day = Math.floor(index / 30), who = ["Robot A", "Robot B"][Math.floor(2 * chance())];
      let at = START + day * DAY + (6 + 14 * chance()) * HOUR;
      const step = (activity: number, resource: string, long: number) => { const from = at += (2 + 10 * chance()) * MINUTE; at += long * (0.6 + 0.8 * chance()) * MINUTE; return { activity, resource, timestamp: iso(at), attributes: { StartTime: iso(from), Staff: resource } }; };
      return { case_id: `RX-${index}`, attributes: {}, events: [step(0, "Ward", 4), step(1, who, minutes(who, day % 7 > 4)), step(2, "Porter", 9)] };
    }) as unknown as Trace[];
    return wholly(longerStepSlices({ traces, breakdowns: attributeBreakdowns(traces), activities: NAMES })).filter(({ step, reason }) => step === 1 && reason.name === "org:resource");
  };
  it("is told with those times", () => {
    const [item] = found((who, weekend) => who === "Robot B" && weekend ? 30 : 8);
    expect(item.when).toMatchObject({ kind: "work", step: 1, window: { unit: "day", from: 5, length: 2 }, by: { name: "Robot B" } });
    expect(item.when!.median[0]).toBeGreaterThan(3 * item.when!.median[1]);
  });
  it("and without them where it always is", () => {
    const [item] = found((who) => who === "Robot B" ? 16 : 8);
    expect(item.reason.value === "Robot B").toBe(item.reason.median > item.reason.othersMedian);
    expect(item.when).toBeUndefined();
  });
});

describe("columns as offices write them", () => {
  const rows = (row: (c: number, s: number, at: Date) => string[]) => Array.from({ length: 30 }, (_, c) => Array.from({ length: 4 }, (_, s) => row(70421 + 3 * c, s, new Date(Date.UTC(2025, 2, 3, 6, 7 * (c % 8)) + c * 5 * HOUR + s * 5 * HOUR)))).flat();
  const pad = (value: number) => String(value).padStart(2, "0"), day = (at: Date) => `${pad(at.getUTCDate())}/${pad(at.getUTCMonth() + 1)}/${at.getUTCFullYear()}`, clock = (at: Date) => `${pad(at.getUTCHours())}${pad(at.getUTCMinutes())}`;
  const STEPS = ["Applied", "Biometrics", "Decision", "Despatched"];
  it("a time of four digits goes with its date, and a caseworker's number is no case", () => {
    const names = ["URN", "Checkpoint name", "Checkpoint date", "Checkpoint time", "Caseworker ID"], table = rows((c, s, at) => [`GWF${c}`, STEPS[s], day(at), clock(at), `CW0${(c + s) % 7}`]);
    expect(splitDateTimeColumns(names, table)).toMatchObject({ date: "Checkpoint date", time: "Checkpoint time" });
    expect(guessedCsvRoles(names, table)).toMatchObject({ caseColumn: "URN", activityColumn: "Checkpoint name", resourceColumn: "Caseworker ID" });
    expect(joinedDayClock("03/03/2025", "0812")).toBe("03/03/2025 08:12");
    expect(joinedDayClock("03/03/2025", "812")).toBe("03/03/2025 08:12");
  });
  it("but not how long something took, nor numbers past the hour", () => {
    expect(splitDateTimeColumns(["Ref", "Date", "Handling time"], rows((c, s, at) => [`${c}`, day(at), String(100 + 37 * ((c + s) % 20))]))).toBeNull();
  });
  it("a weekday before the date is left out", () => {
    const names = ["Session Id", "Action", "Date", "Time"];
    for (const [write, joined] of [[(at: Date) => `Mon ${day(at)}`, "03/03/2025 8:12 AM"], [(at: Date) => `Mo., ${day(at).replace(/\//g, ".")}`, "03.03.2025 8:12 AM"]] as const) {
      const table = rows((c, s, at) => [String(c), STEPS[s], write(at), "8:12 AM"]);
      expect(splitDateTimeColumns(names, table)).toMatchObject({ date: "Date", time: "Time" });
      expect(joinedDayClock(table[0][2], "8:12 AM")).toBe(joined);
    }
  });
  it("fourteen digits are the time whatever the column is called, and CompletedTime goes before StartTime", () => {
    expect(guessedCsvRoles(["MSH-10", "PV1-19", "EVN-1", "EVN-2"], rows((c, s, at) => [`M${c}${s}`, `V${c}`, ["A04", "A01", "A02", "A03"][s], iso(+at).replace(/\D/g, "").slice(0, 14)]))).toMatchObject({ caseColumn: "PV1-19", activityColumn: "EVN-1", timestampColumn: "EVN-2" });
    expect(guessedCsvRoles(["ReleaseVersion", "EnvironmentName", "StartTime", "CompletedTime"], rows((c, s, at) => [`1.0.${c}`, ["Dev", "Test", "Staging", "Production"][s], iso(+at), iso(+at + 5 * MINUTE)])).timestampColumn).toBe("CompletedTime");
  });
});

describe("cases still running when the log ends", () => {
  const NAMES = ["Placed", "Printed", "Bound", "Shipped"], found = (traces: Trace[], running: readonly string[] = []) => wholly(durationStandOutSlices(traces, attributeBreakdowns(traces), NAMES, undefined, undefined, function* () { return new Set(running); })).map(({ label }) => label);
  it("do not make the months before them look slow", () => {
    // Cases take 40 to 60 days whatever they are; the last 300 have only just begun, and none of them is of batch b.
    const chance = dealer(5), traces = Array.from({ length: 1200 }, (_, index) => {
      const batch = index < 900 ? index % 6 : [0, 2, 3, 4, 5][index % 5], start = Date.UTC(2025, 0, 6) + index * 6 * HOUR, days = index >= 900 ? [0, 1 + 5 * chance()] : [0, 5, 40 + (batch === 1 ? 26 : 20) * chance()];
      return { case_id: `${index}`, attributes: { Batch: "abcdef"[batch] }, events: days.map((day, activity) => ({ activity, timestamp: iso(start + day * DAY), attributes: {} })) };
    }) as unknown as Trace[];
    expect(found(traces)).toContain("Batch “b”");
    expect(found(traces, traces.slice(900).map((trace) => trace.case_id))).toEqual([]);
  });
  it("and a value that really takes longer is still told", () => {
    const chance = dealer(6), traces = Array.from({ length: 1200 }, (_, index) => {
      const slow = index % 3 === 0, open = !slow && index >= 700, start = Date.UTC(2025, 0, 6) + index * 6 * HOUR, days = open ? [0, 1 + 5 * chance()] : [0, 5, (slow ? 60 : 40) + 20 * chance()];
      return { case_id: `${index}`, attributes: { Region: slow ? "South" : ["North", "West"][index % 2] }, events: days.map((day, activity) => ({ activity, timestamp: iso(start + day * DAY), attributes: {} })) };
    }) as unknown as Trace[];
    expect(found(traces, traces.filter(({ events }) => events.length === 2).map((trace) => trace.case_id))).toContain("Region “South”");
  });
  it("and a station that is a step by another name is left to the steps", () => {
    const log = (alsoAt: number | null) => { const chance = dealer(7); return Array.from({ length: 600 }, (_, index) => {
      const start = Date.UTC(2025, 0, 6) + index * 6 * HOUR; let day = 0;
      return { case_id: `${index}`, attributes: {}, events: [0, 1, ...(index % 2 ? [2] : []), 3].map((activity) => ({ activity, timestamp: iso(start + (day += activity === 2 ? 4 : chance()) * DAY), attributes: { Station: activity === 2 || activity === alsoAt && index % 2 ? "Bindery" : ["Desk", "Press", "", "Dock"][activity] } })) };
    }) as unknown as Trace[]; };
    expect(found(log(null))).toEqual([]);
    expect(found(log(3)).some((label) => label.includes("“Bindery”"))).toBe(true);
  });
});
