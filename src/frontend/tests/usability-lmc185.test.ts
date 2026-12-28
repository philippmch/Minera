// Round LM-C185: differences that were there and not told: two things that count only after a step, from the number on at which they do, in small logs, while cases still run, and where slower cases lose their time.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { calendarSeconds } from "../src/calendar-seconds";
import { shareNamed } from "../src/case-amounts";
import { beyondLuck, errorsAmong, fewestOf } from "../src/chance";
import { causeCasesWords, causeParts, combinedCauseSlices, type CombinedCause } from "../src/combined-causes";
import { inShort } from "../src/report";
import { UTC_CLOCK } from "../src/log-clock";
import { logCasesSlices } from "../src/over-time";
import { plainText } from "../src/log-parts";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import type { MineraExport, Trace } from "../src/types";

const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2026, 0, 5);
const randomly = (seed: number) => () => { let t = seed += 0x6D2B79F5; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };

/** A log of cases as `[step, hours after the one before][]`, one started every `every` hours; what lies after `end` has not happened yet. */
function log(names: readonly string[], cases: number, every: number, one: (next: () => number, index: number) => { attributes: Record<string, string>; steps: [number, number][] }, { seed = 1, end = Infinity } = {}) {
  const next = randomly(seed), traces: Trace[] = [];
  for (let index = 0; index < cases; index++) {
    const { attributes, steps } = one(next, index);
    let at = START + index * every * HOUR;
    const events = steps.flatMap(([activity, hours]) => { at += hours * HOUR; return at < end ? [{ activity, timestamp: new Date(at).toISOString(), attributes: {} }] : []; });
    if (events.length) traces.push({ case_id: `C${index}`, attributes, events } as unknown as Trace);
  }
  const paths = traces.map(({ events }) => events.map(({ activity }) => activity)), variants = new Map<string, number>();
  for (const path of paths) variants.set(path.join(), (variants.get(path.join()) ?? 0) + 1);
  const data = {
    dataset: "log.csv", trace_count: traces.length, event_count: paths.reduce((sum, path) => sum + path.length, 0), edges: [], performance: { edges: [] }, resources: { resources: [] }, traces,
    activities: names.map((name, step) => ({ name, count: paths.reduce((sum, path) => sum + path.filter((own) => own === step).length, 0), start_count: paths.filter((path) => path[0] === step).length, end_count: paths.filter((path) => path[path.length - 1] === step).length, rework_cases: 0 })),
    variants: [...variants].sort((a, b) => b[1] - a[1]).map(([key, count]) => ({ activities: key.split(",").map(Number), count })),
  } as unknown as MineraExport;
  const found = wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null }));
  return { traces, found, lines: inShort(found).shown.map(({ text }) => plainText(text)) };
}
const pick = <T,>(next: () => number, of: readonly T[]): T => of[Math.floor(next() * of.length)]!, spread = (next: () => number, hours: number) => hours * (0.6 + 0.8 * next());

describe("round LM-C185: two things that count only after a step", () => {
  const NAMES = ["Placed", "Letter sent", "Plan agreed", "Plan broken", "Paid", "Passed to court"];
  const debts = () => log(NAMES, 2000, 4, (next) => {
    const instalments = 2 + Math.floor(next() * 11), amount = Math.round(100 * Math.exp(3.2 * next())), plan = next() < 0.35, steps: [number, number][] = [[0, 0], [1, spread(next, 30)]];
    if (plan) steps.push([2, spread(next, 60)], next() < (instalments >= 9 && amount >= 800 ? 0.5 : 0.1) ? [3, spread(next, 300)] : [4, spread(next, 300)]); else steps.push([next() < 0.5 ? 4 : 5, spread(next, 200)]);
    return { attributes: { instalments: String(instalments), amount: String(amount), office: pick(next, ["Leeds", "Porto", "Graz"]) }, steps };
  }, { seed: 4 });
  it("are told of the cases that come to it, with the numbers from which on they count", () => {
    const { lines, found, traces } = debts(), line = lines.find((own) => own.includes("Plan broken"))!;
    expect(line).toMatch(/^\d\d% of the cases with (instalments of 9 or more and amount of 800 or more|amount of 800 or more and instalments of 9 or more) that come to “Plan agreed” go on to “Plan broken”; with only (?:one|the first) of the two it is \d+%/);
    const pair = found.combined!.find(({ comes }) => comes?.step === 3)!;
    expect(pair.comes!.after).toBe(2);
    expect(causeCasesWords(pair, NAMES)).toMatch(/ that come to “Plan agreed”$/);
    // What a Keep leaves is these cases, not all with the two values: a filter by the columns alone would have those without a plan too.
    expect(causeParts(pair, traces)).toBeNull();
    expect(pair.ids.length).toBeGreaterThan(0);
    for (const index of pair.ids) expect(traces[index]!.events.some(({ activity }) => activity === 2)).toBe(true);
  });
});

