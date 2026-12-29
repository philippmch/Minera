// Round LM-C284: a column of dates something ran out on, ranges in the middle of a number, who is spared by a longer wait, and codes written in digits.
import { describe, expect, it } from "vitest";
import { milestoneColumns } from "../src/csv-milestones";
import { casesOfLogSlices } from "../src/flat-cases";
import { plainText } from "../src/log-parts";
import { inShort, reportSections, type ReportSection } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import { longerWaitText, type SparedTime } from "../src/times-spared";
import type { MineraExport, Trace } from "../src/types";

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

const until = (names: readonly string[], cases: readonly { steps: readonly (readonly [string, number, string?])[]; more: Record<string, string> }[], end: number) =>
  cases.flatMap(({ steps, more }, id) => { const own = steps.filter(([, at]) => at <= end).map(([name, at, who]) => ({ step: names.indexOf(name), at, who })); return own.length ? [trace(id, own, more)] : []; });

/** Around `middle`, now and then far longer, as waits are. */
const wait = (middle: number, luck: () => number, wide = 0.4) => middle * Math.exp(wide * Math.sqrt(-2 * Math.log(luck())) * Math.cos(2 * Math.PI * luck()));
type Made = { steps: [string, number, string?][]; more: Record<string, string> };

describe("round LM-C284: what expired", () => {
  const HEAD = ["Donation", "Collected", "Tested", "Issued", "Expired"], day = (at: number) => `2025-${String(1 + at % 9).padStart(2, "0")}-1${at % 7} 09:00`;
  const steps = (head: readonly string[], left: (at: number) => boolean) => milestoneColumns(head, Array.from({ length: 60 }, (_, at) => [`G${100 + at}`, day(at), day(at + 1), left(at) ? "" : day(at + 2), left(at) ? day(at + 3) : ""]))!.dates.filter(({ step }) => step).map(({ name }) => name);
  it("is a step where some of the rows have it", () => {
    expect(steps(HEAD, (at) => at % 5 === 0)).toEqual(["Collected", "Tested", "Issued", "Expired"]);
    expect(steps([...HEAD.slice(0, 4), "expired_at"], (at) => at % 5 === 0)).toContain("expired_at");
  });
  it("but not where every row has one, nor the day something will", () => {
    expect(steps(HEAD, () => true)).not.toContain("Expired");
    for (const name of ["Expiry date", "Expires", "Expires at", "Expiration"]) expect(steps([...HEAD.slice(0, 4), name], (at) => at % 5 === 0)).not.toContain(name);
  });
});

describe("round LM-C284: a range in the middle of a number", () => {
  const NAMES = ["Requested", "Arrived", "Hold expired", "Checked out"];
  const made = (share: (age: number) => number, seed = 61) => {
    const luck = dice(seed), cases: Made[] = [];
    for (let id = 0; id < 6000; id++) {
      const age = 6 + Math.floor(80 * luck()), start = START + luck() * 300 * DAY, steps: Made["steps"] = [["Requested", start], ["Arrived", start + wait(2, luck) * DAY]];
      steps.push(luck() < share(age) ? ["Hold expired", start + 12 * DAY] : ["Checked out", start + (3 + 6 * luck()) * DAY]);
      cases.push({ steps, more: { Age: String(age) } });
    }
    return report(NAMES, until(NAMES, cases, Date.UTC(2026, 5, 1))).filter((line) => line.includes("Age") && line.includes("“Hold expired”"));
  };
  it("is told by both of its ends", () => {
    const [line] = made((age) => age >= 13 && age <= 17 ? 0.46 : 0.11);
    expect(line).toMatch(/^4\d% of the cases with Age in 13 – 17 end with “Hold expired”, 1\d% of the others\./);
    expect(made((age) => age >= 40 && age < 60 ? 0.05 : 0.4).join()).toMatch(/Age in 40 – 59/);
  });
  it("and by one where the other side goes on alike", () => {
    expect(made((age) => age < 18 ? 0.46 : 0.11).join()).toMatch(/Age under 18/);
    expect(made((age) => age < 18 ? 0.46 : age < 40 ? 0.25 : 0.05).join()).not.toMatch(/Age in/);
    const children = made((age) => age < 13 ? 0.35 : age < 18 ? 0.6 : 0.1).join();
    expect(children).toMatch(/Age under 18/); expect(children).not.toMatch(/Age in/);
  });
});

