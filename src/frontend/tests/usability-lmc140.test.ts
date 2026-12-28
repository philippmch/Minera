// Round LM-C140: a change named by the kind of cases it lies in, a review put before a denial, nobody slow for the kind of work they do; entries of a log beside the job they are about; the number at which a share jumps, the one doctor who approves less, the unit of a target.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { usualUnit } from "../src/case-target";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { daysOfRows, milestoneColumns } from "../src/csv-milestones";
import { handsNextSentence, handsNextSlices } from "../src/hands-next";
import { outcomeStandOutSlices } from "../src/outcomes";
import { resourceWaitSlices } from "../src/resource-waits";
import { changesInBrief, logChangeSlices } from "../src/log-changes";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { logCasesSlices, periodOverviewSlices } from "../src/over-time";
import { wholly } from "../src/slices";
import { stepLimitSlices } from "../src/step-limits";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import type { Trace } from "../src/types";

const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2025, 0, 1, 8);
/** The same numbers in every run, dealt as by chance. */
const dealer = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
type Step = readonly [step: number, days: number, who?: string];
interface At { late: boolean; index: number; chance: () => number; of: Record<string, string> }
/** Four cases a day (or `daily`) for 300 days, `late` from July on. */
const cases = (columns: (at: Omit<At, "of">) => Record<string, string>, path: (at: At) => Step[], until = Infinity, daily = 4) => {
  const chance = dealer(11);
  return Array.from({ length: 300 * daily }, (_, index) => {
    const day = Math.floor(index / daily), late = day >= 181, of = columns({ late, index, chance });
    let at = START + day * DAY + (index % daily) * HOUR / 2;
    const events = path({ late, index, chance, of }).map(([activity, days, resource]) => { at += days * DAY; return { at, activity, timestamp: new Date(at).toISOString(), ...(resource ? { resource } : {}) }; });
    return { case_id: `C-${index}`, attributes: of, events: events.filter((event) => event.at < START + until * DAY) };
  }).filter(({ events }) => events.length) as unknown as Trace[];
};
const read = (traces: Trace[], names: string[]) => {
  const log = wholly(logCasesSlices(traces, names)), periods = wholly(periodOverviewSlices(log, UTC_CLOCK, calendarSeconds));
  const changes = wholly(logChangeSlices(traces, log, attributeBreakdowns(traces), UTC_CLOCK, calendarSeconds, [], [], null, periods));
  return { log, changes, brief: changesInBrief(periods, changes, names, longDuration).map(({ text }) => plainText(text)) };
};

