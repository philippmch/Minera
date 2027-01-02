// Round SZ: freight that comes by plane: many pieces at once, a culture that takes fewer days, free days cut, vans that queue in the afternoon, and one loader who breaks the small ones.
import { beforeAll, describe, expect, it } from "vitest";
import { bunchSlices } from "../src/bunches";
import { guessCsvRoles } from "../src/csv-column-guess";
import { clockStepsSlices } from "../src/clock-steps";
import { casesOfLogSlices, type FlatCases } from "../src/flat-cases";
import { UTC_CLOCK } from "../src/log-clock";
import { casePeriodSlices, plainText } from "../src/log-parts";
import { countedLog } from "../src/ocel-in-short";
import { inShort, reportSections, type ReportFindings } from "../src/report";
import { reportFindingSlices, type ReportRequest } from "../src/report-findings";
import { apartByOwner } from "../src/same-owners";
import { withSetDelaysSlices } from "../src/set-delays";
import { shareChangeSentence, type ShareChange } from "../src/share-changes";
import { stepsInTurn } from "../src/side-by-side";
import { wholly } from "../src/slices";
import { stepPairSlices } from "../src/step-spans";
import { followsKindSlices, kindStepsSlices } from "../src/steps-of-a-kind";
import type { Trace } from "../src/types";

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

interface Plan { /** Free days on the shelf before and since April. */ free?: readonly [number, number]; /** Fog in January: planes wait to be unloaded. */ fog?: boolean; /** Since when vans queue after noon. */ queue?: number; /** Days a culture takes before and since May. */ culture?: readonly [number, number]; /** Loader 3 breaks small pieces. */ breaks?: boolean; /** Delfin lets go late. */ late?: boolean; /** Hours a plane waits in the fog. */ foggy?: number; }

/** Pieces that come by plane, some twenty at once: unloaded, cleared and let go by the airline side by side, fetched by van. */
function freight(size: number, { free = [5, 3], fog = true, queue = Date.UTC(2026, 5, 1), culture = [6, 3], breaks = true, late = false, foggy: wait = 30 }: Plan = {}, seed = 31): Log {
  const { roll, pick, between } = rolls(seed), planes = Array.from({ length: Math.round(size / 20) }, () => ({ landed: START + Math.round(roll() * DAYS * 24 * 60) * 60_000, Airline: pick(["Aer", "Aer", "Borea", "Cirrus", "Delfin"]), From: pick(["Lima", "Oslo", "Pune", "Accra"]) }));
  return logOf(size, () => {
    const { landed, Airline, From } = pick(planes), Goods = From === "Lima" ? pick(["Fish", "Flowers"]) : pick(["Parts", "Cloth", "Books"]), Store = Goods === "Fish" || Goods === "Flowers" ? "Cold" : pick(["Dry", "Dry", "Cage"]), Piece = pick(["Small", "Large"]), Agent = pick(["Ines", "Jon", "Kim"]), Haulier = pick(["Rapid", "Steady", "Own"]), loader = `Loader ${1 + Math.floor(roll() * 5)}`, rows: Row[] = [];
    const row = (name: string, time: number, who: string) => { rows.push([name, time, who]); return time; };
    row("Landed", landed, "Tower");
    const foggy = fog && landed >= Date.UTC(2026, 0, 8) && landed < Date.UTC(2026, 0, 26), off = row("Taken off", landed + about(foggy ? wait : 5, roll) * HOUR, loader), shelf = row("Put on shelf", off + between(0.2, 1) * HOUR, "Store"), ready: number[] = [];
    if (roll() < (breaks && loader === "Loader 3" && Piece === "Small" ? 0.16 : 0.02)) row("Dent noted", shelf + between(0.5, 4) * HOUR, "Store");
    ready.push(row("Cleared", office(shelf + about(16, roll) * HOUR, roll), Agent));
    if (Goods === "Fish") {
      const seen = row("Vet looked", office(shelf + about(10, roll) * HOUR, roll), "Vet");
      if (roll() < 0.4) { const taken = row("Swab taken", seen + HOUR / 4, "Vet"); ready.push(row("Swab result in", (Math.floor(taken / DAY) + culture[Number(landed >= Date.UTC(2026, 4, 1))]) * DAY + between(9, 14) * HOUR, "Laboratory")); } else ready.push(seen);
    }
    ready.push(row("Let go by airline", office(landed + about(late && Airline === "Delfin" ? 80 : 30, roll) * HOUR, roll), Airline));
    const called = row("Van called", Math.max(...ready) + about(5, roll) * HOUR, Haulier), came = office(called + about(40, roll) * HOUR, roll), billed = (Math.floor(shelf / DAY) + free[Number(landed >= Date.UTC(2026, 3, 1))]) * DAY + 30 * 60_000;
    if (billed < came) row("Storage billed", billed, "Billing");
    row("Van at the door", came, Haulier);
    const hour = (came % DAY) / HOUR, put = row("Put in van", came + about(came >= queue && hour >= 13 && hour < 17 ? 2.6 : 0.6, roll) * HOUR, "Store");
    row("Signed for", put + between(0.1, 0.4) * HOUR, "Gate");
    return { columns: { Airline, From, Goods, Store, Piece, Agent, Haulier }, rows };
  });
}

