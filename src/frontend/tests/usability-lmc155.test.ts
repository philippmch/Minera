// Round LM-C155: JSON Lines too large to be held are read record by record, by the same rules as small ones; and what "In
// short" said of a team that took on a new step, of where some cases stop, and of the one person who does something less often.
import { describe, expect, it } from "vitest";

import { attributeBreakdowns, type WaitStandOut } from "../src/attribute-breakdown";
import { calendarSeconds } from "../src/calendar-seconds";
import { endGrouping, type Grouping } from "../src/case-groups";
import { STOPPED } from "../src/case-target";
import { combinedLogFile, combinedLogOf } from "../src/combined-log";
import { handsNextSlices } from "../src/hands-next";
import { endBoardSentences, endBoardSlices } from "../src/how-they-end";
import { UTC_CLOCK } from "../src/log-clock";
import { logChangeSlices } from "../src/log-changes";
import { plainText } from "../src/log-parts";
import { logCasesSlices, periodOverviewSlices } from "../src/over-time";
import { longestHeld } from "../src/report";
import { wholly } from "../src/slices";
import type { Trace } from "../src/types";

const nodeModule = (name: string): Promise<unknown> => import(/* @vite-ignore */ name);
const { gzipSync } = await nodeModule("node:zlib") as { gzipSync(bytes: Uint8Array): Uint8Array<ArrayBuffer> };

type Step = [id: string, step: string, time: string, user: string, status: string];
/** Twelve requests of three steps, two days apart; what an export of the day `until` says of them, all or those touched after `from`. */
const exported = (until: number, from = 0, prefix = "R"): Step[] => Array.from({ length: 12 }, (_, index) => index).flatMap((index) => {
  const steps = ([["Logged", index * 2 + 1], ["Assigned", index * 2 + 3], ["Closed", index * 2 + 6]] as [string, number][]).filter(([, day]) => day <= until);
  return steps.some(([, day]) => day > from) ? steps.map(([step, day]): Step => [`${prefix}-${100 + index}`, step, `2026-03-${String(day).padStart(2, "0")}T09:00:00`, "Ann", steps.length === 3 ? "Closed" : "In progress"]) : [];
});
const records = (rows: readonly Step[]) => rows.map(([request, event, time, user, status]) => ({ request, event, time, user, status }));
const tickets = (rows: readonly Step[]) => [...new Set(rows.map(([id]) => id))].map((id) => rows.filter((row) => row[0] === id)).map((steps) => ({ id: steps[0][0], status: steps[0][4], history: steps.map(([, action, at, by]) => ({ action, at, by })) }));
/** Larger than what is held (16 MiB): long texts on the records, as mails and payloads make them. */
const lines = (name: string, items: readonly object[], large = true) => {
  const text = "x".repeat(large ? Math.ceil((17 << 20) / items.length) : 1);
  return new File(items.map((item) => `${JSON.stringify({ ...item, body: text })}\n`), name);
};
const together = async (...files: File[]) => {
  const log = await combinedLogFile(files), text = await log.text();
  return { log, info: combinedLogOf(log)!, steps: text.match(/2026-03-\d\dT09:00:00/g)?.length, text };
};

