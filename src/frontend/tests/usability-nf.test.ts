// Round NF: the passes over a large table done by several threads give what one thread gives.
import { afterEach, describe, expect, it, vi } from "vitest";
import { fileWithPlainAmounts, readAmounts } from "../src/csv-amounts";
import { fileWithDatesRead, dateOrderOf } from "../src/csv-date-order";
import { fileWithDateTimeColumn, fileWithTimesRead, timeColumnRewrite } from "../src/csv-date-time";
import { fileWithStepTexts, stepTexts } from "../src/csv-step-texts";
import { rememberedPlaces } from "../src/case-groups";
import { firstSections, reportSections, type ReportFindings } from "../src/report";
import { reportFindingSlices, type ReportRequest } from "../src/report-findings";
import { wholly } from "../src/slices";
import { ascending, orderOf, ranks, shareRanks } from "../src/sorted";
import { stepLimitSlices } from "../src/step-limits";
import type { MineraExport, Trace } from "../src/types";
import { helperAnswers, tableJob } from "../src/table-jobs";
import { eachPieceBy, fileRewrittenBy, useHelpers, type HelperThread } from "../src/table-work";

const seeded = (seed: number) => (below: number) => { seed = (seed * 48_271) % 2_147_483_647; return seed % below; };
let started = 0, asked = 0, ended = 0;
/** A worker as the browser's: messages are copied, answers come later and out of order. `fails`: after so many pieces it breaks. */
function helper(fails = Infinity): HelperThread {
  started++;
  let over = false, pieces = 0;
  const thread: HelperThread = {
    onmessage: null, onerror: null, onmessageerror: null,
    terminate() { over = true; ended++; },
    postMessage(message) {
      const copy = structuredClone(message) as { piece?: string };
      if (copy.piece !== undefined) { asked++; if (++pieces > fails) { setTimeout(() => { if (!over) thread.onerror?.({ preventDefault() {} } as ErrorEvent); }, 1); return; } }
      answers(copy);
    },
  };
  const answers = helperAnswers((answer, handedOver) => { const sent = structuredClone(answer, { transfer: handedOver }); setTimeout(() => { if (!over) thread.onmessage?.({ data: sent } as MessageEvent); }, asked % 3 * 4); });
  return thread;
}
afterEach(() => { useHelpers(null); started = asked = ended = 0; });

const sample = (file: File) => file.slice(0, 1 << 16).text();
/** The same done alone and by helpers. */
async function both<T>(work: () => Promise<T>, start: () => HelperThread = helper): Promise<[T, T]> {
  useHelpers(null);
  const alone = await work();
  useHelpers(start, 4, 0);
  return [alone, await work()];
}

const dice = (seed: number) => (sides: number) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >> 8) % sides; };
const ROWS = 120_000;
const table = (header: string, row: (index: number, roll: (sides: number) => number) => string, name = "a.csv") => {
  const roll = dice(7), rows = Array.from({ length: ROWS }, (_, index) => row(index, roll));
  return new File([[header, ...rows].join("\n") + "\n"], name, { type: "text/csv" });
};
const FILL = "a remark of some length that fills the row up, so that there are several pieces";