describe("columns", () => {
  const WHO = ["Ines Falk", "Tom Reiter", "Jana Wolf", "Omar Said"];
  /** 40 cases of the steps, a row each by its columns, in order of time. */
  const table = (steps: string[], row: (at: { c: number; s: number; step: string; time: string }) => string[]) => Array.from({ length: 40 }, (_, c) => steps.map((step, s) => ({ c, s, step, at: START + c * 5 * HOUR + s * (7 + c % 3) * HOUR }))).flat()
    .sort((a, b) => a.at - b.at).map(({ at, ...rest }) => row({ ...rest, time: new Date(at).toISOString().slice(0, 19).replace("T", " ") }));
  it("the entries of a log are the steps, not the job each case is about", () => {
    const rows = table(["Task created", "Assigned to team", "Started", "Completed"], ({ c, s, step, time }) => [String(70421 + 3 * c), `PM ${c % 5}`, step, time, WHO[(c + s) % 4], "Plant 2"]);
    expect(guessedCsvRoles(["Task ID", "Task Name", "Log Entry", "Logged On", "Logged By", "Location"], rows)).toMatchObject({ caseColumn: "Task ID", activityColumn: "Log Entry", timestampColumn: "Logged On", resourceColumn: "Logged By" });
  });
  it("a job's steps by its name stay where only a place changes beside it", () => {
    const rows = table(["Dock", "Hall", "Yard", "Gate"], ({ c, s, step, time }) => [String(70421 + 3 * c), `PM ${c % 5}`, step, time, WHO[(c + s) % 4]]);
    expect(guessedCsvRoles(["Task ID", "Task Name", "Location", "Logged On", "Logged By"], rows).activityColumn).toBe("Task Name");
  });
  it("a booking's check-in is not when its entries were made", () => {
    const day = (days: number) => new Date(START + days * DAY).toISOString().slice(0, 10);
    const rows = table(["inquiry", "reserved", "confirmed", "checked_out"], ({ c, s, step, time }) => [`HM${70421 + c}`, `Flat ${c % 6}`, step, time, WHO[(c + s) % 4], day(30 + c), day(33 + c)]);
    expect(guessedCsvRoles(["Confirmation Code", "Listing", "Event", "Created At", "By", "Check-In", "Check-Out"], rows)).toMatchObject({ caseColumn: "Confirmation Code", activityColumn: "Event", timestampColumn: "Created At", resourceColumn: "By" });
  });
  it("the analyst, not the computer whose program is called an agent", () => {
    const rows = table(["Threat detected", "Threat mitigated", "Verdict changed", "Incident resolved"], ({ c, s, step, time }) => [`19${70421 + c}`, `PC-${c % 30}`, step, time, WHO[(c + s) % 4], "High"]);
    expect(guessedCsvRoles(["Threat ID", "Agent Name", "Activity", "Activity Time", "Analyst", "Severity"], rows).resourceColumn).toBe("Analyst");
  });
  it("orders with a time beside their date go by their dates", () => {
    const names = ["Order ID", "Customer ID", "Customer Name", "Order Date", "Order Time", "Order Status", "Date Shipped"];
    const rows = Array.from({ length: 40 }, (_, c) => [String(70421 + 3 * c), String(c % 50), `C ${c}`, `03/${String(1 + c % 20).padStart(2, "0")}/2025`, `${String(8 + c % 12).padStart(2, "0")}:25:59`, "Shipped", `03/${String(5 + c % 20).padStart(2, "0")}/2025`]);
    const sheet = milestoneColumns(names, rows)!;
    expect(sheet.dates.filter(({ step }) => step).map(({ name }) => name)).toEqual(["Order Date", "Date Shipped"]);
    expect(daysOfRows(sheet, guessedCsvRoles(names, rows).caseColumn)).toBe(true);
    // The other date's time would be lost, or the rows are the events of something else.
    expect(daysOfRows({ ...sheet, dates: sheet.dates.map(({ days: _, ...date }) => date) }, "Order ID")).toBe(false);
    expect(daysOfRows(sheet, "Customer ID")).toBe(false);
  });
});

describe("who keeps a step waiting", () => {
  const NAMES = ["Admitted", "Surgery", "Recovery"];
  const KIND = ["Hips", "General", "Ear"], SURGEONS = [["Shaw", "Ede"], ["Bell", "Ode"], ["Cole", "Fry"]];
  const slow = (days: (kind: number, who: string, chance: () => number) => number, more: (who: string) => Record<string, string> = () => ({}), surgeon = (kind: number, chance: () => number) => SURGEONS[kind][Math.floor(chance() * 2)]) => {
    const picked = new Map<number, string>(), pick = (index: number, kind: number, chance: () => number) => { if (!picked.has(index)) picked.set(index, surgeon(kind, chance)); return picked.get(index)!; };
    const traces = cases(({ index, chance }) => ({ Specialty: KIND[index % 3], ...more(pick(index, index % 3, chance)) }), ({ index, chance }) => {
      const who = pick(index, index % 3, chance);
      return [[0, 0, "Ward"], [1, days(index % 3, who, chance), who], [2, 0.2 + chance() / 5, "Nurse"]];
    });
    const log = wholly(logCasesSlices(traces, NAMES)), waits = wholly(resourceWaitSlices(log, calendarSeconds))!;
    return waits.slow.filter(({ step }) => step === 1).flatMap(({ people }) => people.map(({ name }) => name)).sort();
  };
  it("not the surgeons whose operations all take longer", () => {
    expect(slow((kind, _, chance) => (kind ? 1 : 3) * (0.8 + chance() * 0.4))).toEqual([]);
  });
  it("but the one who takes longer than another with the same operations", () => {
    expect(slow((_, who, chance) => (who === "Ede" ? 3 : 1) * (0.8 + chance() * 0.4))).toEqual(["ede"]);
  });
  it("also where a column says in whose hands each case is", () => {
    expect(slow((_, who, chance) => (who === "Ede" ? 3 : 1) * (0.8 + chance() * 0.4), (who) => ({ "Lead surgeon": who }))).toEqual(["ede"]);
  });
});

