// Round LM-C330: what eight exports not looked at before showed: a town hall's queue tickets, identity checks, disputes, a landlord's empty homes, a
// parliament's bills, a harbour's port calls, messages between energy companies and a robot platform's queue items.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns, compareMedians, waitStandOutSlices } from "../src/attribute-breakdown";
import { csvHeaderNames, csvRecords } from "../src/app-logic";
import { calendarSeconds } from "../src/calendar-seconds";
import { endGrouping, type Grouping } from "../src/case-groups";
import { guessedCaseBeside } from "../src/csv-case-join";
import { plannedColumnName } from "../src/csv-column-guess";
import { fileWithStepTexts } from "../src/csv-step-texts";
import { casesOfLogSlices } from "../src/flat-cases";
import { endBoardSentences, endBoardSlices } from "../src/how-they-end";
import { kindWaySlices } from "../src/kind-ways";
import { leastOfWaits } from "../src/least-gap";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { inShort } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { ownersAsNamed } from "../src/owner-key";
import { logCasesSlices } from "../src/over-time";
import { namesCases } from "../src/restarted-numbers";
import { wholly } from "../src/slices";
import { stepOutcomeSlices } from "../src/step-outcomes";
import type { Trace } from "../src/types";
/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR, MONDAY = Date.UTC(2025, 0, 6);

interface Step { step: number; at: number; who?: string }
const trace = (id: number, steps: readonly Step[], attributes: Record<string, string> = {}) => ({ case_id: `C${id}`, attributes: {}, events: steps.map(({ step, at, who }) => ({ activity: step, resource: who ?? null, timestamp: new Date(at).toISOString(), attributes })) }) as unknown as Trace;

/** What is found out about a log. */
function foundIn(names: readonly string[], traces: readonly Trace[]) {
  const counts = names.map(() => [0, 0, 0]), edges = new Map<string, { source: number; target: number; count: number }>(), variants = new Map<string, { count: number; activities: number[] }>(), people = new Map<string, number>();
  for (const { events } of traces) {
    const steps = events.map(({ activity }) => activity as unknown as number), key = steps.join();
    for (const { resource } of events) if (resource) people.set(resource, (people.get(resource) ?? 0) + 1);
    steps.forEach((step, at) => {
      counts[step][0]++; if (!at) counts[step][1]++; if (at === steps.length - 1) { counts[step][2]++; return; }
      const way = `${step},${steps[at + 1]}`, edge = edges.get(way);
      if (edge) edge.count++; else edges.set(way, { source: step, target: steps[at + 1], count: 1 });
    });
    const variant = variants.get(key);
    if (variant) variant.count++; else variants.set(key, { count: 1, activities: steps });
  }
  const data = { dataset: "log", activities: names.map((name, at) => ({ name, count: counts[at][0], start_count: counts[at][1], end_count: counts[at][2] })), edges: [...edges.values()], trace_count: traces.length, event_count: traces.reduce((all, { events }) => all + events.length, 0),
    variants: [...variants.values()].sort((a, b) => b.count - a.count), resources: { resources: [...people].map(([name, event_count]) => ({ name, event_count })) } };
  return wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never));
}
const shortLines = (names: readonly string[], traces: readonly Trace[]) => inShort(foundIn(names, traces)).shown.map(({ text }) => plainText(text as never));

describe("round LM-C330: a ship's estimated times", () => {
  it("are plans, whatever they are of", () => {
    for (const name of ["ETA", "ETB", "ETC", "ETD", "ETS", "ETA Pilot Station", "etb_berth"]) expect([name, plannedColumnName(name)]).toEqual([name, true]);
  });
  it("but not that one was changed, or a word that ends so", () => {
    for (const name of ["ETA updated", "ETA changed", "ETA sent", "ATB", "Asset", "Budget", "Beta tested"]) expect([name, plannedColumnName(name)]).toEqual([name, false]);
  });
});