describe("round SZ: what is said of freight that comes by plane", () => {
  let first: string[], all: string[];
  beforeAll(() => { const found = findings(freight(12_000)); first = firstPage(found); all = lines(found); }, 180_000);
  const notes = (part: string) => [...new Set(all.filter((line) => line.includes(part)))];
  it("says that a culture takes three days less, from the swab on and not from what goes on meanwhile", () => {
    expect(first[0]).toMatch(/^Since May 2026 cases going through “Swab taken” take 2\.\d days less: .* They spend 3 days less between “Swab taken” and “Swab result in”\.$/);
  });
  it("says that the bill comes after three days instead of five, and that is why there are more", () => {
    expect(first.filter((line) => line.includes("go through “Storage billed”"))).toEqual([expect.stringMatching(/^Since Apr 2026 8\d% of the cases go through “Storage billed”, 4\d% before\. It comes 3 days after “Put on shelf” since then, 5 before\.$/)]);
  });
  it("and that nobody waits for it: it comes because they wait", () => {
    expect(all.filter((line) => /(?:from|From|between) “[^”]*” (?:to|and) “Storage billed”|between “Storage billed”|from “Storage billed”|“Storage billed” is the last/.test(line))).toEqual([]);
    expect(notes("“Van called” waits for")).toEqual([expect.stringMatching(/^“Van called” waits for (?:“Let go by airline” and “Cleared”|“Cleared” and “Let go by airline”)(?:, and some cases for “Vet looked” as well)?, which go on side by side/)]);
    expect(notes("“Storage billed” comes before")).toEqual([]); 
  });
  it("has planes wait in the fog of January", () => {
    expect(notes("started in Jan 2026")).toContainEqual(expect.stringMatching(/^Cases started in Jan 2026 typically spent \d(?:\.\d)? hours between “Landed” and “Taken off”, 4(?:\.\d)? hours before and after\.$/));
  });
  it("names the loader who dents the small ones, and not that what comes in from Lima is looked at by the vet", () => {
    expect(first).toContainEqual(expect.stringMatching(/^1\d% of the cases with Piece “Small” where Loader 3 does “Taken off” go through “Dent noted”; with only one of the two it is \d%\.$/));
    expect(all.filter((line) => /“Lima”.*“Vet looked”|“Cold”.*“Vet looked”/.test(line))).toEqual([]);
  });
  it("says nothing of an airline of whose planes a few more landed in one month than in another", () => { expect(all.filter((line) => /^Since .*“(?:Aer|Borea|Cirrus|Delfin)”/.test(line))).toEqual([]); });
});

describe("round SZ: the same freight in a year in which nothing changed", { timeout: 120_000 }, () => {
  it("has no news", () => { expect(lines(findings(freight(12_000, { free: [5, 5], fog: false, queue: Infinity, culture: [4, 4], breaks: false }))).filter((line) => /^Since |started in .* typically spent/.test(line) || /with only one of the two/.test(line))).toEqual([]); });
});

