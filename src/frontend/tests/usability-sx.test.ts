// Round SX: a parcel service's scans: which two steps belong together, a wait that became longer at night only, a step that came to lie in a wait, and what a step turned out to be by who did it, where and when.
import { beforeAll, describe, expect, it } from "vitest";
import { causeSentence, causeTable, combinedHead, type CombinedCause } from "../src/combined-causes";
import { eitherSteps, type EitherStep } from "../src/either-step";
import { casesOfLogSlices, type FlatCases } from "../src/flat-cases";
import { plainText } from "../src/log-parts";
import { countedLog } from "../src/ocel-in-short";
import { inShort, reportSections, type ReportFindings } from "../src/report";
import { reportFindingSlices, type ReportRequest } from "../src/report-findings";
import { wholly } from "../src/slices";
import { onlyPartedSlices } from "../src/step-between";
import { stepPairSlices } from "../src/step-spans";
import type { Trace } from "../src/types";

const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2025, 9, 1), DAYS = 365;

function rolls(seed: number) {
  const roll = () => { seed = seed + 0x6d2b79f5 | 0; let x = Math.imul(seed ^ seed >>> 15, 1 | seed); x = x + Math.imul(x ^ x >>> 7, 61 | x) ^ x; return ((x ^ x >>> 14) >>> 0) / 4_294_967_296; };
  return { roll, pick: <T,>(from: readonly T[]): T => from[Math.floor(roll() * from.length)], between: (low: number, high: number) => low + (high - low) * roll() };
}
interface Log { names: string[]; traces: Trace[]; }
type Row = [name: string, time: number, who: string | null, own?: Record<string, string>];

/** A log of cases given as rows; what stands on the case stands on each of its events. */
function logOf(size: number, rowsOf: (at: number) => { columns: Record<string, string>; rows: Row[] }): Log {
  const names: string[] = [], step = (name: string) => { const at = names.indexOf(name); return at < 0 ? names.push(name) - 1 : at; };
  const traces = Array.from({ length: size }, (_, id) => {
    const { columns, rows } = rowsOf(id);
    const events = rows.filter(([, at]) => at < START + DAYS * DAY).sort((a, b) => a[1] - b[1]).map(([name, at, resource, own]) => ({ activity: step(name), timestamp: new Date(Math.round(at / 1000) * 1000).toISOString(), ...(resource === null ? {} : { resource }), attributes: { ...columns, ...own } }));
    return { case_id: `P-${id}`, attributes: {}, events } as unknown as Trace;
  }).filter(({ events }) => events.length);
  return { names, traces };
}
const findings = ({ names, traces }: Log): ReportFindings => wholly(reportFindingSlices({ data: countedLog({ type: "cases", names, traces }), traces, working: { on: false, text: "" }, map: null, mapNote: null } as unknown as ReportRequest));
const lines = (found: ReportFindings): string[] => reportSections(found).flatMap(({ blocks }) => blocks.flatMap((block) => block.kind === "list" ? block.items.map((item) => plainText(Array.isArray(item) ? item : [item] as never)) : block.kind === "text" ? [plainText(block.text as never)] : []));
const firstPage = (found: ReportFindings): string[] => inShort(found).shown.map(({ text }) => plainText(text as never));
const tableOf = ({ names, traces }: Log): FlatCases => wholly(casesOfLogSlices(traces, names));
const hourOf = (time: number) => new Date(time).getUTCHours();
/** The next morning, between seven and ten. */
const morning = (time: number, roll: () => number) => (Math.floor(time / DAY) + 1) * DAY + (7 + 3 * roll()) * HOUR;

