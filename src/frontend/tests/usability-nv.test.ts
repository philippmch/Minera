// Round NV: a big log's cases come from the server as the numbers they are kept in, and read the same as from its text; and
// what stands out after a filter is found by the helper threads alone.
import { afterEach, describe, expect, it, vi } from "vitest";
import { attributeBreakdownSlices, attributeBreakdowns, areUsualColumns, findingColumns, wholeLogCounts, type AttributeBreakdown } from "../src/attribute-breakdown";
import { mostCodes } from "../src/coded-cases";
import { readColumns } from "../src/event-codes";
import { findingAnswers } from "../src/finding-jobs";
import type { HelpAnswered, HelpAsked, HelpedLog } from "../src/finding-help";
import { leanLog } from "../src/lean-cases";
import { logClock } from "../src/log-clock";
import { calendarSeconds } from "../src/calendar-seconds";
import { requestTraces } from "../src/mine-traces";
import { isColumns } from "../src/sent-cases";
import { wholly } from "../src/slices";
import type { MineraExport, Trace } from "../src/types";
import told from "./fixtures/case-columns.json";

/** Two small logs (a CSV file with empty cells, unreadable times and two offsets, an XES file) as the server told their cases, in JSON and in numbers with up to so many values numbered. */
interface Told { source_id: string; trace_summary: { run_id: string }; trace_count: number; event_count: number; activities: string[]; json: string; numbers: Record<string, string>; }
const TOLD = told as unknown as Told[];
const LOGS = TOLD.flatMap((own, index) => Object.keys(own.numbers).map((most) => ({ name: `${index ? "XES" : "CSV"}, up to ${most} values`, own, most })));

const bytesOf = (text: string) => Uint8Array.from(atob(text), (letter) => letter.charCodeAt(0));
const asked = ({ activities, ...own }: Told) => ({ ...own, activities: activities.map((name) => ({ name })) }) as unknown as MineraExport;
/** The answer in pieces of so many bytes. */
const inPieces = (bytes: Uint8Array, size: number) => new ReadableStream<Uint8Array>({ start(to) { for (let at = 0; at < bytes.length; at += size) to.enqueue(bytes.slice(at, at + size)); to.close(); } });
const read = (own: Told, bytes: Uint8Array, size = 1000, copy?: (piece: Uint8Array | null) => void) => requestTraces(asked(own), undefined, "compact", { given: inPieces(bytes, size), lean: true, copy });
const everything = (traces: readonly Trace[]) => traces.map(({ case_id, attributes, events }) => ({ case_id, attributes, events: events.map((event) => ({
  activity: event.activity, timestamp: event.timestamp, resource: event.resource, lifecycle: event.lifecycle, attributes: event.attributes, keys: Object.keys(event.attributes ?? {}) })) }));

afterEach(() => { vi.unstubAllGlobals(); });

