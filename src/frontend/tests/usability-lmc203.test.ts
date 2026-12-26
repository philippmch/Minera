// Round LM-C203: more pieces are more often hit, who comes too late in the day waits a working day more, and values written down midway.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { countsPieces, onlyLarger, rateOfPieces } from "../src/by-size";
import { calendarSeconds } from "../src/calendar-seconds";
import { caseColumnSlices, NO_VALUE } from "../src/case-columns";
import { causeSentence, combinedCauseSlices } from "../src/combined-causes";
import { casesOfLogSlices } from "../src/flat-cases";
import { handsNextSentence, handsNextSlices } from "../src/hands-next";
import { logClock } from "../src/log-clock";
import { logCasesSlices } from "../src/over-time";
import { outcomeStandOutSlices, outcomeSteps } from "../src/outcomes";
import { plainText } from "../src/log-parts";
import { wholly } from "../src/slices";
import type { Trace } from "../src/types";
import { weekSentence, weekTimeSlices } from "../src/week-times";

/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const pick = <T,>(values: readonly T[], at: number): T => values[Math.min(values.length - 1, Math.floor(at * values.length))];

type Row = readonly [step: string, time: number, who?: string | null, attributes?: Record<string, string>];
interface Made { attributes: Record<string, string>; rows: readonly Row[] }
function logOf(cases: readonly Made[]) {
  const names = [...new Set(cases.flatMap(({ rows }) => rows.map(([step]) => step)))];
  const traces = cases.map(({ attributes, rows }, index) => ({ case_id: `C${index}`, attributes, events: rows.map(([step, time, who, own]) => ({ activity: names.indexOf(step), resource: who ?? null, timestamp: new Date(time).toISOString(), attributes: own ?? {} })) }) as unknown as Trace);
  return { names, traces, cases: wholly(logCasesSlices(traces, names, null)), breakdowns: attributeBreakdowns(traces) };
}
const HOUR = 3_600_000, START = Date.UTC(2026, 0, 5, 8);

/** Deliveries of three carriers: hospitals take the large ones, and each of P's boxes gets warm `worse` times as often; `jump`: only P's of 20 boxes or more do. */
const deliveries = (worse = 3, jump = false): Made[] => {
  const roll = dice(203);
  return Array.from({ length: 2400 }, (_, index) => {
    const carrier = pick(["P", "M", "F"], roll()), to = pick(["Hospital", "Pharmacy", "Practice"], roll()), boxes = to === "Hospital" ? 12 + Math.floor(24 * roll()) : 1 + Math.floor(14 * roll());
    const rate = jump ? 0 : 0.008 * (carrier === "P" ? worse : 1), warm = roll() < (jump && carrier === "P" && boxes >= 20 ? 0.5 : jump ? 0.05 : 1 - (1 - rate) ** boxes), at = START + index * HOUR;
    return { attributes: { carrier, to, boxes: String(boxes) }, rows: [["Packed", at], ["Sent", at + HOUR], ...(warm ? [["Alarm", at + 2 * HOUR] as Row] : []), ["Delivered", at + 3 * HOUR]] };
  });
};
const outcomesOf = (made: readonly Made[]) => { const { names, traces, cases, breakdowns } = logOf(made); return wholly(outcomeStandOutSlices(traces, cases, breakdowns)).map((item) => `${item.label}: ${outcomeSteps(item, names)}`); };
const pairsOf = (made: readonly Made[]) => { const { names, traces, cases, breakdowns } = logOf(made); return wholly(combinedCauseSlices(traces, cases, breakdowns, logClock(traces), calendarSeconds)).map((item) => plainText(causeSentence(item, names, String))); };

describe("more pieces, more often hit", () => {
  it("names the carrier first, and not the hospitals that take the large deliveries", () => {
    const said = outcomesOf(deliveries());
    expect(said[0]).toBe("carrier “P”: “Alarm”");
    expect(said.filter((line) => line.includes("Hospital"))).toEqual([]);
    expect(said.some((line) => line.startsWith("boxes "))).toBe(true);
  });
  it("does not tell of the carrier's large deliveries, whose boxes get warm as often as those of its small ones", () => {
    expect(pairsOf(deliveries())).toEqual([]);
  });
  it("tells of two things together where only the large ones of one carrier go wrong", () => {
    expect(pairsOf(deliveries(1, true))).toContainEqual(expect.stringMatching(/^(?:4\d|5\d)% of the cases with carrier “P” and boxes of (?:1[89]|2[01]) or more go through “Alarm”/u));
  });
  it("finds the chance of a piece, and none where there is a limit or no difference", () => {
    const roll = dice(5), sizes = Float64Array.from({ length: 4000 }, () => 1 + Math.floor(30 * roll())), draw = (share: (size: number) => number) => Uint8Array.from(sizes, (size) => Number(roll() < share(size)));
    const each = draw((size) => 1 - 0.98 ** size), rate = rateOfPieces(sizes, each, () => true);
    expect(rate).toBeGreaterThan(0.018); expect(rate).toBeLessThan(0.0225);
    expect(rateOfPieces(sizes, draw((size) => size >= 20 ? 0.6 : 0.03), () => true)).toBeNull();
    expect(rateOfPieces(sizes, draw(() => 0.2), () => true)).toBeNull();
    expect(onlyLarger(sizes, each, () => true, (index) => sizes[index] >= 20, false)).toBe(true);
    // The cases that are not hit, where the larger ones are so less often.
    expect(onlyLarger(sizes, each.map((one) => 1 - one), () => true, (index) => sizes[index] >= 20, true)).toBe(true);
  });
  it("counts pieces by a column's name or by whole numbers, never money, scores or years", () => {
    const whole = Float64Array.of(1, 5, 12, NaN), parts = Float64Array.of(1.5, 2, 3);
    expect([countsPieces("boxes", whole), countsPieces("Anzahl Teile", whole), countsPieces("Quantity", parts)]).toEqual([true, true, true]);
    expect([countsPieces("boxes", parts), countsPieces("Order value", whole), countsPieces("score", whole), countsPieces("Baujahr", whole) && countsPieces("year", whole)]).toEqual([false, false, false, false]);
  });
});

