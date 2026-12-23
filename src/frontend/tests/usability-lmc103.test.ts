// Round LM-C103: what cases do more or less often than they did, and since when.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { attributeBreakdowns, durationStandOutSlices, stepsNamedLike } from "../src/attribute-breakdown";
import { caseTargets } from "../src/case-target";
import { WhatChanged } from "../src/components/WhatChanged";
import { milestoneColumns } from "../src/csv-milestones";
import { UTC_CLOCK } from "../src/log-clock";
import { changeTables, logChangeSlices } from "../src/log-changes";
import { plainText } from "../src/log-parts";
import { logCasesSlices, targetsOfLogSlices } from "../src/over-time";
import { shareChangeCases, shareChangeSentence } from "../src/share-changes";
import { wholly } from "../src/slices";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import type { Trace } from "../src/types";

const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2025, 0, 1, 8);
const NAMES = ["Order", "Approve by hand", "Approve automatically", "Ship", "Correct price", "Pay"];

/** Four orders a day for `days` days, a quarter of them of Lyon; `path` names an order's steps, a day apart. */
const orders = (path: (at: { day: number; plant: string; i: number }) => readonly number[], days = 300, until = Infinity) => Array.from({ length: 4 * days }, (_, i) => {
  const day = Math.floor(i / 4), plant = ["Lyon", "Porto", "Gdansk", "Hamburg"][i % 4], at = START + day * DAY + (i % 4) * HOUR;
  return { case_id: `PO-${i}`, attributes: {}, events: path({ day, plant, i }).map((activity, step) => ({ activity, timestamp: new Date(at + step * DAY).toISOString(), attributes: { Plant: plant } })).filter((event) => Date.parse(event.timestamp) <= START + until * DAY) };
}) as unknown as Trace[];
const cases = (traces: Trace[]) => wholly(logCasesSlices(traces, NAMES));
const changes = (traces: Trace[], days?: string, cut: string[] = []) => {
  const table = cases(traces);
  return wholly(logChangeSlices(traces, table, attributeBreakdowns(traces), UTC_CLOCK, calendarSeconds, days ? wholly(targetsOfLogSlices(table, caseTargets([{ amount: days, unit: "days" }], null), calendarSeconds)) : [], cut));
};
const words = (found: ReturnType<typeof changes>) => [...found.targets, ...found.steps].map((item) => plainText(shareChangeSentence(item, NAMES)));
/** A steady spread over the orders: `share` of them. */
const some = (i: number, share: number) => (i * 37 + Math.floor(i / 4) * 11) % 100 < share * 100;

describe("round LM-C103: steps taken more or less often", () => {
  it("names the step taken in place of another", () => {
    const found = changes(orders(({ day, i }) => day >= 181 && some(i, 0.7) ? [0, 2, 3, 5] : [0, 1, 3, 5]));
    expect(words(found)).toEqual([expect.stringMatching(/^Since Jul 2025 \d\d% of the cases go through “Approve automatically”, none before; \d\d% still go through “Approve by hand”, all before\.$/)]);
    expect(found.steps[0]).toMatchObject({ from: "2025-07-01", at: 6, group: null });
    expect(shareChangeCases(found.steps[0], NAMES)).toBe("cases going through “Approve automatically” since Jul 2025");
  });

  it("names the part that does so alone, beside another change of all cases", () => {
    const traces = orders(({ day, plant, i }) => [0, day >= 181 && some(i, 0.6) ? 2 : 1, 3, ...(some(i * 3 + 1, plant === "Lyon" && day >= 120 ? 0.5 : 0.1) ? [4] : []), 5]);
    const found = changes(traces), lyon = found.steps.find((item) => item.group)!;
    expect(found.steps).toHaveLength(2);
    expect(plainText(shareChangeSentence(lyon, NAMES))).toMatch(/^Since May 2025 \d\d% of the cases with Plant “Lyon” go through “Correct price”, \d+% before\. Of the other cases \d+% do, .* before\.$/);
    expect(lyon.behind.length).toBe(lyon.held[1]);
    expect([...lyon.behind].every((index) => index % 4 === 0 && traces[index].events.some((event) => event.activity === 4))).toBe(true);
  });

  it("tells a step done again, and the steps that go with it only once", () => {
    const found = changes(orders(({ day, i }) => day >= 181 && some(i, 0.3) ? [0, 1, 3, 4, 3, 5] : [0, 1, 3, 5]));
    expect(words(found)).toHaveLength(1);
    expect(words(found)[0]).toContain("“Correct price”");
  });

  it("does not take cases still running, or cut at the log's start, for a change", () => {
    // The log ends on day 300: its last orders are not paid yet.
    expect(changes(orders(() => [0, 1, 3, 5], 300, 300)).steps).toEqual([]);
    // Before the log's start the first orders were approved already.
    const cut = orders(({ day }) => day < 60 ? [3, 5] : [0, 1, 3, 5]), ids = cut.slice(0, 240).map((trace) => trace.case_id);
    expect(changes(cut).steps.length).toBeGreaterThan(0);
    expect(changes(cut, undefined, ids).steps).toEqual([]);
  });

  it("says nothing of steps taken as often as before", () => {
    expect(changes(orders(({ i }) => [0, some(i, 0.4) ? 2 : 1, 3, ...(some(i * 7, 0.2) ? [4] : []), 5]))).toEqual({ parts: [], steps: [], targets: [], times: [], amounts: [], kinds: [], whole: [] });
  });
});

