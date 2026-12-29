// Round LM-C280: the last weekend of a log that is no longer left out, a wait that grew while half still wait, a number missing beside a column
// that is only filled in later, visits that fail at certain hours, and cases in progress that go on until the log ends.
import { describe, expect, it } from "vitest";
import { worthOverTime } from "../src/case-worth";
import { rowsAhead } from "../src/csv-rows-ahead";
import type { ChartSpan } from "../src/far-dates";
import { casesOfLogSlices } from "../src/flat-cases";
import { strongInShort, type EndBoard } from "../src/how-they-end";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { inShort, reportSections, type ReportSection } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import type { MineraExport, Trace } from "../src/types";
import { goingOnText, periodRangeCounts, withStillOpen, workOverTime, workSplit } from "../src/work-over-time";

/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2025, 0, 6);
const iso = (time: number) => new Date(time).toISOString();

interface Step { step: number; at: number; from?: number; who?: string; more?: Record<string, string> }
const trace = (id: number, steps: readonly Step[], attributes: Record<string, string> = {}) => ({ case_id: `C${id}`, attributes: {}, events: [...steps].sort((a, b) => a.at - b.at).map(({ step, at, from, who, more }) => ({
  activity: step, resource: who ?? null, timestamp: iso(at), attributes: { ...attributes, ...more, ...(from === undefined ? {} : { start_timestamp: iso(from) }) },
})) }) as unknown as Trace;

/** What is found out about a log, `whole` the one it was filtered from. */
function foundIn(names: readonly string[], traces: readonly Trace[], whole?: readonly Trace[]) {
  const counts = names.map(() => [0, 0, 0]), edges = new Map<string, { source: number; target: number; count: number }>(), variants = new Map<string, { count: number; activities: number[] }>();
  for (const { events } of traces) {
    const steps = events.map(({ activity }) => activity as unknown as number), key = steps.join();
    steps.forEach((step, at) => {
      counts[step][0]++; if (!at) counts[step][1]++; if (at === steps.length - 1) { counts[step][2]++; return; }
      const way = `${step},${steps[at + 1]}`, edge = edges.get(way);
      if (edge) edge.count++; else edges.set(way, { source: step, target: steps[at + 1], count: 1 });
    });
    const variant = variants.get(key);
    if (variant) variant.count++; else variants.set(key, { count: 1, activities: steps });
  }
  const data = { dataset: "log", activities: names.map((name, at) => ({ name, count: counts[at][0], start_count: counts[at][1], end_count: counts[at][2] })), edges: [...edges.values()], trace_count: traces.length, event_count: traces.reduce((all, { events }) => all + events.length, 0), variants: [...variants.values()].sort((a, b) => b.count - a.count), resources: { resources: [...new Set(traces.flatMap(({ events }) => events.flatMap(({ resource }) => resource ? [resource] : [])))].map((name) => ({ name, event_count: 100 })) } } as unknown as MineraExport;
  return wholly(reportFindingSlices({ data, traces, whole: whole && wholly(casesOfLogSlices(whole, names)), working: { on: false, text: "" }, map: null, mapNote: null } as never));
}
const linesOf = (sections: readonly ReportSection[]) => [...new Set(sections.flatMap(({ blocks }) => blocks.flatMap((block) => block.kind === "list" ? block.items.map((item) => plainText(item)) : [])))];
/** All lines the report has of a log, each once. */
const report = (names: readonly string[], traces: readonly Trace[], whole?: readonly Trace[]) => linesOf(reportSections(foundIn(names, traces, whole)));

/** The next moment within the hours the work is done in, `hours` or so later. */
const nextOpen = (at: number, hours: number, luck: number, [from, to]: readonly [number, number]) => { let time = at + hours * (0.6 + 0.8 * luck) * HOUR; const hour = new Date(time).getUTCHours(); if (hour < from || hour >= to) time = Math.floor(time / DAY) * DAY + (hour >= to ? DAY : 0) + from * HOUR + (time % HOUR); return time; };
const until = (names: readonly string[], cases: readonly { steps: readonly (readonly [string, number, string?])[]; more: Record<string, string> }[], end: number) =>
  cases.flatMap(({ steps, more }, id) => { const own = steps.filter(([, at]) => at <= end).map(([name, at, who]) => ({ step: names.indexOf(name), at, who })); return own.length ? [trace(id, own, more)] : []; });

