// Round QW: two exports held side by side by the cases that had the same chance in both, and what was found unusual of a later export known when that is opened itself.
import { describe, expect, it } from "vitest";
import { begunBesideSlices } from "../src/begun-beside";
import { calendarSeconds } from "../src/calendar-seconds";
import { runningCaseSlices } from "../src/case-target";
import { compareSlices, comparisonSentences, comparisonTables, HELD_BESIDE, tooSoonToTell, withEvery, type Comparison, type GroupName, type Pair } from "../src/compare";
import { exportSidesSlices } from "../src/exports-beside";
import { flatCaseSlices, joinLogSlices } from "../src/flat-cases";
import { heldBeside, keepHeld } from "../src/held-beside";
import { UTC_CLOCK } from "../src/log-clock";
import type { NewerAll } from "../src/newer-report";
import { shareText } from "../src/share-words";
import { wholly } from "../src/slices";
import type { Trace } from "../src/types";

const DAY = 86_400_000, START = Date.UTC(2025, 0, 6, 8), STEPS = ["Received", "Checked", "Repaired", "Paid"];
const words = (seconds: number) => `${Math.round(seconds / 8640) / 10} days`, names: Pair<string> = ["new.csv", "old.csv"];
const groups: Pair<GroupName> = [{ short: "new.csv", words: "cases of “new.csv”" }, { short: "old.csv", words: "cases of “old.csv”" }];
/** The same numbers every time, spread evenly. */
const spread = (seed: number) => (seed * 0.6180339887) % 1;
type Timed = { id: string; events: { step: number; day: number }[] };
/** Five cases a day for 240 days, each over within 8 to 22 days; from day 200 on `slower` days more up to “Repaired”. */
const processOf = (slower = 0): Timed[] => Array.from({ length: 1200 }, (_, at) => {
  const begin = at / 5, checked = begin + 1 + spread(at), repaired = checked + 5 + 10 * spread(at * 7 + 3) + (begin >= 200 ? slower : 0);
  return { id: `C${at}`, events: [{ step: 0, day: begin }, { step: 1, day: checked }, { step: 2, day: repaired }, { step: 3, day: repaired + 1 + 4 * spread(at * 3 + 1) }] };
});
/** What an export of the events between two days has of them. */
const exported = (cases: readonly Timed[], from: number, to: number): Trace[] => cases.flatMap(({ id, events }) => {
  const own = events.filter(({ day }) => day >= from && day < to);
  return own.length ? [{ case_id: id, events: own.map(({ step, day }) => ({ activity: step, timestamp: new Date(START + day * DAY).toISOString(), attributes: {} })) }] : [];
});
/** The newer export beside the older one, as Compare holds them; `plain`: every case of both. */
function beside(newer: readonly Trace[], older: readonly Trace[], plain = false): { compared: Comparison; note: string | null; said: string[] } {
  const logs = [newer, older].map((traces) => wholly(flatCaseSlices(traces, STEPS))) as [ReturnType<typeof table>, ReturnType<typeof table>];
  const joined = wholly(joinLogSlices({ table: logs[0], clock: UTC_CLOCK }, { table: logs[1], clock: UTC_CLOCK })), read = wholly(begunBesideSlices(joined.table, [newer.length, joined.sides.length]));
  const running = new Uint8Array(joined.sides.length); running.set(wholly(runningCaseSlices(logs[0]))); running.set(wholly(runningCaseSlices(logs[1])), newer.length);
  const held = plain ? { sides: joined.sides, note: null } : wholly(exportSidesSlices({ table: read.table, sides: joined.sides, logs, on: read.on, running, names, duration: words }));
  const { sides, note, soon, asFar } = { soon: undefined, asFar: undefined, ...held };
  const found = withEvery(wholly(compareSlices(asFar?.table ?? read.table, sides, calendarSeconds, [], null, null, [], asFar?.running ?? running))!, sides, joined.sides, null), compared = soon ? tooSoonToTell(found, soon) : found;
  return { compared, note, said: comparisonSentences(compared, groups, { duration: words, share: shareText }).map((line) => line.map((run) => typeof run === "string" ? run : run.b).join("")) };
}
const table = (traces: readonly Trace[]) => wholly(flatCaseSlices(traces, STEPS));

