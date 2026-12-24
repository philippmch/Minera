// Round LM-C136: a change is told first and shortly, and once.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { compareSlices, comparisonSentences, comparisonTables, inBrief, inFull } from "../src/compare";
import { WhatChanged } from "../src/components/WhatChanged";
import { casesOfLogSlices } from "../src/flat-cases";
import { changesInBrief, logChangeSlices, wholeChangeSentence, wholeChangeTold } from "../src/log-changes";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { logCasesSlices, periodOverviewSlices } from "../src/over-time";
import { partChangeSentence, partChangeTold } from "../src/part-changes";
import { shareChangeSentence, shareChangeTold } from "../src/share-changes";
import { inShort } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { slowHandsSentences } from "../src/resource-waits";
import { shareText } from "../src/share-words";
import { wholly } from "../src/slices";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import type { TargetSetting } from "../src/case-target";
import type { MineraExport, Trace } from "../src/types";

const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2025, 0, 1, 8), NAMES = ["Received", "Papers", "Decided", "Paid"];
interface Loan { i: number; late: boolean; channel: string }
const spread = (i: number, by = 37) => (i * by + Math.floor(i / 4) * 11) % 100 / 100;
/** Four loans a day for 300 days, a channel each, and what each goes through with the days until then; `late` from July on. */
const loans = (channel: (at: Omit<Loan, "channel">) => string, path: (at: Loan) => [number, number][]) => Array.from({ length: 1200 }, (_, i) => {
  const day = Math.floor(i / 4), late = day >= 181, own = { i, late, channel: channel({ i, late }) };
  let at = START + day * DAY + (i % 4) * HOUR;
  return { case_id: `L-${i}`, attributes: { Channel: own.channel }, events: path(own).map(([activity, days]) => { at += days * DAY; return { activity, timestamp: new Date(at).toISOString(), attributes: {} }; }) };
}) as unknown as Trace[];
const read = (traces: Trace[]) => {
  const cases = wholly(logCasesSlices(traces, NAMES)), periods = wholly(periodOverviewSlices(cases, UTC_CLOCK, calendarSeconds));
  const changes = wholly(logChangeSlices(traces, cases, attributeBreakdowns(traces), UTC_CLOCK, calendarSeconds, [], [], null, periods));
  return { periods, changes, brief: changesInBrief(periods, changes, NAMES, longDuration).map(({ text }) => plainText(text)) };
};
const anyChannel = ({ i }: { i: number }) => ["Broker", "Branch", "Online"][Math.floor(spread(i, 53) * 3)];

describe("what changed, in short", () => {
  it("tells a change and the step it comes from as one, with how many cases take it", () => {
    const { changes, brief } = read(loans(anyChannel, ({ i, late }) => [[0, 0], ...(spread(i, 29) < (late ? 0.6 : 0.1) ? [[1, 6]] as [number, number][] : []), [2, 3 + spread(i)], [3, 2]]));
    expect(changes.steps).toHaveLength(1);
    expect(brief).toEqual([expect.stringMatching(/^Since Jul 2025 cases take 3(\.\d)? days longer: [\d.]+ days on average, [\d.]+ days before\. That comes from more cases going through “Papers” \((59|60|61)%, (9|10|11)% before\)\.$/)]);
  });
  it("leaves out what only follows from the cases that come", () => {
    const { changes, brief } = read(loans(({ i, late }) => spread(i, 53) < (late ? 0.5 : 0.2) ? "Broker" : "Branch", ({ i, channel }) => [[0, 0], ...(spread(i, 29) < (channel === "Broker" ? 0.9 : 0.15) ? [[1, 6]] as [number, number][] : []), [2, 3 + spread(i)], [3, 2]]));
    expect(changes.steps.map((step) => plainText(shareChangeSentence(step, NAMES, longDuration)))).toEqual([expect.stringContaining("go through “Papers”")]);
    expect(brief).toHaveLength(1);
    expect(brief[0]).toMatch(/That comes from (more cases with Channel “Broker”|fewer cases with Channel “Branch”) \(\d\d%, \d\d% before\)\.$/);
  });
  it("tells of the one part it all lies in, not of all cases and then of the part", () => {
    const { periods, changes, brief } = read(loans(anyChannel, ({ i, late, channel }) => [[0, 0], [2, 3 + spread(i) + (late && channel === "Online" ? 6 : 0)], [3, 2]]));
    expect(changes.only?.group.name.words).toBe("cases with Channel “Online”");
    expect(brief).toEqual([expect.stringMatching(/^Since Jul 2025 cases with Channel “Online” take .* longer: .* before\. They spend .* more between “Received” and “Decided”\.$/)]);
    expect(plainText(wholeChangeSentence(periods, changes, NAMES, longDuration)!)).toMatch(/ That comes from cases with Channel “Online” alone\.$/);
  });
});

