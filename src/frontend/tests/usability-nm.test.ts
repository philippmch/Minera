import { afterEach, describe, expect, it } from "vitest";
import { attributeBreakdowns, wholeLogCounts } from "../src/attribute-breakdown";
import { csvBlob, csvBlobInTurns } from "../src/download";
import { keptCodes } from "../src/event-codes";
import { EARLIER_LOGS_BYTES, LAST_LOG_MAX_BYTES, readEarlierLogs, readLastLog, saveLastLog, type LastLogStore } from "../src/last-log";
import { logSheet } from "../src/log-csv";
import { bytesOf, bytesOfFile, gzipped, pack, packAnswers, usePackHelper, type PackAsked, type PackThread } from "../src/pack";
import { crc32, xlsxBlob, zipBlob, type SheetTable } from "../src/sheet-export";
import type { Trace } from "../src/types";
import { rewriteXesBlob, rewriteXesTrace } from "../src/xes-starts";
import { workbookSheets } from "../src/xlsx-table";

const inflated = async (bytes: Uint8Array, format: "gzip" | "deflate-raw") => new Uint8Array(await new Response(new Blob([bytes as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream(format))).arrayBuffer());
const joined = async (parts: readonly (Uint8Array | string)[]) => new Uint8Array(await new Blob(parts as BlobPart[]).arrayBuffer());
const bytesOfBlob = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());
/** Equal byte for byte (a matcher on millions of them takes seconds). */
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((byte, at) => byte === b[at]);

/** A helper thread, its messages copied or handed over as a Worker's are. */
function helper(fail?: "start" | "later"): { start: () => PackThread; asked: number[]; ended: () => number } {
  const asked: number[] = [];
  let ended = 0;
  return { asked, ended: () => ended, start: () => {
    const thread: PackThread = { onmessage: null, onerror: null, terminate: () => { ended++; },
      postMessage: (message, handedOver) => {
        const given = structuredClone(message, { transfer: handedOver ?? [] });
        if (given) asked.push(given.buffer.byteLength);
        setTimeout(() => {
          if (fail === "start") thread.onerror?.({ message: "no such file" } as ErrorEvent);
          else if (fail === "later" && asked.length > 2) thread.onmessage?.({ data: { failed: "out of memory" } } as MessageEvent);
          else answer(given);
        }, 0);
      } };
    const answer: (asked: PackAsked) => void = packAnswers((data) => thread.onmessage?.({ data } as MessageEvent));
    return thread;
  } };
}
afterEach(() => usePackHelper(null));

const lines = (count: number) => Array.from({ length: count }, (_, i) => `row ${i} é ${(i * 7919) % 10_007}\n`);

describe("round NM: compressed as it is written", () => {
  it("packs texts and bytes the same with a helper, without one, and where the helper fails to start", async () => {
    const parts = [...lines(120_000), new Uint8Array(3_000_000).map((_, i) => i % 251), "end"], plain = await joined(parts);
    for (const thread of [null, helper(), helper("start")]) {
      usePackHelper(thread?.start ?? null, 1 << 20);
      const packed = (await pack(parts))!;
      expect(packed.size).toBe(plain.length);
      expect(same(await inflated(packed.packed, "deflate-raw"), plain)).toBe(true);
      expect(packed.crc).toBe(crc32([plain]));
      if (thread) expect(thread.ended()).toBe(1);
    }
  });

  it("sends a helper each piece alone, not the whole file it is a part of", async () => {
    const thread = helper(), file = new Uint8Array(9 << 20).fill(7);
    usePackHelper(thread.start, 1 << 20);
    expect((await pack([file]))!.size).toBe(file.length);
    expect(thread.asked.length).toBeGreaterThan(4);
    expect(Math.max(...thread.asked)).toBeLessThanOrEqual(2 << 20);
  });

  it("says so where a helper fails half way, and leaves small parts to the page", async () => {
    const failing = helper("later");
    usePackHelper(failing.start, 1 << 20);
    await expect(pack([new Uint8Array(12 << 20)])).rejects.toThrow("out of memory");
    const idle = helper();
    usePackHelper(idle.start);
    await pack(["a few letters"]);
    expect(idle.asked).toEqual([]);
  });

  it("stops where what it writes stops", async () => {
    async function* broken() { yield "x".repeat(2 << 20); throw new Error("stopped"); }
    const thread = helper();
    usePackHelper(thread.start, 1 << 20);
    await expect(pack(broken())).rejects.toThrow("stopped");
    expect(thread.ended()).toBe(1);
  });

  it("reads a file a piece at a time", async () => {
    const bytes = new Uint8Array(9_000_001).map((_, i) => i % 256), pieces: Uint8Array[] = [];
    for await (const piece of bytesOf(bytesOfFile(new Blob([bytes])))) pieces.push(piece);
    expect(Math.max(...pieces.map((piece) => piece.length))).toBeLessThanOrEqual(2 << 20);
    expect(same(await joined(pieces), bytes)).toBe(true);
    const zip = new Uint8Array(await (await zipBlob([{ name: "log.csv", data: bytesOfFile(new Blob([bytes])) }])).arrayBuffer());
    expect(new DataView(zip.buffer).getUint32(22, true)).toBe(bytes.length);
  });

  it("gives an empty part as one", async () => {
    expect((await pack([]))!.size).toBe(0);
    expect((await inflated((await gzipped([])).gzip, "gzip")).length).toBe(0);
  });
});