describe("round LM-C185: the number from which on something counts", () => {
  it("is the one at which the cases part, of amounts and of discounts", () => {
    const { lines } = log(["Drafted", "Sent", "Approval requested", "Refused", "Won", "Lost"], 1600, 5, (next) => {
      const discount = 5 * Math.floor(next() * 6), customer = next() < 0.4 ? "New" : "Existing", steps: [number, number][] = [[0, 0]];
      if (discount >= 10) { steps.push([2, spread(next, 20)]); if (next() < (customer === "New" && discount >= 20 ? 0.55 : 0.08)) return { attributes: { Customer: customer, "Discount %": String(discount) }, steps: [...steps, [3, spread(next, 20)]] }; }
      return { attributes: { Customer: customer, "Discount %": String(discount) }, steps: [...steps, [1, spread(next, 10)], [next() < 0.5 ? 4 : 5, spread(next, 90)]] };
    }, { seed: 2 });
    expect(lines.some((line) => line.includes("Customer “New” and Discount % of 20 or more") && line.includes("“Refused”"))).toBe(true);
  });
  it("is asked of columns of shares and scores, not of codes", () => {
    for (const key of ["Discount %", "Rabatt", "Score", "customer_rating", "Remise (%)"]) expect(shareNamed(key), key).toBe(true);
    for (const key of ["Discount code", "Room", "Region", "Rating ID"]) expect(shareNamed(key), key).toBe(false);
  });
});

describe("round LM-C185: a small log", () => {
  const loans = (seed: number, planted: boolean) => log(["Applied", "Checked", "Decided", "Appealed"], 90, 30, (next) => {
    const branch = pick(next, ["North", "South", "East", "West"]);
    return { attributes: { Branch: branch, Kind: pick(next, ["Car", "House"]) }, steps: [[0, 0], [1, spread(next, 20)], [2, spread(next, 50)], ...(next() < (planted && branch === "North" ? 0.6 : 0.06) ? [[3, spread(next, 60)] as [number, number]] : [])] };
  }, { seed });
  it("tells what comes of the cases of one branch", () => {
    expect(loans(3, true).lines.some((line) => /Branch “North” end with “Appealed”/.test(line))).toBe(true);
  });
  it("and nothing where there is nothing", () => {
    for (const seed of [1, 2, 3, 4, 5, 6]) expect(loans(seed, false).lines.join(" "), String(seed)).not.toMatch(/Branch|Kind/);
  });
  it("asks for fewer cases on a side, and then counts how likely luck is", () => {
    expect([40, 90, 150, 180, 5000].map(fewestOf)).toEqual([12, 15, 25, 30, 30]);
    expect(beyondLuck(9, 12, 3, 48)).toBe(true);
    expect(beyondLuck(3, 12, 48, 48)).toBe(true);
    expect(beyondLuck(4, 12, 6, 48)).toBe(false);
    // As sure as it must be among many looked at.
    expect(beyondLuck(8, 15, 7, 75)).toBe(true);
    expect(beyondLuck(8, 15, 7, 75, errorsAmong(1000))).toBe(false);
  });
});