describe("a finding in two", () => {
  const traces = loans(anyChannel, ({ i, late, channel }) => [[0, 0], ...(spread(i, 29) < (late && channel === "Broker" ? 0.8 : 0.1) ? [[1, 6]] as [number, number][] : []), [2, 3 + spread(i)], [3, 2]]), { periods, changes } = read(traces);
  it("is the same sentences together, the change being the first", () => {
    const [part] = changes.parts, [step] = changes.steps, told = [partChangeTold(part, longDuration, NAMES), shareChangeTold(step, NAMES, longDuration), wholeChangeTold(periods, changes, NAMES, longDuration)!];
    expect([partChangeSentence(part, longDuration, NAMES), shareChangeSentence(step, NAMES, longDuration)]).toEqual(told.slice(0, 2).map(inFull));
    for (const item of told) {
      expect(plainText(item.head)).toMatch(/^Since [^.]*(\.\d[^.]*)*\.$/);
      expect(plainText(inFull(item))).not.toMatch(/ {2}|\.\.|\.[A-Z]/);
      expect(plainText(inBrief(item)).length).toBeLessThanOrEqual(plainText(inFull(item)).length);
    }
  });
  it("stands on Timing with the rest under it, and the buttons after that", () => {
    const html = renderToStaticMarkup(createElement(WhatChanged, { periods, changes, names: NAMES, ids: traces.map(({ case_id }) => case_id), duration: longDuration, onFilterCases: () => {} }));
    expect(html).toMatch(/longer<\/strong>: [^<]* before\.<\/p><p class="change-more"> [^]*?The other cases take [^<]*<button/);
  });
});

describe("who has the cases", () => {
  // Kim takes every third case and a week to decide on it; Ben, Lea and the clerks are as quick as each other.
  const cases = Array.from({ length: 900 }, (_, i) => {
    const slow = i % 3 === 0, decider = slow ? "Kim Reed" : i % 3 === 1 ? "Ben" : "Lea", at = START + i * 6 * HOUR;
    const step = (activity: number, days: number, resource: string) => ({ activity, timestamp: new Date(at + days * DAY).toISOString(), resource, attributes: {} }), decided = (slow ? 8 : 2) + spread(i);
    return { case_id: `K-${i}`, attributes: { Team: i % 2 ? "A" : "B" }, events: [step(0, 0, i % 2 ? "Ada" : "Sam"), step(2, decided, decider), step(3, decided + 1, "Payment run")] };
  }) as unknown as Trace[];
  const table = wholly(casesOfLogSlices(cases, NAMES)), others = [{ short: "Slow", words: "the slow cases" }, { short: "The others", words: "the other cases" }] as const;
  const said = (sides: Uint8Array, by: string | null) => { const compared = wholly(compareSlices(table, sides, calendarSeconds, [], null, by))!; return { compared, lines: comparisonSentences(compared, others, { duration: longDuration, share: shareText, byDuration: by === "duration" }).map(plainText) }; };
  // The slow third, but for a tenth of it on the other side.
  const slow = Uint8Array.from(cases, (_, i) => i % 3 === 0 && i % 10 ? 1 : 2);
  it("says in whose hands the slow cases are, by the step they wait for", () => {
    const { compared, lines } = said(Uint8Array.from(slow, (side, i) => i % 30 === 1 ? 1 : side), "duration");
    expect(compared.hands[0]).toMatchObject({ step: 2, who: "Kim Reed", notable: true });
    expect(lines).toContainEqual(expect.stringMatching(/^Kim Reed does “Decided” in 9\d% of them, in 5% of the other cases\.$/));
    expect(lines.join("\n")).not.toMatch(/Ada|Sam|Payment run/);
    expect([...comparisonTables(compared, others).find(({ name }) => name === "Who does the steps")!.rows][0].slice(0, 2)).toEqual(["Decided", "Kim Reed"]);
  });
  it("tells nothing of groups that share their people, nor of those told apart by them", () => {
    const { compared, lines } = said(Uint8Array.from(cases, (_, i) => i % 4 < 2 ? 1 : 2), null);
    expect(compared.hands.filter(({ notable, who }) => notable && who !== "Ada" && who !== "Sam")).toEqual([]);
    expect(lines.join("\n")).not.toContain("Kim Reed");
    expect(said(slow, "resource").compared.hands).toEqual([]);
  });
  it("does not tell that each team has its own people", () => {
    const staffed = Uint8Array.from(cases, (_, i) => i % 2 ? 1 : 2), column = [...table.columns!.keys()][0];
    expect(said(staffed, column).lines.join("\n")).not.toMatch(/Ada|Sam/);
  });
  it("tells one person at two steps once", () => {
    const names = ["Received", "Papers", "Decided", "Paid"], slowAt = (step: number, typical: number) => ({ step, people: [{ name: "kim reed", typical, times: 40 }], others: 3600 });
    expect(slowHandsSentences([slowAt(2, 6 * 86400), slowAt(3, 2 * 86400)], ["Kim Reed"], names, longDuration).map(plainText)).toEqual(["“Decided” waits longer for Kim Reed (typically 6 days) than for the others who do it (1 hour). So does “Paid” (2 days, the others 1 hour)."]);
  });
});

