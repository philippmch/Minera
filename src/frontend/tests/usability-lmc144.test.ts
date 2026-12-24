// Round LM-C144: waits that are long at some hours or on some days are told with whom, where steps go on side by side and in logs of office hours too; the jobs of a pipeline and the stations of a workshop are read from their columns.
import { describe, expect, it } from "vitest";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { logCasesSlices } from "../src/over-time";
import { wholly } from "../src/slices";
import { stepLimitSlices } from "../src/step-limits";
import { calendarSeconds, durationBuckets, longDuration } from "../src/timing-overview";
import type { Trace } from "../src/types";
import { weekCasesWords, weekSentence, weekTable, weekTimeSlices } from "../src/week-times";

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
/** The same numbers in every run, dealt as by chance. */
const dealer = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const iso = (at: number) => new Date(at).toISOString();
const findings = (traces: unknown, names: readonly string[]) => wholly(weekTimeSlices(wholly(logCasesSlices(traces as Trace[], names)), UTC_CLOCK, calendarSeconds));
type Findings = ReturnType<typeof findings>;
const said = (items: Findings, names: readonly string[]) => items.map((item) => plainText(weekSentence(item, names, longDuration)));

describe("a wait that is long at some hours with one of those who do the step", () => {
  const NAMES = ["Chocks on", "Unloaded", "Cleaned", "Fuelled", "Pushback"], START = Date.UTC(2025, 5, 2);
  /** 30 aircraft a day between 5:00 and 21:00 for 80 days; `wait`: the minutes until the fuel truck comes. */
  const log = (wait: (who: string, hour: number) => number, seed = 4) => {
    const chance = dealer(seed), about = (minutes: number) => minutes * (0.5 + chance()) * MINUTE;
    const traces = Array.from({ length: 2400 }, (_, index) => {
      const on = START + Math.floor(index / 30) * DAY + (5 + 16 * chance()) * HOUR, who = chance() < 0.5 ? "SkyFuel" : "AeroTank", events: { activity: number; resource: string; timestamp: string; attributes: { StartTime: string } }[] = [];
      const step = (activity: number, resource: string, from: number, minutes: number) => { const to = from + about(minutes); events.push({ activity, resource, timestamp: iso(to), attributes: { StartTime: iso(from) } }); return to; };
      const chocks = step(0, "Ramp", on, 2), hour = new Date(chocks).getUTCHours();
      const over = Math.max(step(1, "Ramp", chocks + about(4), 14), step(2, "CleanAir", chocks + about(6), 12), step(3, who, chocks + about(wait(who, hour)), 10));
      step(4, "Tug", over + about(6), 4);
      return { case_id: `TA-${index}`, attributes: {}, events: events.sort((a, b) => a.timestamp < b.timestamp ? -1 : 1) };
    });
    return findings(traces, NAMES);
  };
  it("is told from the step it waits for, whatever goes on beside it", () => {
    const items = log((who, hour) => who === "SkyFuel" && hour >= 6 && hour < 10 ? 30 : 7);
    expect(said(items, NAMES)).toEqual([expect.stringMatching(/^From “Chocks on” to “Fuelled” it typically takes \d\d minutes with SkyFuel where “Chocks on” is between 6:00 and 10:00, [67](\.\d)? minutes at other times; with the others (about )?[67](\.\d)? minutes either way\.$/)]);
    expect(weekCasesWords(items[0], NAMES)).toBe("cases with “Chocks on” between 6:00 and 10:00, then “Fuelled” by SkyFuel");
    expect(items[0].ids.length).toBe(items[0].cases[0]);
  });
  it("is told of everybody where it is the same with all of them", () => {
    expect(said(log((_, hour) => hour >= 6 && hour < 10 ? 30 : 7), NAMES)).toEqual([expect.stringMatching(/^From “Chocks on” to “Fuelled” it typically takes \d\d minutes where “Chocks on” is between 6:00 and 10:00, [67](\.\d)? minutes at other times\.$/)]);
  });
  it("is no news where one is slower all day, or nobody is", () => {
    for (let seed = 0; seed < 5; seed++) {
      expect(said(log((who) => who === "SkyFuel" ? 20 : 7, seed), NAMES)).toEqual([]);
      expect(said(log(() => 7, seed), NAMES)).toEqual([]);
    }
  });
});

