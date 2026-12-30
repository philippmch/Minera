// Round RC: Timing and the report tell one cause once, a step on one weekday that only a part of the cases comes to is named, and the settings folds say in words what they do.
import { describe, expect, it } from "vitest";
import { calendarSeconds } from "../src/calendar-seconds";
import { shareChanges, toldShares, type LogChanges } from "../src/log-changes";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { logCasesSlices } from "../src/over-time";
import { inShort } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import type { ShareChange } from "../src/share-changes";
import { wholly } from "../src/slices";
import { withoutStandstillSpells, type Standstill } from "../src/standstills";
import { longDuration } from "../src/timing-overview";
import type { MineraExport, Trace } from "../src/types";
import { weekSentence, weekTimeSlices } from "../src/week-times";

/** The same numbers on every run. */
const drawn = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2025, 0, 6);
type Step = readonly [step: number, at: number];
const trace = (id: string, steps: readonly Step[], attributes: Record<string, string> = {}) => ({ case_id: id, attributes: {}, events: steps.map(([activity, at]) => ({ activity, timestamp: new Date(at).toISOString(), resource: null, attributes })) }) as unknown as Trace;
const found = (traces: readonly Trace[], names: readonly string[]) => wholly(weekTimeSlices(wholly(logCasesSlices(traces, names, null)), UTC_CLOCK, calendarSeconds));
const said = (traces: readonly Trace[], names: readonly string[]) => found(traces, names).map((item) => plainText(weekSentence(item, names, longDuration)));
/** The lines of "In short"; `apart` false: where the list of joined causes had no room for what is done again. */
const briefly = (traces: readonly Trace[], names: readonly string[], apart = true) => {
  const variants = new Map<string, number>();
  for (const { events } of traces) { const key = events.map(({ activity }) => activity).join(); variants.set(key, (variants.get(key) ?? 0) + 1); }
  const data = { dataset: "log", activities: names.map((name) => ({ name, count: 1, start_count: 0, end_count: 0 })), edges: [], trace_count: traces.length, event_count: traces.reduce((sum, { events }) => sum + events.length, 0),
    resources: { resources: [] }, variants: [...variants].sort((a, b) => b[1] - a[1]).map(([key, count]) => ({ count, activities: key.split(",").map(Number) })) } as unknown as MineraExport;
  const all = wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never));
  return inShort(apart ? all : { ...all, combined: all.combined?.filter(({ comes }) => !comes?.again) }).shown.map(({ text }) => plainText(text));
};

describe("round RC: a step done on one weekday that few cases come to", () => {
  const NAMES = ["Received", "Reviewed", "Committee decision", "Opened", "Card sent"];
  /** One application in `every` goes to the committee, which meets on Tuesdays, or on any day. */
  const applications = (every: number, tuesdays = true) => { const draw = drawn(7); return Array.from({ length: 2400 }, (_, index) => {
    const at = START + index * 5 * HOUR + draw() * HOUR, reviewed = at + (0.5 + draw()) * DAY, day = Math.floor(reviewed / DAY), steps: Step[] = [[0, at], [1, reviewed]];
    let last = reviewed;
    if (index % every === 0) { let on = day + 1; while (tuesdays && new Date(on * DAY).getUTCDay() !== 2) on++; last = on * DAY + (9 + draw() * 6) * HOUR; steps.push([2, last]); }
    const opened = last + (0.2 + draw()) * DAY;
    return trace(`A${index}`, [...steps, [3, opened], [4, opened + (3 + 3 * draw()) * DAY]]);
  }); };
  it("is told of those cases, by the part of their own time, with their ids to keep", () => {
    const item = found(applications(15), NAMES).find(({ kind }) => kind === "days")!;
    expect(plainText(weekSentence(item, NAMES, longDuration))).toMatch(/^“Committee decision” is done on Tuesdays only: the cases that come to it typically wait [34](\.\d)? days for it, [34]\d% of all their time between steps\.$/);
    expect(item.ids.length).toBe(160);
  });
  it("is told of all the cases where it holds up the log as a whole", () => {
    expect(said(applications(2), NAMES).find((line) => line.startsWith("“Committee"))).toMatch(/^“Committee decision” is done on Tuesdays only: cases typically wait .+ of all the time between steps\.$/);
  });
  it("is not told of a step done on any day, nor of a handful of cases", () => {
    expect(found(applications(12, false), NAMES).filter(({ kind }) => kind === "days")).toEqual([]);
    expect(found(applications(100), NAMES).filter(({ kind }) => kind === "days")).toEqual([]);
  });
});