describe("round LM-C155: large JSON Lines", () => {
  it("have each step of a request once, a record a step", async () => {
    const { steps, text, info } = await together(lines("a.jsonl", records(exported(14))), lines("b.jsonl", records(exported(31, 14))));
    expect(steps).toBe(36);
    expect(text).not.toContain("In progress");
    expect(info).toMatchObject({ versions: 2, files: [{ name: "a.jsonl", rows: exported(14).length }, { name: "b.jsonl", rows: exported(31, 14).length }] });
  });
  it("have a ticket with its history once, also beside a small file", async () => {
    for (const large of [true, false]) {
      const { steps, text, info } = await together(lines("a.jsonl", tickets(exported(14)), large), lines("b.jsonl", tickets(exported(31, 14))));
      expect(steps).toBe(36);
      expect(text).not.toContain("In progress");
      expect(info.versions).toBe(2);
    }
  });
  it("have a record that two files spell alike once, and count it", async () => {
    const all = records(exported(31)).map((record) => ({ ...record, body: "x".repeat(500_000) })), file = (name: string, items: readonly object[]) => new File(items.map((item) => `${JSON.stringify(item)}\n`), name);
    const { steps, info } = await together(file("a.jsonl", all), file("b.jsonl", all.slice(0, 5)));
    expect(steps).toBe(36);
    expect(info.duplicates).toBe(5);
  });
  it("keep every record of other cases, packed or not, and one cut short is passed over", async () => {
    const other = lines("b.jsonl", records(exported(31, 0, "S"))), packed = new File([gzipSync(new Uint8Array(await other.arrayBuffer()))], "b.jsonl.gz");
    for (const second of [other, packed]) {
      const { steps, info } = await together(new File([lines("a.jsonl", records(exported(31))), '{"request":"R-9'], "a.jsonl"), second);
      expect(steps).toBe(72);
      expect(info).toMatchObject({ duplicates: 0 });
      expect(info.versions).toBeUndefined();
    }
  });
});

const DAY = 86_400_000, START = Date.UTC(2026, 5, 1);
/** Numbers that look random and are the same in every run. */
const chance = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
const caseOf = (index: number, start: number, steps: readonly [activity: number, day: number, who: string][]): Trace => ({ case_id: `C-${index}`, attributes: {},
  events: steps.map(([activity, day, resource]) => ({ activity, resource, timestamp: new Date(start + day * DAY).toISOString(), attributes: {} })) }) as unknown as Trace;

describe("round LM-C155: a team that takes on another step", () => {
  const names = ["Registered", "Checked", "Photo looked at", "Refused", "Refunded"];
  /** 900 returns in 90 days. The service refuses some; from day 45 on it looks at the photos of a third as well (`fresh`), or takes three days longer to refuse (`slow`). */
  const returns = (kind: "fresh" | "slow"): Trace[] => { const any = chance(3); return Array.from({ length: 900 }, (_, index) => {
    const late = index >= 450, refused = any() < 0.25, photo = kind === "fresh" && late && any() < 0.35, day = 2 + any(), wait = refused ? 1 + (kind === "slow" && late ? 3 : 0) : 2;
    return caseOf(index, START + index * DAY / 10, [[0, 0, "Shop"], [1, day, "Store"], ...(photo ? [[2, day + 3, "Service"] as [number, number, string]] : []), refused ? [3, day + (photo ? 3 : 0) + wait + any(), "Service"] : [4, day + (photo ? 3 : 0) + wait + any(), "Accounts"]]);
  }); };
  const parts = (traces: Trace[]) => { const cases = wholly(logCasesSlices(traces, names)); return wholly(logChangeSlices(traces, cases, attributeBreakdowns(traces), UTC_CLOCK, calendarSeconds, [], [], null, wholly(periodOverviewSlices(cases, UTC_CLOCK, calendarSeconds)))); };
  it("is not said to have become slower", () => {
    const { parts: slower, times } = parts(returns("fresh"));
    expect([...slower, ...times].filter(({ group }) => group?.id === "Service")).toEqual([]);
  });
  it("is told where it does the same work and takes longer", () => {
    const { parts: slower, times } = parts(returns("slow"));
    expect([...slower.map(({ group }) => group.id), ...times.map(({ value }) => value.kind === "time" ? names[value.to] : "")]).toEqual(["through:Refused", "Refused"]);
  });
});

