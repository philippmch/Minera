// Round LM-C150: logs of a morning or a night, case numbers as the file writes them, and sentences that said nothing new.
import { afterEach, describe, expect, it, vi } from "vitest";

import { mineActiveDataset } from "../src/api";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { endGrouping, everyGroup, startGroupingSlices } from "../src/case-groups";
import { caseTable } from "../src/case-table";
import { compareCases, comparisonSentences } from "../src/compare";
import { endBoardSentences, endBoardSlices } from "../src/how-they-end";
import { changesInBrief, logChangeSlices } from "../src/log-changes";
import { logSheet } from "../src/log-csv";
import { logClock, UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { logCasesSlices, periodOverviewSlices } from "../src/over-time";
import { longestWaitedSentence, resourceWaitSlices } from "../src/resource-waits";
import { shareText } from "../src/share-words";
import { wholly } from "../src/slices";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import type { Trace } from "../src/types";

const MINUTE = 60_000, NAMES = ["Check-in", "Transfer in", "Screening", "Loaded", "Left behind"];
type Step = [activity: number, minutes: number, resource?: string];
/** A case whose steps come so many minutes after each other. */
const trace = (case_id: string, start: number, steps: readonly Step[], attributes: Record<string, string> = {}): Trace => {
  let at = start;
  return { case_id, attributes: {}, events: steps.map(([activity, minutes, resource]) => ({ activity, timestamp: new Date(at += minutes * MINUTE).toISOString(), attributes, ...(resource ? { resource } : {}) })) } as unknown as Trace;
};
const chances = (seed: number) => () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };

afterEach(() => vi.unstubAllGlobals());

describe("round LM-C150: when the cases of a day started", () => {
  const periods = (start: string, minutes: number, count = 60) => {
    const from = Date.parse(start), first = Float64Array.from({ length: count }, (_, i) => from + Math.round(i * minutes / (count - 1)) * MINUTE);
    const found = wholly(startGroupingSlices({ first, last: first, seconds: new Float64Array(count) } as never, UTC_CLOCK, null))!;
    return { found, each: everyGroup(found).map(({ name }) => name.short), whole: found.groups.filter((group) => group.whole).map(({ name }) => name.short) };
  };
  it("goes by half and quarter hours where the log has few hours, which can still be picked", () => {
    const morning = periods("2025-06-12T05:02:00Z", 220);
    expect(morning.each).toEqual(["05:00", "05:30", "06:00", "06:30", "07:00", "07:30", "08:00", "08:30"]);
    expect(morning.whole).toEqual(["05:00–06:00", "06:00–07:00", "07:00–08:00", "08:00–09:00"]);
    expect(everyGroup(morning.found)[1].name.words).toBe("cases started from 05:30 to 06:00");
    expect(periods("2025-06-12T09:00:00Z", 110).each).toHaveLength(8);
    expect(periods("2025-06-12T09:00:00Z", 30).each).toEqual(["09:00", "09:05", "09:10", "09:15", "09:20", "09:25", "09:30"]);
  });
  it("takes a night as one, not as two days", () => {
    const night = periods("2025-06-12T22:10:00Z", 450);
    expect(night.each).toEqual(["22:00", "23:00", "00:00", "01:00", "02:00", "03:00", "04:00", "05:00"]);
    expect(night.whole).toEqual([]);
    expect(night.found.groups[0].name.words).toBe("cases started from 13 Jun 2025, 01:00 on");
  });
  it("no hour comes twice", () => {
    expect(periods("2025-06-12T10:00:00Z", 23 * 60 + 30).each).toEqual(["Thu 12 Jun, 06:00", "Thu 12 Jun, 12:00", "Thu 12 Jun, 18:00", "Fri 13 Jun, 00:00", "Fri 13 Jun, 06:00"]);
    expect(periods("2025-06-12T00:00:00Z", 23 * 60 + 59).each).toHaveLength(24);
  });
  it("finds what changed during a morning", () => {
    const next = chances(7), start = Date.UTC(2025, 5, 12, 5);
    const traces = Array.from({ length: 900 }, (_, i) => {
      const at = Math.floor(next() * 210), belt = `Belt ${1 + i % 3}`, slow = belt === "Belt 3" && at >= 150;
      return trace(`B${i}`, start + at * MINUTE, [[0, 0], [2, (slow ? 9 : 2) * (0.6 + 0.8 * next())], [3, 10 + 8 * next()]], { Line: belt });
    });
    const read = wholly(logCasesSlices(traces, NAMES)), clock = logClock(traces), overview = wholly(periodOverviewSlices(read, clock, calendarSeconds));
    const changes = wholly(logChangeSlices(traces, read, attributeBreakdowns(traces), clock, calendarSeconds, [], [], null, overview));
    expect(changesInBrief(overview, changes, NAMES, longDuration).map(({ text }) => plainText(text)).join(" ")).toMatch(/^Since 07:30 cases with Line “Belt 3” .*“Check-in” and “Screening”/);
  });
});