describe("who comes too late in the day", () => {
  /** Handed over between 8:00 and 17:00 on weekdays; `late`: what comes from 15:00 on waits for the working day after the next. */
  const reviews = (late: boolean): Made[] => {
    const roll = dice(77), days = Array.from({ length: 300 }, (_, day) => START + day * 24 * HOUR).filter((day) => new Date(day).getUTCDay() % 6 !== 0);
    return Array.from({ length: 1200 }, (_, index) => {
      const day = index % (days.length - 4), begun = days[day] + 9 * roll() * HOUR, after = (begun - days[day]) / HOUR >= 7, due = late && after ? days[day + 2] + (0.5 + 7 * roll()) * HOUR : after ? days[day + 1] + 1.5 * roll() * HOUR : Math.min(begun + (0.5 + 3 * roll()) * HOUR, days[day] + 9 * HOUR);
      return { attributes: {}, rows: [["Handed over", begun], ["Reviewed", due], ["Closed", days[day + 3] + 9 * roll() * HOUR]] };
    });
  };
  const said = (late: boolean) => { const { names, traces, cases } = logOf(reviews(late)); return wholly(weekTimeSlices(cases, logClock(traces), calendarSeconds)).map((item) => plainText(weekSentence(item, names, (seconds) => `${Math.round(seconds / 3600)} h`))); };
  it("says from when on a case waits a working day more", () => {
    expect(said(true)).toContainEqual(expect.stringMatching(/^From “Handed over” to “Reviewed” it typically takes .*working hours where “Handed over” is between 15:00 and 17:00/u));
  });
  it("does not say that what is left over in the evening waits until morning", () => {
    expect(said(false).filter((line) => line.includes("“Handed over” is"))).toEqual([]);
  });
});

describe("values written down midway", () => {
  it("knows the grade that stands in the row of the inspection only", () => {
    const traces = logOf(Array.from({ length: 60 }, (_, index) => ({ attributes: { reason: index % 2 ? "Worn" : "Size" }, rows: [["Received", START], ["Inspected", START + HOUR, null, index % 5 ? { grade: index % 3 ? "A" : "C" } : {}], ["Closed", START + 2 * HOUR]] as Row[] }))).traces;
    const grade = wholly(caseColumnSlices(traces)).get("event:grade");
    expect(grade).toMatchObject({ label: "grade", values: ["A", "C"], tells: true });
    // What stands there did not come of what was waited for before it.
    expect(grade!.late).toBeUndefined();
    expect([...grade!.of.slice(0, 5)]).toEqual([NO_VALUE, 0, 0, 1, 0]);
  });
  it("leaves out one of too many values", () => {
    const traces = logOf(Array.from({ length: 60 }, (_, index) => ({ attributes: {}, rows: [["Received", START], ["Inspected", START + HOUR, null, { note: `n${index}` }], ["Closed", START + 2 * HOUR]] as Row[] }))).traces;
    expect(wholly(caseColumnSlices(traces)).has("event:note")).toBe(false);
  });
});

describe("whose work comes back", () => {
  it("says that what one paints is painted again, not that it is put together less often", () => {
    const roll = dice(12), { names, traces } = logOf(Array.from({ length: 900 }, (_, index) => {
      const painter = pick(["Boehm", "Krug", "Yilmaz"], roll()), again = roll() < (painter === "Boehm" ? 0.32 : 0.11), at = START + index * HOUR;
      return { attributes: {}, rows: [["Filled", at, "Ott"], ["Painted", at + HOUR, painter], ...(again ? [["Painted over", at + 2 * HOUR, painter] as Row] : []), ["Put together", at + 3 * HOUR, "Ott"]] };
    }));
    const said = wholly(handsNextSlices(wholly(casesOfLogSlices(traces, names)), new Uint8Array(traces.length), new Set())).map((item) => plainText(handsNextSentence(item, ["Boehm", "Krug", "Yilmaz", "Ott"], names)));
    expect(said).toContainEqual(expect.stringMatching(/^After “Painted” by Boehm \(\d+% of the times\), “Painted over” comes next more often than after the others \(\d+%\)\.$/u));
    expect(said.filter((line) => line.includes("less often"))).toEqual([]);
  });
});