describe("a wait that is long on some days in a log of office hours", () => {
  const NAMES = ["Sampled", "Tested", "Released"], OPEN = 8, CLOSE = 17;
  /** The next moment somebody works, and so many working hours after another. */
  const open = (at: number): number => {
    const day = Math.floor(at / DAY) * DAY, weekend = [0, 6].includes(new Date(at).getUTCDay());
    return weekend || at >= day + CLOSE * HOUR ? open(day + DAY) : Math.max(at, day + OPEN * HOUR);
  };
  const later = (at: number, hours: number): number => { const from = open(at), left = Math.floor(from / DAY) * DAY + CLOSE * HOUR - from; return hours * HOUR < left ? from + hours * HOUR : later(from + left, hours - left / HOUR); };
  const log = (wait: (weekday: number) => number, seed = 2) => {
    const chance = dealer(seed);
    return findings(Array.from({ length: 1500 }, (_, index) => {
      const times = [open(Date.UTC(2025, 0, 6) + Math.floor(300 * chance()) * DAY + (OPEN + 9 * chance()) * HOUR)];
      times.push(later(times[0], wait(new Date(times[0]).getUTCDay()) * (0.5 + chance())), 0);
      times[2] = later(times[1], 6 * (0.5 + chance()));
      return { case_id: `B-${index}`, attributes: {}, events: times.map((at, activity) => ({ activity, timestamp: iso(at), attributes: {} })) };
    }), NAMES);
  };
  it("is told in working days: over a weekend everything takes longer", () => {
    const items = log((weekday) => weekday === 4 || weekday === 5 ? 36 : 12), [first] = items;
    expect(said(items, NAMES)[0]).toMatch(/^From “Sampled” to “Tested” it typically takes (3\.\d|4(\.\d)?) working days where “Sampled” is on a Thursday or Friday, 1\d working hours on other days\.$/);
    expect(first.dayHours).toBe(CLOSE - OPEN);
    const { columns, rows } = weekTable(items, NAMES, longDuration);
    expect(columns.at(-1)).toEqual({ header: "Counted in" });
    expect([...rows][0].at(-1)).toBe("working hours");
  });
  it("is no news where only the weekend lies between", () => {
    for (let seed = 0; seed < 8; seed++) expect(said(log(() => 12, seed), NAMES)).toEqual([]);
  });
});

