// Round SU: what changed in an online shop's returns: one odd month of all does not move the date of a change or its figures, customers who ask because they wait are no cause, refunds paid twice.
import { beforeAll, describe, expect, it } from "vitest";
import { followsWaiting } from "../src/change-origins";
import { shareChanges, type LogChanges } from "../src/log-changes";
import type { ShareChange } from "../src/share-changes";
import { casesOfLogSlices } from "../src/flat-cases";
import { inShort, rarerOfFew, reportSections, sameNews, type ReportFindings } from "../src/report";
import { reportFindingSlices, type ReportRequest } from "../src/report-findings";
import { hardlyBefore, mostlyOthers, plainText } from "../src/log-parts";
import { oddPeriods, oddText } from "../src/odd-period";
import { countedLog } from "../src/ocel-in-short";
import { wholly } from "../src/slices";
import type { Trace } from "../src/types";

const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2025, 9, 1), DAYS = 330;

function rolls(seed: number) {
  const roll = () => { seed = seed + 0x6d2b79f5 | 0; let x = Math.imul(seed ^ seed >>> 15, 1 | seed); x = x + Math.imul(x ^ x >>> 7, 61 | x) ^ x; return ((x ^ x >>> 14) >>> 0) / 4_294_967_296; };
  return { roll, pick: <T,>(from: readonly T[]): T => from[Math.floor(roll() * from.length)], between: (low: number, high: number) => low + (high - low) * roll() };
}
interface Log { names: string[]; traces: Trace[]; }
interface Planted { /** In January every parcel takes four days longer. */ january?: boolean; /** Hermes' take three days longer since March. */ hermes?: boolean; /** Leipzig takes five days to look at a parcel since June, and who waits for more than four days asks. */ leipzig?: boolean; /** PayPal refunds are paid twice since May. */ twice?: boolean; /** Carla, Bo and Eline pay what is goodwill, a system the rest. */ goodwill?: boolean; /** One in two hundred parcels is lost, seven times as many of PostNL's: how many times as often. */ lost?: number; /** Four more steps some cases come to since spring and summer. */ more?: boolean; /** One in fifty ask for no reason. */ asks?: boolean; seed?: number; }