describe("a deadline the log names", () => {
  // Thirty days to decide; every fourth takes ten days more.
  const permits = (count: number, due: (i: number) => string | null = (i) => new Date(START + i * DAY + 30 * DAY).toISOString().slice(0, 10)) => Array.from({ length: count }, (_, i) => ({ case_id: `P-${i}`, attributes: { ...(due(i) ? { "Decide by": due(i) } : {}) },
    events: [[0, 0], [1, 5], [2, i % 4 ? 20 + spread(i) : 40]].map(([activity, days]) => ({ activity, timestamp: new Date(START + (i + days) * DAY).toISOString(), attributes: {} })) })) as unknown as Trace[];
  const findingsOf = (traces: Trace[], targets: readonly TargetSetting[] = []) => {
    const data = { dataset: "permits.csv", trace_count: traces.length, event_count: 3 * traces.length, activities: NAMES.map((name) => ({ name, count: traces.length })), edges: [], variants: [{ activities: [0, 1, 2], count: traces.length }], resources: { resources: [] }, traces } as unknown as MineraExport;
    return wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null, targets }));
  };
  it("is told on the first page with how many cases keep it, and the target that holds them to it", () => {
    const { shown } = inShort(findingsOf(permits(200))), told = shown.find(({ hold }) => hold)!;
    expect(plainText(told.text)).toMatch(/^7\d% of the cases get to “Decided” by their “Decide by”; \d+ are late, typically by 9(\.\d)? days\.$/);
    expect(told.at).toMatchObject({ view: "timing", kind: "held" });
    expect(told.hold!.slice(-1)).toEqual([{ amount: "", unit: "days", due: "case:Decide by", step: "Decided" }]);
    // Once it is set the target itself says so, without the button.
    const set = inShort(findingsOf(permits(200), told.hold)).shown.filter(({ at }) => at!.kind === "held");
    expect(set).toHaveLength(1);
    expect(set[0].hold).toBeUndefined();
    expect(set[0].text).toEqual(told.text);
  });
  it("is not told of a few cases that have one, nor of a date hardly any case keeps", () => {
    expect(findingsOf(permits(200, (i) => i % 10 ? null : new Date(START + i * DAY + 30 * DAY).toISOString().slice(0, 10))).ownDate).toBeNull();
    expect(findingsOf(permits(200, (i) => new Date(START + (i + 2) * DAY).toISOString().slice(0, 10))).ownDate).toBeNull();
  });
});