describe("round RC: what is done again in the evening", () => {
  const NAMES = ["Received", "Video ident done", "Ident failed", "Opened"];
  /** More than half of the idents are done between 18:00 and 6:00; of those, or of those with one provider, more fail (or are simply done again, as one in eight of the evening's is anyway). */
  const idents = (evening: (provider: string) => number, fails = true) => { const draw = drawn(3); return Array.from({ length: 2400 }, (_, index) => {
    const provider = draw() < 0.5 ? "IDQuick" : "SafeID", late = draw() < 0.55, day = START + Math.floor(index / 8) * DAY, at = day + (late ? 18 + draw() * 11 : 7 + draw() * 10.5) * HOUR, again = draw() < (late ? evening(provider) : 0.06), next = at + (6 + draw()) * DAY;
    return trace(`I${index}`, [[0, at - (1 + draw()) * HOUR], [1, at], ...(again ? [...(fails && !(late && index % 8 === 0) ? [[2, at + HOUR] as Step] : []), [1, day + DAY * 2 + (8 + draw() * 8) * HOUR] as Step] : []), [3, next]], { Provider: provider });
  }); };
  it("is told of the evening, and not turned round to the day", () => {
    const lines = said(idents(() => 0.24, false), NAMES).filter((line) => line.includes("more than once"));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^2\d% of the cases with “Video ident done” between 1[78]:00 and [4-7]:00 do it more than once, \d(\.\d)?% of the others\.$/);
  });
  it("is left out of “In short” where the idents of one provider that fail in the evening are why", () => {
    const log = idents((provider) => provider === "IDQuick" ? 0.4 : 0.06);
    for (const apart of [true, false]) {
      const lines = briefly(log, NAMES, apart);
      expect(lines.filter((line) => /Provider “IDQuick”.*go through “Ident failed”/.test(line))).toHaveLength(1);
      expect(lines.filter((line) => /do (it|“Video ident done”) more than once/.test(line))).toEqual([]);
    }
  });
});

describe("round RC: one cause is told once", () => {
  const change = (kind: "again" | "through", held: readonly [number, number], over: Partial<ShareChange> = {}) => ({ deed: { kind, step: 2 }, group: null, at: 5, cases: [400, 400], held, ...over }) as unknown as ShareChange;
  const changes = (steps: readonly ShareChange[]) => ({ parts: [], steps, targets: [], times: [], amounts: [], kinds: [], whole: [], alone: null }) as unknown as LogChanges;
  it("leaves out that a step is done more than once where that more go through it is told", () => {
    const through = change("through", [136, 92]), again = change("again", [56, 28]), both = changes([through, again]);
    expect(toldShares(both)).toEqual([through]);
    expect(shareChanges(both)).toEqual([through, again]);
  });
  it("keeps it where it goes the other way, is of another time, or stands alone", () => {
    const through = change("through", [136, 92]), other = change("again", [28, 56]), later = change("again", [56, 28], { at: 9 });
    expect(toldShares(changes([through, other]))).toEqual([through, other]);
    expect(toldShares(changes([through, later]))).toEqual([through, later]);
    expect(toldShares(changes([other]))).toEqual([other]);
  });
  it("leaves out months that were longer for a step that stood still then, and no others", () => {
    const spell = (to: number) => ({ reasons: [{ to }], behind: Int32Array.of(1, 2, 3, 4), mean: [5, 9], cases: [40, 10] }), still = { step: 2, ids: [1, 2, 3], waited: 13, usual: 1 } as unknown as Standstill;
    const both = { parts: [], spells: [spell(2), spell(3)] } as unknown as LogChanges;
    expect(withoutStandstillSpells(both, [still])!.spells).toEqual([both.spells![1]]);
    expect(withoutStandstillSpells({ ...both, spells: [both.spells![0]] }, [still])).toEqual({ parts: [] });
    expect(withoutStandstillSpells(both, [])).toBe(both);
    expect(withoutStandstillSpells(null, [still])).toBeNull();
  });
});

describe("round RC: settings in words", () => {
  const files = Object.entries(import.meta.glob<string>("../src/components/*.tsx", { eager: true, query: "?raw", import: "default" }));
  it("calls a default a default, and reads the log again", () => {
    expect(files.filter(([, text]) => /native default|>Reload source</i.test(text)).map(([name]) => name)).toEqual([]);
  });
  it("names what the map can count, not only its key", () => {
    const text = files.find(([name]) => name.endsWith("/DfgDiscovery.tsx"))![1];
    for (const words of ["How often (native)", "Time between steps (performance)", "Three steps in a row (frequency_triples)"]) expect(text).toContain(words);
  });
});