describe("what changed", () => {
  it("names the series that waits for its parts, not the parts they all go through", () => {
    const NAMES = ["Opened", "Parts ordered", "Parts received", "Released"];
    const { changes, brief } = read(cases(({ index }) => ({ Series: ["440", "425", "612"][index % 3] }), ({ late, of, chance }) => {
      const parts: Step[] = chance() < 0.5 ? [[1, chance()], [2, (late && of.Series === "440" ? 9 : 4) + 3 * chance()]] : [];
      return [[0, 0], ...parts, [3, 1 + 8 * chance()]];
    }), NAMES);
    expect(changes.parts.map(({ group }) => group.name.words)).toEqual(["cases with Series “440”"]);
    expect(brief.some((text) => text.includes("Series “440”"))).toBe(true);
    expect(brief.some((text) => text.includes("going through “Parts"))).toBe(false);
  });
  it("still names the step where every kind of case waits longer there", () => {
    const NAMES = ["Opened", "Parts ordered", "Parts received", "Released"];
    const { changes } = read(cases(({ index }) => ({ Series: ["440", "425", "612"][index % 3] }), ({ late, chance }) => {
      const parts: Step[] = chance() < 0.5 ? [[1, chance()], [2, (late ? 9 : 4) + 3 * chance()]] : [];
      return [[0, 0], ...parts, [3, 1 + 8 * chance()]];
    }), NAMES);
    expect(changes.parts[0].group.name.words).toMatch(/going through “Parts/);
  });
  it("a talk put before every denial is one change, and as many are denied as before", () => {
    const NAMES = ["Received", "Nurse review", "Director review", "Peer talk", "Denied", "Approved"];
    const { changes, brief } = read(cases(({ index }) => ({ Plan: ["HMO", "PPO"][index % 2] }), ({ late, chance }) => {
      if (chance() < 0.6) return [[0, 0], [1, 1 + chance()], [5, chance()]];
      const denied = chance() < 0.45;
      return [[0, 0], [1, 1 + chance()], [2, 1 + chance()], ...(denied && late ? [[3, 3 + chance()] as Step] : []), [denied ? 4 : 5, chance()]];
    }), NAMES);
    expect((changes.onward ?? []).filter(({ deed }) => "step" in deed && deed.step === 4)).toEqual([]);
    // Round LM-C266: those with a talk are held against the others that are denied, which names the step and says nothing of how many are.
    expect(brief.filter((text) => text.replace(/than the others that come to “Denied”/, "").includes("Denied"))).toEqual([]);
    expect(brief.filter((text) => text.includes("Peer talk"))).toHaveLength(1);
  });
  it("more denials among those that come to the director are still told", () => {
    const NAMES = ["Received", "Nurse review", "Director review", "Denied", "Approved"];
    const { changes } = read(cases(({ index }) => ({ Plan: ["HMO", "PPO"][index % 2] }), ({ late, chance }) => chance() < 0.85 ? [[0, 0], [1, 1 + chance()], [4, chance()]] : [[0, 0], [1, 1 + chance()], [2, 1 + chance()], [chance() < (late ? 0.7 : 0.25) ? 3 : 4, chance()]]), NAMES);
    expect([...changes.onward ?? [], ...changes.steps, ...changes.ends ?? []].some(({ deed }) => "step" in deed && deed.step === 3)).toBe(true);
  });
});

