// Round NJ: a big log's findings take less memory: numbers gathered in pieces, columns different on every row only counted,
// texts and times of the cases kept once, the server's answer read into the same memory, one helper thread for the largest
// logs. Everything found is the same.
import { afterEach, describe, expect, it, vi } from "vitest";
import { attributeBreakdowns, eventTimes } from "../src/attribute-breakdown";
import { helpersFor, useFindingHelpers } from "../src/finding-help";
import { findingAnswers } from "../src/finding-jobs";
import { eventInstants, logClock, parseInstant, roomForTimes } from "../src/log-clock";
import { CompactCases, requestTraces } from "../src/mine-traces";
import { numberList, placeList } from "../src/number-list";
import { forgetPageLog } from "../src/page-log";
import { DifferentTexts } from "../src/row-hashes";
import type { HelperThread } from "../src/table-work";
import type { MineraExport, Trace } from "../src/types";

afterEach(() => { useFindingHelpers(null, { cores: 1 }); forgetPageLog(); vi.unstubAllGlobals(); });

describe("numbers gathered one at a time", () => {
  it.each([0, 1, 32, 33, 160, 161, 700, 100_000])("are all there in their order: %i", (count) => {
    const numbers = numberList(), places = placeList(), expected = Array.from({ length: count }, (_, at) => at * 1.5 - 7);
    expected.forEach((value, at) => { numbers.push(value); places.push(at * 3); });
    expect(numbers).toHaveLength(count);
    expect([...numbers.all()]).toEqual(expected);
    expect([...places.all()]).toEqual(expected.map((_, at) => at * 3));
  });
  it("can be sorted by whoever asked without changing the list", () => {
    const numbers = numberList();
    for (const value of [3, 1, 2]) numbers.push(value);
    expect([...numbers.all().sort()]).toEqual([1, 2, 3]);
    numbers.push(0);
    expect([...numbers.all()]).toEqual([3, 1, 2, 0]);
  });
  it("counts different texts as a set does", () => {
    const texts = new DifferentTexts(), set = new Set<string>();
    for (let at = 0; at < 60_000; at++) { const text = at % 3 ? `4500${at % 25_000}` : `Remark ${at}`; texts.add(text); set.add(text); }
    texts.add(""); set.add("");
    expect(texts.size).toBe(set.size);
  });
});

describe("columns of a wide export", () => {
  const CASES = 6_000, STEPS = 3;
  /** 18,000 rows; what each column holds, by the row's number. */
  const columns: Record<string, (row: number) => string> = {
    document: (row) => `DOC-${row}`,
    number: (row) => String(4_500_000_000 + row * 7),
    remark: (row) => row % 5 ? `Called back about item ${row}` : `CALLED BACK about item ${row + 1}`,
    // Whole numbers at first, like a document's, and amounts later on.
    freight: (row) => row < 15_000 ? String(row + 100) : `${row + 100}.50`,
    // Different on each row for 12,000 rows, and then the same few again.
    counter: (row) => String(row < 12_000 ? row : row % 40),
    // Numbers at first, texts later on.
    reference: (row) => row < 15_000 ? String(row) : `R-${row}`,
    amount: (row) => String(100 + row),
    due: (row) => new Date(Date.UTC(2025, 0, 1) + row * 60_000).toISOString().slice(0, 16),
    tags: (row) => [`urgent`, `t${row}`, `area ${row % 9}`].join(", "),
    team: (row) => ["North", "South", "West"][row % 3],
  };
  const traces = Array.from({ length: CASES }, (_, index) => ({
    case_id: `P-${index}`, events: Array.from({ length: STEPS }, (_, at) => {
      const row = index * STEPS + at;
      return { activity: at, timestamp: new Date(Date.UTC(2025, 0, 6, 8) + (index * 5 + at * (row % 3 + 1)) * 3_600_000).toISOString(), attributes: Object.fromEntries(Object.entries(columns).map(([key, value]) => [key, value(row)])) };
    }),
  })) as unknown as Trace[];
  const together = attributeBreakdowns(traces);

  it("say the same counted together, where the many values are not kept, as each by itself, where they are", () => {
    expect(together.map(({ key }) => key).sort()).toEqual(Object.keys(columns).sort());
    for (const column of together) expect(attributeBreakdowns(traces, { key: column.key }).find(({ key }) => key === column.key), column.key).toEqual(column);
  });
  it("are told how many values they have", () => {
    const distinct = Object.fromEntries(together.map((column) => [column.key, column.distinct]));
    for (const [key, value] of Object.entries(columns)) expect(distinct[key], key).toBe(new Set(Array.from({ length: CASES * STEPS }, (_, row) => value(row))).size);
  });
});

