import { describe, expect, it } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { logChangeSlices, passedShares, passedSpells, wholeChangeSentence } from "../src/log-changes";
import { milestoneColumns, milestonePlan, withMilestoneSteps } from "../src/csv-milestones";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { logCasesSlices, periodOverviewSlices } from "../src/over-time";
import { wholly } from "../src/slices";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import type { Trace } from "../src/types";

const HOUR = 3_600_000, DAY = 24 * HOUR, NAMES = ["Asked", "Checked", "Answered"];
const part = (i: number, by: number) => { const value = Math.sin(i * by + by) * 43758.5453; return value - Math.floor(value); };

describe("logs of several years by their months (round LM-C131)", () => {
  /** `more` cases a day from February 2023 on, for `days` days; `kind` of each and the days until it is checked. */
  const read = (days: number, more: (month: string) => number, kind: (i: number, month: string) => string, wait: (i: number, month: string) => number) => {
    const traces: Trace[] = [];
    for (let day = 0, i = 0; day < days; day++) {
      const start = Date.UTC(2023, 1, 1, 8) + day * DAY, month = new Date(start).toISOString().slice(0, 7);
      for (let n = 0; n < more(month); n++, i++) {
        const times = [start + n * HOUR / 4, start + wait(i, month) * DAY, start + (wait(i, month) + 1 + part(i, 37)) * DAY];
        traces.push({ case_id: `C-${i}`, attributes: { Aid: kind(i, month) }, events: times.map((at, activity) => ({ activity, timestamp: new Date(at).toISOString(), attributes: {} })) } as unknown as Trace);
      }
    }
    const cases = wholly(logCasesSlices(traces, NAMES)), periods = wholly(periodOverviewSlices(cases, UTC_CLOCK, calendarSeconds)), changes = wholly(logChangeSlices(traces, cases, attributeBreakdowns(traces), UTC_CLOCK, calendarSeconds, [], [], null, periods));
    const spells = passedSpells(changes, NAMES, longDuration);
    return { traces, spells, told: [...spells, ...passedShares(changes, NAMES, longDuration)].map(({ text }) => plainText(text)), whole: wholeChangeSentence(periods, changes, NAMES, longDuration) };
  };
  const cold = (month: string) => /-(?:12|01)$/.test(month), usual = (i: number) => 1 + part(i, 71);

  it("tells a season once, the last one too, and which cases came then", () => {
    // Until 20 March 2026: no month after the last winter is whole but February.
    const { told, spells, traces } = read(1144, (month) => cold(month) ? 9 : 3, (i, month) => part(i, 53) < (cold(month) ? 0.75 : 0.1) ? "Heating" : "Food", usual);
    expect(told).toHaveLength(1);
    expect(told[0]).toMatch(/^From Dec to Jan of each year (2\.9|3|3\.1) times as many cases started as before and after: 2\d\d a month, not 9\d a month\. Most of the additional ones were with Aid “Heating”: 2\d\d a month, not \d+\.$/);
    expect(new Set(Array.from(spells[0].behind, (index) => traces[index].events[0].timestamp!.slice(0, 7)))).toEqual(new Set(["2023-12", "2024-01", "2024-12", "2025-01", "2025-12", "2026-01"]));
  });

  it("names the month from which on cases take longer in a log of three years, not its quarter", () => {
    const { whole } = read(1000, () => 4, () => "Food", (i, month) => usual(i) + (month >= "2025-02" ? 3 : 0));
    expect(plainText(whole!)).toMatch(/^Since Feb 2025 cases take/);
  });

  it("finds one bad month in a log of four years, which is shown by quarters", () => {
    const { told } = read(1400, () => 4, () => "Food", (i, month) => usual(i) + (month === "2024-05" ? 4 : 0));
    expect(told).toHaveLength(1);
    expect(told[0]).toMatch(/^Cases started in May 2024 took (3\.9|4(\.1)?) days longer than those before and after/);
  });
});

describe("the day a case was created on, beside its steps (round LM-C131)", () => {
  const table = (name: string) => [["Order", "Packed at", "Sent at", name],
    ...Array.from({ length: 12 }, (_, i) => [`A-${i}`, `2025-03-${10 + i} 08:${10 + i}`, `2025-03-${10 + i} 15:${20 + i}`, `2025-03-${10 + i}`])];
  const steps = (name: string) => {
    const [names, ...rows] = table(name), found = milestoneColumns(names, rows)!;
    const lines = withMilestoneSteps(table(name).map((row) => row.join(",")).join("\n"), ",", milestonePlan(names, found, names.slice(1))).split("\n");
    return lines.slice(1, 4).map((line) => names.slice(1).find((step) => line.split(",").some((value) => value.length > 3 && (step.startsWith(value) || step.toLowerCase().endsWith(` ${value.toLowerCase()}`)))));
  };

  it("stands before the steps of that day, also from the last column", () => {
    for (const name of ["Angelegt am", "Created on", "Order date", "Date de création"]) expect(steps(name)).toEqual([name, "Packed at", "Sent at"]);
    expect(steps("Invoiced on")).toEqual(["Packed at", "Sent at", "Invoiced on"]);
  });
});