describe("round LM-C284: a longer wait that spares one kind of case", () => {
  const NAMES = ["Received", "Checked", "Decided"], KINDS = ["New building", "Extension", "Conversion"];
  const made = (spared: string, days = 45, end = Date.UTC(2025, 11, 17)) => {
    const luck = dice(71), cases: Made[] = [];
    for (let id = 0; id < 4000; id++) {
      const start = START + luck() * 340 * DAY, kind = KINDS[Math.floor(3 * luck())], checked = start + wait(20, luck) * DAY, long = checked >= Date.UTC(2025, 7, 1) && kind !== spared;
      cases.push({ steps: [["Received", start], ["Checked", checked], ["Decided", checked + wait(long ? days : 15, luck) * DAY]], more: { Kind: kind } });
    }
    return foundIn(NAMES, until(NAMES, cases, end));
  };
  const change = (spared: string) => linesOf(reportSections(made(spared))).filter((line) => /^Since .* typically spend .*“Checked” and “Decided”/.test(line));
  it("names it", () => expect(change("Conversion").join()).toMatch(/^Since Aug 2025 cases typically spend .* Cases with Kind “Conversion” still spend 1\d(\.\d)? days there\./));
  it("and nobody where all wait longer", () => { const lines = change("nobody"); expect(lines).toHaveLength(1); expect(lines[0]).not.toMatch(/still spend/); });
  it("beside more cases coming than get done, in short", () => {
    const told = (spared: string) => inShort(made(spared, 90, Date.UTC(2025, 10, 20))).shown.map(({ text }) => plainText(text as never)).filter((line) => line.startsWith("More cases come to “Decided”")).join();
    expect(told("Conversion")).toMatch(/ until \d Aug 2025\. .* Cases with Kind “Conversion” wait no longer than before\.$/);
    expect(told("nobody")).toMatch(/, those before 15 days\.$/);
  });
  it("with since when, where the cases have piled up from the first day on", () => {
    const text = (spared?: SparedTime) => plainText(longerWaitText({ since: { short: "Aug 2025", words: "cases started in Aug 2025" }, spared }, false));
    expect(text({ group: { name: { short: "Conversion", words: "cases with Kind “Conversion”" } } as SparedTime["group"], median: 1 })).toBe(" The wait is longer since Aug 2025, but not for cases with Kind “Conversion”.");
    expect(text()).toBe(" The wait is longer since Aug 2025.");
  });
});

describe("round LM-C284: codes written in digits", () => {
  const NAMES = ["Opened", "Health certificate", "Declared", "Released"], CODES = ["0302110000", "0303140000", "6109100010", "8471300000", "0805102200", "9403300000"];
  const luck = dice(81), cases: Made[] = [];
  for (let id = 0; id < 5000; id++) {
    const code = CODES[Math.floor(6 * luck())], start = START + luck() * 250 * DAY, steps: Made["steps"] = [["Opened", start]];
    let at = start;
    if (code.startsWith("03")) steps.push(["Health certificate", at += wait(33, luck) * HOUR]);
    steps.push(["Declared", at += wait(code.startsWith("03") ? 2 : 5, luck) * HOUR], ["Released", at + wait(20, luck) * HOUR]);
    cases.push({ steps, more: { Tariff: code } });
  }
  const lines = report(NAMES, until(NAMES, cases, Date.UTC(2026, 5, 1))).filter((line) => line.includes("Tariff"));
  it("two that take as long are one finding", () => expect(lines.join("\n")).toMatch(/Tariff “0302110000” or “0303140000”: typically 2\.\d days/));
  it("and a shorter wait on a way no others come says nothing", () => expect(lines.filter((line) => /to “Declared”/.test(line))).toEqual([]));
});