describe("round LM-C280: the last weekend of a log", () => {
  it("is kept where the others have such weekends off all year", () => {
    // A hotel's complaints: at weekends guests are answered and the system closes what was solved, all else waits for Monday.
    const luck = dice(41), end = START + 293 * DAY + 20 * HOUR, names = ["Received", "Replied", "Investigated", "Guest called", "Resolved", "Closed"], rows: { id: number; step: string; at: number }[] = [];
    for (let id = 0; id < 3000; id++) {
      let at = START + luck() * 291 * DAY;
      for (const step of names) {
        if (step === "Closed" && id % 2) break;
        if (step !== "Received") at += luck() * (step === "Replied" ? 60 : step === "Closed" ? 100 : 30) * HOUR;
        const day = new Date(at).getUTCDay();
        if (step !== "Replied" && step !== "Closed") at += day === 6 ? 2 * DAY : day === 0 ? DAY : 0;
        if (at <= end) rows.push({ id, step, at });
      }
    }
    expect(rows.filter(({ at }) => at > end - 1.8 * DAY).length).toBeGreaterThan(3);
    expect(rowsAhead({ names, cases: rows.map(({ id }) => id), steps: rows.map(({ step }) => names.indexOf(step)), times: rows.map(({ at }) => at) }, Date.UTC(2026, 5, 1))).toBeNull();
  });
});

describe("round LM-C280: a wait that grew while half of the latest still wait", () => {
  const NAMES = ["Enrolled", "Lesson", "Lesson cancelled", "Test asked for", "Test failed", "Licence"];
  const pupils = () => {
    const luck = dice(11), turn = Date.UTC(2025, 8, 1), end = Date.UTC(2025, 11, 13), day = [8, 20] as const, cases = [];
    for (let id = 0; id < 900; id++) {
      const who = ["Morel", "Dupont", "Haddad", "Lopes"][Math.floor(4 * luck())], steps: [string, number, string?][] = [];
      let at = Date.UTC(2024, 8, 2) + luck() * 430 * DAY;
      const lessons = (count: number) => { for (let left = count; left > 0;) { at = nextOpen(at, 72, luck(), day); if (luck() < (who === "Morel" ? 0.22 : 0.05)) steps.push(["Lesson cancelled", at, who]); else { steps.push(["Lesson", at, who]); left--; } } };
      steps.push(["Enrolled", at, "Office"]); lessons(10 + Math.floor(luck() * 12));
      for (let tries = 0; ; tries++) {
        at = nextOpen(at, 20, luck(), day); steps.push(["Test asked for", at, "Office"]); at = nextOpen(at, 24 * (at >= turn ? 48 : 16), luck(), day);
        if (tries < 3 && luck() < 0.35) { steps.push(["Test failed", at, "Centre"]); lessons(3); continue; }
        steps.push(["Licence", at, "Centre"]); break;
      }
      cases.push({ steps, more: {} });
    }
    return until(NAMES, cases, end);
  };
  const found = foundIn(NAMES, pupils()), lines = linesOf(reportSections(found));
  it("is told since the month it did, of the way most take", () => expect(lines.some((line) => /^Since (Aug|Sep) 2025 cases typically spend 4\d(\.\d)? days between “Test asked for” and “Licence”, 1\d(\.\d)? days before/.test(line))).toBe(true));
  it("and whose lessons are cancelled again and again is said once", () => expect(inShort(found).shown.map(({ text }) => plainText(text)).filter((line) => line.includes("Morel"))).toEqual([expect.stringMatching(/^“Lesson cancelled” is done again .*more often after Morel/)]));
});