describe("round LM-C330: a short wait that is many times as long", () => {
  const waits = (typical: number, count: number) => Float64Array.from({ length: count }, (_, at) => typical * (0.8 + 0.4 * at / count));
  const compared = (own: number, others: number, least: number) => { const part = waits(own, 60), all = Float64Array.from([...part, ...waits(others, 300)]).sort(); return compareMedians(all, part, leastOfWaits(least)); };
  it("is told from a third of the least difference on", () => {
    expect(compared(48, 4, 60)).toMatchObject({ cases: 60, others: 300 });
    expect(compared(18, 2, 60)).toBeNull();
  });
  it("as the card that takes 48 seconds at one charging site, of sessions of hours", () => {
    const log = (slow: number) => { const next = dice(13); return Array.from({ length: 400 }, (_, id) => { const start = MONDAY + id * HOUR, site = ["Harbour", "Mall", "Station", "Park"][id % 4], card = start + 1000 * (site === "Harbour" ? slow : 4) * (0.7 + 0.6 * next());
      return trace(id, [{ step: 0, at: start }, { step: 1, at: card }, { step: 2, at: card + (20 + 10 * next()) * MINUTE }], { site }); }); };
    const waits = (traces: Trace[]) => wholly(waitStandOutSlices(traces, attributeBreakdowns(traces), ["Plugged in", "Card accepted", "Left"])).map(({ label }) => label);
    expect(waits(log(48))).toEqual(["site “Harbour”"]);
    expect(waits(log(12))).toEqual([]);
  });
  it("but not where it is only a few times as long, or the times are whole minutes", () => {
    expect(compared(48, 12, 60)).toBeNull();
    expect(compared(480, 40, 600)).toBeNull();
    expect(compared(80, 12, 60)).not.toBeNull();
  });
});

describe("round LM-C330: a cost that is so much for each week", () => {
  const homes = (cost: (rent: number, weeks: number, luck: number) => number) => { const next = dice(5); return Array.from({ length: 400 }, (_, id) => {
    const rent = 80 + Math.round(120 * next()), days = 10 + 60 * next(), start = MONDAY + id * 6 * HOUR;
    return trace(id, [{ step: 0, at: start }, { step: 1, at: start + days * DAY }], { "Weekly Rent": String(rent), "Rent Loss": cost(rent, days / 7, next()).toFixed(2) });
  }); };
  const restates = (traces: readonly Trace[]) => Object.fromEntries(attributeBreakdowns(traces).map(({ key, restates: what }) => [key, what]));
  it("says how long the case took", () => {
    const said = restates(homes((rent, weeks) => rent * weeks));
    expect(said["Rent Loss"]).toBe("duration");
    expect(said["Weekly Rent"]).toBeUndefined();
  });
  it("and one that has nothing to do with it does not", () => expect(restates(homes((_, __, luck) => 100 + 900 * luck))["Rent Loss"]).toBeUndefined());
});

describe("round LM-C330: names in steps that are not too many", () => {
  const PARTS = ["Finance", "Judiciary", "Health", "Housing", "Transport", "Education", "Labor", "Energy"].map((name) => `${name} Committee`);
  const read = async (line: (at: number, part: string, bill: number) => string) => {
    const csv = `Bill,Date,Action\n${Array.from({ length: 600 }, (_, at) => `HB ${at >> 2},${new Date(MONDAY + at * HOUR).toISOString()},"${line(at % 4, PARTS[(at >> 2) % 8], at >> 2)}"`).join("\n")}\n`;
    const file = await fileWithStepTexts(new File([csv], "bills.csv"), csv.slice(0, 1 << 16), csv.length > 1 << 16);
    if (!file) return null;
    const [names, ...rows] = csvRecords(await file.text(), false, Number.POSITIVE_INFINITY).map((record) => csvHeaderNames(record, ","));
    return { names, rows, at: (name: string) => names.indexOf(name) };
  };
  it("are left out, and stand in a column of their own", async () => {
    const found = await read((at, part, bill) => ["Introduced", `Referred to ${part}`, `Reported favorably by ${part} with ${bill % 5 + 1} amendment(s)`, `Third Reading, Passed (${60 + bill % 40}-${bill % 37})`][at]);
    expect(found?.names).toEqual(expect.arrayContaining(["Action", "Action (step)", "Action (name)"]));
    expect(new Set(found!.rows.map((row) => row[found!.at("Action (step)")])).size).toBe(4);
    expect(found!.rows[1][found!.at("Action (name)")]).toBe("Finance Committee");
    expect(found!.rows[0][found!.at("Action (name)")]).toBe("");
  });
  it("and texts that name nobody stay as they are", async () => expect(await read((at) => ["Introduced", "Referred", "Reported favorably", "Third Reading"][at])).toBeNull());
});