describe("round NM: workbooks", () => {
  it("keeps each text once, and reads back the same cells", async () => {
    // More different texts than a column shares, a text with markup, one with edges, empty cells, numbers and dates.
    const rows = Array.from({ length: 12_000 }, (_, i) => [`id ${i}`, i % 3 ? "Check <A> & B" : " spaced ", i % 5 ? i / 8 : null, { date: Date.UTC(2024, 0, 1 + i % 20, 8, 30) }, i % 2 ? "" : "Team é"]);
    const table: SheetTable = { name: "Events", columns: [{ header: "Id" }, { header: "Step" }, { header: "Cost", kind: "number" }, { header: "At", kind: "date" }, { header: "Team" }], rows, size: rows.length };
    const blob = await xlsxBlob([table, { ...table, name: "Again", rows: rows.slice(0, 3) }]), sheets = await workbookSheets(await blob.arrayBuffer());
    expect(sheets.map(({ name, rows }) => [name, rows.length])).toEqual([["Events", 12_001], ["Again", 4]]);
    const shown = rows.map(([id, step, cost, , team], i) => [id, step, cost === null ? "" : String(cost), `2024-01-${String(1 + i % 20).padStart(2, "0")} 08:30:00`, team]);
    const full = sheets[0].rows.slice(1).map((row) => [...row, "", ""].slice(0, 5));
    expect(full).toEqual(shown);
    expect(sheets[1].rows.slice(1).map((row) => [...row, ""].slice(0, 5))).toEqual(shown.slice(0, 3));
  });

  it("writes a column's cells alike however often a value comes", () => {
    const event = (values: Record<string, string>) => ({ activity: 0, timestamp: "2024-01-01T08:00:00", attributes: values });
    const traces = [{ case_id: "1", events: [event({ zip: "01067", cost: "12.5", due: "2024-02-01 10:00:00" }), event({ zip: "80331", cost: "12.5", due: "2024-02-01 10:00:00" })] }] as unknown as Trace[];
    const due = { date: Date.UTC(2024, 1, 1, 10) };
    expect([...logSheet(traces, ["Check"]).rows].map((row) => row.slice(3))).toEqual([["01067", 12.5, due], ["80331", 12.5, due]]);
  });
});

describe("round NM: big downloads", () => {
  it("makes a CSV's parts bytes one after another, with the mark Excel needs", async () => {
    for (const parts of [["a,b\r\n", "1,2\r\n"], ["a,b\r\n", "1,2\r\n", "é,2\r\n"], ["\uFEFFa\r\n", "é\r\n"]]) {
      const one = csvBlob(parts), turns = await csvBlobInTurns(parts);
      expect(await bytesOfBlob(turns)).toEqual(await bytesOfBlob(one));
      expect(turns.type).toBe(one.type);
    }
  });

  it("compresses an XES download while its starts are rewritten", async () => {
    const trace = (id: number) => `  <trace>\n    <string key="concept:name" value="${id}"/>\n    <event>\n      <string key="Start" value="2024-01-01 08:00:00"/>\n      <date key="time:timestamp" value="2024-01-01T09:00:00.000+00:00"/>\n    </event>\n  </trace>\n`;
    const head = "<log>\n", rewrite = { key: "Start", dayFirst: false, lifecycle: false }, text = head + Array.from({ length: 5_000 }, (_, i) => trace(i)).join("") + "</log>\n";
    const stream = () => new Blob([text]).stream() as ReadableStream<Uint8Array>;
    const plain = await (await rewriteXesBlob(stream(), rewrite, false)).text();
    expect(plain).toBe(head + Array.from({ length: 5_000 }, (_, i) => rewriteXesTrace(trace(i), rewrite)).join("") + "</log>\n");
    expect(plain).toContain('<date key="Start" value="2024-01-01T08:00:00.000+00:00"/>');
    usePackHelper(helper().start, 1 << 18);
    const packed = await rewriteXesBlob(stream(), rewrite, true);
    expect(new TextDecoder().decode(await inflated(await bytesOfBlob(packed), "gzip"))).toBe(plain);
  });
});