/** Parcels: one hub leaves those of the night lie since March; shops' customers are told the evening before since June; one carrier meets nobody late; one belt in one hub damages. */
function parcels(size: number, seed = 9): Log {
  const { roll, pick, between } = rolls(seed);
  return logOf(size, () => {
    const columns = { Sender: pick(["Shop", "Shop", "Office", "Private"]), Service: pick(["Normal", "Normal", "Quick"]) }, rows: Row[] = [], row = (name: string, time: number, who: string, Place: string) => { rows.push([name, time, who, { Place }]); return time; };
    const hub = pick(["Linz", "Graz", "Wels"]), depot = pick(["Nord", "West", "Ost"]), driver = pick(["Zip", "Hauser", "Brandt"]), taken = START + Math.floor(roll() * DAYS) * DAY + between(9, 19) * HOUR;
    row("Taken in", taken, "Van", depot);
    const came = row("Arrived at hub", taken + between(2, 12) * HOUR, "Gate", hub), night = hourOf(came) >= 21 || hourOf(came) < 3, belt = pick(["Belt 1", "Belt 2", "Belt 3"]);
    let on = row("Sorted", came + between(0.5, 3) * HOUR + (hub === "Linz" && night && came >= Date.UTC(2026, 2, 9) && roll() < 0.6 ? 17 * HOUR : 0), belt, hub);
    if (roll() < (hub === "Graz" && belt === "Belt 2" ? 0.16 : 0.01)) on = row("Wrapped again", row("Found broken", on + between(0.2, 2) * HOUR, belt, hub) + between(2, 12) * HOUR, "Wrapping desk", hub);
    const there = row("Arrived at depot", row("Left hub", on + between(1, 6) * HOUR, "Lorry", hub) + between(2, 8) * HOUR, "Gate", depot), told = columns.Sender === "Shop" && there >= Date.UTC(2026, 5, 1);
    for (let time = there, tries = 0; ; tries++) {
      const out = morning(time, roll);
      if (told && !tries) row("Customer told", out - between(9, 13) * HOUR, "Mailer", depot);
      const rung = row("Out for delivery", out, driver, depot) + between(0.5, 9.5) * HOUR;
      if (roll() >= 0.07 + (driver === "Zip" && hourOf(rung) >= 15 ? 0.3 : 0)) { row("Delivered", rung, driver, depot); break; }
      row("Nobody at home", rung, driver, depot);
      if (tries === 1 || roll() < 0.25) { row("Fetched", row("Left at shop", rung + between(1, 4) * HOUR, driver, depot) + between(4, 90) * HOUR, "Customer", depot); break; }
      time = rung;
    }
    return { columns, rows };
  });
}

describe("round SX: what is said of a parcel service's log", () => {
  let first: string[], all: string[], found: ReportFindings;
  beforeAll(() => { found = findings(parcels(12_000)); first = firstPage(found); all = lines(found); }, 180_000);
  it("tells the hub that leaves what comes at night, though half of its parcels are as quick as ever", () => {
    expect(first.find((line) => line.includes("Linz"))).toMatch(/^Since Mar 2026 cases with Place “Linz” typically spend 1\d hours between “Arrived at hub” and “Sorted” between 2\d:00 and \d:00, \d(?:\.\d)? hours before\./);
  });
  it("does not say that parcels go out sooner, or some later, since a message is sent meanwhile", () => {
    expect(all.some((line) => line.includes("Since Jun 2026") && line.includes("“Customer told”"))).toBe(true);
    expect(all.filter((line) => /“Arrived at depot” (?:and|to) “Out for delivery”/.test(line) && /Sender|Since/.test(line))).toEqual([]);
  });
  it("says at whose door nobody is at home, and when, once", () => {
    const told = all.filter((line) => line.startsWith("After “Out for delivery”"));
    expect(new Set(told).size).toBe(1);
    expect(told[0]).toMatch(/^After “Out for delivery” it is “Nobody at home” instead of “Delivered” in 3\d% of the cases by Zip between 15:00 and \d\d:00; with only one of the two in \d%\.$|^After “Out for delivery” it is “Nobody at home” instead of “Delivered” in 3\d% of the cases by Zip between 15:00 and \d\d:00; with only the first of the two in \d%, with only the second in \d%\.$/);
    expect(first).toContain(told[0]);
    expect(all.filter((line) => line.includes("“Nobody at home” comes next more often") || /Zip.*“Nobody at home” do it more than once/.test(line))).toEqual([]);
  });
  it("says which belt breaks parcels, and in which hub", () => {
    expect(all.find((line) => line.includes("“Found broken”") && line.includes("Belt 2"))).toMatch(/^1\d% of the cases with Place “Graz” on “[^”]+” where Belt 2 does “Sorted” go through “Found broken”(?: and “Wrapped again”)?; with only one of the two it is 1%\.$/);
    expect(first.some((line) => line.includes("Belt 2"))).toBe(true);
    expect(first.filter((line) => line.startsWith("6% of the cases with Place “Graz”"))).toEqual([]);
  });
  it("lists the cases that come to either, each of the two alone as well", () => {
    const item = found.combined!.find(({ comes }) => comes?.instead)!, names = found.data.activities.map(({ name }) => name), { rows } = causeTable([item], names, false), cells = Array.from(rows).map((row) => Array.from(row as unknown[]));
    expect(cells.map(([words, step]) => [String(words).replace(/\d+:00 and \d+:00/, "…"), step])).toEqual([["cases by Zip between … at “Delivered” or “Nobody at home”", "Nobody at home instead of Delivered"], ["others by Zip", "Nobody at home instead of Delivered"], ["others between …", "Nobody at home instead of Delivered"]]);
    expect(item.ids.length).toBe(item.comes!.cases);
  });
});

