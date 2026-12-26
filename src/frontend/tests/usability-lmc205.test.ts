// Round LM-C205: how much there is to do, not what it costs, is why something takes long; nobody is slow for getting the larger jobs, and Compare says where a side only has more to do.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns, durationStandOuts, waitStandOuts } from "../src/attribute-breakdown";
import { calendarSeconds } from "../src/calendar-seconds";
import { alikeInSize, countsWork, onlyBySize } from "../src/case-counts";
import { causeSentence, combinedCauseSlices } from "../src/combined-causes";
import { logClock } from "../src/log-clock";
import { chosenAmount } from "../src/case-amounts";
import { compareCases, comparisonSentences } from "../src/compare";
import { casesOfLogSlices } from "../src/flat-cases";
import { plainText } from "../src/log-parts";
import { logCasesSlices } from "../src/over-time";
import { paceSentence, stepDurationStandOuts } from "../src/path-reasons";
import { inShort } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { resourceWaitSlices } from "../src/resource-waits";
import { wholly } from "../src/slices";
import type { MineraExport, Trace } from "../src/types";

/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const pick = <T,>(values: readonly T[], at: number): T => values[Math.min(values.length - 1, Math.floor(at * values.length))];
const MINUTE = 60_000, HOUR = 60 * MINUTE, START = Date.UTC(2026, 0, 5, 8);
const minutes = (seconds: number) => `${Math.round(seconds / 60)} minutes`, hours = (seconds: number) => `${Math.round(seconds / 3600)} hours`;
const iso = (time: number) => new Date(time).toISOString();

describe("a column that counts what there is to do", () => {
  it("is known by its name", () => {
    expect(["Rooms affected", "Systems", "Images", "Volumen (m³)", "Sheets"].filter((label) => !countsWork(label))).toEqual([]);
    expect(["Price", "Claim amount (EUR)", "Room", "Machine no", "Age", "Priority"].filter(countsWork)).toEqual([]);
  });
  it("tells cases with as much to do from the others", () => {
    expect(alikeInSize(Float64Array.from([4, 4, 4]))).toBeNull();
    const roll = dice(11), sides = Uint8Array.from({ length: 2000 }, () => roll() < 0.4 ? 1 : 2), sizes = Float64Array.from(sides, (side) => 1 + Math.floor(9 * roll() ** (side === 1 ? 1 : 3))), alike = alikeInSize(sizes)!;
    expect(new Set(alike).size).toBe(new Set(sizes).size);
    expect(onlyBySize(alike, sizes.map((size) => size * (0.8 + 0.4 * roll())), sides)).toBe(true);
    expect(onlyBySize(alike, sizes.map((size, at) => (sides[at] === 1 ? 3 : 1) * (0.8 + 0.4 * roll()) + 0 * size), sides)).toBe(false);
  });
});

/** Claims whose report takes two days longer with six rooms and more; the amount follows the rooms. */
const claims = (): Trace[] => {
  const roll = dice(205);
  return Array.from({ length: 1500 }, (_, index) => {
    const rooms = 1 + Math.floor(9 * roll() ** 2), amount = Math.round(rooms * 900 * (0.8 + 0.4 * roll())), begin = START + index * HOUR, visit = begin + (20 + 10 * roll()) * HOUR, report = visit + (rooms >= 6 ? 72 : 24) * (0.8 + 0.4 * roll()) * HOUR;
    return { case_id: `C${index}`, attributes: { "Rooms affected": String(rooms), "Claim amount": String(amount) }, events: [begin, visit, report].map((time, activity) => ({ activity, timestamp: iso(time), attributes: {} })) };
  }) as unknown as Trace[];
};
describe("what makes a wait or a case longer", () => {
  const traces = claims(), columns = attributeBreakdowns(traces), names = ["Reported", "Site visit", "Report sent"];
  it("is the rooms, by one range of them, and not the amount that goes with them", () => {
    const waits = waitStandOuts(traces, columns, names), cases = durationStandOuts(traces, columns, names);
    for (const found of [waits, cases]) {
      expect(found.length).toBeGreaterThan(0);
      expect([...new Set(found.map(({ key }) => key))]).toEqual(["Rooms affected"]);
      expect(found[0].label).toMatch(/^Rooms affected of [56] or more$/);
    }
  });
});