describe("round LM-C280: a number that is missing", () => {
  it("is told though another column is filled in only once a case comes that far", () => {
    const NAMES = ["Reported", "Tracing", "Located", "Handed to courier", "Delivered", "Declared lost", "Claim paid"], luck = dice(17), cases = [];
    for (let id = 0; id < 4000; id++) {
      const tag = luck() < 0.9, lost = luck() < (tag ? 0.04 : 0.31), at = START + luck() * 300 * DAY, names = lost ? ["Reported", "Tracing", "Declared lost", "Claim paid"] : ["Reported", "Tracing", "Located", "Handed to courier", "Delivered"];
      cases.push({ steps: names.map((name, place) => [name, at + place * (6 + 6 * luck()) * HOUR] as [string, number]), more: { ...(tag ? { "Tag number": `0${Math.floor(1e8 + luck() * 8e8)}` } : {}), ...(lost ? {} : { Courier: ["Swift", "Blue", "Van"][Math.floor(3 * luck())] }) } });
    }
    expect(report(NAMES, until(NAMES, cases, START + 400 * DAY)).some((line) => /^3\d% of the cases with no Tag number go through “Declared lost”.*, [3-5]% of the others/.test(line))).toBe(true);
  });
});

describe("round LM-C280: visits that fail at certain hours", () => {
  it("are told though a later visit follows on another step", () => {
    const NAMES = ["Call logged", "Visit booked", "No access", "Engineer on site", "Part ordered", "Part arrived", "Fixed"], luck = dice(29), cases = [], open = [8, 17] as const;
    for (let id = 0; id < 3500; id++) {
      const steps: [string, number][] = [];
      let at = START + luck() * 330 * DAY;
      steps.push(["Call logged", at]);
      for (let visits = 0; visits < 6; visits++) {
        const urgent = luck() < 0.3;
        at = urgent ? at + 10 * 60_000 : nextOpen(at, 3, luck(), open); steps.push(["Visit booked", at]); at = urgent ? at + 3 * (0.6 + 0.8 * luck()) * HOUR : nextOpen(at, 60, luck(), open);
        const hour = new Date(at).getUTCHours();
        if (luck() < (hour === 8 || hour === 9 ? 0.27 : 0.06)) { steps.push(["No access", at]); at += HOUR / 2; continue; }
        steps.push(["Engineer on site", at]); at += HOUR;
        if (luck() < 0.25) { at = nextOpen(at, 3, luck(), open); steps.push(["Part ordered", at]); at = nextOpen(at, 72, luck(), open); steps.push(["Part arrived", at]); continue; }
        steps.push(["Fixed", at]); break;
      }
      cases.push({ steps, more: {} });
    }
    expect(report(NAMES, until(NAMES, cases, START + 400 * DAY)).filter((line) => line.includes("“No access” comes instead of “Engineer on site”")).map((line) => /between 8:00 and 10:00/.test(line))).toEqual([true]);
  });
});

describe("round LM-C280: an end far more frequent with one value", () => {
  it("is one of the first lines from 20 points on", () => {
    const board = (gone: number) => ({ ends: [{ id: "a", name: "Admitted", step: 1 }, { id: "b", name: "Withdrawn", step: 2 }], all: { name: "All cases", over: 2000, cases: [1880 - gone, 120 + gone] }, running: 0, periods: [], changes: [], values: [{ column: "District", name: "North", words: "cases with District North", over: 1000, cases: [1000 - gone, gone], apart: [0, 1], others: { over: 1000, cases: [880, 120] } }], told: [[0, 1]], together: [], tooLong: null }) as unknown as EndBoard;
    expect([strongInShort(board(380)), strongInShort(board(250))]).toEqual([[false, true], [false, false]]);
  });
});