describe("round LM-C155: where some cases stop", () => {
  it("is no other end where the others stop as often elsewhere", () => {
    // Children with a brother at the school need no visit: of those that come to nothing they stop at the papers, the others at the visit.
    const names = ["Received", "Papers complete", "Visit", "Offer sent", "Accepted", "Declined"], any = chance(9), known = (at: number) => at % 3 === 0;
    const { table } = wholly(logCasesSlices(Array.from({ length: 900 }, (_, at) => {
      const way = [0, 1, ...(known(at) ? [] : [2])], stops = any() < 0.2;
      return caseOf(at, START + at * DAY / 5, (stops ? way : [...way, 3, any() < (known(at) ? 0.08 : 0.4) ? 5 : 4]).map((step, place) => [step, place * 3, "Office"]));
    }), names));
    const running = new Uint8Array(900).map((_, at) => names[table.steps[table.offsets[at + 1] - 1]] === "Visit" || names[table.steps[table.offsets[at + 1] - 1]] === "Papers complete" ? STOPPED : 0);
    const sibling: Grouping = { id: "case:Sibling", label: "Sibling", column: true, groups: ["Yes", "No"].map((value, place) => ({ id: value, cases: place ? 600 : 300, holds: (at: number) => known(at) === !place, name: { short: value, words: `cases with Sibling “${value}”` } })) };
    const board = wholly(endBoardSlices(table, running, endGrouping(table, running)!, [sibling], UTC_CLOCK, calendarSeconds)), said = endBoardSentences(board, names).map(plainText);
    // The table has it; what is told is what comes of them.
    expect(board.ends.map(({ name }) => name)).toEqual(expect.arrayContaining(["Papers complete", "Visit"]));
    expect(board.told.length).toBeGreaterThan(0);
    expect(board.told.map(([, end]) => board.ends[end].name).every((name) => name === "Declined" || name === "Accepted")).toBe(true);
    expect(said.some((line) => /Sibling “(Yes|No)” end with “(Declined|Accepted)”/.test(line))).toBe(true);
  });
});

describe("round LM-C155: whose work leads to a step less often", () => {
  const names = ["Created", "Reply", "Customer", "Escalated", "Fix", "Solved", "Closed"], people = ["customer", "mailer", "engineering", "ann", "bo", "cy", "di"];
  const found = (rates: readonly number[], seed: number) => {
    const any = chance(seed), offsets = [0], steps: number[] = [], of: number[] = [], ids: string[] = [];
    for (let index = 0; index < 1200; index++) {
      const agent = Math.floor(any() * rates.length), add = (step: number, who = 3 + agent) => { steps.push(step); of.push(who); };
      add(0, 0); add(1); while (any() < 0.35) { add(2, 0); add(1); }
      if (any() < rates[agent]) { add(3); add(4, 2); }
      add(5); add(6, 1); offsets.push(steps.length); ids.push(`T-${index}`);
    }
    const table = { names, ids, offsets: Int32Array.from(offsets), steps: Int32Array.from(steps), ends: new Float64Array(steps.length), starts: null, people: { names: people, of: Int32Array.from(of) } };
    return wholly(handsNextSlices(table, new Uint8Array(1200), new Set(["customer", "mailer"]), new Set(["mailer"])));
  };
  it("names the one, not those beside that one, and once", () => {
    for (let seed = 1; seed <= 20; seed++) {
      const all = found([0.04, 0.22, 0.22, 0.22], seed);
      expect(all).toHaveLength(1);
      expect(all[0]).toMatchObject({ less: true, step: 1, then: 3, people: [{ name: "ann" }] });
    }
  });
  it("still names who does it more often, and nobody where there is nothing", () => {
    for (let seed = 1; seed <= 20; seed++) {
      const [first, ...others] = found([0.45, 0.2, 0.2, 0.2], seed);
      expect(first).toMatchObject({ then: 3, people: [{ name: "ann" }] });
      expect([first.less, others]).toEqual([undefined, []]);
      expect(found([0.2, 0.2, 0.2, 0.2], seed)).toEqual([]);
    }
  });
});

describe("round LM-C155: a wait many times as long", () => {
  const wait = (median: number) => ({ cases: 400, median, othersMedian: 8 }) as unknown as WaitStandOut, summary = { mean: 150, count: 1200 } as unknown as NonNullable<Parameters<typeof longestHeld>[0]["summary"]>;
  it("is told from three hundredths of the time on, one half as long again from a twentieth", () => {
    expect(longestHeld({ waitingLonger: [wait(26)], summary })).toBeDefined();
    expect(longestHeld({ waitingLonger: [wait(18)], summary })).toBeUndefined();
  });
});