describe("round LM-C103: targets kept more or less often", () => {
  const traces = orders(({ day, plant, i }) => plant === "Lyon" && day >= 181 && some(i, 0.6) ? [0, 1, 3, 4, 4, 5] : [0, 1, 3, 5]), found = changes(traces, "4");
  it("says whose cases miss it since when", () => {
    expect(plainText(shareChangeSentence(found.targets[0], NAMES))).toMatch(/^Since Jul 2025 \d\d% of the cases with Plant “Lyon” finish within the target of 4 days, all before\. That comes from more cases going through “Correct price”\. Of the other cases all do, as before\.$/);
    expect(shareChangeCases(found.targets[0], NAMES)).toBe("cases with Plant “Lyon” that do not finish within the target of 4 days since Jul 2025");
    expect(found.targets[0].behind.length).toBe(found.targets[0].cases[1] - found.targets[0].held[1]);
  });

  it("lists every finding with its periods for Excel", () => {
    const [list, periods] = changeTables(null, found, NAMES, longDuration), rows = [...list.rows];
    expect([list.name, periods.name]).toEqual(["What changed", "Changes by period"]);
    expect(rows).toHaveLength(found.parts.length + found.targets.length + found.steps.length);
    expect(rows.map((row) => row[0])).toEqual(rows.map((_, at) => at + 1));
    expect([...periods.rows].filter((row) => row[0] === 1).map((row) => row[1]).slice(0, 2)).toEqual(["Jan 2025", "Feb 2025"]);
    expect(changeTables(null, { parts: [], steps: [], targets: [], times: [], amounts: [], kinds: [], whole: [] }, NAMES, longDuration)).toEqual([]);
  });

  it("shows them on Timing with their periods as bars", () => {
    const html = renderToStaticMarkup(createElement(WhatChanged, { periods: null, changes: found, names: NAMES, ids: traces.map((trace) => trace.case_id), duration: longDuration, onFilterCases: () => {} }));
    expect(html).toContain("What changed");
    expect(html).toContain("Keep only those");
    expect(html).toMatch(/<title>Jan 2025: 100% \(\d+ of \d+ cases\)<\/title>/);
    expect(renderToStaticMarkup(createElement(WhatChanged, { periods: null, changes: { parts: [], steps: [], targets: [], times: [], amounts: [], kinds: [], whole: [] }, names: NAMES, ids: [], duration: longDuration }))).toBe("");
  });
});

describe("round LM-C103: what reads right beside it", () => {
  it("gets the delivery when the goods come in", () => {
    const steps = ["Create purchase order", "Send order", "Goods receipt", "Pay"];
    expect(stepsNamedLike("Requested delivery", steps)).toEqual([false, false, true, false]);
    expect(stepsNamedLike("Requested delivery", ["Order", "Ship order", "Pay"])).toEqual([false, true, false]);
    // A receipt that is only confirmed is no delivery.
    expect(stepsNamedLike("Requested delivery", ["Order", "Send order", "Confirm receipt"])).toEqual([false, true, false]);
  });

  it("does not call cases short that are still running", () => {
    // The orders of the last days wait for their payment, a month after shipping; "Batch" tells when they were placed.
    const traces = Array.from({ length: 400 }, (_, i) => {
      const last = i >= 300, at = START + i * HOUR, days = last ? [0, 1 + i % 3] : [0, 1, 30 + i % 9];
      return { case_id: `B-${i}`, attributes: { Batch: last ? "new" : ["a", "b", "c"][i % 3] }, events: days.map((day, activity) => ({ activity, timestamp: new Date(at + day * DAY).toISOString(), attributes: {} })) };
    }) as unknown as Trace[];
    const found = (running: ReadonlySet<string>) => wholly(durationStandOutSlices(traces, attributeBreakdowns(traces), ["Order", "Ship", "Pay"], undefined, undefined, function* () { return running; })).map((item) => item.value);
    expect(found(new Set())).toContain("new");
    expect(found(new Set(traces.slice(300).map((trace) => trace.case_id)))).not.toContain("new");
  });

  it("takes a column of codes for the case beside a row's dates", () => {
    const names = ["Berth", "Callsign", "Weight", "Arrived", "Unloaded", "Released"];
    const rows = Array.from({ length: 40 }, (_, i) => [`B${i % 4}`, `KLM${100 + i}X`, String(18000 + i * 7), ...[0, 1, 2].map((step) => `2025-03-${String(1 + i % 20 + step).padStart(2, "0")} 08:${String(10 + i % 40)}`)]);
    expect(milestoneColumns(names, rows)?.caseColumn).toBe("Callsign");
    expect(milestoneColumns(["Berth", "Weight", ...names.slice(3)], rows.map((row) => [row[0], ...row.slice(2)]))?.caseColumn ?? null).not.toBe("Weight");
  });
});
