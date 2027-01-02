// Round TA: a firm that lends tents and stages: everything waits for the day it is needed, and little of what is told of that is anybody's doing.
import { beforeAll, describe, expect, it } from "vitest";
import { beforeTheirDay, itsDaySentence } from "../src/before-date";
import { lastOfSeveralSentence, lastOfSeveralSlices } from "../src/last-of-several";
import { casesOfLogSlices, type FlatCases } from "../src/flat-cases";
import { plainText } from "../src/log-parts";
import { countedLog } from "../src/ocel-in-short";
import { inShort, reportSections, type ReportFindings } from "../src/report";
import { reportFindingSlices, type ReportRequest } from "../src/report-findings";
import { withoutWaitsFor } from "../src/set-days";
import { wholly } from "../src/slices";
import type { Trace } from "../src/types";
import { saidByWayBefore } from "../src/way-before";

const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2025, 9, 1), DAYS = 365;

function rolls(seed: number) {
  const roll = () => { seed = seed + 0x6d2b79f5 | 0; let x = Math.imul(seed ^ seed >>> 15, 1 | seed); x = x + Math.imul(x ^ x >>> 7, 61 | x) ^ x; return ((x ^ x >>> 14) >>> 0) / 4_294_967_296; };
  return { roll, pick: <T,>(from: readonly T[]): T => from[Math.floor(roll() * from.length)], between: (low: number, high: number) => low + (high - low) * roll() };
}
interface Log { names: string[]; traces: Trace[]; }
type Row = [name: string, time: number, who: string | null];

/** A log of cases given as rows; what stands on the case stands on each of its events. */
function logOf(size: number, rowsOf: (at: number) => { columns: Record<string, string>; rows: Row[] }): Log {
  const names: string[] = [], step = (name: string) => { const at = names.indexOf(name); return at < 0 ? names.push(name) - 1 : at; };
  const traces = Array.from({ length: size }, (_, id) => {
    const { columns, rows } = rowsOf(id);
    const events = rows.filter(([, at]) => at < START + DAYS * DAY).sort((a, b) => a[1] - b[1]).map(([name, at, resource]) => ({ activity: step(name), timestamp: new Date(Math.round(at / 60_000) * 60_000).toISOString(), ...(resource === null ? {} : { resource }), attributes: { ...columns } }));
    return { case_id: `P-${id}`, attributes: {}, events } as unknown as Trace;
  }).filter(({ events }) => events.length);
  return { names, traces };
}
const findings = ({ names, traces }: Log): ReportFindings => wholly(reportFindingSlices({ data: countedLog({ type: "cases", names, traces }), traces, working: { on: false, text: "" }, map: null, mapNote: null } as unknown as ReportRequest));
const lines = (found: ReportFindings): string[] => reportSections(found).flatMap(({ blocks }) => blocks.flatMap((block) => block.kind === "list" ? block.items.map((item) => plainText(Array.isArray(item) ? item : [item] as never)) : block.kind === "text" ? [plainText(block.text as never)] : []));
const firstPage = (found: ReportFindings): string[] => inShort(found).shown.map(({ text }) => plainText(text as never));
const tableOf = ({ names, traces }: Log): FlatCases => wholly(casesOfLogSlices(traces, names));
/** From seven to six on a working day, soon after `time`. */
const office = (time: number, roll: () => number) => { let day = Math.floor(time / DAY), hour = (time - day * DAY) / HOUR; if (hour >= 18) { day++; hour = 0; } while ([0, 6].includes(new Date(day * DAY).getUTCDay())) { day++; hour = 0; } return day * DAY + (hour < 7 ? 7 + roll() : hour) * HOUR; };
/** Mostly about `mean`, now and then far longer. */
const about = (mean: number, roll: () => number) => -mean / 2 * Math.log((1 - roll()) * (1 - roll()));

interface Plan { /** Packed so many days before, whatever the day it was ordered; else a while after it was confirmed. */ byDay?: boolean; /** What goes abroad is packed earlier. */ abroad?: boolean; /** From which price on a second look is asked for, before and since April. */ limits?: readonly [number, number]; /** Tents from the coast come back torn. */ torn?: boolean; /** Snow in January: lorries are long on their way. */ snow?: number; }