describe("large tables by several threads", () => {
  it("writes amounts plainly, whatever piece says how they are read", async () => {
    const euro = (roll: (sides: number) => number) => `${1 + roll(900)}.${100 + roll(900)},${10 + roll(90)} €`;
    const file = table("Nr;Vorgang;Betrag;Gewicht;Saldo;Umsatz;Notiz", (index, roll) => index === 90_000 ? "Zwischenstand" :
      [index >> 2, "Prüfen", euro(roll), index < 100_000 ? `${roll(90)} kg` : index === 110_000 ? "n. a. (siehe Mail)" : `${roll(90)} kg`, `${1 + roll(900)},00 ${roll(index < 70_000 ? 20 : 2) ? "S" : "H"}`, `${1 + roll(900)},50 ${roll(2) ? "S" : "H"}`, FILL].join(";"));
    const [alone, helped] = await both(async () => (await fileWithPlainAmounts(file, await sample(file), true))!);
    expect(asked).toBeGreaterThan(6);
    expect(readAmounts(helped)).toEqual(readAmounts(alone));
    expect(readAmounts(helped).map(({ name }) => name)).toEqual(["Betrag", "Saldo", "Umsatz"]);
    expect(await helped.text() === await alone.text()).toBe(true);
    expect((await helped.text()).split("\n")).toHaveLength(ROWS + 2);
  }, 60_000);

  it("reads steps told in sentences without their values", async () => {
    const people = Array.from({ length: 60 }, (_, index) => `Person${String.fromCharCode(65 + index % 26)}${"xyz"[index % 3]}${"klm"[index >> 5]}a`);
    const file = table("id,when,Message,note", (index, roll) => [index >> 2, "2024-03-01 10:00:00", [`Posted invoice INV-${1000 + roll(5000)}`, `Assigned to ${people[roll(60)]}`, `"Mail sent, order ${1000 + roll(5000)}"`][index % 3], FILL].join(","));
    const [alone, helped] = await both(async () => (await fileWithStepTexts(file, await sample(file), true))!);
    expect(asked).toBeGreaterThan(6);
    expect(stepTexts(helped)).toEqual(stepTexts(alone));
    expect(await helped.text() === await alone.text()).toBe(true);
  }, 60_000);

  it("writes times and dates as the reader needs them", async () => {
    const two = (value: number) => String(value).padStart(2, "0");
    const file = table("id;day;clock;zone;unix;loose;dots;note", (index, roll) => [index >> 2, `2024-03-${two(1 + roll(28))}`, `${two(roll(24))}:${two(roll(60))}`, `2024-01-${two(1 + roll(28))} 10:${two(roll(60))}:00 CET`, 1_700_000_000 + roll(9_000_000), `${two(1 + roll(28))}/02/2025, 08:${two(roll(60))}`, `0${1 + roll(9)}.09.2025 10:${two(roll(60))}`, FILL].join(";"));
    const rows = (await sample(file)).split("\n").slice(1, 200).map((row) => row.split(";"));
    for (const column of ["zone", "unix", "loose"]) {
      const reading = timeColumnRewrite(rows, file.size ? ["id", "day", "clock", "zone", "unix", "loose"].indexOf(column) : 0)!;
      const [alone, helped] = await both(() => fileWithTimesRead(file, ";", column, reading));
      expect(await helped.text() === await alone.text()).toBe(true);
      expect(await helped.text() === await file.text()).toBe(false);
    }
    const [joined, together] = await both(() => fileWithDateTimeColumn(file, ";", { date: "day", time: "clock", name: "when" }));
    expect(await together.text() === await joined.text()).toBe(true);
    const [read, dated] = await both(() => fileWithDatesRead(file, ";", { id: "id", time: "dots" }));
    expect(dated).not.toBe(file);
    expect(dateOrderOf(dated)).toEqual(dateOrderOf(read));
    expect(await dated.text() === await read.text()).toBe(true);
  }, 90_000);

  it("loads in a thread without a document", async () => {
    const said: unknown[] = [];
    vi.resetModules();
    vi.stubGlobal("document", undefined);
    vi.stubGlobal("postMessage", (message: unknown) => { said.push(message); });
    try {
      await import("../src/table-worker");
      const { onmessage } = globalThis as unknown as { onmessage: (event: unknown) => void };
      for (const data of [{ pass: 1, job: "texts", plan: { delimiter: ",", index: 1 } }, { pass: 1, at: 0, piece: "id,text\n1,a b\n2, a b\n", writes: false }, { pass: 2, at: 0, piece: "", writes: false }]) onmessage({ data });
      expect(said).toEqual([{ pass: 1, at: 0, answer: { value: ["a b"] } }, { pass: 2, at: 0 }]);
    } finally { vi.unstubAllGlobals(); vi.resetModules(); Reflect.deleteProperty(globalThis, "onmessage"); }
  });

  it("goes on alone where the helpers break or cannot start, and says what is wrong as before", async () => {
    const file = table("id,x", (index) => `${index},${FILL}`), count = tableJob("count, a test", () => (piece: string) => piece.length), copy = tableJob("copy, a test", () => (piece: string) => piece);
    const lengths = async () => { const found: number[] = []; await eachPieceBy(file, count, null, (length) => { found.push(length); }); return found; };
    const warned = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const [alone, broken] = await both(lengths, () => helper(1));
    expect(warned).toHaveBeenCalledTimes(1);
    warned.mockRestore();
    expect(alone.length).toBeGreaterThan(2);
    expect(broken).toEqual(alone);
    expect(ended).toBe(started);
    // Not tried again once it broke.
    expect((await fileRewrittenBy(file, copy, null)).size).toBe(file.size);
    expect(started).toBe(3);
    expect(await both(lengths, () => { throw new Error("not allowed"); })).toEqual([alone, alone]);
    const wrong = tableJob("wrong, a test", () => (): string => { throw new Error("The file has no such column."); });
    useHelpers(helper, 4, 0);
    await expect(fileRewrittenBy(file, wrong, null)).rejects.toThrow("The file has no such column.");
  }, 30_000);

  it("stops once it knows enough, and takes no helpers for a small file or on two cores", async () => {
    const file = table("id,x", (index) => `${index},${FILL}`), job = tableJob("rows, a test", () => (piece: string) => piece.length);
    useHelpers(helper, 4, 0);
    let seen = 0;
    await eachPieceBy(file, job, null, () => { seen++; return false; });
    expect(seen).toBe(1);
    useHelpers(helper, 2, 0);
    started = 0;
    await eachPieceBy(file, job, null, () => true);
    useHelpers(helper, 8);
    await eachPieceBy(new File(["id,x\n1,2\n"], "small.csv"), job, null, () => true);
    expect(started).toBe(0);
  }, 30_000);
});