/** Scans read by four doctors: Petit gets the large ones, Morel takes `slower` times as long for each image. */
const scans = (slower: number): Trace[] => {
  const roll = dice(77);
  return Array.from({ length: 2400 }, (_, index) => {
    const who = pick(["Petit", "Morel", "Roux", "Blanc"], roll()), images = (who === "Petit" ? 3 : 1) * (20 + 20 * Math.floor(6 * roll())), begin = START + index * HOUR, scanned = begin + 20 * MINUTE;
    return { case_id: `S${index}`, attributes: { Images: String(images) }, events: [{ activity: 0, resource: "Desk", timestamp: iso(begin), attributes: {} }, { activity: 1, resource: "Scanner", timestamp: iso(scanned), attributes: {} },
      { activity: 2, resource: who, timestamp: iso(scanned + images * (who === "Morel" ? slower : 1) * (0.8 + 0.4 * roll()) * MINUTE), attributes: {} }] };
  }) as unknown as Trace[];
};
describe("who keeps a step waiting, on Resources", () => {
  const slow = (traces: Trace[]) => wholly(resourceWaitSlices(wholly(logCasesSlices(traces, ["Asked", "Scanned", "Read"], null)), calendarSeconds))!.slow.flatMap(({ people }) => people.map(({ name }) => name.toLowerCase()));
  it("is nobody who only gets the larger ones", () => { expect(slow(scans(1))).toEqual([]); });
  it("is who takes longer for as many", () => { expect(slow(scans(2.2))).toEqual(["morel"]); });
});

/** Requests of which Finance asks for more systems; granting takes 2 hours for each, or (`own`) three times as long for Finance whatever they are. */
const requests = (own: boolean): Trace[] => {
  const roll = dice(41);
  return Array.from({ length: 1600 }, (_, index) => {
    const finance = roll() < 0.3, systems = 1 + Math.floor(9 * roll() ** (finance ? 0.7 : 3)), begin = START + index * HOUR, approved = begin + (4 + 4 * roll()) * HOUR;
    return { case_id: `R${index}`, attributes: { Department: finance ? "Finance" : "Other", Systems: String(systems) }, events: [begin, approved, approved + 2 * (own ? finance ? 6 : 2 : systems) * (0.8 + 0.4 * roll()) * HOUR].map((time, activity) => ({ activity, timestamp: iso(time), attributes: {} })) };
  }) as unknown as Trace[];
};
describe("Compare", () => {
  const said = (traces: Trace[]) => {
    const table = wholly(casesOfLogSlices(traces, ["Asked", "Approved", "Granted"])), names = [{ short: "Finance", words: "cases with Finance" }, { short: "The others", words: "the other cases" }] as const;
    const compared = compareCases(table, Uint8Array.from(traces, ({ attributes }) => attributes!.Department === "Finance" ? 1 : 2), calendarSeconds, [], chosenAmount(table.amounts, []))!;
    return comparisonSentences(compared, names, { duration: hours, share: String }).map(plainText);
  };
  it("says that a side takes longer for having more to do", () => {
    const lines = said(requests(false)), [longer] = lines.filter((line) => line.includes("“Approved” and “Granted”"));
    expect(longer).toMatch(/They have more systems \(on average [\d.]+, the other cases [\d.]+\), and among cases with as many hardly any of (?:that|the difference .+) is left\.$/i);
    expect(lines.filter((line) => /higher systems/iu.test(line))).toEqual([]);
  });
  it("does not where it takes longer with as many", () => { expect(said(requests(true)).join("\n")).not.toContain("hardly any of"); });
});