describe("round SZ: a year with the same free days, an airline that lets go late and less fog", () => {
  let all: string[];
  beforeAll(() => { all = lines(findings(freight(12_000, { free: [5, 5], late: true, foggy: 18 }))); }, 180_000);
  it("tells of the airline, and not that the bill comes first then", () => {
    expect(all.some((line) => line.startsWith("Cases with Airline “Delfin” take longer"))).toBe(true);
    expect(all.filter((line) => /do “Storage billed” (?:first|before)|(?:from|From|between) “[^”]*” (?:to|and) “Storage billed”|(?:from|between) “Storage billed”/.test(line))).toEqual([]);
  });
  it("has planes wait in the fog all the same", () => { expect(all.some((line) => /^Cases started in Jan 2026 typically spent \d(?:\.\d)? hours between “Landed” and “Taken off”/.test(line))).toBe(true); });
});

describe("round SZ: steps a clock takes", () => {
  /** Orders paid after a while; `remind` days after the invoice, at seven, whoever has not paid is written to, or (`all`) everybody. */
  const paid = (remind: (at: number) => number, { all = false, spread = 0, often = 1, soon = false }: { all?: boolean; spread?: number; /** The part of them that is written to. */ often?: number; /** All have paid by then, and are written to all the same. */ soon?: boolean } = {}) => { const { roll } = rolls(7), table = tableOf(logOf(900, (at) => {
    const sent = START + Math.floor(at / 3) * DAY + (8 + 9 * roll()) * HOUR, pays = sent + (soon ? 1 + 8 * roll() : about(14, roll)) * DAY, writes = (Math.floor(sent / DAY) + remind(at) + Math.floor(spread * roll())) * DAY + 7 * HOUR;
    return { columns: {}, rows: [["Ordered", sent - HOUR, null], ["Invoice sent", sent, null], ...(all || (soon || writes < pays) && roll() < often ? [["Reminded", writes, null] as Row] : []), ["Paid", all ? Math.max(writes, sent) + HOUR * (1 + 40 * roll()) : pays, null], ["Closed", (all ? Math.max(writes, pays) : pays) + 50 * DAY, null]] };
  })); return [...wholly(clockStepsSlices(table))].map((step) => table.names[step]); };
  it("come a set number of days after another one, as long as something else has not come", () => { expect(paid(() => 14)).toEqual(["Reminded"]); });
  it("also where the number was changed", () => { expect(paid((at) => at < 450 ? 14 : 10)).toEqual(["Reminded"]); });
  it("but not where it comes now after five days, now after twenty", () => { expect(paid(() => 5, { spread: 15 })).toEqual([]); });
  it("nor where every case has it: a culture takes its days, and is waited for", () => { expect(paid(() => 6, { all: true })).toEqual([]); });
  it("nor where many go on for long without it, or are over before those with it as well", () => { expect(paid(() => 14, { often: 0.5 })).toEqual([]); expect(paid(() => 14, { often: 0.5, soon: true })).toEqual([]); });
  it("and a log of a few cases has none", () => { expect([...wholly(clockStepsSlices(tableOf(freight(40))))]).toEqual([]); });
});

describe("round SZ: cases that came together", () => {
  const bunched = (log: Log) => wholly(bunchSlices(tableOf(log)));
  it("are those of one plane", () => {
    const log = freight(3_000), found = bunched(log)!, landed = new Map<string, number>();
    expect(found.count).toBeGreaterThan(100);
    log.traces.forEach(({ events }, index) => { const at = String((events[0] as { timestamp: string }).timestamp); if (!landed.has(at)) landed.set(at, found.of[index]); expect(found.of[index]).toBe(landed.get(at)); });
  });
  it("and there are none where cases come one by one, or have nothing in common but the time of day", () => {
    const one = (together: boolean) => { const { roll, pick } = rolls(4); return bunched(logOf(2_000, (at) => { const begun = START + (together ? Math.floor(at / 20) * 3 * HOUR : Math.round(roll() * 300 * 24 * 60) * 60_000); return { columns: { Kind: pick(["A", "B", "C"]) }, rows: [["Opened", begun, null], ["Done", begun + DAY * (1 + roll()), null]] }; })); };
    expect(one(false)).toBeNull(); expect(one(true)).toBeNull();
  });
});