function returns(size: number, { january = true, hermes = true, leipzig = true, twice = true, goodwill = true, lost = 1, more = false, asks = false, seed = 4 }: Planted = {}): Log {
  const { roll, pick, between } = rolls(seed), END = START + DAYS * DAY, names: string[] = [], step = (name: string) => { const at = names.indexOf(name); return at < 0 ? names.push(name) - 1 : at; };
  const from = (month: number, year = 2026) => Date.UTC(year, month - 1, 1);
  const traces = Array.from({ length: size }, (_, id) => {
    const columns = { Carrier: pick(["Hermes", "DHL", "DPD", "PostNL"]), Warehouse: pick(["Leipzig", "Venlo", "Graz"]), Payment: pick(["PayPal", "Card", "Invoice"]) }, events: Trace["events"][number][] = [];
    const row = (name: string, time: number, resource: string, outcome: string | null = null) => { if (time < END) events.push({ activity: step(name), timestamp: new Date(Math.round(time / 1000) * 1000).toISOString(), resource, attributes: { ...columns, Outcome: outcome } } as unknown as Trace["events"][number]); };
    let time = START + roll() * DAYS * DAY;
    const began = time, { Carrier, Warehouse, Payment } = columns;
    row("Return requested", time, "Shop"); time += between(4, 40) * HOUR; row("Parcel handed in", time, "Carrier");
    const away = between(2, 5) * DAY + (january && began >= from(1) && began < from(2) ? 4 * DAY : 0) + (hermes && Carrier === "Hermes" && began >= from(3) ? 3 * DAY : 0);
    if (roll() < lost * (Carrier === "PostNL" ? 0.035 : 0.005)) { row("Customer asked", time += between(12, 16) * DAY, "Service"); if (roll() < 0.9) row("Parcel searched", time += between(3, 6) * DAY, "Service"); }
    else time += away;
    row("Parcel arrived", time, `Gate ${Warehouse}`);
    const wait = (leipzig && Warehouse === "Leipzig" && began >= from(6) ? between(1, 9) : between(0.2, 1)) * DAY;
    if (wait > 4 * DAY && roll() < 0.6) row("Customer asked", time + between(3.5 * DAY, 4 * DAY), "Service");
    if (asks && roll() < 0.02) row("Customer asked", time + wait / 2, "Service");
    time += wait; row("Inspected", time, `Bench ${Warehouse}`);
    if (more) {
      if (Payment === "Card" && roll() < (began >= from(4) ? 0.5 : 0.05)) row("Bank asked", time += HOUR / 3, "Service");
      if (Warehouse === "Venlo" && roll() < (began >= from(6) ? 0.6 : 0.05)) row("Photo taken", time += HOUR / 3, "Bench Venlo");
      if (Carrier === "DPD" && roll() < (began >= from(2) ? 0.5 : 0.05)) row("Parcel weighed", time += HOUR / 3, "Bench");
      if (Carrier === "DHL" && roll() < (began >= from(4) ? 0.5 : 0.05)) row("Label scanned", time += HOUR / 3, "Bench");
    }
    const byHand = goodwill && roll() < 0.06, who = byHand ? pick(["Carla", "Bo", "Eline", "Gesa"]) : "Accounts"; time += between(1, 8) * HOUR; row("Refund issued", time, who, byHand && roll() < 0.8 ? "Goodwill" : "Refunded");
    if (twice && Payment === "PayPal" && began >= from(5) && roll() < 0.045) row("Refund issued", time += between(1, 30) * HOUR, "Accounts", "Refunded");
    row("Return closed", time + HOUR / 2, "Shop");
    return { case_id: `R-${id}`, attributes: {}, events } as unknown as Trace;
  }).filter(({ events }) => events.length);
  return { names, traces };
}

const findings = ({ names, traces }: Log): ReportFindings => wholly(reportFindingSlices({ data: countedLog({ type: "cases", names, traces }), traces, working: { on: false, text: "" }, map: null, mapNote: null } as unknown as ReportRequest));
const lines = (found: ReportFindings): string[] => reportSections(found).flatMap(({ blocks }) => blocks.flatMap((block) => block.kind === "list" ? block.items.map((item) => plainText(Array.isArray(item) ? item : [item] as never)) : block.kind === "text" ? [plainText(block.text as never)] : []));
const firstPage = (found: ReportFindings): string[] => inShort(found).shown.map(({ text }) => plainText(text as never));

describe("round SU: the odd periods of a row", () => {
  const row = (means: readonly number[], cases = 100) => ({ timed: means.map(() => cases), sums: means.map((mean) => cases * mean), squares: means.map((mean) => cases * (mean * mean + 1)) });
  const odd = (means: readonly number[], cases?: number) => oddPeriods(row(means, cases), () => 1);
  it("are one or two between alike ones", () => {
    expect(odd([3, 3, 9, 3, 3, 3])).toEqual([2]);
    expect(odd([3, 3, 9, 8, 3, 3, 3, 3, 3, 3])).toEqual([2, 3]);
    expect(odd([9, 9, 3, 9, 9, 9])).toEqual([2]);
  });
  it("are none where it stays so, at either end, by chance, or where little is left", () => {
    expect(odd([3, 3, 3, 9, 9, 9, 9, 9, 9, 9])).toEqual([]);
    expect(odd([9, 3, 3, 3, 3, 9])).toEqual([]);
    expect(odd([3, 3, 3, 9, 9, 9, 3, 3, 3, 3])).toEqual([]);
    expect(odd([3, 3, 3.5, 3, 3, 3])).toEqual([]);
    expect(odd([3, 3, 5, 3, 3, 3], 3)).toEqual([]);
    expect(odd([3, 3, 9, 3])).toEqual([]);
  });
  it("are named", () => {
    expect(oddText([{ name: "Jan" }, { name: "Feb" }])).toBe("");
    expect(oddText([{ name: "Jan 2026", odd: true }, { name: "Feb" }])).toBe(" These figures leave out Jan 2026, which was unusual for all cases.");
    expect(oddText([{ name: "Dec", odd: true }, { name: "Jan", odd: true }])).toBe(" These figures leave out Dec and Jan, which were unusual for all cases.");
  });
  it("other cases than before come to a step where twice as many do", () => {
    expect(mostlyOthers([2, 19], [100, 100])).toBe(true);
    expect(mostlyOthers([15, 19], [100, 100])).toBe(false);
    expect(hardlyBefore([2, 19], [100, 100])).toBe(true);
    expect(hardlyBefore([20, 60], [100, 100])).toBe(false);
  });
});