/** Print jobs: 2 minutes for 100 sheets and 6 besides, 1.6 times that on Press 3; removals loaded by the cubic metre, in decimals. */
const jobs = (): Trace[] => {
  const roll = dice(9);
  return Array.from({ length: 1500 }, (_, index) => {
    const sheets = 100 * (1 + Math.floor(12 * roll())), press = pick(["Press 1", "Press 2", "Press 3", "Press 4"], roll()), begin = START + index * 3 * HOUR, long = (0.8 + 0.4 * roll()) * (6 + sheets / 50 * (press === "Press 3" ? 1.7 : 1)) * MINUTE;
    return { case_id: `P${index}`, attributes: { Sheets: String(sheets) }, events: [{ activity: 0, timestamp: iso(begin + 5 * MINUTE), attributes: { start_timestamp: iso(begin) } }, { activity: 1, timestamp: iso(begin + HOUR + long), attributes: { start_timestamp: iso(begin + HOUR), Press: press } }] };
  }) as unknown as Trace[];
};
describe("work by the piece", () => {
  it("is found in decimals, where the column has a unit", () => {
    const roll = dice(63), traces = Array.from({ length: 900 }, (_, index) => {
      const volume = Math.round(10 * (8 + 40 * roll())) / 10, begin = START + index * 5 * HOUR;
      return { case_id: `U${index}`, attributes: { "Volumen (m³)": String(volume) }, events: [{ activity: 0, timestamp: iso(begin + 9 * volume * (0.8 + 0.4 * roll()) * MINUTE), attributes: { start_timestamp: iso(begin) } }] };
    }) as unknown as Trace[];
    const [found] = stepDurationStandOuts(traces, ["Beladen"], { kind: "column", key: "start_timestamp", dayFirst: false });
    expect(plainText(paceSentence(found, ["Beladen"], minutes))).toBe("“Beladen” takes about 9 minutes for every m³.");
  });
  it("comes in short after the press that takes longer for as many", () => {
    const traces = jobs(), names = ["Check artwork", "Print"];
    const data = { dataset: "jobs.csv", trace_count: traces.length, event_count: 2 * traces.length, edges: [], traces, resources: { resources: [] }, activities: names.map((name, step) => ({ name, count: traces.length, start_count: step ? 0 : traces.length, end_count: step ? traces.length : 0, rework_cases: 0 })), variants: [{ activities: [0, 1], count: traces.length }] } as unknown as MineraExport;
    const lines = inShort(wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never))).shown.map(({ text }) => plainText(text));
    expect(lines.filter((line) => line.includes("Press 3")).join()).toMatch(/“Print” typically takes longer with .*Press 3.*at the same number of Sheets/);
  });
});

describe("two values by which something takes as long", () => {
  it("are told in one line, in their order", () => {
    const roll = dice(31), traces = Array.from({ length: 2400 }, (_, index) => {
      const lift = roll() < 0.5 ? "yes" : "no", floor = Math.floor(6 * roll()), begin = START + index * 5 * HOUR, long = (lift === "no" && floor >= 4 ? 8 : 4) * (0.8 + 0.4 * roll());
      return { case_id: `L${index}`, attributes: { Lift: lift, Floor: String(floor) }, events: [{ activity: 0, timestamp: iso(begin), attributes: {} }, { activity: 1, timestamp: iso(begin + long * HOUR), attributes: {} }] };
    }) as unknown as Trace[];
    const said = wholly(combinedCauseSlices(traces, wholly(logCasesSlices(traces, ["Planned", "Loaded"], null)), attributeBreakdowns(traces), logClock(traces), calendarSeconds)).filter(({ waits }) => waits?.to === 1).map((item) => plainText(causeSentence(item, ["Planned", "Loaded"], hours)));
    expect(said).toHaveLength(1);
    expect(said[0]).toMatch(/Lift “no”.*Floor “4” or “5”.* 8 hours.* 4 hours/);
  });
});