describe("round NM: large logs after a reload", () => {
  const store = (room: number): LastLogStore & { kept: Map<string, unknown> } => {
    const kept = new Map<string, unknown>(), size = (value: unknown) => (value as { file?: File } | undefined)?.file?.size ?? 0;
    return { kept, get: async (key) => kept.get(key), delete: async (key) => { kept.delete(key); },
      put: async (key, value) => { let sum = size(value); for (const [other, held] of kept) if (other !== key) sum += size(held); if (sum > room) throw new Error("QuotaExceededError"); kept.set(key, value); } };
  };
  const file = (name: string, size: number) => Object.defineProperty(new File(["a"], name), "size", { value: size });
  const MB = 1024 * 1024;

  it("keeps a log of 290 MB, and beside it the one before", async () => {
    const browser = store(10_000 * MB);
    await saveLastLog(browser, { file: file("wide.csv", 290 * MB) });
    expect((await readLastLog(browser))?.file.name).toBe("wide.csv");
    await saveLastLog(browser, { file: file("next.csv", 300 * MB) });
    expect((await readEarlierLogs(browser)).map(({ name }) => name)).toEqual(["wide.csv"]);
    expect(await saveLastLog(browser, { file: file("huge.csv", LAST_LOG_MAX_BYTES + 1) })).toBeNull();
    expect(EARLIER_LOGS_BYTES).toBeGreaterThanOrEqual(LAST_LOG_MAX_BYTES);
  });

  it("makes room for the log just opened where the browser has too little for all", async () => {
    const browser = store(700 * MB);
    await saveLastLog(browser, { file: file("a.csv", 200 * MB) });
    await saveLastLog(browser, { file: file("b.csv", 200 * MB) });
    expect(await saveLastLog(browser, { file: file("c.csv", 400 * MB) })).not.toBeNull();
    expect((await readLastLog(browser))?.file.name).toBe("c.csv");
    expect(await readEarlierLogs(browser)).toEqual([]);
    expect([...browser.kept.keys()].filter((key) => key.startsWith("file:"))).toEqual([]);
  });
});

describe("round NM: the whole log's counts beside a filter", () => {
  it("counts numbered columns as it counts their texts", () => {
    const pick = <T,>(list: readonly T[], at: number) => list[at % list.length];
    const make = (): Trace[] => Array.from({ length: 400 }, (_, c) => ({ case_id: `c${c}`, attributes: { Region: pick(["North", "South", "East"], c) }, events: Array.from({ length: 2 + c % 5 }, (_, e) => ({
      activity: (c + e * 3) % 4, timestamp: `2024-01-${String(1 + e).padStart(2, "0")}T08:00:00`,
      attributes: { Product: pick(["Car", "Home"], c), Team: pick(["A", "B", "C", "D"], c * 7 + e), ...((c + e) % 3 ? { Note: `n${(c * 13 + e) % 90}` } : {}), Empty: "" } })) })) as unknown as Trace[];
    const numbered = make(), columns = attributeBreakdowns(numbered);
    expect([...keptCodes(numbered)!.keys()]).toEqual(expect.arrayContaining(["Product", "Team", "Note"]));
    const byText = make();
    expect(keptCodes(byText)).toBeNull();
    const a = wholeLogCounts(numbered, columns), b = wholeLogCounts(byText, columns);
    expect(a).toEqual(b);
    expect([...a.steps.keys()].sort()).toEqual(["Note", "Team"]);
    expect(a.columns.get("event:Product")).toEqual({ perCase: true, values: new Map([["Car", 200], ["Home", 200]]) });
  });
});