describe("round LM-C185: a change while cases still run", () => {
  it("is told of the wait that is over, though the cases go on for months after it", () => {
    const NAMES = ["Signed", "Background check", "First day", "Probation passed"], since = START + 200 * DAY;
    const { lines } = log(NAMES, 900, 8, (next, index) => {
      const site = pick(next, ["Dublin", "Leeds", "Graz"]), slow = site === "Dublin" && START + index * 8 * HOUR >= since;
      return { attributes: { Location: site }, steps: [[0, 0], [1, spread(next, slow ? 240 : 80)], [2, spread(next, 24 * 14)], [3, 24 * 90]] };
    }, { seed: 5, end: START + 290 * DAY });
    expect(lines.some((line) => /^Since \w+ 2026 cases with Location “Dublin” typically spend .*“Signed” and “Background check”/.test(line))).toBe(true);
  });
});

describe("round LM-C185: where slower cases lose their time", () => {
  const orders = (slow: number, late: number) => log(["Placed", "Checked", "Packed", "Shipped"], 600, 6, (next) => {
    const channel = pick(next, ["Partner", "Web", "Phone"]), own = channel === "Partner";
    return { attributes: { Channel: channel }, steps: [[0, 0], [1, spread(next, own ? slow : 30)], [2, spread(next, own ? late : 30)], [3, spread(next, own ? late : 30)]] };
  }, { seed: 6 }).lines;
  it("is said with how much longer they take, once", () => {
    const lines = orders(150, 30).filter((line) => line.includes("Partner"));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^Cases with Channel “Partner” take longer: typically .* Most of that is the wait from “Placed” to “Checked”: 6(\.\d)? days, the others 1\.\d days\.$/);
  });
  it("but not where they lose it a little everywhere", () => {
    expect(orders(70, 70).join(" ")).not.toContain("Most of that");
  });
});

describe("round LM-C185: a finding of the cases that come to a step", () => {
  it("is not the same as one of all cases", () => {
    const cause = (after?: number) => ({ causes: [{ kind: "value", key: "a", words: "“x”" }, { kind: "value", key: "b", words: "“y”" }], ids: new Int32Array(), comes: { step: 1, cases: 1, held: 1, others: 1, othersHeld: 0, ...(after === undefined ? {} : { after }) } }) as unknown as CombinedCause;
    expect(causeCasesWords(cause(), ["Asked", "Refused"])).not.toContain("that come to");
    expect(causeCasesWords(cause(0), ["Asked", "Refused"])).toContain(" that come to “Asked”");
  });
});

describe("round LM-C185: a weekend is not the Friday's doing", () => {
  const office = (time: number) => { let at = new Date(time); while (at.getUTCDay() === 0 || at.getUTCDay() === 6 || at.getUTCHours() < 8 || at.getUTCHours() >= 17) { at = new Date(at.getTime() + HOUR); at.setUTCMinutes(0); } return at.getTime(); };
  const NAMES = ["Reported", "Assigned", "Repaired"], causes = (traces: Trace[]) => wholly(combinedCauseSlices(traces, wholly(logCasesSlices(traces, NAMES)), attributeBreakdowns(traces), UTC_CLOCK, calendarSeconds));
  // Six reports a working day; those in a hurry are given to somebody the same day, the others the day after.
  const repairs = (friday: number) => causes(log(NAMES, 1500, 0, (next, index) => {
    const usual = next() < 0.7, day = Math.floor(index / 6), came = START + (7 * Math.floor(day / 5) + day % 5) * DAY + (8 + 4 * next()) * HOUR;
    const given = office(came + (usual ? 14 + 8 * next() + (day % 5 === 4 ? friday : 0) : 3 + 2 * next()) * HOUR), done = office(given - 10 * Math.log(1 - next()) * HOUR);
    return { attributes: { Urgency: usual ? "Normal" : "High" }, steps: [[0, (came - START) / HOUR], [1, (given - came) / HOUR], [2, (done - given) / HOUR]] };
  }, { seed: 8 }).traces).filter(({ causes, waits }) => waits && causes.some((cause) => cause.kind === "day" && cause.day === 5));
  it("where the wait takes no more working hours", () => { expect(repairs(0)).toEqual([]); });
  it("but is told where it does", () => { expect(repairs(24 * 7).length).toBeGreaterThan(0); });
});