describe("a big log's cases", () => {
  it("share the memory their times are in, each with its own times", () => {
    const rooms = [3, 600, 5, 8_000, 0, 4].map((length) => roomForTimes(length));
    rooms.forEach((room, at) => room.fill(at));
    rooms.forEach((room, at) => expect([...room].every((value) => value === at)).toBe(true));
    const traces = Array.from({ length: 5_000 }, (_, index) => ({ case_id: String(index), events: [0, 1, 2].map((at) => ({ activity: 0, timestamp: at === 1 && index % 7 === 0 ? "none" : `2025-01-0${at + 1} 08:00:${String(index % 60).padStart(2, "0")}` })) })) as unknown as Trace[];
    const read = traces.map(({ events }) => eventInstants(events));
    traces.forEach((trace, index) => { expect(eventTimes(trace)).toBe(read[index]); expect([...read[index]]).toEqual(trace.events.map(({ timestamp }) => parseInstant(timestamp!) ?? NaN)); });
  });

  const names = ["Anna Hoffmann-Berger", "Ben", "Cem"];
  /** Every kind of event the server writes: with and without columns, people and lifecycles; a column of few texts and one of more than are kept. */
  const list = (count: number) => Array.from({ length: count }, (_, c) => ({ case_id: `Ä${c}`, events: [
    { activity: 0, timestamp: "2025-01-01T08:00:00", resource: names[c % 3], attributes: { site: `Warehouse number ${c % 4}`, note: `A remark for case ${c}`, none: null } },
    { activity: 1, timestamp: "2025-01-01T09:00:00", attributes: { site: `Warehouse number ${c % 4}`, note: `Another for case ${c}`, none: null } },
    { activity: 1, timestamp: "2025-01-01T09:30:00", resource: names[0], lifecycle: "complete", attributes: { site: "Office", note: "short", none: null } },
    { activity: 2, timestamp: "2025-01-01T10:00:00", resource: names[c % 2] }, { activity: 2, timestamp: "2025-01-01T11:00:00", lifecycle: "start" }, { activity: 0, timestamp: "2025-01-01T12:00:00" },
  ] }));
  const body = (traces: ReturnType<typeof list>) => `{"family":"ANALYSIS_TRACES","source_id":"7","run_id":"0123456789abcdef","trace_count":${traces.length},"event_count":${traces.length * 6},"shape":"compact","traces":[\n{"columns":[["site","note","none"]]},${traces.map(({ case_id, events }) => `\n${JSON.stringify({ case_id, events: events.map((event) => {
    const { activity, timestamp, resource = null, lifecycle = null, attributes } = event as { activity: number; timestamp: string; resource?: string; lifecycle?: string; attributes?: object };
    return attributes ? [activity, timestamp, resource, lifecycle, 0, ...Object.values(attributes)] : lifecycle ? [activity, timestamp, resource, lifecycle] : resource ? [activity, timestamp, resource] : [activity, timestamp];
  }) })}`).join(",")}\n]}`;
  const lazy = (count: number) => ({ source_id: "7", activities: [{}, {}, {}], trace_count: count, event_count: count * 6, trace_summary: { run_id: "0123456789abcdef" } }) as unknown as MineraExport;

  it("are what the server wrote, also where a column has more texts than are kept once", () => {
    const traces = list(4_500), cases = new CompactCases(3), text = body(traces);
    for (let at = 0; at < text.length; at += 70_001) cases.add(text.slice(at, at + 70_001));
    expect(cases.end()).toBe(true);
    expect(cases.traces).toEqual(traces);
  });

  it.each([["into the same memory", true], ["in a browser that cannot", false]])("are read as they arrive, %s", async (_, bytes) => {
    const traces = list(3_000), sent = new TextEncoder().encode(body(traces));
    let at = 0;
    // Pieces that end inside a letter of two bytes, too.
    const pull = (to: { enqueue(piece: Uint8Array<ArrayBuffer>): void; close(): void }) => { if (at < sent.length) to.enqueue(sent.slice(at, at += 33_333)); else to.close(); };
    const stream = bytes ? new ReadableStream({ type: "bytes", pull(to: ReadableByteStreamController) { pull(to); if (at >= sent.length) to.byobRequest?.respond(0); } } as UnderlyingByteSource) : new ReadableStream({ pull });
    const readers: unknown[] = [], getReader = stream.getReader.bind(stream) as (options?: unknown) => never;
    stream.getReader = ((options?: unknown) => { const reader = getReader(options); readers.push(options); return reader; }) as never;
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, headers: new Headers(), body: stream })));
    expect(await requestTraces(lazy(3_000), undefined, "compact")).toEqual(traces);
    expect(readers).toEqual([bytes ? { mode: "byob" } : undefined]);
  });
});

describe("helper threads", () => {
  const started = (event_count: number) => {
    let count = 0;
    useFindingHelpers(() => { count++; return { onmessage: null, onerror: null, onmessageerror: null, terminate() {}, postMessage() {} } as HelperThread; }, { cores: 4 });
    const traces = [{ case_id: "1", events: [{ activity: 0, timestamp: "2025-01-01T08:00:00" }] }] as unknown as Trace[], stop = new AbortController();
    helpersFor(traces, { source_id: "s", run_id: "r", trace_count: 1, event_count, names: ["A"] }, logClock(traces), stop.signal);
    stop.abort();
    return count;
  };
  it("are two for a big log and one for the largest, as each holds all its cases", () => {
    expect([100_000, 555_693, 943_141, 1_900_000, 2_500_000].map(started)).toEqual([0, 2, 1, 1, 0]);
  });
  it("name the log their page shows when they read its cases", async () => {
    const asked: (string | null)[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_: string, init?: RequestInit) => { asked.push(new Headers(init?.headers).get("X-Minera-Log")); return new Response("{}", { status: 500 }); }));
    const answers: unknown[] = [];
    findingAnswers((answer) => answers.push(answer))({ log: { source_id: "7", run_id: "0123456789abcdef", trace_count: 1, event_count: 1, names: ["A"] } });
    await vi.waitFor(() => expect(answers).toEqual([{ ask: -1 }]));
    expect(asked).toEqual(["0123456789abcdef.7"]);
  });
});