describe("round SX: a step and its other end", () => {
  // “Left at shop” shares its first word with “Left hub”: one case in twenty comes to it.
  const pairs = (share: number) => { const { roll, between } = rolls(4); return wholly(stepPairSlices(tableOf(logOf(2000, () => { let time = START + roll() * 300 * DAY; const on = (low: number, high: number) => time += between(low, high) * HOUR; const rows: Row[] = [["Taken in", time, null], ["Arrived at hub", on(2, 9), null], ["Left hub", on(1, 9), null], ["Arrived at depot", on(2, 8), null], ["Out for delivery", on(9, 20), null], [...["Delivered", on(1, 9), null] as Row]]; if (roll() < share) rows.push(["Left at shop", on(1, 3), null]); return { columns: {}, rows }; })))).map(({ from, to }) => [from, to]); };
  it("are no pair for a word they share, as one in between has another end in few cases", () => { expect(pairs(0.05)).toEqual([]); });
});

describe("round SX: a wait that something else has come to lie in", () => {
  /** Cases that go from 1 to 3; `between` says whether 2 lies there, and how many hours the whole takes. */
  const parted = (of: (side: number, roll: () => number) => [lies: boolean, hours: number], gap: number, size = 400) => {
    const { roll } = rolls(2), table = tableOf(logOf(size, (at) => { const begun = START + at * HOUR, [lies, hours] = of(at % 2, roll); return { columns: {}, rows: [["a", begun, null], ["b", begun + HOUR, null], ...(lies ? [["c", begun + (1 + hours / 2) * HOUR, null] as Row] : []), ["d", begun + (1 + hours) * HOUR, null]] }; })), at = (name: string) => table.names.indexOf(name);
    return wholly(onlyPartedSlices(table, at("b"), at("d"), (index) => index % 2, gap * 3600, (from, to) => (to - from) / 1000));
  };
  // Those that take 20 hours have the step in between: without them 5 are left.
  it("is no other wait where the whole takes as long", () => { expect(parted((side, roll) => roll() < 0.6 ? [side === 1, 20] : [false, 5], -15)).toBe(true); });
  it("but is one where the whole takes less as well", () => { expect(parted((side, roll) => roll() < 0.6 ? [side === 1, side ? 6 : 20] : [false, 5], -15)).toBe(false); });
  it("or where as many have it on both sides", () => { expect(parted((_, roll) => roll() < 0.6 ? [true, 20] : [false, 5], -15)).toBe(false); });
  it("or where there are few cases", () => { expect(parted((side, roll) => roll() < 0.6 ? [side === 1, 20] : [false, 5], -15, 40)).toBe(false); });
});