/** Orders for tents and stages, each for a day: confirmed, paid and put aside side by side, packed shortly before, sent out, brought back. */
function lending(size: number, { byDay = true, abroad = true, limits = [2_000, 1_000], torn = true, snow = 14 }: Plan = {}, seed = 7): Log {
  const { roll, pick, between } = rolls(seed);
  return logOf(size, () => {
    const ordered = office(START + roll() * DAYS * DAY, roll), Ware = pick(["Tent", "Tent", "Stage", "Lamps", "Chairs"]), Depot = pick(["Coast", "Hill", "Town", "Town"]), To = roll() < 0.2 ? "Abroad" : "At home", Price = Math.round(Math.exp(between(4.6, 9)));
    const needed = Math.floor(ordered / DAY) + 20 + Math.floor(40 * roll()), rows: Row[] = [], row = (name: string, time: number, who: string) => { rows.push([name, time, who]); return time; };
    row("Ordered", ordered, pick(["Ada", "Ben", "Cleo"]));
    const seen = row("Confirmed", office(ordered + about(10, roll) * HOUR, roll), pick(["Ada", "Ben", "Cleo"])), aside = row("Put aside", office(seen + about(8, roll) * HOUR, roll), pick(["Dora", "Emil"]));
    const paid = row("Money in", seen + between(2, 9) * DAY, "Bank"), booked = row("Payment booked", office(paid + about(3, roll) * HOUR, roll), pick(["Fay", "Gus"]));
    let ready = row("Released", office(Math.max(aside, booked) + about(3, roll) * HOUR, roll), pick(["Ada", "Ben", "Cleo"]));
    if (Price >= limits[Number(ordered >= Date.UTC(2026, 3, 1))]) ready = row("Second look", office(ready + about(8, roll) * HOUR, roll), "Hugo");
    const due = abroad && To === "Abroad" ? 9 + Math.floor(3 * roll()) : 2 + Math.floor(3 * roll()), packed = row("Packed", byDay ? Math.max(ready + HOUR, (needed - due) * DAY + between(7, 16) * HOUR) : office(ready + about(60, roll) * HOUR, roll), pick(["Dora", "Emil"]));
    const month = new Date(packed).getUTCMonth(), snows = packed < Date.UTC(2026, 1, 1) && month === 0 ? snow : 1, left = row("Sent out", packed + between(1, 4) * HOUR, "Lorry"), there = left + about(7, roll) * snows * HOUR;
    // Comes while they are on the road, now before, now after they are there; nobody waits for it.
    row("Map sent back", left + about(14, roll) * HOUR, "Ada");
    row("Put up", there, "Lorry");
    const back = row("Brought back", Math.max(there, needed * DAY) + between(1, 4) * DAY, "Lorry");
    if (roll() < (torn && Ware === "Tent" && Depot === "Coast" ? 0.3 : 0.05)) row("Damage noted", back + between(1, 5) * HOUR, "Emil");
    row("Closed", office(back + about(20, roll) * HOUR, roll), pick(["Fay", "Gus"]));
    return { columns: { Ware, Depot, To, Price: String(Price), "Needed on": new Date(needed * DAY).toISOString().slice(0, 10) }, rows };
  });
}