describe("round SU: a step that comes of waiting", () => {
  /** 100 cases before (`waits` 1 day) and since, of which those that wait three days or more ask (`asked`) `later` days on. */
  const follows = (since: readonly number[], later: number) => {
    const names = ["Arrived", "Asked", "Inspected"], row = (activity: number, day: number) => ({ activity, timestamp: new Date(START + day * DAY).toISOString(), attributes: {} });
    const traces = [...Array.from({ length: 200 }, () => 1), ...since].map((wait, id) => ({ case_id: `${id}`, attributes: {}, events: wait >= 3 && id % 2 ? [row(0, 0), row(1, later), row(2, wait)] : [row(0, 0), row(2, wait)] })) as unknown as Trace[];
    return wholly(followsWaiting(wholly(casesOfLogSlices(traces, names)), { kind: "through", step: 1 }, Int8Array.from(traces, (_, index) => index < 200 ? 0 : 1)));
  };
  it("is none of its causes", () => expect(follows(Array.from({ length: 200 }, (_, id) => 1 + id % 6), 2.5)).toBe(true));
  it("is one where it comes at once, or nobody else waits as long", () => {
    expect(follows(Array.from({ length: 200 }, (_, id) => 1 + id % 6), 0.5)).toBe(false);
    expect(follows(Array.from({ length: 200 }, (_, id) => id % 2 ? 5 : 1), 2.5)).toBe(false);
  });
  it("says nothing where it is rare and comes less often", () => {
    const comes = { step: 2, after: 1, cases: 100, held: 16, others: 100, othersHeld: 52 }, activities = [{ count: 1000 }, { count: 30 }, { count: 20 }];
    expect(rarerOfFew(comes, activities, 1000)).toBe(true);
    expect(rarerOfFew({ ...comes, held: 80 }, activities, 1000)).toBe(false);
    expect(rarerOfFew(comes, activities, 200)).toBe(false);
  });
  it("is told after what never happened before", () => {
    const share = (deed: object, held: [number, number]) => ({ deed, held, cases: [1000, 1000] }) as unknown as ShareChange, kind = share({ kind: "of" }, [200, 300]), twice = share({ kind: "again", step: 1 }, [0, 40]), more = share({ kind: "again", step: 1 }, [50, 140]);
    const order = (steps: ShareChange[]) => shareChanges({ kinds: [kind], targets: [], steps, alone: null } as unknown as LogChanges);
    expect(order([twice])).toEqual([twice, kind]);
    expect(order([more])).toEqual([kind, more]);
  });
});

describe("round SU: lines of one change", () => {
  const checked = "Since Nov 2026 48% of the cases with Estimate in 4,000 – 10,000 go through “Fraud check passed”, 1% before.";
  it("are those of one step or of two ranges of one number", () => {
    expect(sameNews("Since Oct 2026 10% of the cases with Paid amount of 9,080 or more go through “Fraud check”, none before.", checked)).toBe(true);
    expect(sameNews("Since Nov 2026 29% of the cases with Estimate of 10,000 or more go through “Second approval”, under 1% before.", checked)).toBe(true);
  });
  it("are not those of other steps, values or times", () => {
    expect(sameNews("Since Nov 2026 29% of the cases with Team “West” go through “Second approval”, under 1% before.", checked)).toBe(false);
    expect(sameNews("Since Apr 2026 30% of the cases with Brand “Nordlys” have Reason “Too small”, 19% before.", "Since Apr 2026 30% of the cases with Brand “Ove” have Reason “Too small”, 19% before.")).toBe(false);
    expect(sameNews("Since Oct 2026 cases with Workshop “Carfix Nord” take 4.7 days longer.", "Since Oct 2026 cases with Workshop “Lang” take 4.7 days longer.")).toBe(false);
  });
});