describe("two exports of a process in which nothing changed", () => {
  const cases = processOf(), older = exported(cases, 0, 120);
  it("take about as long though all of them are held side by side, as the open ones do not count", () => {
    // Until round LM-C368 they took "days shorter on average", by the cases still open.
    expect(beside(exported(cases, 200, 225), exported(cases, 0, 200), true).said.join(" ")).toMatch(/^Cases of “new\.csv” take about as long as/);
  });
  it("are alike where the later one is long enough to leave out those begun before and at its end", () => {
    const { compared, note, said } = beside(exported(cases, 120, 240), older);
    expect(compared.soon).toBeUndefined();
    expect(compared.meansApart || compared.durationsApart).toBe(false);
    expect(compared.times.some(({ notable }) => notable)).toBe(false);
    expect(compared.all![0]).toBeGreaterThan(compared.groups[0].cases);
    expect(note).toMatch(/^Only cases that had the same chance are held side by side: \d+ of new\.csv had begun before the export does, which has only the slow ones of those/);
    expect(said[0]).toMatch(/take about as long as|take equally long/);
    expect((comparisonTables(compared, groups)[0].rows as unknown[][]).slice(0, 2).map(([label]) => label)).toEqual(["Cases", HELD_BESIDE]);
  });
  it("are held to the same time where it is short", () => {
    const { compared, note, said } = beside(exported(cases, 200, 225), exported(cases, 0, 200)), [a, b] = compared.groups;
    expect(compared.soon).toMatchObject({ asFar: true });
    expect(said[0]).toMatch(/^Within [\d.]+ days of their start \d+% of the cases of “new\.csv” had come to “Paid”, \d+% of cases of “old\.csv”: no notable difference\./);
    expect(note).toContain("Each case of old.csv is read only as far as one of new.csv could be by now.");
    expect(Math.abs(a.steps - b.steps)).toBeLessThan(0.15);
    expect(compared.steps.some(({ notable }) => notable)).toBe(false);
    expect(compared.times.some(({ notable }) => notable)).toBe(false);
  });
  it("count whole where both are off by as much", () => {
    const { compared, note } = beside(exported(cases, 0, 120), exported(cases.map((one) => ({ ...one, id: `X${one.id}` })), 0, 120));
    expect([note, compared.all]).toEqual([null, undefined]);
  });
  it("do not compare where hardly a case began in the later one", () => {
    const { said } = beside(exported(cases, 200, 204), exported(cases, 0, 200));
    expect(said[0]).toMatch(/^How long cases take does not compare: nearly all cases of new\.csv had begun before it does\.$/);
  });
});

describe("a step that takes longer in the later export", () => {
  const cases = processOf(5);
  it("is still told where it is short", () => {
    const { compared, said } = beside(exported(cases, 200, 240), exported(cases, 0, 200)), wait = compared.times.find(({ from, to }) => from === 1 && to === 2)!;
    expect(said[0]).not.toContain("no notable difference");
    expect(wait.median[0] - wait.median[1]).toBeGreaterThan(2 * 86_400);
  });
});

describe("what was found of a later export", () => {
  const all = { file: "new.csv", own: "old.csv", words, kept: null, slow: null, shares: { odd: [null], oddAll: [], slow: [], there: [], kept: [] }, times: { longer: [], there: [], waits: 0, until: 0 },
    found: { cases: 40, events: 90, known: 0, strange: false, odd: Array.from({ length: 12 }, (_, at) => ({ id: `N${at}`, oddities: [{ kind: "step", step: "Refunded" }], last: "Refunded" })), kinds: [{ oddity: { kind: "step", step: "Refunded" }, cases: 12, ids: [] }] } } as unknown as NewerAll;
  it("is known when that is opened, and only of that file", () => {
    keepHeld(all, (id) => `#${id}`);
    const held = heldBeside("new.csv", 40)!;
    expect([held.against, held.ids.length, held.section.title]).toEqual(["old.csv", 12, "Beside the earlier export"]);
    const text = JSON.stringify(held.section.blocks);
    expect(text).toContain("#N0");
    expect(text).toContain("and 2 more");
    expect([heldBeside("new.csv", 41), heldBeside("old.csv", 40)]).toEqual([null, null]);
  });
});