describe("round LM-C280: cases in progress", () => {
  const NAMES = ["Registered", "Confirmed", "Admitted"], month = (at: number) => Date.UTC(2025, at, 10);
  /** Ten children a month; every second one is admitted two months later, the others wait on. */
  const list = Array.from({ length: 120 }, (_, id) => { const from = Math.floor(id / 10); return trace(id, [{ step: 0, at: month(from) + id * 60_000 }, { step: 1, at: month(from) + 2 * DAY }, ...(id % 2 && from < 10 ? [{ step: 2, at: month(from + 2) }] : [])], { Town: id % 4 < 2 ? "East" : "West" }); });
  const running = Uint8Array.from(list, ({ events }) => Number(events.length === 2)), work = workOverTime(list, "month")!, all = withStillOpen(work, running);
  it("count until the log ends where they are still open", () => {
    expect(work.buckets.map(({ open }) => open)).toEqual([10, 15, 20, 20, 20, 20, 20, 20, 20, 20, 20, 15]);
    expect(all.buckets.map(({ open }) => open)).toEqual([10, 20, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75]);
    expect(all.buckets.map(({ finished }) => finished)).toEqual([0, 0, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5]);
    expect([all.mostOpen, goingOnText(all)]).toEqual([11, " The 70 cases still open when the log ends count as in progress until then."]);
    expect(withStillOpen(work, new Uint8Array(120))).toBe(work);
  });
  it("by value and in what they are worth as well", () => {
    const split = workSplit(list, all, { kind: "case", key: "Town" }, NAMES), other = workSplit(list, all, { kind: "event", key: "Town" }, NAMES), worth = worthOverTime(all, new Float64Array(120).fill(2), other);
    for (const parts of [split, other]) if (parts.open) expect(all.buckets.map((_, at) => parts.open![at * parts.parts] + (parts.parts > 1 ? parts.open![at * parts.parts + 1] : 0))).toEqual(all.buckets.map(({ open }) => open));
    expect(Array.from(worth.open)).toEqual(all.buckets.map(({ open }) => 2 * open));
    expect(Array.from(worth.finished)).toEqual(all.buckets.map(({ finished }) => 2 * finished));
    expect(all.buckets.map((_, at) => worth.parts!.open[2 * at] + worth.parts!.open[2 * at + 1])).toEqual(Array.from(worth.open));
  });
  it("in a part of the log's time too, where some have nothing more in it", () => {
    const part: ChartSpan = [month(8) - 5 * DAY, month(11) + 3 * DAY, [month(0), month(11) + 3 * DAY]] as never, shown = withStillOpen(workOverTime(list, "month", UTC_CLOCK, part)!, running), split = workSplit(list, shown, { kind: "event", key: "Town" }, NAMES, UTC_CLOCK, undefined, part), worth = worthOverTime(shown, new Float64Array(120).fill(1), split);
    expect(shown.buckets.map(({ open }) => open)).toEqual(all.buckets.slice(-shown.buckets.length).map(({ open }) => open));
    expect(Array.from(worth.open)).toEqual(shown.buckets.map(({ open }) => open));
    expect(shown.buckets.map((_, at) => worth.parts!.open[2 * at] + worth.parts!.open[2 * at + 1])).toEqual(Array.from(worth.open));
    expect(shown.buckets.map((_, at) => split.open![2 * at] + split.open![2 * at + 1])).toEqual(Array.from(worth.open));
  });
  it("while a picked time still keeps the cases with steps in it", () => expect(periodRangeCounts(all, 11, 11)).toEqual(periodRangeCounts(work, 11, 11)));
  it("in the report", () => {
    const waiting = until(NAMES, Array.from({ length: 900 }, (_, id) => { const at = START + id * 0.4 * DAY; return { steps: [["Registered", at], ["Confirmed", at + 3 * DAY], ["Admitted", at + (120 + id % 60) * DAY]] as [string, number][], more: {} }; }), START + 360 * DAY);
    expect(plainText(foundIn(NAMES, waiting).workNote!)).toMatch(/Most cases in progress in one week: 3\d\d \(.*\)\. The 3\d\d cases still open when the log ends count as in progress until then\./);
  });
});