describe("cases sent as numbers", () => {
  it.each(LOGS)("reads the same as from the text ($name)", async ({ own, most }) => {
    const byText = await read(own, new TextEncoder().encode(own.json)), byNumbers = await read(own, bytesOf(own.numbers[most]));
    expect(isColumns(bytesOf(own.numbers[most]))).toBe(true);
    expect(byNumbers).toHaveLength(own.trace_count);
    expect(everything(byNumbers)).toEqual(everything(byText));
    const a = leanLog(byText)!, b = leanLog(byNumbers)!, x = readColumns(byText)!, y = readColumns(byNumbers)!;
    expect(Array.from(b.instants)).toEqual(Array.from(a.instants));
    expect([Array.from(y.starts), Array.from(y.steps), y.width]).toEqual([Array.from(x.starts), Array.from(x.steps), x.width]);
    expect([...b.columnEvents()]).toEqual([...a.columnEvents()]);
    expect(b.firstValues().map(({ key, at }) => [key, at])).toEqual(a.firstValues().map(({ key, at }) => [key, at]));
    // A column is numbered or not by how many values it may have; its values are the same either way.
    expect(new Set([...y.coded.keys(), ...y.byCase.keys(), ...y.left])).toEqual(new Set([...x.coded.keys(), ...x.byCase.keys(), ...x.left]));
    for (const [key, texts] of y.byCase) if (x.byCase.has(key)) expect(texts).toEqual(x.byCase.get(key));
    if (most === "1") expect(y.byCase.size + y.left.length).toBeGreaterThan(y.coded.size);
    expect(attributeBreakdowns(byNumbers)).toEqual(attributeBreakdowns(byText));
  });

  it("takes the answer in pieces of any size, and hands them on", async () => {
    const [own] = TOLD, bytes = bytesOf(own.numbers["12"]), whole = everything(await read(own, bytes, bytes.length));
    for (const size of [1, 7, 15, 17, 4096]) {
      const given: number[] = [];
      let ended = false;
      expect(everything(await read(own, bytes, size, (piece) => { if (piece) given.push(...piece); else ended = true; }))).toEqual(whole);
      expect([given.length, ended]).toEqual([bytes.length, true]);
    }
  });

  it("asks a big log's cases in numbers, with as many values a column as it would number itself", async () => {
    const [own] = TOLD, urls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => { urls.push(String(url)); return new Response(url.includes("columns=") ? bytesOf(own.numbers["65535"]) : own.json); }));
    const lean = await requestTraces(asked(own), undefined, "compact", { lean: true }), plain = await requestTraces(asked(own), undefined, "compact");
    expect(urls.map((url) => url.replace(/^.*run_id=\w+/u, ""))).toEqual([`&shape=compact&columns=${mostCodes(own.trace_count)}`, "&shape=compact"]);
    expect(everything(lean)).toEqual(everything(plain));
    expect(mostCodes(400_000)).toBe(65_535);
    expect(mostCodes(100_000)).toBe(50_000);
    expect(mostCodes(10)).toBe(9_999);
  });

  it("does not take cases of another analysis, broken ones or a cut answer", async () => {
    const [own, other] = TOLD, bytes = bytesOf(own.numbers["12"]);
    await expect(read({ ...own, trace_summary: { run_id: "0000000000000000" } }, bytes)).rejects.toThrow("do not belong to this analysis");
    await expect(read(other, bytes)).rejects.toThrow("do not belong to this analysis");
    await expect(read(own, bytes.slice(0, -100))).rejects.toThrow();
    await expect(read(own, new Uint8Array([...bytes, 1]))).rejects.toThrow();
    // A step the analysis has no name for.
    await expect(read({ ...own, activities: own.activities.slice(1) }, bytes)).rejects.toThrow("unreadable cases");
  });

  it("gives a helper thread the same cases", async () => {
    const [own] = TOLD, log: HelpedLog = { source_id: own.source_id, run_id: own.trace_summary.run_id, trace_count: own.trace_count, event_count: own.event_count, names: own.activities };
    const answersOf = async (bytes: Uint8Array) => {
      const said: HelpAnswered[] = [], hear = findingAnswers((answer: HelpAnswered) => { said.push(answer); });
      const tell = (asks: HelpAsked) => hear(asks);
      tell({ log, follows: true });
      for (let at = 0; at < bytes.length; at += 5000) tell({ piece: bytes.slice(at, at + 5000).buffer });
      tell({ piece: null });
      const traces = await read(own, bytes);
      tell({ settings: 0, are: { names: own.activities, logSpan: null, hours: null, clock: logClock(traces), endMarks: [], picks: [] } });
      tell({ ask: 1, job: "columns", settings: 0 });
      await vi.waitFor(() => { expect(said).toHaveLength(1); });
      return said[0];
    };
    const byNumbers = await answersOf(bytesOf(own.numbers["65535"])), byText = await answersOf(new TextEncoder().encode(own.json));
    expect((byNumbers.answer!.value as { columns: unknown[] }).columns.length).toBeGreaterThan(4);
    expect((byNumbers.answer!.value as { columns: unknown }).columns).toEqual((byText.answer!.value as { columns: unknown }).columns);
  });
});

describe("the columns of a filtered log", () => {
  const cases = (count: number, labels: (index: number) => string): Trace[] => Array.from({ length: count }, (_, index) => ({ case_id: `C${index}`, attributes: { Site: `Site ${index % 3}`, Labels: labels(index) }, events: [0, 1].map((activity) => ({ activity, timestamp: new Date(Date.UTC(2025, 0, 6) + (index * 3 + activity * (1 + index % 5)) * 3_600_000).toISOString(), resource: null })) })) as unknown as Trace[];
  const counted = (traces: readonly Trace[], lists?: ReadonlyMap<string, string>): AttributeBreakdown[] => wholly(attributeBreakdownSlices(traces, { lists }));

  it("are the usual ones where it reads as lists what the whole log does", () => {
    const whole = cases(300, (index) => ["a, b", "a", "b", "b, c", "c"][index % 5]), { lists } = wholeLogCounts(whole, attributeBreakdowns(whole));
    expect([...lists]).toEqual([["case:Labels", ", "]]);
    for (const kept of [whole.filter((_, index) => index % 3 === 0), cases(90, () => "x")]) {
      const mine = kept.length === 90 ? new Map<string, string>() : lists, columns = counted(kept, mine);
      expect(columns).toEqual(attributeBreakdowns(kept, { lists: mine }));
      // Which the helper threads find things out by, so that the page need not do so once more.
      expect(areUsualColumns(kept, findingColumns(kept, columns), calendarSeconds)).toBe(true);
    }
  });

  it("are counted as the whole log's where they would read otherwise", () => {
    const whole = cases(300, (index) => ["a, b", "a", "b", "b, c", "c"][index % 5]), { lists } = wholeLogCounts(whole, attributeBreakdowns(whole));
    // Only the cases with both labels: by themselves one value, no list.
    const kept = whole.filter((_, index) => index % 5 === 0), columns = counted(kept, lists);
    expect(counted(kept).find(({ key }) => key === "Labels")?.list).toBeUndefined();
    expect(columns.find(({ key }) => key === "Labels")?.list?.separator).toBe(", ");
    expect(columns).toEqual(attributeBreakdowns(kept, { lists }));
    expect(areUsualColumns(kept, findingColumns(kept, columns), calendarSeconds)).toBe(false);
  });
});