describe("round SU: an online shop's returns", () => {
  let found: ReportFindings, all: string[], first: string[];
  beforeAll(() => { found = findings(returns(9000)); all = lines(found); first = firstPage(found); }, 90_000);
  it("dates a carrier's change right and leaves the odd January out of its figures", () => {
    const told = all.filter((line) => /^Since .* cases with Carrier “Hermes” take/.test(line));
    expect(told.length).toBeGreaterThan(0);
    for (const line of told) expect(line).toMatch(/^Since Mar 2026 cases with Carrier “Hermes” take 3(\.\d)? days longer/);
    expect(told).toContainEqual(expect.stringContaining(" These figures leave out Jan 2026, which was unusual for all cases."));
  });
  it("tells the warehouse's wait first, and does not call the customers who ask its reason", () => {
    expect(first).toContainEqual(expect.stringMatching(/^Since Jun 2026 cases with Warehouse “Leipzig” (take [45](\.\d)? days longer.* days more between “Parcel arrived” and “Inspected”|typically spend [45](\.\d)? days between “Parcel arrived” and “Inspected”)/));
    expect(all.filter((line) => /come from more cases going through “Customer asked”|comes from more cases going through “Customer asked”/.test(line))).toEqual([]);
    expect(all.filter((line) => line.includes("comes before “Customer asked”"))).toEqual([]);
    expect(all.filter((line) => /cases going through “Customer asked” take .* less/.test(line))).toEqual([]);
  });
  it("tells of refunds paid twice, which were not before", () => {
    expect(first).toContainEqual(expect.stringMatching(/^Since May 2026 [45]% of the cases with Payment “PayPal” do “Refund issued” more than once, none before\./));
  });
  it("tells of them beside however many things that changed more", () => {
    const told = findings(returns(9000, { more: true, hermes: false, leipzig: false, lost: 0, goodwill: false }));
    expect(lines(told).filter((line) => /^Since .*(Bank asked|Photo taken|Parcel weighed|Label scanned)/.test(line)).length).toBeGreaterThan(2);
    expect(firstPage(told)).toContainEqual(expect.stringMatching(/^Since May 2026 [45]% of the cases with Payment “PayPal” do “Refund issued” more than once/));
  }, 90_000);
  it("does not make a finding of those whose work it is", () => {
    expect(first.filter((line) => line.includes("“Goodwill”"))).toEqual([]);
  });
  it("says of all a carrier's parcels how many are searched, not of the few who ask", () => {
    const told = lines(findings(returns(25_000, { asks: true, hermes: false, leipzig: false, twice: false, goodwill: false })));
    expect(told.filter((line) => /that come to “Customer asked” go on to “Parcel searched”/.test(line))).toEqual([]);
    expect(told).toContainEqual("3% of the cases with Carrier “PostNL” go through “Parcel searched”, under 1% of the others.");
  }, 60_000);
  it("tells nothing of what was not planted", () => {
    const none = lines(findings(returns(7000, { hermes: false, leipzig: false, twice: false, seed: 9 })));
    expect(none.filter((line) => /^Since .* cases with/.test(line))).toEqual([]);
    expect(none).toContainEqual(expect.stringMatching(/^Cases started in Jan 2026 took/));
    expect(lines(findings(returns(7000, { january: false, seed: 2 }))).filter((line) => line.includes("These figures leave out"))).toEqual([]);
  }, 90_000);
});