/** Bills of a town's suppliers: with an order they wait beside the goods, without one they are sent for a yes; paid on Mondays and Thursdays, in the last run before the day they are due. */
function bills(size: number, { seed = 5, odd = true }: { seed?: number; odd?: boolean } = {}): Log {
  const { roll, pick, between } = rolls(seed), june = Date.UTC(2026, 5, 1), april = Date.UTC(2026, 3, 1);
  return logOf(size, () => {
    const begun = START + roll() * DAYS * DAY, Order = roll() < 0.75 ? "With" : "Without", Goods = Order === "With" ? pick(["Salt", "Gravel", "Haulage", "Tools", "Desks"]) : pick(["Haulage", "Power", "Phones", "Rent"]), From = pick(["Here", "Here", "Here", "North", "East"]), Site = pick(["Yard", "Hall", "Port"]);
    const Supplier = `${Goods.slice(0, 2)}${Math.floor(8 * roll())}`, Sum = Math.round(Math.exp(between(4, 9)) * (Goods === "Salt" ? 3 : 1)), early = Goods === "Salt" && roll() < 0.8, rows: Row[] = [], row = (name: string, time: number, who: string) => { rows.push([name, time, who]); return time; };
    const came = begun + about(70, roll) * HOUR, entered = row("Bill entered", office(row("Bill came", came, "Mail") + about(6, roll) * HOUR, roll), pick(["Ina", "Jon", "Kim"])), day = Math.floor(came / DAY), due = day + (early ? 14 : 30);
    let ready = entered;
    if (Order === "With") {
      const late = odd && Site === "Hall" && begun >= june, goods = row("Goods booked", late ? entered + between(30, 90) * HOUR : begun, Site);
      ready = row("Held against order", Math.max(goods, entered) + between(0.2, 3) * HOUR, "Machine");
      if (roll() < (odd && From === "North" && Goods === "Haulage" ? 0.35 : 0.05)) ready = row("Price settled", office(row("Price differs", ready + HOUR / 2, "Machine") + about(30, roll) * HOUR, roll), pick(["Ina", "Jon", "Kim"]));
    } else ready = row("Account noted", office(ready + about(5, roll) * HOUR, roll), pick(["Ina", "Jon", "Kim"]));
    if (Order === "Without" || Sum > 4_000) ready = row("Yes given", office(row("Yes asked for", ready + HOUR, "Machine") + about(20, roll) * HOUR, roll), pick(["Lea", "Max", "Nora"]));
    if (Sum >= (odd && begun >= april ? 6_000 : 12_000)) ready = row("Second yes", office(ready + about(15, roll) * HOUR, roll), "Olaf");
    const noted = row("Booked", ready + between(1, 5) * HOUR, "Machine");
    const first = Math.floor(noted / DAY) + 1, runs = (at: number) => [1, 4].includes(new Date(at * DAY).getUTCDay());
    let run = due - 2;
    while (run >= first && !runs(run)) run--;
    if (run < first) { run = first; while (!runs(run)) run++; }
    row("Proposed", run * DAY + 6 * HOUR, "Machine");
    row(early ? run > due ? "Paid, too late for less" : "Paid less" : "Paid", run * DAY + 15 * HOUR, "Bank");
    return { columns: { Order, Goods, From, Site, Supplier, Sum: String(Sum), "Less if early": early ? "3%" : "no", "Due on": new Date(due * DAY).toISOString().slice(0, 10) }, rows };
  });
}

describe("round TA: what is said of orders that wait for the day they are for", () => {
  let first: string[], all: string[];
  beforeAll(() => { const found = findings(lending(10_000)); first = firstPage(found); all = lines(found); }, 180_000);
  it("says what they wait for, and how many days before it is enough", () => {
    expect(first).toContainEqual(expect.stringMatching(/^“Packed” waits for the “Needed on” of each case: typically 2\d(?:\.\d)? days, 6\d% of all the time between steps\. It comes 2 to 4 days before that day in (?:79|80|81)% of the cases and 9 to 11 days before in (?:19|20|21)%\.$/));
  });
  it("and lays that wait on nobody, no weekday and no change", () => {
    expect(all.filter((line) => /(?:to|and) “Packed”/.test(line))).toEqual([]);
    expect(all).toContainEqual(expect.stringMatching(/^Of the time cases take, 6\d% goes by waiting for the “Needed on”/));
  });
  it("tells on the first page whose tents come back torn and from which price on a second look is asked for", () => {
    expect(first).toContainEqual(expect.stringMatching(/^(?:2[6-9]|3[0-4])% of the cases with Depot “Coast” and Ware “Tent” go through “Damage noted”; with only /));
    expect(first).toContainEqual("Since April 2026 “Second look” is for cases with Price of 1,000 or more. Before, it was for those of 2,000 or more.");
    expect(all.filter((line) => /“Second look”/.test(line) && /with only /.test(line))).toEqual([]);
  });
});