describe("columns", () => {
  const cases = Array.from({ length: 12 }, (_, index) => index), at = (index: number, step: number) => `2025-03-${String(index + 1).padStart(2, "0")} 0${8 + (step >> 1)}:${step % 2 ? "4" : "1"}0:00`.replace("010:", "10:");
  it("the jobs of a pipeline are its steps, not the stages they belong to", () => {
    const jobs = [["compile", "build"], ["unit-tests", "test"], ["lint", "test"], ["deploy-prod", "deploy"]];
    const rows = cases.flatMap((index) => jobs.map(([job, stage], step) => [String(70_000 + index), String(10 * index + step), job, stage, "success", at(index, step), "main"]));
    expect(guessedCsvRoles(["pipeline_id", "job_id", "job_name", "stage", "status", "finished_at", "ref"], rows)).toMatchObject({ caseColumn: "pipeline_id", activityColumn: "job_name", timestampColumn: "finished_at" });
  });
  it("a stage stays the step beside a job that is another one in each stage", () => {
    const rows = cases.flatMap((index) => ["Applied", "Interview", "Offer"].map((stage, step) => [`C-${index}`, ["Welder", "Driver"][index % 2], stage, at(index, step)]));
    expect(guessedCsvRoles(["Candidate ID", "Job", "Stage", "Changed at"], rows)).toMatchObject({ activityColumn: "Stage" });
  });
  it("the station is who did a step where nobody is named, but not where it says the step again", () => {
    const names = ["Order", "Status", "Time", "Station"], steps = ["Printed", "Finished", "Packed"];
    const rows = (station: (index: number, step: number) => string) => cases.flatMap((index) => steps.map((name, step) => [`${610_000 + index}`, name, at(index, step), station(index, step)]));
    expect(guessedCsvRoles(names, rows((index, step) => step === 1 ? "Bindery" : `${step ? "Dock" : "Press"} ${1 + index % 2}`)).resourceColumn).toBe("Station");
    expect(guessedCsvRoles(names, rows((_, step) => ["Press", "Bindery", "Dock"][step])).resourceColumn).toBeUndefined();
    expect(guessedCsvRoles([...names, "Operator"], rows((index, step) => step === 1 ? "Bindery" : `Press ${1 + index % 2}`).map((row, place) => [...row, ["Ines Falk", "Tom Reiter"][place % 2]])).resourceColumn).toBe("Operator");
  });
  it("so is the unit, unless it is what an amount is counted in", () => {
    const names = ["Incident", "Status", "Time", "Unit"], steps = ["Alerted", "Left", "On scene"];
    const rows = (unit: (index: number, step: number) => string) => cases.flatMap((index) => steps.map((name, step) => [`${880_000 + index}`, name, at(index, step), unit(index, step)]));
    expect(guessedCsvRoles(names, rows((index, step) => step ? `Station ${["East", "West"][index % 2]}` : `Disp ${1 + index % 3}`)).resourceColumn).toBe("Unit");
    expect(guessedCsvRoles(names, rows((index, step) => (index + step) % 2 ? "pcs" : "Pallet")).resourceColumn).toBeUndefined();
  });
});

describe("how long cases take", () => {
  const bands = (minutes: readonly number[], dateOnly = false) => durationBuckets(minutes.map((value, index) => ({ caseId: String(index), events: 2, seconds: value * 60 })), dateOnly).map(({ label, count }) => [label, count]);
  it("is told in finer bands where two would hold nearly every case", () => {
    expect(bands([20, 25, 35, 40, 45, 50, 55, 58, 70, 80, 90, 100, 110, 130, 190])).toEqual([["15 min – 30 min", 2], ["30 min – 1 hour", 6], ["1 hour – 2 hours", 5], ["2 hours – 4 hours", 2]]);
  });
  it("stays in the wide ones where the cases are spread over many", () => {
    expect(bands([0.5, 0.6, 5, 30, 40, 200, 300, 900, 2000, 3000, 20000, 30000]).map(([label]) => label)).toEqual(["under 1 min", "1 min – 1 hour", "1 hour – 1 day", "1 day – 1 week", "1 week – 30 days"]);
  });
});

describe("a limit that begins to hold while cases are under way", () => {
  it("is the round number, whichever of the cases beside it had begun before", () => {
    // 400, 401 and 402 thousand began just before: some came to the step in time, some did not.
    const amounts = [...Array.from({ length: 300 }, (_, index) => 100 + index % 300), 400, 401, 402, ...Array.from({ length: 150 }, (_, index) => 403 + index)], late = new Set([301, 302]);
    const traces = amounts.map((amount, index) => ({ case_id: `M-${index}`, attributes: { Amount: String(amount * 1000) }, events: [0, ...(amount >= 400 && !late.has(index) ? [1] : []), 2].map((activity, step) => ({ activity, timestamp: iso(Date.UTC(2025, 0, 1) + index * HOUR + step * MINUTE), attributes: {} })) })) as unknown as Trace[];
    expect(wholly(stepLimitSlices(traces, { key: "Amount", level: "case" })).limits).toMatchObject([{ step: 1, above: true, from: 400_000 }]);
  });
});