describe("round LM-C150: numbers with leading zeros", () => {
  it("are asked to stay as written, of tables only", async () => {
    const sent = async (name: string) => {
      const fetch = vi.fn(async () => new Response("", { status: 413 }));
      vi.stubGlobal("fetch", fetch);
      await expect(mineActiveDataset(new File(["case_id,activity,timestamp\n007,a,2024-01-01\n"], name))).rejects.toThrow();
      return ((fetch.mock.calls as unknown as [string, RequestInit][]).map(([, init]) => init?.body).find((body) => body instanceof FormData) as FormData).get("csv_ids_as_written");
    };
    expect(await sent("orders.csv")).toBe("true");
    expect(await sent("orders.xes")).toBeNull();
  });
  it("make a column of ids text in Excel, all of it", () => {
    const traces = [trace("0000004711", 0, [[0, 0]], { ZIP: "01067", Amount: "12.5", Share: "0.5" }), trace("0000004712", 0, [[0, 0]], { ZIP: "80331", Amount: "7", Share: "0" })];
    const cells = [...logSheet(traces, NAMES).rows].map((row) => [row[0], ...row.slice(-3)]);
    expect(cells).toEqual([["0000004711", "01067", 12.5, 0.5], ["0000004712", "80331", 7, 0]]);
    const table = caseTable(traces, { activities: NAMES, clock: UTC_CLOCK, startSource: null, measure: calendarSeconds } as never), zip = table.columns.findIndex(({ header }) => header === "ZIP");
    expect([...table.rows].map((row) => row[zip])).toEqual(["01067", "80331"]);
  });
});

describe("round LM-C150: said once, and rightly", () => {
  // Of 400 bags 80 come from another flight, and half of those stay behind; of the others 10.
  const bags = Array.from({ length: 400 }, (_, i) => {
    const transfer = i % 5 === 0, left = transfer ? i % 10 === 0 : i % 32 === 1;
    return trace(`B${i}`, Date.UTC(2025, 0, 1) + i * 600 * MINUTE, [[transfer ? 1 : 0, 0], [2, 3], [left ? 4 : 3, 14 + i % 7]], { Origin: transfer ? "Transfer" : "Check-in" });
  });
  const read = wholly(logCasesSlices(bags, NAMES));
  it("the step the others take instead is no finding of its own", () => {
    const end = endGrouping(read.table, read.running)!, a = end.groups.find(({ name }) => /Left behind/.test(name.short))!;
    const compared = compareCases(read.table, Uint8Array.from(bags, (_, index) => a.holds(index) ? 1 : 2), calendarSeconds)!;
    const told = comparisonSentences(compared, [a.name, { short: "The others", words: "the other cases" }], { duration: longDuration, share: shareText, given: a.given, byEnd: true }).map(plainText).join("\n");
    expect(told).toContain("are cases with Origin “Transfer”");
    expect(told).toContain("It is these that go through “Transfer in”.");
    expect(told).not.toContain("“Check-in”");
  });
  it("two ends of all cases make 100%", () => {
    const halves = Array.from({ length: 200 }, (_, i) => trace(`H${i}`, Date.UTC(2025, 0, 1) + i * 600 * MINUTE, [[0, 0], [2, 3], [i % 8 ? 3 : 4, 15]])), log = wholly(logCasesSlices(halves, NAMES));
    const board = wholly(endBoardSlices(log.table, log.running, endGrouping(log.table, log.running)!, [], UTC_CLOCK, calendarSeconds));
    expect(plainText(endBoardSentences(board, NAMES)[0])).toBe("88% of the cases end with “Loaded” and 12% with “Left behind”.");
  });
  it("nobody is waited for where all are alike", () => {
    const people = ["Ann", "Bea", "Cem", "Dan"], waits = (minutes: (who: number) => number) => wholly(resourceWaitSlices(wholly(logCasesSlices(
      Array.from({ length: 200 }, (_, i) => trace(`W${i}`, i * 60 * MINUTE, [[0, 0, people[i % 4]], [2, minutes(i % 4), people[i % 4]]])), NAMES)), calendarSeconds))!;
    expect(longestWaitedSentence(waits((who) => 60 + who), people, NAMES, longDuration)).toBeNull();
    expect(plainText(longestWaitedSentence(waits((who) => who ? 60 : 120), people, NAMES, longDuration)!)).toMatch(/^Of the time cases take, 40% goes by waiting for Ann/);
  });
});