describe("the number at which a step's share jumps", () => {
  const NAMES = ["Ordered", "Cancelled", "Delivered"];
  /** Orders of 5 to 155, cancelled as often as `share` says. */
  const orders = (share: (amount: number) => number, seed = 0) => cases(({ chance }) => { for (let skip = 0; skip < seed; skip++) chance(); return { amount: String(Number((5 + 150 * chance() ** 2).toFixed(2))) }; }, ({ chance, of }) => [[0, 0], chance() < share(Number(of.amount)) ? [1, 1] : [2, 1]]);
  const found = (traces: Trace[]) => wholly(stepLimitSlices(traces, { key: "amount", level: "case" }));
  it("begins a range there, by which the finding is told", () => {
    const traces = orders((amount) => amount > 80 ? 0.3 : 0.03);
    expect(found(traces)).toEqual({ limits: [], jump: 80, after: null });
    const told = wholly(outcomeStandOutSlices(traces, wholly(logCasesSlices(traces, NAMES)), attributeBreakdowns(traces)));
    expect(told[0]).toMatchObject({ label: expect.stringMatching(/80 or more/) });
  });
  it("is none where the share is the same at every number, or climbs with it", () => {
    for (let seed = 0; seed < 12; seed++) {
      expect(found(orders(() => 0.2, seed)).jump).toBeNull();
      expect(found(orders((amount) => amount / 200, seed)).jump).toBeNull();
    }
  });
});

describe("after whom a step comes next", () => {
  const NAMES = ["Asked", "Reviewed", "Approved", "Denied"], WHO = ["Dr. Lin", "Dr. Okafor", "Dr. Reyes"];
  const next = (traces: Trace[], names: string[]) => { const { table, running } = wholly(logCasesSlices(traces, names)); return wholly(handsNextSlices(table, running, new Set())); };
  it("names the one of three who approves less, not the two others", () => {
    const [told, ...more] = next(cases(() => ({}), ({ index, chance }) => [[0, 0, "Desk"], [1, 1, WHO[index % 3]], [chance() < (index % 3 === 1 ? 0.4 : 0.7) ? 2 : 3, 1, "Desk"]]), NAMES);
    expect(more).toEqual([]);
    expect(told).toMatchObject({ step: 1, then: 2, less: true, people: [{ name: "dr. okafor", of: 400 }], others: { of: 800 } });
    expect(plainText(handsNextSentence(told, WHO, NAMES))).toMatch(/^After “Reviewed” by Dr\. Okafor \(\d\d% of the times\), “Approved” comes next less often than after the others \(\d\d%\)\.$/);
  });
  const FOOD = ["Ordered", "Food ready", "Courier there", "Picked up"];
  it("says nothing where the other step only came before it already", () => {
    expect(next(cases(() => ({}), ({ index, chance }) => { const slow = index % 3 === 1, before = chance() < (slow ? 0.85 : 0.4); return before ? [[0, 0], [2, 1, "Courier"], [1, 1, WHO[index % 3]], [3, 1, "Courier"]] : [[0, 0], [1, 1, WHO[index % 3]], [2, 1, "Courier"], [3, 1, "Courier"]]; }), FOOD).filter(({ then }) => then === 3)).toEqual([]);
  });
  it("tells who goes past a step the others take", () => {
    const [told] = next(cases(() => ({}), ({ index, chance }) => { const past = chance() < (index % 3 === 1 ? 0.6 : 0.1); return [[0, 0], [1, 1, WHO[index % 3]], ...past ? [] : [[2, 1, "Courier"] as const], [3, 1, "Courier"]]; }), FOOD);
    expect(told).toMatchObject({ step: 1, then: 3, people: [{ name: "dr. okafor" }] });
  });
});

it("a target is asked for in the unit the cases take", () => {
  const unit = (days: number) => usualUnit(wholly(logCasesSlices(cases(() => ({}), () => [[0, 0], [1, days]]), ["Ordered", "Delivered"])).table);
  expect([0.02, 0.5, 5].map(unit)).toEqual(["minutes", "hours", "days"]);
});