describe("round LM-C330: tickets that two branches number from 1 each morning", () => {
  const names = ["Ticket No", "Branch", "Event", "Time"], WAY = ["Ticket issued", "Called", "Serving started", "Serving finished"], stamp = (time: number) => new Date(time).toISOString().slice(0, 19).replace("T", " ");
  const tickets = (branches: readonly string[]) => Array.from({ length: 12 }, (_, day) => Array.from({ length: 30 }, (__, number) => branches.flatMap((branch, place) => WAY.map((step, at) => [`A${String(number + 1).padStart(3, "0")}`, branch, step, stamp(MONDAY + day * DAY + (9 * 60 + number * 12 + place * 2 + at * 5) * MINUTE)]))).flat()).flat().sort((a, b) => a[3].localeCompare(b[3]));
  const beside = (rows: string[][], pause?: number) => guessedCaseBeside(new File([[names, ...rows].map((row) => row.join(",")).join("\n")], "queue.csv"), ",", names, rows.slice(0, 200), { caseColumn: "Ticket No", activityColumn: "Event" }, { time: "Time" } as never, pause);
  it("are kept apart by the branch, on each day", async () => expect(await beside(tickets(["North", "South"]), 480)).toBe("Branch"));
  it("also where one of them has far fewer", async () => expect(await beside(tickets(["North", "South"]).filter(([number, branch]) => branch === "North" || Number(number.slice(1)) <= 13), 480)).toBe("Branch"));
  it("and one branch's are not", async () => expect(await beside(tickets(["North"]), 480)).toBeNull());
  it("the ticket's number is no reason for anything there either", () => {
    const traces = (name: (number: string) => string) => Array.from({ length: 12 }, (_, day) => Array.from({ length: 20 + 4 * day }, (__, number) => number + 1)).flat().map((given, id) => { const number = `A${String(given).padStart(3, "0")}`; return { ...trace(id, [{ step: 0, at: MONDAY + id * HOUR }], { Ticket: number, Joined: `${number} · South`, Branch: "South" }), case_id: `${name(number)} 2025-01-${String(id % 28 + 1).padStart(2, "0")} 09:${String(id % 60).padStart(2, "0")}` }; });
    const joined = traces((number) => `${number} · South`);
    expect([namesCases(joined, "Ticket"), namesCases(joined, "Joined"), namesCases(joined, "Branch")]).toEqual([true, true, false]);
    expect(namesCases(traces((number) => `B${number}`), "Ticket")).toBe(false);
  });
});

describe("round LM-C330: a step that says the value itself", () => {
  const next = (steps: readonly string[]) => { const traces = Array.from({ length: 400 }, (_, id) => { const house = id % 2 === 0, start = MONDAY + id * HOUR; const bill = trace(id, [0, 1, house && id % 10 ? 2 : 3, 4].map((step, at) => ({ step, at: start + at * DAY })));
    return { ...bill, events: bill.events.map((event, at) => ({ ...event, attributes: { Chamber: at === 1 ? house ? "House" : "Senate" : "Governor" } })) } as unknown as Trace; });
    return wholly(stepOutcomeSlices(traces, wholly(casesOfLogSlices(traces, [...steps])), attributeBreakdowns(traces))).filter(({ next: comes }) => comes).map(({ value }) => value); };
  it("follows from it, and is not told", () => expect(next(["Introduced", "Passed", "Received from House", "Received from Senate", "Signed"])).toEqual([]));
  it("another step is", () => expect(next(["Introduced", "Passed", "Amended", "Withdrawn", "Signed"]).length).toBeGreaterThan(0));
});