describe("round TA: the same firm otherwise", { timeout: 120_000 }, () => {
  const itsDay = (plan: Plan, seed = 7) => findings(lending(6_000, plan, seed)).itsDays ?? [];
  it("packs on one run of days where nothing goes abroad", () => { expect(itsDay({ abroad: false }).map(({ before }) => [before?.days, before?.also])).toEqual([[[2, 4], undefined]]); });
  it("waits for no day where it packs as soon as it can", () => { expect(itsDay({ byDay: false }).filter(({ before }) => before)).toEqual([]); });
  it("gives the whole time lorries were in the snow, whatever came in meanwhile", () => {
    const [told] = lines(findings(lending(10_000, { byDay: false }))).filter((line) => /^Cases started in Dec 2025.* typically spent .* between “Sent out” and “Put up”/.test(line)), hours = told.match(/spent ([\d.]+) hours .*, ([\d.]+) hours before and after/)!;
    expect(Number(hours[1])).toBeGreaterThan(12); expect(Number(hours[2])).toBeLessThan(7);
  });
  it("has no news in a year in which nothing changed", () => {
    const all = lines(findings(lending(6_000, { snow: 1, torn: false, limits: [2_000, 2_000], abroad: false }, 23)));
    expect(all.filter((line) => /^Since |started in .* typically spent|with only one of the two/.test(line))).toEqual([]);
  });
});

describe("round TA: days before a day the case names", () => {
  const day = { step: 0, label: "Due", typical: 864_000, share: 0.6 }, said = (before: object) => itsDaySentence({ ...day, before } as never, ["Paid"], () => "10 days").map((part) => typeof part === "string" ? part : part.b).join("");
  it("are said as people say them", () => {
    expect(said({ days: [0, 0], held: 90, of: 100 })).toBe("“Paid” waits for the “Due” of each case: typically 10 days, 60% of all the time between steps. It comes on that day in 90% of the cases.");
    expect(said({ days: [1, 1], held: 90, of: 100 })).toContain("It comes 1 day before that day in 90% of the cases.");
    expect(said({ days: [0, 3], held: 90, of: 100 })).toContain("It comes on that day or up to 3 days before in 90% of the cases.");
    expect(said({ days: [2, 5], held: 70, of: 100, also: { days: [18, 21], held: 20 } })).toContain("It comes 2 to 5 days before that day in 70% of the cases and 18 to 21 days before in 20%.");
  });
  it("leave no wait for that step to have changed, and all else as it is", () => {
    const times = [{ value: { kind: "time", from: 1, to: 0 } }, { value: { kind: "time", from: 0, to: 1 } }, { value: { kind: "case" } }], changes = { times, shares: [] } as never;
    expect(beforeTheirDay([{ ...day, before: { days: [1, 2], held: 9, of: 10 } }, { ...day, step: 1 }])).toEqual([0]);
    expect((withoutWaitsFor(changes, [0]) as unknown as { times: unknown[] }).times).toEqual([times[1], times[2]]);
    expect(withoutWaitsFor(changes, [])).toBe(changes); expect(withoutWaitsFor(null, [0])).toBeNull();
  });
});

