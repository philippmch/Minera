import { describe, expect, it } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { busySpellCases } from "../src/busy-spells";
import { anyChange, changeTables, logChangeSlices, passedShares, passedSpells } from "../src/log-changes";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { logCasesSlices, periodOverviewSlices } from "../src/over-time";
import { wholly } from "../src/slices";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import type { Trace } from "../src/types";

const HOUR = 3_600_000, DAY = 24 * HOUR, NAMES = ["Asked", "Checked", "Opened again", "Declined", "Answered"];
const iso = (at: number) => new Date(at).toISOString();

describe("months that passed (round LM-C130)", () => {
  interface Own { i: number; month: string; kind: string }
  const part = (i: number, by: number) => { const value = Math.sin(i * by + by) * 43758.5453; return value - Math.floor(value); };
  /** Eight cases a day for two years, more where `more` says so; `path`: each step and the days until it. */
  const read = (path: (own: Own) => [number, number][], { more = () => 8, kindOf = (i: number) => part(i, 53) < 0.4 ? "Home" : "Travel" }: { more?: (month: string) => number; kindOf?: (i: number, month: string) => string } = {}) => {
    const traces: Trace[] = [];
    for (let day = 0, i = 0; day < 700; day++) {
      const month = iso(Date.UTC(2024, 0, 1) + day * DAY).slice(0, 7);
      for (let n = 0; n < more(month); n++, i++) {
        const kind = kindOf(i, month);
        let at = Date.UTC(2024, 0, 1, 8) + day * DAY + n * HOUR / 4;
        traces.push({ case_id: `C-${i}`, attributes: { Cover: kind }, events: path({ i, month, kind }).map(([activity, days]) => ({ activity, timestamp: iso(at += days * DAY), attributes: {} })) } as unknown as Trace);
      }
    }
    const cases = wholly(logCasesSlices(traces, NAMES)), periods = wholly(periodOverviewSlices(cases, UTC_CLOCK, calendarSeconds)), changes = wholly(logChangeSlices(traces, cases, attributeBreakdowns(traces), UTC_CLOCK, calendarSeconds, [], [], null, periods));
    const spells = [...passedSpells(changes, NAMES, longDuration), ...passedShares(changes, NAMES, longDuration)];
    return { traces, periods, changes, spells, told: spells.map(({ text }) => plainText(text)) };
  };
  const usual = ({ i }: Own, again: boolean): [number, number][] => [[0, 0], [1, 1 + part(i, 71)], ...(again ? [[2, 2], [1, 1]] as [number, number][] : []), [4, 2 + part(i, 37)]];

  it("says in which month more cases were opened again, once, and what that did to their time", () => {
    const { told, spells, traces, periods, changes } = read((own) => usual(own, part(own.i, 29) < (own.month === "2025-03" ? 0.3 : 0.06)));
    const again = told.filter((text) => /Opened again|Checked/.test(text) && !/^Cases/.test(text));
    expect(again).toHaveLength(1);
    expect(again[0]).toMatch(/^(2[5-9]|3\d)% of the cases started in Mar 2025 went through “Opened again”, [5-7]% of those before and after\. Those that did took (3|2\.\d) days longer than the others: (6\.\d|7(\.\d)?) days on average, not 4(\.\d)? days\.$/);
    const spell = spells.find(({ figure }) => figure === "share")!;
    expect(Array.from(spell.behind).every((index) => traces[index].events[0].timestamp!.startsWith("2025-03") && traces[index].events.some(({ activity }) => activity === 2))).toBe(true);
    expect(spell.cases).toBe("cases started in Mar 2025 going through “Opened again”");
    expect(anyChange(periods, changes)).toBe(true);
    const row = [...changeTables(periods, changes, NAMES, longDuration)[0].rows].find(([, text]) => text === again[0])!;
    expect(row[2]).toBe("2025-03-01");
  });

  it("tells the part of the cases it lies in, and the same month of two years as one", () => {
    const { told } = read((own) => usual(own, part(own.i, 29) < (own.kind === "Home" && own.month.endsWith("-09") ? 0.4 : 0.06)));
    expect(told).toHaveLength(1);
    expect(told[0]).toMatch(/^\d\d% of the cases with Cover “Home” started in Sep 2024 and Sep 2025 went through “Opened again”, \d% of those before and after\..* Of the other cases \d% did, (as ever|\d% before and after)\.$/);
  });

  it("tells a rush of cases, of which kind they were, and that more were declined", () => {
    const { told, spells } = read((own) => [[0, 0], [1, 1 + part(own.i, 71)], [part(own.i, 29) < (own.month === "2025-06" ? 0.25 : 0.08) ? 3 : 4, 2 + part(own.i, 37)]],
      { more: (month) => month === "2025-06" ? 20 : 8, kindOf: (i, month) => part(i, 53) < (month === "2025-06" ? 0.7 : 0.2) ? "Hail" : "Water" });
    // Round LM-C131: which cases the additional ones were is one sentence with how many came.
    expect(told).toHaveLength(2);
    expect(told[0]).toMatch(/^In Jun 2025 2\.4 times as many cases started as before and after: 600, not 24\d a month\. Most of the additional ones were with Cover “Hail”: 4\d\d, not \d\d\.$/);
    expect(told[1]).toMatch(/^2\d% of the cases started in Jun 2025 went through “Declined”, \d+% of those before and after\.$/);
    expect(spells[0].behind).toHaveLength(600);
    expect(busySpellCases({ when: "Jun 2025" } as Parameters<typeof busySpellCases>[0])).toBe("cases started in Jun 2025");
  });

  it("says of a slow month how much of it is days nobody worked", () => {
    // Nobody works at the weekend, nor from 9 to 20 December 2024: whatever is to be done then waits until they are back.
    const closed = (at: number) => { const day = new Date(at); return day.getUTCDay() % 6 === 0 || iso(at) >= "2024-12-09" && iso(at) < "2024-12-21"; };
    const open = (at: number) => { while (closed(at)) at += DAY; return at; }, traces: Trace[] = [];
    for (let day = 0, i = 0; day < 700; day++) {
      const start = Date.UTC(2024, 0, 1, 8) + day * DAY;
      if (closed(start)) continue;
      for (let n = 0; n < 8; n++, i++) {
        let at = start + n * HOUR / 2;
        const times = [at, ...[1, 2].map((days) => { for (let left = days; left > 0; left--) at = open(at + DAY); return at; })];
        traces.push({ case_id: `C-${i}`, events: times.map((time, step) => ({ activity: step === 2 ? 4 : step, timestamp: iso(time + part(i, 37) * HOUR), attributes: {} })) } as unknown as Trace);
      }
    }
    const cases = wholly(logCasesSlices(traces, NAMES)), periods = wholly(periodOverviewSlices(cases, UTC_CLOCK, calendarSeconds));
    const changes = wholly(logChangeSlices(traces, cases, [], UTC_CLOCK, calendarSeconds, [], [], null, periods)), [spell] = changes.spells ?? [];
    expect(spell.when).toBe("Dec 2024");
    expect(spell.off!.days).toEqual(["2024-12-09", "2024-12-10", "2024-12-11", "2024-12-12", "2024-12-13", "2024-12-16", "2024-12-17", "2024-12-18", "2024-12-19", "2024-12-20"]);
    expect(plainText(passedSpells(changes, NAMES, longDuration)[0].text)).toMatch(/^Cases started in Dec 2024 took [\d.]+ days longer than those before and after: .* (That comes from|[\d.]+ days of that are) days nobody worked: 9–20 Dec 2024\.$/);
  });

  it("finds none where nothing passed again", () => {
    expect(read((own) => usual(own, part(own.i, 29) < 0.06)).told).toEqual([]);
    const lasting = read((own) => usual(own, part(own.i, 29) < (own.month >= "2025-03" ? 0.3 : 0.06)));
    expect(lasting.told).toEqual([]);
    expect(lasting.changes.steps).toHaveLength(1);
  });
});