describe("round SZ: an owner's cases counted together", () => {
  /** `before` and `since` owners of ten cases each; of the first ones so many have a step, `share` of their cases. */
  const errors = (before: number, since: number, some: number, share: number) => { const of: number[] = [], side: number[] = [], value: number[] = []; for (let owner = 0; owner < before + since; owner++) for (let one = 0; one < 10; one++) { of.push(owner); side.push(Number(owner >= before)); value.push(Number(owner < some && one < 10 * share)); } return apartByOwner({ of: Int32Array.from(of), count: before + since }, side, value)!.errors; };
  it("none since then is no news where few owners had it before", () => { expect(errors(45, 15, 16, 0.5)).toBeLessThan(3.8); expect(errors(90, 30, 90, 0.5)).toBeGreaterThan(6); });
});

describe("round SZ: steps of one kind of case", () => {
  const kinds = (log: Log) => { const table = tableOf(log); return [...wholly(kindStepsSlices({ table, running: new Uint8Array(table.ids.length) }))].map(([step, labels]) => [table.names[step], [...labels]]); };
  it("are those all of it take and nobody else", () => { expect(kinds(freight(3_000))).toEqual([["Vet looked", ["Goods"]]]); });
  it("and what comes only after them belongs to them, too, unless most cases have such a step", () => {
    const table = tableOf(freight(3_000)), step = (name: string) => table.names.indexOf(name), after = (...of: string[]) => [...wholly(followsKindSlices(table, new Map(of.map((name) => [step(name), null]))))].map((at) => table.names[at]).sort();
    expect(after("Vet looked")).toEqual(["Swab result in", "Swab taken"]); expect(after("Landed")).toEqual([]); expect(after()).toEqual([]);
  });
  it("but not what a reason is given for as it is done", () => {
    const { roll } = rolls(9);
    expect(kinds(logOf(1_000, (at) => { const begun = START + at * 6 * HOUR, out = roll(), end = out < 0.1 ? "Cancelled" : out < 0.2 ? "Sent back" : "Sent"; const columns: Record<string, string> = end === "Sent" ? {} : { Reason: end === "Cancelled" ? "Too late" : "Broken" }; return { columns, rows: [["Ordered", begun, null], [end, begun + DAY, null]] }; }))).toEqual([]);
  });
});

describe("round SZ: what a step waits for", () => {
  it("is the step that leads to it, not one that every case has", () => {
    const table = tableOf(freight(4_000)), pairs = wholly(stepPairSlices(table)).map(({ from, to }) => `${table.names[from]} > ${table.names[to]}`);
    expect(pairs).toContain("Swab taken > Swab result in");
    expect(pairs.filter((pair) => pair.includes("Storage billed"))).toEqual([]);
  });
  it("whatever all cases go through meanwhile, always sooner than it", () => {
    const { roll } = rolls(3), table = tableOf(logOf(3_000, (at) => { const begun = START + at * 2 * HOUR, tested = roll() < 0.1; return { columns: {}, rows: [["Opened", begun, null], ...(tested ? [["Blood drawn", begun + HOUR, null] as Row] : []), ["Papers checked", begun + (1 + 2 * roll()) * DAY, null], ...(tested ? [["Laboratory answered", begun + (5 + 2 * roll()) * DAY, null] as Row] : []), ["Closed", begun + (8 + roll()) * DAY, null]] }; }));
    expect(wholly(stepPairSlices(table)).filter(({ to }) => table.names[to] === "Laboratory answered").map(({ from }) => table.names[from])).toEqual(["Blood drawn"]);
  });
  it("and none that is mostly over by then", () => {
    const turns = (over: number) => { const { roll } = rolls(5), table = tableOf(logOf(1_000, (at) => { const begun = START + at * HOUR, sooner = roll() < over; return { columns: {}, rows: [["o", begun, null], ["a", begun + 2 * HOUR, null], ["b", begun + (sooner ? 1 : 3) * HOUR, null]] }; })), at = (name: string) => table.names.indexOf(name); return wholly(stepsInTurn(table, [{ from: at("a"), to: at("b") }])).reversed(at("a"), at("b")); };
    expect([turns(0.7), turns(0.3)]).toEqual([true, false]);
  });
});