describe("a large log's findings", () => {
  it("puts numbers in order as a comparator does", () => {
    const roll = seeded(5);
    for (let round = 0; round < 300; round++) {
      const values = Array.from({ length: roll(40) }, () => [roll(6) - 3, roll(1000) / 7, -0, 0, Infinity, -Infinity][roll(6)]), order = values.map((_, at) => at).sort((a, b) => values[a] < values[b] ? -1 : values[a] > values[b] ? 1 : a - b);
      expect([...orderOf(values)]).toEqual(order);
      expect([...ascending(values)].map((value) => value + 0)).toEqual(order.map((at) => values[at] + 0));
      // Equal numbers share the middle of their places.
      expect([...ranks(values)]).toEqual(values.map((value) => (values.filter((other) => other < value).length + values.filter((other) => other <= value).length - 1) / 2));
      expect([...shareRanks(values)]).toEqual(values.map((value) => (values.filter((other) => other < value).length + values.filter((other) => other <= value).length) / 2 / values.length));
    }
  });

  it("remembers the groups of each case, and of any number of sets", () => {
    let looked = 0;
    const size = 12_000, of = (index: number) => index % 5 === 0 ? [] : index % 5 === 1 ? [index % 3, 7] : [index], places = rememberedPlaces(size, (index, into) => { looked++; of(index).forEach((place) => into(place)); });
    for (let time = 0; time < 2; time++) for (let index = 0; index < size; index++) {
      const own: number[] = [];
      places(index, (place) => own.push(place));
      expect(own).toEqual(of(index));
    }
    expect(looked).toBeLessThan(2 * size);
    expect(looked).toBeGreaterThanOrEqual(size);
  });

  const START = Date.UTC(2025, 2, 3, 8), HOUR = 3_600_000;
  // Orders through a partner wait longer to be shipped and go through a further check; those from 1,000 on are approved.
  const traces = Array.from({ length: 400 }, (_, i) => {
    const partner = i % 3 === 0, amount = 200 + (i * 37) % 1600, steps = [0, ...(amount >= 1000 ? [1] : []), ...(partner && i % 4 ? [2] : []), 3];
    return { case_id: `O-${i}`, attributes: { channel: partner ? "Partner" : "Web", amount: String(amount) }, events: steps.map((activity, at) => ({ activity, timestamp: new Date(START + (i * 7 + at * (partner ? 30 : 2) + (i * 13) % 5) * HOUR).toISOString(), resource: ["ana", "ben", "cem"][(activity + i) % 3], attributes: { team: i % 2 ? "North" : "South" } })) };
  }) as unknown as Trace[];
  const paths = new Map<string, number>(), counts = [0, 0, 0, 0];
  for (const { events } of traces) { const path = events.map(({ activity }) => activity).join(); paths.set(path, (paths.get(path) ?? 0) + 1); for (const { activity } of events) counts[activity]++; }
  const data = {
    dataset: "orders.csv", trace_count: traces.length, event_count: traces.reduce((sum, { events }) => sum + events.length, 0), activities: ["Receive", "Approve", "Check", "Ship"].map((name, at) => ({ name, count: counts[at], start_count: at ? 0 : 400, end_count: at === 3 ? 400 : 0, rework_cases: 0 })),
    edges: [], variants: [...paths].map(([path, count]) => ({ activities: path.split(",").map(Number), count })), resources: { resources: ["ana", "ben", "cem"].map((name) => ({ name, event_count: 1 })) }, traces,
  } as unknown as MineraExport;

  it("tells the report's sections as each is complete, as the finished report says them", () => {
    const request = (): ReportRequest => ({ data, traces: [...traces], working: { on: false, text: "" }, map: null, mapNote: "as set" });
    const asked = request(), told: ReportFindings[] = [];
    const finished = wholly(reportFindingSlices(asked, (findings) => told.push(findings))), whole = reportSections(finished);
    expect(told.map(({ complete }) => complete)).toEqual([["waits"], ["waits", "work"], ["waits", "work", "differences"]]);
    expect(finished.complete).toBeUndefined();
    for (const findings of told) {
      expect(findings.mapNote).toBe("as set");
      const sections = firstSections(findings);
      expect(sections.map(({ id }) => id)).toEqual(whole.filter(({ id }) => ["summary", "variants", "durations", "steps", ...findings.complete!].includes(id)).map(({ id }) => id));
      for (const section of sections) {
        const later = whole.find(({ id }) => id === section.id)!;
        if (findings.complete!.includes(section.id)) expect(section).toEqual(later);
        else for (const block of section.blocks) expect(later.blocks).toContainEqual(block);
      }
    }
    expect(firstSections(told[2]).some(({ id }) => id === "differences")).toBe(true);
    // Whoever joins the work later hears what is known by then; once all is known, only that.
    const shared = request(), begun = reportFindingSlices(shared), late: ReportFindings[] = [], joined = reportFindingSlices(shared, (findings) => late.push(findings));
    for (let turn = 0; turn < 2000 && !begun.next().done; turn++) if (turn > 20 && late.length < 2) joined.next();
    expect(reportSections(wholly(joined))).toEqual(whole);
    expect(late.length).toBeGreaterThan(0);
    const again: ReportFindings[] = [];
    wholly(reportFindingSlices(shared, (findings) => again.push(findings)));
    expect(again).toEqual([]);
  });

  it("dates a limit that moved by the log's clock, wherever the browser is", () => {
    // Approved from 500 on, from June 2025 on only from 1,500: the times carry no zone.
    const orders = Array.from({ length: 900 }, (_, i) => { const day = new Date(Date.UTC(2025, 0, 1 + Math.floor(i / 3))).toISOString().slice(0, 10), amount = 100 + (i * 97) % 2400, limit = day < "2025-06-01" ? 500 : 1500; return { case_id: `P-${i}`, attributes: { amount: String(amount) }, events: [0, ...(amount >= limit ? [1] : []), 2].map((activity, at) => ({ activity, timestamp: `${day}T00:0${at}:00` })) }; }) as unknown as Trace[];
    const { limits: [limit] } = wholly(stepLimitSlices(orders, { key: "amount", level: "case" }));
    expect(limit).toMatchObject({ step: 1, above: true, was: 500 });
    expect(new Date(limit.since!).toISOString().slice(0, 7)).toBe("2025-06");
  });
});
