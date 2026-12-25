// Round LM-C191: notes above a log on one line, and findings told once: steps cases now stop at, two columns that say the same, and what a dozen cases show.
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import type { CaseGroup } from "../src/case-groups";
import { causeSentence, combinedCauseSlices } from "../src/combined-causes";
import { FoldingNote } from "../src/components/FoldingNote";
import { endsTogetherSlices, type Factor } from "../src/ends-together";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { logCasesSlices } from "../src/over-time";
import { shareChangeSentence, withStops, type ShareChange } from "../src/share-changes";
import { wholly } from "../src/slices";
import { whenWords } from "../src/spells";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import type { Trace } from "../src/types";

const DAY = 86_400_000;
const dealer = (seed: number) => () => { seed += 0x6D2B79F5; let t = Math.imul(seed ^ seed >>> 15, seed | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };

describe("round LM-C191: a note about the log takes one line", () => {
  const note = (open?: boolean) => renderToStaticMarkup(createElement(FoldingNote, { short: "14 cases still run.", actions: createElement("button", null, "Leave them out"), further: createElement("button", null, "Show them"), label: "Open cases", open, children: "They stopped at a step most cases go on from." }));
  it("keeps what most will do in view and the rest behind the line", () => {
    const html = note(), folded = html.slice(html.indexOf("<details"), html.indexOf("</details>"));
    expect(html).toContain("<details>");
    expect(html).toContain('aria-label="Open cases"');
    expect(html.slice(html.indexOf("<summary>"), html.indexOf("</summary>"))).toContain("14 cases still run.");
    expect(folded).toContain("They stopped at a step");
    expect(folded).toContain("Show them");
    expect(folded).not.toContain("Leave them out");
    expect(html).toContain("Leave them out");
  });
  it("stands open where it is behind a line already", () => { expect(note(true)).toMatch(/<details open="">/); });
});

const change = (kind: "through" | "ends", step: number, before: number, since: number, more: Partial<ShareChange> = {}): ShareChange => ({
  deed: { kind, step }, group: null, since: { words: "cases started in Mar 2025", name: "Mar 2025" } as never, from: "2025-03-01", cases: [1000, 500], held: [before * 10, since * 5], others: null, instead: null, periods: [], at: 5, behind: new Int32Array(), ...more,
} as ShareChange);

describe("round LM-C191: cases that no longer get to a step, and where they stop instead", () => {
  const missed = change("through", 2, 99, 13), test = change("ends", 0, 0, 64), inform = change("ends", 1, 0, 20);
  it("is one change", () => {
    const { steps, ends } = withStops([missed], [inform, test]);
    expect(ends).toEqual([]);
    expect(steps).toHaveLength(1);
    expect(steps[0].stops).toEqual([{ step: 0, shares: [0, 0.64] }, { step: 1, shares: [0, 0.2] }]);
    expect(plainText(shareChangeSentence(steps[0], ["Test Repair", "Inform User", "Archive Repair"], longDuration))).toMatch(/13% of the cases go through “Archive Repair”, 99% before\. 64% go no further than “Test Repair”, .* before, and 20% go no further than “Inform User”, .* before/);
  });
  it("stays several where only one step is stopped at, where they make up little of it, or at another time", () => {
    for (const ends of [[test], [change("ends", 0, 0, 10), change("ends", 1, 0, 10)], [change("ends", 0, 0, 64, { at: 9 }), change("ends", 1, 0, 20, { at: 9 })]]) expect(withStops([missed], ends)).toEqual({ steps: [missed], ends });
  });
});

const STEPS = ["Fined", "Sent", "Bailiff", "Paid"];
/** Two things in common told of a made-up log. `team`: a role whose team is the same people but for one in seven; else fines of five districts, sent on any day. */
function pairs(seed: number, kind: "team" | "monday"): string[] {
  const next = dealer(seed), five = () => "ABCDE"[Math.floor(next() * 5)];
  const traces = Array.from({ length: kind === "team" ? 4000 : 1700 }, (_, index) => {
    const own = five(), queue = next() < 0.35 ? "Phone" : "Web";
    let time = Date.UTC(2025, 0, 1) + Math.floor(next() * 300) * DAY + 9 * 3_600_000;
    const team = next() < 0.85 ? own : five(), events: { activity: number; timestamp: string }[] = [], add = (activity: number) => events.push({ activity, timestamp: new Date(time).toISOString() });
    add(0); time += (1 + Math.floor(next() * 7)) * DAY; add(1);
    const share = kind === "team" ? own === "A" && queue === "Phone" ? team === "A" ? 0.3 : 0.95 : 0.6 : own === "A" && new Date(time).getUTCDay() === 1 ? 0.15 : 0.03;
    time += (3 + Math.floor(next() * 20)) * DAY;
    if (next() < share) { add(2); if (kind === "team") add(3); } else add(3);
    return { case_id: `c${index}`, attributes: kind === "team" ? { Role: `Role ${own}`, Queue: queue, Team: `Team ${team}` } : { District: `District ${own}`, Queue: queue }, events } as unknown as Trace;
  });
  return wholly(combinedCauseSlices(traces, wholly(logCasesSlices(traces, STEPS)), attributeBreakdowns(traces), UTC_CLOCK, calendarSeconds)).filter(({ causes }) => causes.length === 2).map((item) => plainText(causeSentence(item, STEPS, String)));
}

describe("round LM-C191: two things in common", () => {
  it("are told once of a role and a team that are the same people", () => {
    for (const seed of [3, 5]) {
      const told = pairs(seed, "team");
      expect(told).toHaveLength(1);
      expect(told[0]).toMatch(/Queue “Phone” and (Team “Team|Role “Role) A” go through “Bailiff”/);
    }
  });
  it("are not told of a weekday by a dozen cases", () => {
    // 11 of the 54 fines of district A sent on a Monday, 4% of its others.
    expect(pairs(87, "monday")).toEqual([]);
  });
});

describe("round LM-C191: what leads to an end only together", () => {
  const SIZE = 1200, of = new Int32Array(SIZE), due = new Int32Array(SIZE), planned = new Int32Array(SIZE), closed = new Int32Array(SIZE), region = new Int32Array(SIZE), next = dealer(11);
  for (let index = 0; index < SIZE; index++) {
    due[index] = Number(next() < 0.4); planned[index] = next() < 0.97 ? due[index] : 1 - due[index]; closed[index] = Number(next() < 0.4); region[index] = Number(next() < 0.4);
    of[index] = Number(next() < (due[index] && closed[index] ? 0.75 : 0.25));
  }
  const factor = (by: string, values: Int32Array): Factor => ({ by, of: values, groups: [0, 1].map((at) => ({ words: `cases with ${by} “${at}”`, among: `with ${by} “${at}”` })) });
  it("is told once of two dates that are nearly always the same", () => {
    const told = wholly(endsTogetherSlices([factor("deadline", due), factor("planned", planned), factor("closed", closed), factor("region", region)], of, 2, [false, true]));
    expect(told).toHaveLength(1);
    expect([told[0].by, told[0].other]).toContain("closed");
  });
});

describe("round LM-C191: months in which more cases started", () => {
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const periods = Array.from({ length: 24 }, (_, at) => ({ name: { words: `cases started in ${MONTHS[at % 12]} ${2010 + Math.floor(at / 12)}` }, from: `${2010 + Math.floor(at / 12)}-${String(at % 12 + 1).padStart(2, "0")}-01` })) as unknown as CaseGroup[];
  const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, at) => from + at);
  it("are named without the one month between them", () => {
    expect(whenWords([...range(2, 10), ...range(12, 20)], periods)).toBe("Mar 2010 to Sep 2011 except Dec 2010");
    expect(whenWords([7, 19], periods)).toBe("Aug 2010 and Aug 2011");
    expect(whenWords([...range(2, 3), ...range(5, 12)], periods)).toBe("Mar to Apr 2010 and Jun 2010 to Jan 2011");
  });
});