/** Visits: booked, then done or in vain, and booked again; `vain` says how likely, `who` who does which. */
function visits(size: number, vain: (technician: string, hour: number, slot: string) => number, { who = (one) => one, own: given = true, later = 0, before = false, firm = false }: { who?: (one: string, failed: boolean) => string | null; own?: boolean; later?: number; before?: boolean; /** One technician for the whole case, as a column of it. */ firm?: boolean } = {}): Log {
  const { roll, pick, between } = rolls(14);
  return logOf(size, (at) => {
    const all = ["Ana", "Ben", "Cid", "Dora", "Eli"], always = pick(all), columns = { Region: pick(["Coast", "Hills", "Town"]), ...(firm ? { Firm: always } : {}) }, began = START + (at / size) * 300 * DAY, rows: Row[] = [["Ordered", began, who("Web", false)]];
    for (let time = began, tries = 0; tries < 4; tries++) {
      const Technician = firm ? always : pick(all), Slot = pick(["Morning", "Afternoon"]), booked = time + between(1, 5) * HOUR, seen = (Math.floor(booked / DAY) + 2) * DAY + (Slot === "Morning" ? between(8, 12) : between(13, 17)) * HOUR, failed = roll() < vain(Technician, hourOf(seen), Slot);
      rows.push(["Booked", booked, who("Desk", false), before ? { Technician, Slot } : {}]);
      time = seen + (failed ? later : 0) * HOUR;
      rows.push([failed ? "In vain" : "Fitted", time, who(Technician, failed), given ? { ...(firm ? {} : { Technician }), Slot } : {}]);
      if (!failed) { rows.push(["Closed", time + between(20, 40) * HOUR, who("Desk", false)]); break; }
    }
    return { columns, rows };
  });
}
const either = (log: Log): string[][] => { const table = tableOf(log); return wholly(eitherSteps(log.traces, table, ["Technician", "Slot"])).map(({ from, usual, rarer }: EitherStep) => [table.names[from], table.names[usual], table.names[rarer]]); };

describe("round SX: two steps that are one visit", () => {
  const some = () => 0.1, nobody = () => null, fork = [["Booked", "Fitted", "In vain"]];
  it("are done by the same people", () => { expect(either(visits(3000, some))).toEqual(fork); });
  it("and not where each has people of its own", () => { expect(either(visits(3000, some, { who: (one, failed) => failed ? one < "C" ? "Complaints" : "Returns" : one }))).toEqual([]); });
  it("nor where it is all one's work", () => { expect(either(visits(3000, some, { who: () => "System" }))).toEqual([]); });
  it("nor where a single one does all of them that are the rarer", () => { expect(either(visits(3000, (one) => one === "Ana" ? 0.4 : 0, {}))).toEqual([]); });
  it("have the same column where nobody is named, that the step before lacks", () => {
    expect(either(visits(3000, some, { who: nobody }))).toEqual(fork);
    expect(either(visits(3000, some, { who: nobody, own: false }))).toEqual([]);
    expect(either(visits(3000, some, { who: nobody, before: true }))).toEqual([]);
  });
  it("come as soon as each other after the step before", () => { expect(either(visits(3000, some, { later: 200 }))).toEqual([]); });
  it("and the rarer of them is not next to nothing", () => { expect(either(visits(3000, () => 0.008))).toEqual([]); expect(either(visits(12_000, () => 0.008))).toEqual([]); });
  /** Checked by one of four, with one of these outcomes; `after`: the steps it may come after. */
  const checked = (outcomes: readonly string[], after = ["Sent in"]) => { const { roll, pick, between } = rolls(5); return either(logOf(3000, (at) => { const sent = START + at * HOUR, rows: Row[] = [["Opened", sent, "Desk"], [pick(after), sent + HOUR, "Desk"], [roll() < 0.1 ? "Refused" : pick(outcomes), sent + between(2, 20) * HOUR, pick(["Ana", "Ben", "Cid", "Dora"])], ["Closed", sent + 30 * HOUR, "Desk"]]; return { columns: {}, rows }; })); };
  it("have a usual one", () => { expect(checked(["Passed"])).toEqual([["Sent in", "Passed", "Refused"]]); expect(checked(["Passed", "Passed to Ulm", "Passed to Gera"])).toEqual([]); });
  it("are told after one step only", () => { expect(checked(["Passed"], ["Sent in", "Brought in"])).toHaveLength(1); });
});