describe("round TA: bills paid in the last run before they are due", () => {
  let first: string[], all: string[];
  beforeAll(() => { const found = findings(bills(12_000)); first = firstPage(found); all = lines(found); }, 180_000);
  it("wait for that day, and not for a Monday, nor for the machine that proposes them", () => {
    expect(first).toContainEqual(expect.stringMatching(/^“Proposed” waits for the “Due on” of each case: typically 2\d(?:\.\d)? days, 8\d% of all the time between steps\. It comes 2 to 5 days before that day in (?:9\d|100)% of the cases\.$/));
    expect(all.filter((line) => /“Proposed” is done on|for Machine \(|(?:to|and) “Proposed”/.test(line))).toEqual([]);
  });
  it("say first whose prices differ, and not what every bill without an order goes through", () => {
    expect(first.findIndex((line) => /^2\d% of the cases with From “North” and Goods “Haulage” go through “Price differs”/.test(line))).toBeGreaterThanOrEqual(0);
    expect(all.filter((line) => /with only/.test(line) && !line.includes("“Price differs”"))).toEqual([]);
  });
  it("do not read those that are paid for less as the ones that came in late", () => { expect(all.filter((line) => /less than \d+ days before their “Due on” go on to “Paid less”/.test(line))).toEqual([]); });
  it("say of the wait beside the goods that the bill had not come", () => { expect(first).toContainEqual(expect.stringMatching(/“Bill entered” is the last of them in 8\d% of the cases.* Most of that time goes by before “Bill came”\.$/)); });
});

/** 0 begins, 1 goods in, 2 entered, 3 checked at night, 4 discount lost: whether the night is told by the way the late ones came, and whether it is where the night itself decides. */
function asked(ways: number[][]): boolean[] {
  const names = ["Begun", "Goods in", "Entered", "Checked", "Lost", "Sent on"], steps: number[] = [], offsets = [0], cases: number[] = [], at: number[] = [], own: number[] = [], does: number[] = [];
  for (let index = 0; index < 1_000; index++) { const late = index % 4 === 0, lost = late && index % 3 === 0, way = ways[Number(late)]; cases.push(index); at.push(steps.length + way.length - 1); own.push(Number(late ? index % 8 !== 4 : index % 20 === 1)); does.push(Number(lost)); steps.push(...way, ...(lost ? [4] : [])); offsets.push(steps.length); }
  const table = { names, offsets: Int32Array.from(offsets), steps: Int32Array.from(steps) } as never;
  return [does, own].map((done) => saidByWayBefore(table, cases, at, own, done));
}

describe("round TA: what comes in late, and what only follows from it", { timeout: 120_000 }, () => {
  it("is where the wait goes by, and not whoever enters it", () => {
    const { roll, between } = rolls(3), log = logOf(900, () => { const begun = office(START + roll() * 300 * DAY, roll), goods = begun + between(1, 20) * HOUR, came = goods + between(60, 130) * HOUR, entered = came + between(1, 9) * HOUR; return { columns: {}, rows: [["Ordered", begun, null], ["Goods in", goods, null], ["Bill came", came, null], ["Bill entered", entered, null], ["Compared", entered + HOUR * between(0.2, 2), null], ["Paid", entered + between(20, 60) * HOUR, null]] }; });
    // One in ten goods come after the bill, so that neither is always the last.
    log.traces.forEach(({ events }, at) => { if (at % 7 === 0) { const goods = events[1]; goods.timestamp = new Date(Date.parse(String(events[3].timestamp)) + 5 * 60_000).toISOString(); events.sort((a, b) => Date.parse(String(a.timestamp)) - Date.parse(String(b.timestamp))); } });
    const table = tableOf(log), [found] = wholly(lastOfSeveralSlices(table, (from, to) => to - from)).filter(({ to }) => table.names[to] === "Compared");
    expect(table.names[found.begins!]).toBe("Bill came");
    expect(lastOfSeveralSentence(found, table.names, () => "4 days").map((part) => typeof part === "string" ? part : part.b).join("")).toMatch(/ Most of that time goes by before “Bill came”\./);
  });
  it("is asked of the step cases came straight from, and of the one before that", () => {
    const ways = [[0, 1, 2, 3], [0, 2, 1, 3]];
    expect(asked(ways)).toEqual([true, false]);
  });
  it("and of either of them alone", () => {
    // All have been through the same: once only the step right before tells them apart, once only the one before that.
    expect(asked([[1, 0, 2, 3], [2, 0, 1, 3]])).toEqual([true, false]);
    expect(asked([[0, 1, 2, 5, 3], [0, 2, 1, 5, 3]])).toEqual([true, false]);
  });
});