describe("round LM-C330: whom an end is held against", () => {
  const NAMES = ["New", "Retried", "Successful", "Failed"], items = (reasonsOfAll: boolean) => { const dies = dice(7); return Array.from({ length: 1000 }, (_, id) => {
    const luck = dies(), start = MONDAY + id * HOUR, kind = luck < 0.2 ? "Element not found" : luck < 0.3 ? "Vendor blocked" : reasonsOfAll ? "No reason given" : "", steps = kind === "Vendor blocked" ? [0, luck < 0.28 ? 3 : 2] : kind === "Element not found" ? [0, 1, luck < 0.02 ? 3 : 2] : [0, 2];
    return trace(id, steps.map((step, at) => ({ step, at: start + at * (10 + 5 * dies()) * MINUTE })), kind ? { "Exception Reason": kind } : {});
  }); };
  it("is said where most cases have no value there", () => {
    const line = shortLines(NAMES, items(false)).find((text) => /of the others with/.test(text));
    expect(line).toMatch(/of the others with an Exception Reason/);
  });
  it("also in the overview of how the cases end", () => {
    const told = (filled: boolean) => { const log = wholly(casesOfLogSlices(items(filled) as Trace[], NAMES)), running = new Uint8Array(1000), kinds = ["Element not found", "Vendor blocked", filled ? "No reason given" : "\u0000none"], of = items(filled).map(({ events }) => kinds.indexOf(((events[0] as unknown as { attributes: Record<string, string> }).attributes)["Exception Reason"] ?? "\u0000none"));
      const reasons = { id: "event:Exception Reason", label: "Exception Reason", groups: kinds.map((id) => ({ id, name: { short: id, words: `cases with Exception Reason “${id}”` }, holds: (index: number) => kinds[of[index]] === id })), column: true } as unknown as Grouping;
      return endBoardSentences(wholly(endBoardSlices(log, running, endGrouping(log, running)!, [reasons], UTC_CLOCK, calendarSeconds)), log.names).map((line) => plainText(line as never)).join("\n"); };
    expect(told(false)).toMatch(/of the others with an Exception Reason/);
    expect(told(true)).toMatch(/of the others(?! with)/);
  });
  it("nor does such a column part a log in several processes", () => {
    const kinds = (filled: boolean) => { const traces = Array.from({ length: 900 }, (_, id) => { const kind = id % 9; return trace(id, [0, kind === 0 ? 1 : kind === 1 || !filled ? 2 : 3].map((step, at) => ({ step, at: MONDAY + (id + at) * HOUR })), kind < 2 || filled ? { Reason: ["Vendor blocked", "Element not found", "Paper copy"][Math.min(kind, 2)] } : {}); });
      return wholly(kindWaySlices(wholly(logCasesSlices(traces, ["New", "Failed", "Successful", "Kept"], null)))); };
    expect(kinds(true)?.label).toBe("Reason");
    expect(kinds(false)).toBeNull();
  });
  it("and needs no words where all have one", () => expect(shortLines(NAMES, items(true)).join("\n")).not.toMatch(/of the others with an? /));
});

describe("round LM-C330: a contractor whose works take longer is told once", () => {
  const NAMES = ["Keys received", "Works ordered", "Works completed", "Offer made", "Tenancy start"], FIRMS = ["Alder Ltd", "Birch & Co", "Cedar Ltd", "Dale Ltd"];
  const homes = () => { const next = dice(11); return Array.from({ length: 400 }, (_, id) => {
    const start = MONDAY + id * 12 * HOUR, firm = FIRMS[Math.floor(next() * 4)], days = (typical: number) => typical * (0.6 + 0.8 * next()) * DAY, ordered = start + days(4), done = ordered + days(firm === FIRMS[1] ? 24 : 9), offer = done + days(9);
    return trace(id, [{ step: 0, at: start, who: "Lettings" }, { step: 1, at: ordered, who: "Lettings" }, { step: 2, at: done, who: firm }, { step: 3, at: offer, who: "Lettings" }, { step: 4, at: offer + days(9), who: "Lettings" }], { Contractor: firm });
  }); };
  it("with where its cases wait", () => {
    const of = shortLines(NAMES, homes()).filter((line) => /Birch & Co/.test(line));
    expect(of).toHaveLength(1);
    expect(of[0]).toMatch(/^Cases with Contractor “Birch & Co” take longer: .* Most of that is the wait from “Works ordered” to “Works completed”/);
  });
  it("also where that column is who does the work", () => {
    ownersAsNamed("Contractor");
    try { expect(shortLines(NAMES, homes()).filter((line) => /Birch & Co/.test(line))).toHaveLength(1); } finally { ownersAsNamed(undefined); }
  });
});