describe("round SZ: vans that queue in the afternoon only", { timeout: 120_000 }, () => {
  const queues = (factor: number) => { const { roll, pick } = rolls(13); return lines(findings(logOf(6_000, () => {
    const came = START + Math.floor(roll() * (DAYS - 3)) * DAY + (6 + 14 * roll()) * HOUR, hour = (came % DAY) / HOUR, put = came + about(came >= Date.UTC(2026, 5, 1) && hour >= 13 && hour < 17 ? 0.6 * factor : 0.6, roll) * HOUR;
    return { columns: { Van: pick(["1", "2", "3"]) }, rows: [["Called", came - about(20, roll) * HOUR, null], ["At the door", came, null], ["Put in", put, null], ["Signed for", put + HOUR * (0.1 + roll()), null]] };
  }))).filter((line) => line.startsWith("Since ")); };
  it("are told with their hours, though most are as quick as ever", () => { expect(queues(5)[0]).toMatch(/^Since Jun 2026 cases typically spend 2\.\d hours between “At the door” and “Put in” between 13:00 and 17:00, 30 minutes before\./); });
  it("and not where they wait a few minutes more", () => { expect(queues(1.3)).toEqual([]); });
});

describe("round SZ: a step that comes after another number of days", () => {
  /** Since the 180th day reminded after `now` days instead of `then`. */
  const told = (then: number, now: number, loose = 0) => {
    const { roll } = rolls(15), table = tableOf(logOf(1_800, (at) => { const day = Math.floor(at / 5), sent = START + day * DAY + (8 + 9 * roll()) * HOUR, writes = (Math.floor(sent / DAY) + (day < 182 ? then : now) + Math.floor(loose * roll())) * DAY + 7 * HOUR, pays = sent + about(14, roll) * DAY; return { columns: {}, rows: [["Invoice sent", sent, null], ...(writes < pays ? [["Reminded", writes, null] as Row] : []), ["Paid", pays, null]] }; }));
    const when = wholly(casePeriodSlices(table, UTC_CLOCK, (from, to) => (to - from) / 1000))!, step = table.names.indexOf("Reminded");
    const change = { deed: { kind: "through", step }, group: null, since: { since: "Apr 2026" }, at: 6, periods: when.periods.map(() => ({ usable: true })), cases: [900, 900], held: [300, 500], others: null } as unknown as ShareChange;
    return plainText(shareChangeSentence(wholly(withSetDelaysSlices([change], table, when, UTC_CLOCK))[0], table.names) as never);
  };
  it("says so", () => { expect(told(20, 10)).toBe("Since Apr 2026 56% of the cases go through “Reminded”, 33% before. It comes 10 days after “Invoice sent” since then, 20 before."); });
  it("and nothing where the number is the same, or none", () => { const plain = "Since Apr 2026 56% of the cases go through “Reminded”, 33% before."; expect(told(14, 14)).toBe(plain); expect(told(20, 10, 6)).toBe(plain); });
});

describe("round SZ: a file sorted by time, of what ships bring", () => {
  /** Five ships one after the other: their boxes are declared, unloaded and put on a few stacks while they lie there. */
  const rowsOf = () => { const { roll, pick } = rolls(2), rows: string[][] = []; for (let ship = 0; ship < 5; ship++) { const Line = ["Nord", "Sud", "Ost"][ship % 3], Port = ["Lima", "Pune", "Oslo", "Accra"][ship % 4], boxes = Array.from({ length: 40 }, () => [`MSKU${3_000_000 + Math.floor(roll() * 99_999)}`, pick(["Large", "Small"]), String(4_000 + Math.floor(roll() * 20_000))]); for (const [at, Event, Place] of [[0, "Landed", "Quay"], [60, "Taken off", "Quay"], [120, "Stacked", "Yard"]] as const) boxes.forEach(([box, size, weight], one) => rows.push([box, Event, new Date(START + (ship * 24 * 60 + at + one) * 60_000).toISOString().slice(0, 16).replace("T", " "), pick(["Ann", "Ben", "Cid"]), Place, Line, size, Port, weight])); } return rows; };
  it("is opened by its containers, not by the quay, the line or the port though their rows stand together", () => {
    const names = ["Container", "Event", "Event time", "Done by", "Location", "Shipping line", "Size", "Port of loading", "Weight kg"], rows = rowsOf();
    for (const size of [200, 600]) expect(guessCsvRoles(names, rows.slice(0, size))).toMatchObject({ caseColumn: "Container", activityColumn: "Event", timestampColumn: "Event time", resourceColumn: "Done by" });
  });
});