describe("round SX: whose visits are in vain, and when", () => {
  const told = (log: Log) => lines(findings(log)).filter((line) => line.startsWith("After “Booked” it is"));
  it("is said by two columns of the visit where nobody is named", () => {
    const [line] = told(visits(6000, (one, _, slot) => one === "Cid" && slot === "Afternoon" ? 0.4 : 0.05, { who: () => null }));
    expect(line).toMatch(/^After “Booked” it is “In vain” instead of “Fitted” in (?:3[5-9]|4\d)% of the cases with Slot “Afternoon” and Technician “Cid”; with only (?:one of the two in \d%|the first of the two in \d%, with only the second in \d%)\.$/);
  }, 120_000);
  it("is said once of a firm, and not that its cases have more than one in vain", () => {
    const all = lines(findings(visits(9000, (one, hour) => one === "Cid" && hour >= 13 ? 0.5 : 0.08, { firm: true, who: () => null })));
    expect(all.find((line) => line.startsWith("After “Booked” it is"))).toMatch(/^After “Booked” it is “In vain” instead of “Fitted” in (?:4[5-9]|5\d)% of the cases with .*Firm “Cid”/);
    expect(all.filter((line) => /Firm “Cid”.*more than once/.test(line))).toEqual([]);
  }, 120_000);
  it("is said by the day of the visit, not by the one the order came on", () => {
    const friday = visits(9000, () => 0.05);
    for (const { events } of friday.traces) events.forEach((event, at) => { const name = friday.names[event.activity], own = event.attributes as Record<string, string>; if (name === "Fitted" && own.Technician === "Cid" && new Date(event.timestamp).getUTCDay() === 5 && at % 2 === 0 && Number(event.timestamp.slice(17, 19)) % 2) event.activity = friday.names.indexOf("In vain"); });
    const [line] = told(friday);
    expect(line).toMatch(/Cid.* on a Friday; |on a Friday.*Cid/);
    expect(line).not.toContain("start on a");
  }, 120_000);
  it("and not where it is one in ten of everybody's", () => { expect(told(visits(6000, () => 0.1))).toEqual([]); }, 120_000);
});

describe("round SX: who did one step and where another was done", () => {
  it("are no reason for what had happened before the later one", () => {
    // What is found wet on its arrival in Graz is given to Belt 2.
    const { roll, pick, between } = rolls(31), log = logOf(8000, (at) => {
      const came = START + at * HOUR, Place = pick(["Graz", "Linz", "Wels"]), wet = roll() < (Place === "Graz" ? 0.12 : 0.02), rows: Row[] = [["Taken in", came - 5 * HOUR, "Van"], ["Arrived", came, "Gate", { Place }]];
      if (wet) rows.push(["Found wet", came + HOUR, "Gate", { Place }]);
      rows.push(["Sorted", came + between(2, 5) * HOUR, wet && Place === "Graz" && roll() < 0.9 ? "Belt 2" : pick(["Belt 1", "Belt 2", "Belt 3"]), { Place }], ["Left", came + between(6, 9) * HOUR, "Lorry", { Place: pick(["Graz", "Linz", "Wels"]) }]);
      return { columns: {}, rows };
    });
    expect(lines(findings(log)).filter((line) => line.includes("where Belt 2 does “Sorted”") && line.includes("“Found wet”"))).toEqual([]);
  }, 120_000);
});

describe("round SX: the words for a step that is one of two", () => {
  const names = ["Booked", "Fitted", "In vain"], item = (causes: CombinedCause["causes"], alone = true): CombinedCause => ({ causes, ids: Int32Array.of(1), comes: { step: 2, instead: { of: 1, from: 0 }, cases: 100, held: 40, others: 1000, othersHeld: 50, ...(alone ? { alone: [{ cases: 200, held: 20 }, { cases: 300, held: 15 }] as const } : {}) } }) as unknown as CombinedCause, said = (one: CombinedCause) => plainText(causeSentence(one, names, String));
  const cid = { kind: "who", name: "Cid", step: 1, or: 2 } as const, slot = { kind: "on", key: "Slot", words: "“Afternoon”", step: 1, or: 2 } as const, region = { kind: "value", key: "Region", words: "“Coast”" } as const;
  it("name who first, and the shares in the order of the words", () => {
    expect(said(item([cid, slot] as never))).toBe("After “Booked” it is “In vain” instead of “Fitted” in 40% of the cases by Cid with Slot “Afternoon”; with only the first of the two in 10%, with only the second in 5%.");
    expect(said(item([slot, cid] as never))).toBe("After “Booked” it is “In vain” instead of “Fitted” in 40% of the cases by Cid with Slot “Afternoon”; with only the first of the two in 5%, with only the second in 10%.");
    expect(said(item([region, slot] as never))).toContain("in 40% of the cases with Region “Coast” and Slot “Afternoon”; ");
  });
  it("say what it is for the others where there is one thing alone, in the sentence and above it", () => {
    expect(said(item([cid] as never, false))).toBe("After “Booked” it is “In vain” instead of “Fitted” in 40% of the cases by Cid, in 5% of the others.");
    expect(combinedHead([item([cid] as never, false)])).toBe("Where a step ends otherwise");
  });
});
